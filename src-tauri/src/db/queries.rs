//! Read-only queries over the schema (status/introspection for Phase 1;
//! CRUD queries for documents/codex/snapshots/stats land in Phase 2+).

use std::path::Path;

use rusqlite::Connection;

use crate::error::AppResult;
use crate::models::{DbStatus, MigrationInfo, TableInfo};

/// `SELECT sqlite_version()` — e.g. "3.46.1".
pub fn sqlite_version(conn: &Connection) -> AppResult<String> {
    Ok(conn.query_row("SELECT sqlite_version()", [], |row| row.get(0))?)
}

/// The currently applied schema version (`PRAGMA user_version`).
pub fn user_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

/// Migrations recorded in `schema_migrations`, oldest first.
pub fn applied_migrations(conn: &Connection) -> AppResult<Vec<MigrationInfo>> {
    let mut stmt = conn.prepare(
        "SELECT version, name, applied_at FROM schema_migrations ORDER BY version",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(MigrationInfo {
            version: row.get(0)?,
            name: row.get(1)?,
            applied_at: row.get(2)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Count rows in a (quoted, already-validated) table name.
fn row_count(conn: &Connection, table: &str) -> Option<u64> {
    let sql = format!("SELECT COUNT(*) FROM \"{table}\"");
    conn.query_row(&sql, [], |row| row.get::<_, u64>(0))
        .ok()
}

/// Full introspection used by the storage self-test command.
pub fn db_status(conn: &Connection, path: &Path) -> AppResult<DbStatus> {
    let mut stmt = conn.prepare(
        "SELECT name, type FROM sqlite_master
         WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
         ORDER BY name",
    )?;
    let names = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;

    let mut tables = Vec::new();
    for entry in names {
        let (name, kind) = entry?;
        tables.push(TableInfo {
            row_count: row_count(conn, &name),
            name,
            kind,
        });
    }

    Ok(DbStatus {
        path: path.display().to_string(),
        sqlite_version: sqlite_version(conn)?,
        user_version: user_version(conn)?,
        migrations: applied_migrations(conn)?,
        tables,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn db_status_reports_all_core_tables() {
        let dir = std::env::temp_dir().join(format!("skribsto-status-{}", std::process::id()));
        let path = dir.join("index.db");
        let conn = db::open_db(&path).unwrap();
        let status = db_status(&conn, &path).unwrap();

        let table_names: Vec<&str> = status.tables.iter().map(|t| t.name.as_str()).collect();
        for expected in [
            "documents",
            "documents_fts",
            "codex_entries",
            "codex_links",
            "snapshots",
            "daily_stats",
            "ignored_diagnostics",
            "ai_chats",
            "ai_messages",
            "settings",
            "schema_migrations",
        ] {
            assert!(
                table_names.contains(&expected),
                "missing table {expected} in {table_names:?}"
            );
        }
        assert_eq!(
            status.user_version,
            crate::db::MIGRATIONS.last().unwrap().version
        );
        assert!(!status.sqlite_version.is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }
}
