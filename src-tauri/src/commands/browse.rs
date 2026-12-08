//! In-app folder browsing — the picker backend for mobile.
//!
//! Android scoped storage has no usable system directory dialog for the
//! paths this app needs (the SAF returns `content://` URIs that `std::fs`
//! cannot open), so the frontend drives its own picker over these two
//! commands. On mobile the browser is confined to the app's own storage
//! roots; on desktop the native dialog stays in charge and these only back
//! the modal's fallback.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::Manager;

/// One row of the picker list.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// Application id — the Android data/media directories are keyed by it.
const ANDROID_PKG: &str = "dev.skribsto.desktop";

/// Directories the picker may start from / descend into.
fn storage_roots(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    // Internal app storage — always present on every platform.
    if let Ok(dir) = app.path().app_data_dir() {
        roots.push(dir);
    }
    #[cfg(mobile)]
    {
        // App-specific external storage: the one tree Android lets us read
        // without SAF. EXTERNAL_STORAGE is normally /storage/emulated/0;
        // the literal fallback covers processes where the env is missing.
        let base =
            std::env::var("EXTERNAL_STORAGE").unwrap_or_else(|_| "/storage/emulated/0".into());
        for suffix in [
            format!("Android/data/{ANDROID_PKG}/files"),
            format!("Android/media/{ANDROID_PKG}/files"),
        ] {
            let p = Path::new(&base).join(suffix);
            if p.is_dir() {
                roots.push(p);
            }
        }
    }
    #[cfg(not(mobile))]
    {
        // Desktop roots only matter for the modal's fallback — the native
        // dialog handles ordinary desktop picking.
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .ok();
        if let Some(home) = home {
            let p = PathBuf::from(home);
            if p.is_dir() {
                roots.push(p);
            }
        }
    }
    roots
}

fn dir_entry(path: &Path) -> Option<FolderEntry> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "/".to_string());
    Some(FolderEntry {
        name,
        path: path.to_string_lossy().to_string(),
        is_dir: true,
    })
}

/// Roots the picker may start from. Mobile: the app's own storage only.
#[tauri::command]
pub fn list_storage_roots(app: tauri::AppHandle) -> Vec<FolderEntry> {
    storage_roots(&app)
        .iter()
        .filter_map(|p| dir_entry(p))
        .collect()
}

/// Entries of one directory — subfolders only, dotfiles hidden, sorted,
/// capped. On mobile the path must sit inside a storage root.
#[tauri::command]
pub fn list_directory(app: tauri::AppHandle, path: String) -> Result<Vec<FolderEntry>, String> {
    let target = PathBuf::from(&path);
    if !target.is_absolute() {
        return Err("folder path must be absolute".into());
    }
    if target
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("invalid folder path".into());
    }
    #[cfg(mobile)]
    {
        let resolved = target.canonicalize().map_err(|e| e.to_string())?;
        let inside = storage_roots(&app).iter().any(|root| {
            root.canonicalize()
                .map(|root| resolved.starts_with(&root))
                .unwrap_or(false)
        });
        if !inside {
            return Err("outside the app's storage".into());
        }
    }
    #[cfg(not(mobile))]
    let _ = &app;

    let mut out = Vec::new();
    let read = fs::read_dir(&target).map_err(|e| e.to_string())?;
    for entry in read {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        // Follow symlinks so a link to a folder behaves like a folder.
        let is_dir = entry
            .metadata()
            .map(|m| m.is_dir())
            .or_else(|_| fs::metadata(entry.path()).map(|m| m.is_dir()))
            .unwrap_or(false);
        if !is_dir {
            continue;
        }
        out.push(FolderEntry {
            name,
            path: entry.path().to_string_lossy().to_string(),
            is_dir: true,
        });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    // A pathological directory (mirrors, caches) must not flood the UI.
    out.truncate(400);
    Ok(out)
}

// ---------------------------------------------------------------------------
// Mobile save paths (no usable system save dialog under scoped storage)
// ---------------------------------------------------------------------------

/// Where mobile exports land. The SAF only hands out `content://` URIs that
/// `std::fs` cannot write, so exports go to the app's own Exports folder —
/// the success toast shows the full path.
#[tauri::command]
pub fn default_export_path(app: tauri::AppHandle, file_name: String) -> Result<String, String> {
    let name = file_name.replace('/', "_").replace('\\', "_");
    if name.is_empty() || name == "." || name == ".." {
        return Err("invalid export file name".into());
    }
    #[cfg(mobile)]
    let base = {
        let storage =
            std::env::var("EXTERNAL_STORAGE").unwrap_or_else(|_| "/storage/emulated/0".into());
        let external = Path::new(&storage)
            .join("Android/data")
            .join(ANDROID_PKG)
            .join("files")
            .join("Exports");
        if std::fs::create_dir_all(&external).is_ok() {
            external
        } else {
            app.path()
                .app_data_dir()
                .map_err(|err| err.to_string())?
                .join("Exports")
        }
    };
    #[cfg(not(mobile))]
    let base = app
        .path()
        .app_data_dir()
        .map_err(|err| err.to_string())?
        .join("Exports");
    std::fs::create_dir_all(&base).map_err(|err| err.to_string())?;
    Ok(base.join(name).to_string_lossy().into_owned())
}

/// Park webview-selected image bytes on real disk so the path-based
/// commands (codex image, publishing cover) can copy them: Android's
/// `content://` URIs cannot be read from Rust, but `<input type=file>`
/// bytes travel over IPC just fine.
#[tauri::command]
pub fn stage_image_bytes(app: tauri::AppHandle, data_base64: String) -> Result<String, String> {
    const MAX_IMAGE: usize = 8 * 1024 * 1024;
    let bytes =
        crate::commands::sync::decode_base64(data_base64.trim()).map_err(|err| err.to_string())?;
    if bytes.len() > MAX_IMAGE {
        return Err("images are capped at 8 MB".into());
    }
    let ext = sniff_image_ext(&bytes).ok_or("use a PNG, JPEG or WebP image")?;
    let dir = app.path().cache_dir().map_err(|err| err.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let path = dir.join(format!("stage-{}.{}", ulid::Ulid::new(), ext));
    std::fs::write(&path, &bytes).map_err(|err| err.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// One file from the webview's directory picker. camelCase on the wire:
/// nested struct fields do NOT get Tauri's top-level argument conversion.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedEntry {
    /// Path inside the picked folder, e.g. `MyNovel/manuscript/a.md`.
    pub relative_path: String,
    pub data_base64: String,
}

/// Where a picked folder landed, and whether it already is a novel.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedFolder {
    pub path: String,
    pub has_project: bool,
}

/// Copy a folder the user chose in the SYSTEM file manager into the
/// app's own storage. Android scoped storage hands the webview real
/// bytes (via `<input webkitdirectory>`), but Rust can never read the
/// original location — so the pick becomes a staged copy that every
/// path-based command (open, create, receive, sync) then treats as an
/// ordinary folder. This is the fix for "can't choose folder on
/// Android": the user browses their real file manager, we copy in.
#[tauri::command]
pub fn stage_folder(
    app: tauri::AppHandle,
    dir_name: String,
    entries: Vec<StagedEntry>,
) -> Result<StagedFolder, String> {
    const MAX_FILES: usize = 2_000;
    const MAX_TOTAL: u64 = 64 * 1024 * 1024; // manuscripts are text; 64 MB is generous
    if entries.is_empty() {
        return Err("the picked folder is empty".into());
    }
    if entries.len() > MAX_FILES {
        return Err(format!("folders are capped at {MAX_FILES} files"));
    }

    // A human-friendly, filesystem-safe leaf name for the staging dir.
    let safe: String = dir_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .filter(|c| *c != '_')
        .take(48)
        .collect();
    let safe = if safe.is_empty() { "import".to_string() } else { safe };

    let root = app
        .path()
        .app_data_dir()
        .map_err(|err| err.to_string())?
        .join("imports")
        .join(format!("{safe}-{}", ulid::Ulid::new()));
    std::fs::create_dir_all(&root).map_err(|err| err.to_string())?;

    let mut total: u64 = 0;
    for entry in &entries {
        // Reject traversal and absolute paths before touching disk.
        let rel = std::path::Path::new(&entry.relative_path);
        if rel.is_absolute()
            || rel
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("invalid file path in the picked folder".into());
        }
        let bytes = crate::commands::sync::decode_base64(entry.data_base64.trim())
            .map_err(|err| err.to_string())?;
        total = total.saturating_add(bytes.len() as u64);
        if total > MAX_TOTAL {
            return Err(format!("the folder is larger than {} MB", MAX_TOTAL / 1024 / 1024));
        }
        let dest = root.join(rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        std::fs::write(&dest, &bytes).map_err(|err| err.to_string())?;
    }

    Ok(StagedFolder {
        path: root.to_string_lossy().into_owned(),
        has_project: root.join("project.json").is_file(),
    })
}

/// Magic-byte sniff so a staged file always carries an extension the
/// image commands accept.
fn sniff_image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("jpg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("webp");
    }
    None
}

// ---------------------------------------------------------------------------
// Tests (pure helpers — no sockets, no Android)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_sniffing_covers_the_accepted_formats() {
        assert_eq!(sniff_image_ext(&[0x89, b'P', b'N', b'G', 0x00]), Some("png"));
        assert_eq!(sniff_image_ext(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpg"));
        let webp: &[u8] = b"RIFF\x00\x00\x00\x00WEBP";
        assert_eq!(sniff_image_ext(webp), Some("webp"));
        assert_eq!(sniff_image_ext(b"not an image"), None);
        assert_eq!(sniff_image_ext(b"RIFF"), None); // truncated header
    }
}
