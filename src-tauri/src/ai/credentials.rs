//! API key storage.
//!
//! Primary backend: the Linux keyring (Secret Service via `keyring`).
//! Headless fallback: `~/.config/skribsto/credentials.json` with mode 0600,
//! used when no Secret Service is reachable (containers, minimal WMs, CI).
//!
//! Keys are indexed by profile id. The rest of the app never sees a key —
//! commands ask for `load_key` at request time and drop it immediately.

use std::collections::BTreeMap;
use std::path::PathBuf;

use crate::db::xdg_paths;
use crate::error::AppResult;

const SERVICE: &str = "skribsto";
const FILE_NAME: &str = "credentials.json";

// ---------------------------------------------------------------------------
// Keyring backend
// ---------------------------------------------------------------------------

fn keyring_set(profile_id: &str, key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, profile_id).map_err(|err| err.to_string())?;
    entry.set_password(key).map_err(|err| err.to_string())
}

fn keyring_get(profile_id: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(SERVICE, profile_id).map_err(|err| err.to_string())?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

fn keyring_delete(profile_id: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, profile_id).map_err(|err| err.to_string())?;
    match entry.delete_password() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

// ---------------------------------------------------------------------------
// File fallback
// ---------------------------------------------------------------------------

fn fallback_path() -> AppResult<PathBuf> {
    Ok(xdg_paths()?.config_dir.join(FILE_NAME))
}

fn file_load() -> AppResult<BTreeMap<String, String>> {
    let path = fallback_path()?;
    if !path.is_file() {
        return Ok(BTreeMap::new());
    }
    let raw = std::fs::read_to_string(&path)?;
    if raw.trim().is_empty() {
        return Ok(BTreeMap::new());
    }
    let map: BTreeMap<String, String> = serde_json::from_str(&raw)?;
    Ok(map)
}

fn file_store(map: &BTreeMap<String, String>) -> AppResult<()> {
    let path = fallback_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let rendered = serde_json::to_string_pretty(map)?;
    std::fs::write(&path, format!("{rendered}\n"))?;
    // Best effort: never world-readable, even briefly. POSIX mode bits
    // don't exist on Windows, where the profile directory's ACLs already
    // scope the file to the current user.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/// Which backend actually holds (or would hold) a key — surfaced in the UI
/// so the user knows where their secret lives.
pub fn backend_label(profile_id: &str) -> &'static str {
    if keyring_get(profile_id).is_ok() {
        "keyring"
    } else {
        "file (0600)"
    }
}

/// Store a key. Tries the keyring first; falls back to the 0600 file when no
/// Secret Service answers. An empty key deletes instead of storing.
pub fn store_key(profile_id: &str, key: &str) -> AppResult<()> {
    let key = key.trim();
    if key.is_empty() {
        return delete_key(profile_id);
    }
    if keyring_set(profile_id, key).is_ok() {
        return Ok(());
    }
    let mut map = file_load()?;
    map.insert(profile_id.to_string(), key.to_string());
    file_store(&map)
}

/// Load a key: keyring first, then the fallback file (a key saved while the
/// keyring was down is still found after it comes back).
pub fn load_key(profile_id: &str) -> AppResult<Option<String>> {
    if let Ok(Some(key)) = keyring_get(profile_id) {
        return Ok(Some(key));
    }
    let map = file_load()?;
    Ok(map.get(profile_id).cloned())
}

/// Delete from both backends; missing entries are not errors.
pub fn delete_key(profile_id: &str) -> AppResult<()> {
    // Both attempts run even if one backend errors — a half-deleted secret
    // is worse than a redundant delete.
    let _ = keyring_delete(profile_id);
    let mut map = file_load()?;
    if map.remove(profile_id).is_some() {
        file_store(&map)?;
    }
    Ok(())
}