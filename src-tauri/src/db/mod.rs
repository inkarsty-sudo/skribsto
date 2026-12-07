//! SQLite layer: XDG path resolution, connection setup, versioned migrations.
//!
//! Two kinds of databases exist in Skribsto:
//! 1. **App database** — `<data_dir>/app.db`: recent projects, global settings.
//! 2. **Project databases** — `<project>/.codex/index.db`: documents metadata,
//!    FTS5 search index, Story Bible mirror, snapshots, stats, AI chats.
//!    The `.md` files remain the source of truth; a project DB can always be
//!    rebuilt by deleting it and re-indexing (Phase 2 command).
//!
//! Both use the same migration set, so `open_db` is safe on any path.

pub mod queries;

use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::models::XdgPaths;

/// A single schema migration. `sql` must be idempotent-safe *per version*:
/// it only ever runs once, when `user_version` is below `version`.
pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

/// Ordered migration list. Append new migrations; never edit shipped ones.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "core_schema",
        sql: include_str!("migrations/001_core_schema.sql"),
    },
    Migration {
        version: 2,
        name: "recent_projects",
        sql: include_str!("migrations/002_recent_projects.sql"),
    },
    Migration {
        version: 3,
        name: "ai",
        sql: include_str!("migrations/003_ai.sql"),
    },
    Migration {
        version: 4,
        name: "ai_conversations",
        sql: include_str!("migrations/004_ai_conversations.sql"),
    },
    Migration {
        version: 5,
        name: "codex_types",
        sql: include_str!("migrations/005_codex_types.sql"),
    },
    Migration {
        version: 6,
        name: "knowledge",
        sql: include_str!("migrations/006_knowledge.sql"),
    },
    Migration {
        version: 7,
        name: "living_bible",
        sql: include_str!("migrations/007_living_bible.sql"),
    },
    Migration {
        version: 8,
        name: "spellcheck",
        sql: include_str!("migrations/008_spellcheck.sql"),
    },
    Migration {
        version: 9,
        name: "branches",
        sql: include_str!("migrations/009_branches.sql"),
    },
    Migration {
        version: 10,
        name: "plot",
        sql: include_str!("migrations/010_plot.sql"),
    },
    Migration {
        version: 11,
        name: "bookmarks",
        sql: include_str!("migrations/011_bookmarks.sql"),
    },
];

/// Resolve XDG Base Directory paths per the freedesktop spec, with a
/// `~/.config|share|cache /skribsto` fallback if the env vars are unset.
pub fn xdg_paths() -> AppResult<XdgPaths> {
    let home = dirs::home_dir()
        .ok_or_else(|| AppError::config("could not resolve the user's home directory"))?;

    let from_env = |var: &str| -> Option<PathBuf> {
        // The XDG spec requires these variables to hold absolute paths. A
        // relative or empty value (misconfigured shell, stray export) must
        // not redirect the app's config/data/cache into the working
        // directory — fall back to the user's home instead.
        std::env::var_os(var)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
    };

    Ok(XdgPaths {
        config_dir: from_env("XDG_CONFIG_HOME")
            .unwrap_or_else(|| home.join(".config"))
            .join("skribsto"),
        data_dir: from_env("XDG_DATA_HOME")
            .unwrap_or_else(|| home.join(".local/share"))
            .join("skribsto"),
        cache_dir: from_env("XDG_CACHE_HOME")
            .unwrap_or_else(|| home.join(".cache"))
            .join("skribsto"),
    })
}

/// Create the XDG directories if missing.
pub fn init_dirs(paths: &XdgPaths) -> AppResult<()> {
    std::fs::create_dir_all(&paths.config_dir)?;
    std::fs::create_dir_all(&paths.data_dir)?;
    std::fs::create_dir_all(&paths.cache_dir)?;
    Ok(())
}

/// Open (creating parent dirs as needed) and migrate a Skribsto SQLite
/// database at `path`. Sets performance-sane pragmas:
/// - WAL: readers never block the writer (indexing while typing).
/// - foreign_keys: referential integrity for codex_links / snapshots / chats.
/// - synchronous=NORMAL: safe under WAL, much faster than FULL.
pub fn open_db(path: &Path) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut conn = Connection::open(path)?;
    // `journal_mode` is special even in setter form: it ALWAYS returns a
    // row (the resulting mode). With rusqlite's `extra_check` feature on
    // (pulled in by `bundled-full`), row-returning statements are errors
    // in BOTH `execute_batch` — which `pragma_update` is implemented
    // through! — and `Statement::execute` (its `check_update`). The only
    // path that tolerates the row is a query API, so use
    // `pragma_update_and_check`, which runs through `query_row`.
    conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| {
        row.get::<_, String>(0)
    })?;
    // The setter pragmas below return no rows and stay batched.
    conn.execute_batch(
        "PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;",
    )?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

/// Apply every migration newer than the database's `PRAGMA user_version`.
/// Each migration runs inside its own transaction and records itself in
/// `schema_migrations` for observability.
pub fn run_migrations(conn: &mut Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
             version    INTEGER PRIMARY KEY,
             name       TEXT NOT NULL,
             applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         );",
    )?;

    let current: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    for migration in MIGRATIONS.iter().filter(|m| m.version > current) {
        let tx = conn.transaction()?;
        // N.B. `extra_check` is on (bundled-full): a migration containing a
        // row-returning statement (SELECT, getter PRAGMA) fails here.
        // Migrations must stay pure DDL/DML.
        tx.execute_batch(migration.sql)?;
        tx.execute(
            "INSERT OR REPLACE INTO schema_migrations (version, name) VALUES (?1, ?2)",
            rusqlite::params![migration.version, migration.name],
        )?;
        tx.pragma_update(None, "user_version", migration.version)?;
        tx.commit()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_apply_and_are_idempotent() {
        let dir = std::env::temp_dir().join(format!("skribsto-test-{}", ulid_suffix()));
        let db_path = dir.join("index.db");
        let conn = open_db(&db_path).expect("open");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.last().unwrap().version);

        // Opening again must be a no-op (no duplicate-table errors).
        let conn2 = open_db(&db_path).expect("re-open");
        let count: i64 = conn2
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='documents'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);

        // FTS5 must actually be compiled in (bundled-full guarantees it).
        conn2
            .execute_batch(
                "INSERT INTO documents_fts (doc_id, title, synopsis, content)
                 VALUES ('d1', 'test', 'syn', 'the quick brown fox');
                 INSERT INTO documents (id, doc_type, title, file_path)
                 VALUES ('d1', 'scene', 'test', 'manuscript/d1.md');",
            )
            .expect("fts insert");
        let hits: i64 = conn2
            .query_row(
                "SELECT COUNT(*) FROM documents_fts WHERE documents_fts MATCH 'fox'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(hits, 1);

        std::fs::remove_dir_all(&dir).ok();
    }

    fn ulid_suffix() -> String {
        format!(
            "{}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
            std::process::id()
        )
    }
}
