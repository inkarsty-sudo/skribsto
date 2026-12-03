//! Writing statistics (daily_stats → activity heatmap, goals, today's count).

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::AppResult;
use crate::models::DailyStat;

/// Daily writing aggregates for the last `days` days (default 90), oldest first.
#[tauri::command]
pub fn stats_project(root: String, days: Option<u32>) -> AppResult<Vec<DailyStat>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let days = days.unwrap_or(90).clamp(1, 3650);
    let start = (chrono::Local::now() - chrono::Duration::days(days as i64))
        .format("%Y-%m-%d")
        .to_string();

    let mut stmt = conn.prepare(
        "SELECT date, words_added, words_deleted, net_words, minutes_written
         FROM daily_stats WHERE date >= ?1 ORDER BY date",
    )?;
    let rows = stmt.query_map(params![start], |row| {
        Ok(DailyStat {
            date: row.get(0)?,
            words_added: row.get(1)?,
            words_deleted: row.get(2)?,
            net_words: row.get(3)?,
            minutes_written: row.get(4)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}
