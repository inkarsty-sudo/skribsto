//! Plugin ecosystem: manifests, the enable list, and source loading.
//!
//! A plugin is a folder under `<project>/plugins/<id>/` with a
//! `plugin.json` manifest and an entry script. Plugins are **local and
//! user-installed — full trust, like the app itself**; the JavaScript
//! API they receive exposes no secrets (no keyring, no raw IPC) and
//! this module never executes anything: it only lists, toggles, and
//! reads source for the frontend host to run.

use serde::{Deserialize, Serialize};

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};

/// Bumped when the JS API changes incompatibly; manifests declare the
/// API they were written against.
pub const PLUGIN_API_VERSION: u32 = 1;

const PLUGINS_DIR: &str = "plugins";
const ENABLED_FILE: &str = "plugins/enabled.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api: u32,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_entry")]
    pub entry: String,
    /// Computed from `plugins/enabled.json`, not the manifest.
    #[serde(default)]
    pub enabled: bool,
}

fn default_entry() -> String {
    "index.js".to_string()
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn read_enabled(root: &std::path::Path) -> Vec<String> {
    std::fs::read_to_string(root.join(ENABLED_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
}

fn write_enabled(root: &std::path::Path, ids: &[String]) -> AppResult<()> {
    let path = root.join(ENABLED_FILE);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, format!("{}\n", serde_json::to_string_pretty(ids)?))?;
    Ok(())
}

/// The plugin folder must exist before anything else runs there.
fn ensure_plugins_dir(root: &std::path::Path) -> AppResult<std::path::PathBuf> {
    let dir = root.join(PLUGINS_DIR);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Every valid manifest under `plugins/`, sorted by id. Folders with a
/// broken manifest are skipped — one bad plugin never breaks the list.
#[tauri::command]
pub fn list_plugins(root: String) -> AppResult<Vec<PluginManifest>> {
    let root_path = expand_tilde(&root);
    let dir = root_path.join(PLUGINS_DIR);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Ok(Vec::new());
    };
    let enabled = read_enabled(&root_path);
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path().join("plugin.json");
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(mut manifest) = serde_json::from_str::<PluginManifest>(&raw) else {
            continue;
        };
        if !valid_id(&manifest.id) || manifest.api != PLUGIN_API_VERSION {
            continue;
        }
        if manifest.entry.contains("..") || manifest.entry.contains('/') || manifest.entry.contains('\\') {
            continue;
        }
        manifest.enabled = enabled.contains(&manifest.id);
        out.push(manifest);
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

/// The entry script's source — read-only; the frontend host runs it.
#[tauri::command]
pub fn read_plugin_source(root: String, id: String) -> AppResult<String> {
    if !valid_id(&id) {
        return Err(AppError::validation("invalid plugin id"));
    }
    let root_path = expand_tilde(&root);
    let dir = root_path.join(PLUGINS_DIR).join(&id);
    let manifest_path = dir.join("plugin.json");
    let manifest: PluginManifest = serde_json::from_str(
        &std::fs::read_to_string(&manifest_path)
            .map_err(|_| AppError::not_found(format!("no plugin named {id}")))?,
    )?;
    if manifest.entry.contains("..") || manifest.entry.contains('/') || manifest.entry.contains('\\') {
        return Err(AppError::validation("the manifest entry path is invalid"));
    }
    std::fs::read_to_string(dir.join(&manifest.entry))
        .map_err(|_| AppError::not_found(format!("plugin {id} has no {}", manifest.entry)))
}

#[tauri::command]
pub fn set_plugin_enabled(root: String, id: String, enabled: bool) -> AppResult<Vec<PluginManifest>> {
    if !valid_id(&id) {
        return Err(AppError::validation("invalid plugin id"));
    }
    let root_path = expand_tilde(&root);
    // Toggling requires the plugin to actually be installed.
    if !root_path.join(PLUGINS_DIR).join(&id).join("plugin.json").exists() {
        return Err(AppError::not_found(format!("no plugin named {id}")));
    }
    let mut ids = read_enabled(&root_path);
    if enabled && !ids.contains(&id) {
        ids.push(id);
    } else if !enabled {
        ids.retain(|existing| existing != &id);
    }
    write_enabled(&root_path, &ids)?;
    list_plugins(root)
}

/// Write the bundled example plugin (never overwrites an existing
/// folder) and enable it — the fastest way to see the ecosystem work.
#[tauri::command]
pub fn install_example_plugin(root: String) -> AppResult<Vec<PluginManifest>> {
    let root_path = expand_tilde(&root);
    // Needs a real project folder (project.json) so plugins live with
    // the book they extend.
    open_project_conn(&root_path)?;
    let dir = ensure_plugins_dir(&root_path)?.join("hello-skribsto");
    if dir.exists() {
        // Already installed: just make sure it is enabled.
        let mut ids = read_enabled(&root_path);
        if !ids.iter().any(|existing| existing == "hello-skribsto") {
            ids.push("hello-skribsto".to_string());
            write_enabled(&root_path, &ids)?;
        }
        return list_plugins(root);
    }
    std::fs::create_dir_all(&dir)?;
    std::fs::write(
        dir.join("plugin.json"),
        r#"{
  "id": "hello-skribsto",
  "name": "Hello Skribsto",
  "version": "1.0.0",
  "api": 1,
  "description": "The bundled example: a palette command and an export footer.",
  "entry": "index.js"
}
"#,
    )?;
    std::fs::write(
        dir.join("index.js"),
        r#"// Hello Skribsto — the example plugin.
// `api` is frozen: commands, an export hook, toasts, and scoped storage.

api.commands.register({
  id: "hello",
  label: "Hello from a plugin",
  run: () => {
    api.toast("success", "Hello from " + api.id + "!");
  },
});

api.hooks.register("export", ({ format, fileName, content }) => {
  if (format === "epub") return; // text exports only, v1
  return content + "\n\n— processed by Hello Skribsto (" + fileName + ") —";
});

api.log("hello-skribsto loaded");
"#,
    )?;
    let mut ids = read_enabled(&root_path);
    if !ids.iter().any(|existing| existing == "hello-skribsto") {
        ids.push("hello-skribsto".to_string());
        write_enabled(&root_path, &ids)?;
    }
    list_plugins(root)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_novel() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("skribsto-plugins-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            "{\n  \"title\": \"T\",\n  \"author\": \"A\",\n  \"createdAt\": \"2026-01-01T00:00:00.000Z\",\n  \"updatedAt\": \"2026-01-01T00:00:00.000Z\"\n}\n",
        )
        .unwrap();
        dir
    }

    #[test]
    fn install_toggle_and_read_roundtrip() {
        let dir = temp_novel();
        let root = dir.to_string_lossy().to_string();

        // Empty before install; broken folders are skipped, not fatal.
        assert!(list_plugins(root.clone()).unwrap().is_empty());
        std::fs::create_dir_all(dir.join("plugins").join("broken")).unwrap();
        std::fs::write(dir.join("plugins").join("broken").join("plugin.json"), "{nope").unwrap();
        assert!(list_plugins(root.clone()).unwrap().is_empty());

        // Install: present, enabled, source readable.
        let installed = install_example_plugin(root.clone()).expect("install");
        assert_eq!(installed.len(), 1);
        assert_eq!(installed[0].id, "hello-skribsto");
        assert!(installed[0].enabled);
        let source = read_plugin_source(root.clone(), "hello-skribsto".into()).expect("source");
        assert!(source.contains("api.commands.register"));

        // Disable → list reflects it; enable → back.
        let off = set_plugin_enabled(root.clone(), "hello-skribsto".into(), false).expect("off");
        assert!(!off[0].enabled);
        let on = set_plugin_enabled(root.clone(), "hello-skribsto".into(), true).expect("on");
        assert!(on[0].enabled);

        // Reinstall is idempotent (no overwrite, still enabled).
        let again = install_example_plugin(root.clone()).expect("reinstall");
        assert_eq!(again.len(), 1);

        // Unknown ids and missing sources error cleanly.
        assert!(set_plugin_enabled(root.clone(), "ghost".into(), true).is_err());
        assert!(read_plugin_source(root.clone(), "ghost".into()).is_err());

        std::fs::remove_dir_all(&dir).ok();
    }
}
