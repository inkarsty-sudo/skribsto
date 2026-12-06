//! Plugin ecosystem: manifests, the enable list, and source loading.
//!
//! A plugin is a folder under `<project>/plugins/<id>/` with a
//! `plugin.json` manifest and an entry script. Plugins are **local and
//! user-installed — full trust, like the app itself**; the JavaScript
//! API they receive exposes no secrets (no keyring, no raw IPC) and
//! this module never executes anything: it only lists, toggles, and
//! reads source for the frontend host to run.

use std::io::{Cursor, Read};
use std::time::Duration;

use reqwest::Client;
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

// ---------------------------------------------------------------------------
// Install from a GitHub URL (item 23)
// ---------------------------------------------------------------------------

/// Accepts `https://github.com/<owner>/<repo>[.git][/tree/<branch>[/…]]`.
/// Public repositories only; returns (owner, repo, optional branch).
fn parse_github_url(raw: &str) -> AppResult<(String, String, Option<String>)> {
    let raw = raw.trim();
    let rest = raw
        .strip_prefix("https://")
        .or_else(|| raw.strip_prefix("http://"))
        .ok_or_else(|| {
            AppError::validation("the URL must start with https://github.com/")
        })?;
    let (host, path) = rest
        .split_once('/')
        .ok_or_else(|| AppError::validation("the URL has no repository path"))?;
    if host != "github.com" && host != "www.github.com" {
        return Err(AppError::validation(
            "only github.com repositories are supported",
        ));
    }
    let mut segments = path.split('/').filter(|part| !part.is_empty());
    let owner = segments
        .next()
        .ok_or_else(|| AppError::validation("the URL has no owner"))?;
    let repo = segments
        .next()
        .ok_or_else(|| AppError::validation("the URL has no repository"))?;
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    for (label, value) in [("owner", owner), ("repository", repo)] {
        if value.is_empty()
            || value.len() > 100
            || value.contains("..")
            || !value.chars().all(|c| {
                c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.'
            })
        {
            return Err(AppError::validation(format!(
                "the {label} in that URL is not a valid GitHub name"
            )));
        }
    }
    let branch = match segments.next() {
        Some("tree") => segments.next().map(str::to_string),
        _ => None,
    };
    if let Some(branch) = &branch {
        if branch.is_empty()
            || branch.len() > 200
            || !branch.chars().all(|c| {
                c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == '/'
            })
        {
            return Err(AppError::validation("that branch name is not valid"));
        }
    }
    Ok((owner.to_string(), repo.to_string(), branch))
}

/// Download the repository zipball through the GitHub API (which
/// redirects to codeload). Public repos only — no tokens, ever.
async fn download_zipball(owner: &str, repo: &str, branch: Option<&str>) -> AppResult<Vec<u8>> {
    let url = match branch {
        Some(branch) => format!("https://api.github.com/repos/{owner}/{repo}/zipball/{branch}"),
        None => format!("https://api.github.com/repos/{owner}/{repo}/zipball"),
    };
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .user_agent("skribsto/plugin-install")
        .build()
        .map_err(|err| AppError::sync(format!("http client: {err}")))?;
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|err| AppError::validation(format!("download failed: {err}")))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(AppError::validation(format!(
            "GitHub returned HTTP {} — check the URL (public repositories only)",
            status.as_u16()
        )));
    }
    if let Some(len) = resp.content_length() {
        if len > 8 * 1024 * 1024 {
            return Err(AppError::validation(
                "that repository archive is too large (8 MB cap)",
            ));
        }
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|err| AppError::validation(format!("download failed: {err}")))?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err(AppError::validation(
            "that repository archive is too large (8 MB cap)",
        ));
    }
    Ok(bytes.to_vec())
}

/// Unpack the zipball: strip the GitHub root folder (`owner-repo-sha/`),
/// reject traversal (zip-slip), require `plugin.json` at the repo root.
fn extract_plugin(archive: &[u8]) -> AppResult<Vec<(String, Vec<u8>)>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(archive))
        .map_err(|err| AppError::validation(format!("not a zip archive: {err}")))?;
    let mut out: Vec<(String, Vec<u8>)> = Vec::new();
    let mut manifest_seen = false;
    let mut total = 0usize;
    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|err| AppError::validation(format!("archive entry: {err}")))?;
        // enclosed_name() refuses `..`, absolute paths and drive letters.
        let Some(path) = entry.enclosed_name() else {
            return Err(AppError::validation("the archive contains an unsafe path"));
        };
        let mut parts: Vec<String> = path
            .components()
            .map(|comp| comp.as_os_str().to_string_lossy().to_string())
            .collect();
        if parts.is_empty() {
            continue;
        }
        parts.remove(0); // zipball prefix folder
        if parts.is_empty() || entry.is_dir() {
            continue;
        }
        if parts.len() > 16 {
            return Err(AppError::validation("the archive nests files too deeply"));
        }
        let rel = parts.join("/");
        if rel.len() > 512 {
            return Err(AppError::validation("an archive path is too long"));
        }
        let size = entry.size() as usize;
        if size > 2 * 1024 * 1024 {
            return Err(AppError::validation(format!(
                "{rel} is larger than 2 MB — plugins are scripts"
            )));
        }
        let mut buffer = Vec::with_capacity(size);
        entry
            .read_to_end(&mut buffer)
            .map_err(|err| AppError::validation(format!("reading {rel}: {err}")))?;
        total += buffer.len();
        if total > 8 * 1024 * 1024 {
            return Err(AppError::validation(
                "the unpacked plugin is too large (8 MB cap)",
            ));
        }
        if rel == "plugin.json" {
            manifest_seen = true;
        }
        out.push((rel, buffer));
    }
    if !manifest_seen {
        return Err(AppError::validation(
            "no plugin.json at the repository root — is this a Skribsto plugin?",
        ));
    }
    Ok(out)
}

/// Download, unpack, install into `<book>/plugins/<id>/`, and enable.
/// Re-installing the same id replaces the folder (the update flow).
#[tauri::command]
pub async fn install_plugin_from_url(root: String, url: String) -> AppResult<Vec<PluginManifest>> {
    let root_path = expand_tilde(&root);
    open_project_conn(&root_path)?; // must be a real project folder

    let (owner, repo, branch) = parse_github_url(&url)?;
    let archive = download_zipball(&owner, &repo, branch.as_deref()).await?;
    let files = extract_plugin(&archive)?;

    let manifest_raw = files
        .iter()
        .find(|(rel, _)| rel == "plugin.json")
        .map(|(_, bytes)| bytes.as_slice())
        .expect("extract_plugin requires plugin.json");
    let manifest: PluginManifest = serde_json::from_slice(manifest_raw)
        .map_err(|err| AppError::validation(format!("plugin.json is invalid: {err}")))?;
    if !valid_id(&manifest.id) {
        return Err(AppError::validation(
            "plugin.json \"id\" must be lowercase letters, digits and dashes (max 64)",
        ));
    }

    let dir = ensure_plugins_dir(&root_path)?.join(&manifest.id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir)
            .map_err(|err| AppError::sync(format!("replacing the installed plugin: {err}")))?;
    }
    std::fs::create_dir_all(&dir)?;
    for (rel, bytes) in &files {
        let target = dir.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(target, bytes)?;
    }

    let mut ids = read_enabled(&root_path);
    if !ids.iter().any(|existing| existing == &manifest.id) {
        ids.push(manifest.id.clone());
        write_enabled(&root_path, &ids)?;
    }
    list_plugins(root)
}

#[cfg(test)]
mod url_install_tests {
    use super::*;

    #[test]
    fn parses_common_github_urls() {
        let (owner, repo, branch) =
            parse_github_url("https://github.com/acme/cool-plugin").unwrap();
        assert_eq!((owner.as_str(), repo.as_str(), branch.as_deref()), ("acme", "cool-plugin", None));

        let (_, repo, branch) =
            parse_github_url("https://github.com/acme/cool-plugin.git").unwrap();
        assert_eq!(repo, "cool-plugin");
        assert_eq!(branch, None);

        let (_, _, branch) =
            parse_github_url("https://github.com/acme/cool-plugin/tree/dev").unwrap();
        assert_eq!(branch.as_deref(), Some("dev"));

        let (_, _, _) =
            parse_github_url("https://www.github.com/acme/cool-plugin/tree/v1.2/x/y").unwrap();
    }

    #[test]
    fn rejects_foreign_hosts_and_bad_names() {
        assert!(parse_github_url("https://gitlab.com/acme/cool").is_err());
        assert!(parse_github_url("https://github.com.evil.example/acme/cool").is_err());
        assert!(parse_github_url("https://github.com/acme").is_err());
        assert!(parse_github_url("https://github.com/acme/../secret").is_err());
        assert!(parse_github_url("https://github.com/ac%2fme/cool").is_err());
        assert!(parse_github_url("not a url").is_err());
        assert!(parse_github_url("").is_err());
    }

    fn write_entry(
        archive: &mut zip::ZipWriter<Cursor<Vec<u8>>>,
        name: &str,
        data: &[u8],
    ) {
        use std::io::Write;
        let options: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default();
        archive.start_file(name, options).unwrap();
        archive.write_all(data).unwrap();
    }

    #[test]
    fn extracts_zipball_and_strips_prefix() {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        write_entry(&mut writer, "acme-cool-abc123/", b"");
        write_entry(
            &mut writer,
            "acme-cool-abc123/plugin.json",
            br#"{"id":"cool","name":"Cool","version":"1.0.0","api":1}"#,
        );
        write_entry(&mut writer, "acme-cool-abc123/index.js", b"api.log('hi');");
        let bytes = writer.finish().unwrap().into_inner();

        let files = extract_plugin(&bytes).unwrap();
        let rels: Vec<&str> = files.iter().map(|(rel, _)| rel.as_str()).collect();
        assert!(rels.contains(&"plugin.json"));
        assert!(rels.contains(&"index.js"));
        assert!(!rels.iter().any(|rel| rel.starts_with("acme-cool")), "prefix must be stripped");
    }

    #[test]
    fn refuses_zip_slip_and_missing_manifest() {
        // Zip-slip: a traversal entry must be rejected outright.
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        write_entry(&mut writer, "root/plugin.json", br#"{"id":"x","name":"X","version":"1","api":1}"#);
        write_entry(&mut writer, "root/../../evil.sh", b"boom");
        let evil = writer.finish().unwrap().into_inner();
        assert!(extract_plugin(&evil).is_err());

        // No plugin.json at the root: not a plugin.
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        write_entry(&mut writer, "root/README.md", b"# hi");
        let plain = writer.finish().unwrap().into_inner();
        assert!(extract_plugin(&plain).is_err());
    }
}
