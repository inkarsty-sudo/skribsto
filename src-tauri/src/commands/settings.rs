//! Project/app settings (JSON values). Secrets never live here — API keys go
//! to the Linux keyring in Phase 6.

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::AppResult;

#[tauri::command]
pub fn get_setting(root: String, key: String) -> AppResult<Option<String>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let value = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .ok();
    Ok(value)
}

#[tauri::command]
pub fn set_setting(root: String, key: String, value: String) -> AppResult<()> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![key, value],
    )?;
    Ok(())
}
