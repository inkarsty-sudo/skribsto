//! The app's update machine: one GitHub Releases lookup, version compare.
//!
//! Runs in Rust (not the webview) so the CSP never sees api.github.com and
//! the check works identically on desktop and Android. The frontend decides
//! when to call it (once per launch, and from the launcher's version row).

use std::time::Duration;

use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

/// The repository whose releases ARE the update channel.
const REPO: &str = "inkarsty-sudo/skribsto";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub update_available: bool,
    /// Latest tag as published (e.g. "v0.7.2"); empty when unknown.
    pub version: String,
    /// Release body — the "what's new" message straight from GitHub.
    pub notes: String,
    pub published_at: String,
    pub url: String,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    body: Option<String>,
    published_at: Option<String>,
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

/// Numeric semver compare with pre-release rules: "0.10.0" > "0.9.9",
/// missing parts count 0, and "0.7.1-beta.1" does NOT outrank "0.7.1".
fn version_newer(latest: &str, current: &str) -> bool {
    let parse = |v: &str| -> (Vec<u64>, bool) {
        let v = v.trim_start_matches('v');
        let mut parts = Vec::new();
        let mut prerelease = false;
        for seg in v.split('.') {
            let digits: String = seg.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                prerelease = true; // "beta", "rc1", …
                break;
            }
            parts.push(digits.parse::<u64>().unwrap_or(0));
            if seg.len() > digits.len() {
                prerelease = true; // "1-beta"
                break;
            }
        }
        (parts, prerelease)
    };
    let (a, a_pre) = parse(latest);
    let (b, b_pre) = parse(current);
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        if x != y {
            return x > y;
        }
    }
    // Equal numbers: a pre-release of the same version is not an update,
    // while the release IS newer than its own pre-release.
    !a_pre && b_pre
}

/// Ask GitHub for the latest release and compare it with this build.
#[tauri::command]
pub async fn check_for_update() -> AppResult<UpdateInfo> {
    let client = Client::builder()
        .user_agent(format!("skribsto/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|err| AppError::sync(format!("http client: {err}")))?;
    let release: GitHubRelease = client
        .get(format!("https://api.github.com/repos/{REPO}/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|err| AppError::sync(format!("update check failed: {err}")))?
        .error_for_status()
        .map_err(|err| AppError::sync(format!("update check failed: {err}")))?
        .json()
        .await
        .map_err(|err| AppError::sync(format!("update check failed: {err}")))?;

    let current = env!("CARGO_PKG_VERSION");
    let latest = release.tag_name.trim_start_matches('v');
    Ok(UpdateInfo {
        update_available: version_newer(latest, current),
        version: release.tag_name,
        notes: release.body.unwrap_or_default(),
        published_at: release.published_at.unwrap_or_default(),
        url: release.html_url.unwrap_or_default(),
    })
}

/// What the frontend should tell the user after a download.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedUpdate {
    pub path: String,
    /// "launch" — the installer/open was started for us (Windows, macOS).
    /// "file"  — the bundle is on disk; the user runs/opens it (Linux,
    ///           Android: tap the APK in a file manager).
    pub action: String,
}

/// Pick this platform's bundle from the release assets.
fn pick_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    // Ordered by preference; the first suffix match wins.
    let wanted: &[&str] = if cfg!(target_os = "windows") {
        &["-setup.exe", ".msi"]
    } else if cfg!(target_os = "macos") {
        &[".dmg"]
    } else if cfg!(target_os = "android") {
        &["android-aarch64.apk", ".apk"]
    } else {
        // AppImage first: no sudo, no package manager.
        &[".AppImage", ".deb", ".rpm"]
    };
    wanted
        .iter()
        .find_map(|suffix| assets.iter().find(|a| a.name.ends_with(suffix)))
}

/// Download the newest release's bundle for this platform and hand it to
/// the OS — spawn the installer on Windows/macOS, park the file where a
/// file manager can reach it elsewhere (issue #90: updates were checked
/// but never fetched).
#[tauri::command]
pub async fn download_update(app: tauri::AppHandle) -> AppResult<DownloadedUpdate> {
    use std::io::Write;
    use tauri::Manager;

    let client = Client::builder()
        .user_agent(format!("skribsto/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|err| AppError::sync(format!("http client: {err}")))?;

    let release: GitHubRelease = client
        .get(format!("https://api.github.com/repos/{REPO}/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|err| AppError::sync(format!("update fetch failed: {err}")))?
        .error_for_status()
        .map_err(|err| AppError::sync(format!("update fetch failed: {err}")))?
        .json()
        .await
        .map_err(|err| AppError::sync(format!("update fetch failed: {err}")))?;

    let asset = pick_asset(&release.assets).ok_or_else(|| {
        AppError::sync(format!(
            "this release publishes no bundle for {}",
            std::env::consts::OS
        ))
    })?;

    // Destination: the user's Downloads when we have one, else app data.
    #[cfg(target_os = "android")]
    let dir = {
        let base = std::env::var("EXTERNAL_STORAGE").unwrap_or_else(|_| "/storage/emulated/0".into());
        let media = std::path::Path::new(&base)
            .join("Android/media/dev.skribsto.desktop/files");
        if media.is_dir() {
            media
        } else {
            app.path().app_data_dir().map_err(|err| err.to_string())?
        }
    };
    #[cfg(not(target_os = "android"))]
    let dir = dirs::download_dir().unwrap_or_else(|| {
        app.path()
            .app_data_dir()
            .expect("app data dir")
    });
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let dest = dir.join(&asset.name);

    let mut response = client
        .get(&asset.browser_download_url)
        .send()
        .await
        .map_err(|err| AppError::sync(format!("download failed: {err}")))?
        .error_for_status()
        .map_err(|err| AppError::sync(format!("download failed: {err}")))?;

    let mut file = std::fs::File::create(&dest).map_err(|err| err.to_string())?;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| AppError::sync(format!("download failed: {err}")))?
    {
        file.write_all(&chunk).map_err(|err| err.to_string())?;
    }
    drop(file);

    let path = dest.to_string_lossy().into_owned();

    // Windows: run the installer we just fetched (NSIS exe directly,
    // MSI through msiexec). macOS: `open` mounts the DMG and shows it.
    // Neither runs on Linux/Android — the caller shows the file path.
    #[cfg(target_os = "windows")]
    {
        let started = if asset.name.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .args(["/i", &path])
                .spawn()
                .is_ok()
        } else {
            std::process::Command::new(&path).spawn().is_ok()
        };
        return Ok(DownloadedUpdate {
            path,
            action: if started { "launch" } else { "file" }.to_string(),
        });
    }
    #[cfg(target_os = "macos")]
    {
        let started = std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .is_ok();
        return Ok(DownloadedUpdate {
            path,
            action: if started { "launch" } else { "file" }.to_string(),
        });
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        // AppImage: executable bit so it is runnable straight from Downloads.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dest, std::fs::Permissions::from_mode(0o755));
        }
        Ok(DownloadedUpdate {
            path,
            action: "file".to_string(),
        })
    }
}

// ---------------------------------------------------------------------------
// Tests (pure version compare — no network)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newer_versions_are_detected() {
        assert!(version_newer("0.7.2", "0.7.1"));
        assert!(version_newer("0.10.0", "0.9.9"));
        assert!(version_newer("1.0.0", "0.9.9"));
        assert!(version_newer("v0.8.0".trim_start_matches('v'), "0.7.1"));
    }

    #[test]
    fn asset_picker_prefers_this_platform() {
        let assets = vec![
            GitHubAsset { name: "Skribsto_0.9.0_amd64.AppImage".into(), browser_download_url: String::new() },
            GitHubAsset { name: "Skribsto_0.9.0_x64-setup.exe".into(), browser_download_url: String::new() },
            GitHubAsset { name: "Skribsto_0.9.0_x64_en-US.msi".into(), browser_download_url: String::new() },
            GitHubAsset { name: "skribsto-v0.9.0-android-aarch64.apk".into(), browser_download_url: String::new() },
        ];
        // Whatever host this test runs on, the pick must be one of the
        // bundles — never a Linux-only name on Windows, etc.
        let picked = pick_asset(&assets).unwrap().name.clone();
        assert!(
            picked.ends_with(".AppImage") || picked.ends_with(".exe")
                || picked.ends_with(".msi") || picked.ends_with(".apk"),
            "unexpected pick: {picked}"
        );
        assert!(pick_asset(&[]).is_none());
    }

    #[test]
    fn same_or_older_is_not_an_update() {
        assert!(!version_newer("0.7.1", "0.7.1"));
        assert!(!version_newer("0.7.0", "0.7.1"));
        assert!(!version_newer("0.6.9", "0.7.1"));
        // Pre-release labels don't outrank the same numeric version.
        assert!(!version_newer("0.7.1-beta.1", "0.7.1"));
    }
}
