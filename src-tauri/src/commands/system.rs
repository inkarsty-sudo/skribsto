//! System-level commands: app metadata and the storage self-test.
//!
//! These prove the full stack (frontend → IPC → Rust → SQLite/FTS5) works on
//! the user's machine; the Phase 1 UI calls them from the launcher screen.

use tauri::State;

use crate::db;
use crate::error::AppResult;
use crate::models::{AppInfo, DbStatus, PlatformInfo, XdgPaths};
use crate::AppState;

/// App metadata + resolved XDG directories + platform info.
#[tauri::command]
pub fn app_info(state: State<AppState>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        app_name: "Skribsto".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        xdg: XdgPaths {
            config_dir: state.config_dir.display().to_string(),
            data_dir: state.data_dir.display().to_string(),
            cache_dir: state.cache_dir.display().to_string(),
        },
        platform: PlatformInfo {
            os: std::env::consts::OS.to_string(),
            os_family: std::env::consts::FAMILY.to_string(),
            arch: std::env::consts::ARCH.to_string(),
        },
    })
}

/// Create (or open + migrate) the global app database and report its schema.
///
/// Used by the Phase 1 "storage self-test": verifies SQLite, FTS5, and the
/// migration runner all work on this machine.
#[tauri::command]
pub fn db_self_test(state: State<AppState>) -> AppResult<DbStatus> {
    let path = state.data_dir.join("app.db");
    let conn = db::open_db(&path)?;
    db::queries::db_status(&conn, &path)
}
