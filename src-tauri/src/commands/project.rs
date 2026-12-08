//! Project lifecycle: create, open, shelf (recent projects), re-index.
//!
//! Rule of the house: the `.md` files are the source of truth. Opening a
//! project rebuilds `.codex/index.db` from disk, so external edits (git,
//! Syncthing, a text editor) are always picked up.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use tauri::State;

use crate::db;
use crate::error::{AppError, AppResult};
use crate::fs::markdown;
use crate::models::{HealthReport, ProjectMeta, ProjectSummary, RecentProject, ReindexReport};
use crate::AppState;

const STATUSES: [&str; 5] = ["idea", "outline", "draft", "revised", "final"];

pub fn project_db_path(root: &Path) -> PathBuf {
    root.join(".codex").join("index.db")
}

/// Expand a leading `~` so users can paste home-relative paths anywhere.
pub fn expand_tilde(raw: &str) -> PathBuf {
    if raw == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(raw)
}

pub fn read_meta(root: &Path) -> AppResult<ProjectMeta> {
    let path = root.join("project.json");
    let raw = std::fs::read_to_string(&path).map_err(|_| {
        AppError::not_found(format!(
            "no project.json in {} — that folder is not a Skribsto novel",
            path.display()
        ))
    })?;
    Ok(serde_json::from_str(&raw)?)
}

pub(crate) fn write_meta(root: &Path, meta: &ProjectMeta) -> AppResult<()> {
    let pretty = serde_json::to_string_pretty(meta)?;
    std::fs::write(root.join("project.json"), format!("{pretty}\n"))?;
    Ok(())
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn open_project_conn(root: &Path) -> AppResult<Connection> {
    if !root.join("project.json").exists() {
        return Err(AppError::not_found(format!(
            "{} does not look like a novel folder (no project.json)",
            root.display()
        )));
    }
    db::open_db(&project_db_path(root))
}

pub fn counts(conn: &Connection) -> AppResult<(u32, u32)> {
    Ok(conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(word_count), 0) FROM documents WHERE deleted_at IS NULL",
        [],
        |row| Ok((row.get::<_, u32>(0)?, row.get::<_, u32>(1)?)),
    )?)
}

pub(crate) fn app_conn(state: &State<AppState>) -> AppResult<Connection> {
    db::open_db(&state.data_dir.join("app.db"))
}

fn touch_recent(app: &Connection, root: &Path, meta: &ProjectMeta) -> AppResult<()> {
    app.execute(
        "INSERT INTO recent_projects (path, title, author, last_opened_at)
         VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(path) DO UPDATE SET
           title = excluded.title,
           author = excluded.author,
           last_opened_at = excluded.last_opened_at",
        params![root.display().to_string(), meta.title, meta.author],
    )?;
    Ok(())
}

fn summarize(root: &Path, meta: ProjectMeta) -> AppResult<ProjectSummary> {
    let conn = open_project_conn(root)?;
    let (documents, words) = counts(&conn)?;
    Ok(ProjectSummary {
        root: root.display().to_string(),
        meta,
        documents,
        words,
    })
}

/// Word count used everywhere: whitespace-delimited tokens.
pub fn count_words(text: &str) -> u32 {
    text.split_whitespace().count() as u32
}

/// Rebuild documents + codex + FTS index from the Markdown on disk.
pub fn reindex_internal(root: &Path) -> AppResult<ReindexReport> {
    let _meta = read_meta(root)?;
    let conn = open_project_conn(root)?;

    let mut doc_count = 0u32;
    let mut word_total = 0u32;
    let mut codex_count = 0u32;

    // ---- manuscript/ ------------------------------------------------------
    let manuscript = root.join("manuscript");
    std::fs::create_dir_all(&manuscript)?;
    let mut files: Vec<PathBuf> = std::fs::read_dir(&manuscript)?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.extension()
                .map(|ext| ext == "md" || ext == "markdown")
                .unwrap_or(false)
        })
        .collect();
    files.sort();

    let mut seen: Vec<String> = Vec::new();
    for path in &files {
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let raw = std::fs::read_to_string(path)?;
        // split_body also repairs the old whole-file-as-body corruption.
        let (fm, body) = markdown::split_body(&raw)?;
        let word_count = count_words(&body);

        let doc_type = match fm.scalar("type") {
            Some("part") => "part",
            Some("chapter") => "chapter",
            Some("research") => "research",
            _ => "scene",
        };
        let status = match fm.scalar("status") {
            Some(value) if STATUSES.contains(&value) => value,
            _ => "idea",
        };
        let parent = fm
            .scalar("parent")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        let pov = fm
            .scalar("pov")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        let order: f64 = fm
            .scalar("order")
            .and_then(|value| value.parse().ok())
            .unwrap_or(0.0);
        let target_words: Option<i64> = fm
            .scalar("target")
            .and_then(|value| value.parse().ok())
            .filter(|value: &i64| *value >= 0);
        let title = fm.scalar("title").unwrap_or("Untitled").to_string();
        let synopsis = fm.scalar("synopsis").unwrap_or("").to_string();
        let rel_path = format!(
            "manuscript/{}",
            path.file_name().unwrap_or_default().to_string_lossy()
        );

        conn.execute(
            "INSERT INTO documents
               (id, parent_id, doc_type, title, sort_order, status,
                pov_character_id, synopsis, word_count, target_words, file_path, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11,
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
             ON CONFLICT(id) DO UPDATE SET
               parent_id        = excluded.parent_id,
               doc_type         = excluded.doc_type,
               title            = excluded.title,
               sort_order       = excluded.sort_order,
               status           = excluded.status,
               pov_character_id = excluded.pov_character_id,
               synopsis         = excluded.synopsis,
               word_count       = excluded.word_count,
               target_words     = excluded.target_words,
               file_path        = excluded.file_path",
            params![
                stem, parent, doc_type, title, order, status, pov, synopsis,
                word_count as i64, target_words, rel_path
            ],
        )?;
        seen.push(stem.to_string());
        doc_count += 1;
        word_total += word_count;
    }

    // Files that vanished from disk leave no orphan rows behind.
    if seen.is_empty() {
        conn.execute("DELETE FROM documents WHERE file_path LIKE 'manuscript/%'", [])?;
    } else {
        let placeholders = vec!["?"; seen.len()].join(", ");
        conn.execute(
            &format!(
                "DELETE FROM documents
                 WHERE file_path LIKE 'manuscript/%' AND id NOT IN ({placeholders})"
            ),
            rusqlite::params_from_iter(seen.iter()),
        )?;
    }

    // ---- codex/ ------------------------------------------------------------
    let codex_dir = root.join("codex");
    std::fs::create_dir_all(&codex_dir)?;
    let mut codex_files: Vec<PathBuf> = std::fs::read_dir(&codex_dir)?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.is_file()
                && path
                    .extension()
                    .map(|ext| ext == "md")
                    .unwrap_or(false)
        })
        .collect();
    codex_files.sort();

    let mut seen_codex: Vec<String> = Vec::new();
    for path in &codex_files {
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let raw = std::fs::read_to_string(path)?;
        let (fm, body) = markdown::split(&raw)?;
        let entry_type = match fm.scalar("type") {
            Some("location") => "location",
            Some("item") => "item",
            Some("faction") => "faction",
            Some("subplot") => "subplot",
            Some("custom") => "custom",
            _ => "character",
        };
        let inject = match fm.scalar("inject") {
            Some("always") => "always",
            Some("never") => "never",
            _ => "onMention",
        };
        let name = fm.scalar("name").unwrap_or("Untitled").to_string();
        let summary = fm.scalar("summary").unwrap_or("").to_string();
        let image: Option<String> = fm
            .scalar("image")
            .map(str::to_string)
            .filter(|value| !value.is_empty());
        let aliases = fm.list("aliases");
        let aliases_json = serde_json::to_string(&aliases)?;
        let mut traits_map = serde_json::Map::new();
        for (key, value) in fm.map("traits") {
            traits_map.insert(key, serde_json::Value::String(value));
        }
        let traits_json = serde_json::to_string(&traits_map)?;
        let rel_path = format!(
            "codex/{}",
            path.file_name().unwrap_or_default().to_string_lossy()
        );

        conn.execute(
            "INSERT INTO codex_entries
               (id, entry_type, name, aliases_json, summary, traits_json, notes,
                inject_mode, image_path, file_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?9, ?6, ?7, ?10, ?8,
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
             ON CONFLICT(id) DO UPDATE SET
               entry_type   = excluded.entry_type,
               name         = excluded.name,
               aliases_json = excluded.aliases_json,
               summary      = excluded.summary,
               traits_json  = excluded.traits_json,
               notes        = excluded.notes,
               inject_mode  = excluded.inject_mode,
               image_path   = excluded.image_path,
               file_path    = excluded.file_path,
               updated_at   = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![stem, entry_type, name, aliases_json, summary, body, inject, rel_path, traits_json, image],
        )?;
        seen_codex.push(stem.to_string());
        codex_count += 1;
    }

    if seen_codex.is_empty() {
        conn.execute("DELETE FROM codex_entries WHERE file_path LIKE 'codex/%'", [])?;
    } else {
        let placeholders = vec!["?"; seen_codex.len()].join(", ");
        conn.execute(
            &format!(
                "DELETE FROM codex_entries
                 WHERE file_path LIKE 'codex/%' AND id NOT IN ({placeholders})"
            ),
            rusqlite::params_from_iter(seen_codex.iter()),
        )?;
    }

    // ---- FTS rebuild (content lives in the files, so rebuild wholesale) ---
    conn.execute("DELETE FROM documents_fts", [])?;
    let mut rows = conn.prepare(
        "SELECT id, title, synopsis, file_path FROM documents WHERE deleted_at IS NULL",
    )?;
    let fts_rows = rows.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
        ))
    })?;
    for row in fts_rows {
        let (doc_id, title, synopsis, rel_path) = row?;
        let body = std::fs::read_to_string(root.join(&rel_path))
            .ok()
            .and_then(|raw| markdown::split_body(&raw).ok().map(|(_fm, body)| body))
            .unwrap_or_default();
        conn.execute(
            "INSERT INTO documents_fts (doc_id, title, synopsis, content)
             VALUES (?1, ?2, ?3, ?4)",
            params![doc_id, title, synopsis, body],
        )?;
    }

    Ok(ReindexReport {
        documents: doc_count,
        codex: codex_count,
        words: word_total,
    })
}

#[tauri::command]
pub fn create_project(
    state: State<AppState>,
    root: String,
    title: String,
    author: String,
) -> AppResult<ProjectSummary> {
    let title = title.trim().to_string();
    let author = author.trim().to_string();
    if title.is_empty() {
        return Err(AppError::validation("the novel needs a title"));
    }
    let root_path = expand_tilde(&root);
    if root_path.join("project.json").exists() {
        return Err(AppError::validation(
            "that folder already holds a novel (project.json is present)",
        ));
    }

    std::fs::create_dir_all(root_path.join("manuscript"))?;
    std::fs::create_dir_all(root_path.join("codex").join("assets"))?;
    std::fs::create_dir_all(root_path.join(".codex"))?;
    std::fs::create_dir_all(root_path.join("exports"))?;

    let meta = ProjectMeta {
        title,
        author,
        genre: None,
        pov: None,
        tense: None,
        style_dna: None,
        targets: None,
        // Assigned on first cloud sync (see commands::sync).
        sync_id: None,
        universe_links: Vec::new(),
        imprint: crate::models::Imprint::default(),
        created_at: now_iso(),
        updated_at: now_iso(),
    };
    write_meta(&root_path, &meta)?;
    reindex_internal(&root_path)?;

    touch_recent(&app_conn(&state)?, &root_path, &meta)?;
    summarize(&root_path, meta)
}

#[tauri::command]
pub fn open_project(state: State<AppState>, root: String) -> AppResult<ProjectSummary> {
    let root_path = expand_tilde(&root);
    let meta = read_meta(&root_path)?;
    reindex_internal(&root_path)?;
    touch_recent(&app_conn(&state)?, &root_path, &meta)?;
    summarize(&root_path, meta)
}

#[tauri::command]
pub fn list_recents(state: State<AppState>) -> AppResult<Vec<RecentProject>> {
    let app = app_conn(&state)?;
    let mut stmt = app.prepare(
        "SELECT path, title, author, last_opened_at
         FROM recent_projects ORDER BY last_opened_at DESC LIMIT 24",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(RecentProject {
            path: row.get(0)?,
            title: row.get(1)?,
            author: row.get(2)?,
            last_opened_at: row.get(3)?,
            exists: false,
            documents: None,
            words: None,
        })
    })?;

    let mut out = Vec::new();
    for row in rows {
        let mut recent: RecentProject = row?;
        let path = PathBuf::from(&recent.path);
        if path.join("project.json").exists() {
            recent.exists = true;
            if let Ok(conn) = db::open_db(&project_db_path(&path)) {
                if let Ok((documents, words)) = counts(&conn) {
                    recent.documents = Some(documents);
                    recent.words = Some(words);
                }
            }
        }
        out.push(recent);
    }
    Ok(out)
}

#[tauri::command]
pub fn forget_project(state: State<AppState>, root: String) -> AppResult<()> {
    app_conn(&state)?.execute(
        "DELETE FROM recent_projects WHERE path = ?1",
        params![root],
    )?;
    Ok(())
}

#[tauri::command]
pub fn reindex_project(root: String) -> AppResult<ReindexReport> {
    reindex_internal(&expand_tilde(&root))
}

/// Does this folder already hold a novel? Lets "New project" open an
/// existing book the user just browsed to instead of failing with
/// "already holds a novel".
#[tauri::command]
pub fn project_exists(root: String) -> bool {
    expand_tilde(&root).join("project.json").is_file()
}

/// Per-project integrity report (item 110): compare `manuscript/*.md` on
/// disk with what `.codex/index.db` believes, and flag FTS drift.
/// Read-only — the fix for every finding is `reindex_project`, which
/// imports orphans and drops rows whose files vanished.
#[tauri::command]
pub fn project_health_check(root: String) -> AppResult<HealthReport> {
    let root = expand_tilde(&root);
    let _meta = read_meta(&root)?; // validates project.json
    let conn = open_project_conn(&root)?;

    // Same file filter as reindex_internal.
    let manuscript = root.join("manuscript");
    let mut disk: Vec<String> = Vec::new();
    if manuscript.is_dir() {
        for entry in std::fs::read_dir(&manuscript)?
            .filter_map(|entry| entry.ok())
        {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .map(|ext| ext == "md" || ext == "markdown")
                    .unwrap_or(false)
            {
                disk.push(format!(
                    "manuscript/{}",
                    path.file_name().unwrap_or_default().to_string_lossy()
                ));
            }
        }
    }
    disk.sort();

    // Every row that claims a manuscript file (trashed rows included:
    // their files stay on disk until purge, so they are not orphans).
    let mut indexed: Vec<String> = Vec::new();
    {
        let mut stmt =
            conn.prepare("SELECT file_path FROM documents WHERE file_path LIKE 'manuscript/%'")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            indexed.push(row?);
        }
    }

    let orphaned: Vec<String> = disk
        .iter()
        .filter(|file| !indexed.contains(file))
        .cloned()
        .collect();
    // Only live rows: a trashed document legitimately has no file after
    // an external cleanup, and the Trash view owns that state.
    let mut live_paths: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT file_path FROM documents
             WHERE deleted_at IS NULL AND file_path LIKE 'manuscript/%'",
        )?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            live_paths.push(row?);
        }
    }
    let missing: Vec<String> = live_paths
        .iter()
        .filter(|file| !disk.contains(file))
        .cloned()
        .collect();

    let documents: u32 = conn.query_row(
        "SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    let fts_documents: u32 =
        conn.query_row("SELECT COUNT(*) FROM documents_fts", [], |row| row.get(0))?;
    let index_bytes = std::fs::metadata(project_db_path(&root))
        .map(|meta| meta.len())
        .unwrap_or(0);

    Ok(HealthReport {
        manuscript_files: disk.len() as u32,
        documents,
        orphaned_files: orphaned,
        missing_files: missing,
        fts_documents,
        fts_drift: fts_documents != documents,
        index_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_project() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("skribsto-health-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(dir.join("manuscript")).unwrap();
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"Test Novel","author":"CI","createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        dir
    }

    fn write_scene(root: &Path, name: &str, title: &str) {
        std::fs::write(
            root.join("manuscript").join(name),
            format!("---\ntitle: {title}\ntype: scene\nstatus: draft\norder: 0\n---\n\nHello words here.\n"),
        )
        .unwrap();
    }

    #[test]
    fn health_flags_orphans_missing_and_fts_drift() {
        let root = temp_project();
        write_scene(&root, "scene-one.md", "One");
        write_scene(&root, "scene-two.md", "Two");
        reindex_internal(&root).unwrap();

        // Clean baseline: two files, two rows, FTS in sync.
        let clean = project_health_check(root.display().to_string()).unwrap();
        assert_eq!(clean.manuscript_files, 2);
        assert_eq!(clean.documents, 2);
        assert!(clean.orphaned_files.is_empty());
        assert!(clean.missing_files.is_empty());
        assert!(!clean.fts_drift);

        // An external edit adds a file the index has never seen…
        write_scene(&root, "scene-three.md", "Three");
        // …and another file disappears from under a live row.
        std::fs::remove_file(root.join("manuscript/scene-two.md")).unwrap();

        let dirty = project_health_check(root.display().to_string()).unwrap();
        assert_eq!(dirty.manuscript_files, 2);
        assert_eq!(dirty.documents, 2);
        assert_eq!(dirty.orphaned_files, vec!["manuscript/scene-three.md"]);
        assert_eq!(dirty.missing_files, vec!["manuscript/scene-two.md"]);
        assert!(dirty.index_bytes > 0);

        // Rebuild reconciles both sides: the orphan is imported, the
        // stale row is dropped, FTS is regenerated.
        reindex_internal(&root).unwrap();
        let fixed = project_health_check(root.display().to_string()).unwrap();
        assert!(fixed.orphaned_files.is_empty());
        assert!(fixed.missing_files.is_empty());
        assert!(!fixed.fts_drift);
        assert_eq!(fixed.documents, 2);

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn health_rejects_non_projects() {
        let dir = std::env::temp_dir().join(format!("skribsto-health-x-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(project_health_check(dir.display().to_string()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
