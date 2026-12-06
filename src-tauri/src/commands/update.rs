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
    fn same_or_older_is_not_an_update() {
        assert!(!version_newer("0.7.1", "0.7.1"));
        assert!(!version_newer("0.7.0", "0.7.1"));
        assert!(!version_newer("0.6.9", "0.7.1"));
        // Pre-release labels don't outrank the same numeric version.
        assert!(!version_newer("0.7.1-beta.1", "0.7.1"));
    }
}
