//! Snapshots: cheap version history per scene.
//!
//! A snapshot stores the Markdown *body* (frontmatter excluded — the index
//! owns those keys and re-derives them on save). Restoring runs the exact
//! same pipeline as a normal save, so FTS, word counts, and the file on disk
//! can never drift from the index. Old rows are pruned per document so a
//! manuscript with thousands of saves still opens instantly.

use rusqlite::params;

use crate::commands::document;
use crate::commands::project::{self, expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::fs::markdown;
use crate::models::{SaveOutcome, SnapshotDetail, SnapshotMeta};

/// History depth kept per document; the oldest rows beyond this are pruned.
const KEEP_PER_DOC: i64 = 60;

const SNAPSHOT_COLS: &str =
    "id, document_id, label, kind, word_count, created_at";

fn row_to_meta(row: &rusqlite::Row) -> rusqlite::Result<SnapshotMeta> {
    Ok(SnapshotMeta {
        id: row.get("id")?,
        document_id: row.get("document_id")?,
        label: row.get("label")?,
        kind: row.get("kind")?,
        word_count: row.get::<_, i64>("word_count")? as u32,
        created_at: row.get("created_at")?,
    })
}

fn valid_kind(kind: &str) -> AppResult<()> {
    match kind {
        "manual" | "auto" | "preAi" => Ok(()),
        other => Err(AppError::validation(format!(
            "unknown snapshot kind \"{other}\""
        ))),
    }
}

/// Read a document's current body straight from its file (frontmatter split
/// off), so a snapshot captures exactly what the author sees on disk.
/// Returns (title, body).
pub(crate) fn read_body(root: &std::path::Path, doc_id: &str) -> AppResult<(String, String)> {
    let conn = open_project_conn(root)?;
    let (title, file_path): (String, String) = conn
        .query_row(
            "SELECT title, file_path FROM documents WHERE id = ?1 AND deleted_at IS NULL",
            params![doc_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|err| match err {
            rusqlite::Error::QueryReturnedNoRows => {
                AppError::not_found(format!("no document with id {doc_id}"))
            }
            other => other.into(),
        })?;
    let raw = std::fs::read_to_string(root.join(&file_path))?;
    let (_fm, body) = markdown::split_body(&raw)?;
    Ok((title, body))
}

#[tauri::command]
pub fn create_snapshot(
    root: String,
    doc_id: String,
    kind: String,
    label: String,
) -> AppResult<SnapshotMeta> {
    valid_kind(&kind)?;
    let root_path = expand_tilde(&root);
    let (_title, body) = read_body(&root_path, &doc_id)?;
    let conn = open_project_conn(&root_path)?;

    let id = ulid::Ulid::new().to_string();
    let word_count = project::count_words(&body) as i64;
    conn.execute(
        "INSERT INTO snapshots (id, document_id, label, content, word_count, kind)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, doc_id, label, body, word_count, kind],
    )?;

    // Prune: keep the newest KEEP_PER_DOC rows for this document.
    conn.execute(
        "DELETE FROM snapshots
         WHERE document_id = ?1
           AND id NOT IN (
             SELECT id FROM snapshots
             WHERE document_id = ?1
             ORDER BY created_at DESC, id DESC
             LIMIT ?2
           )",
        params![doc_id, KEEP_PER_DOC],
    )?;

    let meta: SnapshotMeta = conn.query_row(
        &format!("SELECT {SNAPSHOT_COLS} FROM snapshots WHERE id = ?1"),
        params![id],
        row_to_meta,
    )?;
    Ok(meta)
}

#[tauri::command]
pub fn list_snapshots(root: String, doc_id: String) -> AppResult<Vec<SnapshotMeta>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {SNAPSHOT_COLS} FROM snapshots
         WHERE document_id = ?1
         ORDER BY created_at DESC, id DESC"
    ))?;
    let rows = stmt.query_map(params![doc_id], row_to_meta)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

#[tauri::command]
pub fn get_snapshot(root: String, id: String) -> AppResult<SnapshotDetail> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    conn.query_row(
        &format!(
            "SELECT {SNAPSHOT_COLS}, content FROM snapshots WHERE id = ?1"
        ),
        params![id],
        |row| {
            Ok(SnapshotDetail {
                id: row.get("id")?,
                document_id: row.get("document_id")?,
                label: row.get("label")?,
                kind: row.get("kind")?,
                word_count: row.get::<_, i64>("word_count")? as u32,
                created_at: row.get("created_at")?,
                content: row.get("content")?,
            })
        },
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no snapshot with id {id}"))
        }
        other => other.into(),
    })
}

/// Put a snapshot's body back through the normal save pipeline.
#[tauri::command]
pub fn restore_snapshot(root: String, id: String) -> AppResult<SaveOutcome> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let (doc_id, content): (String, String) = conn.query_row(
        "SELECT document_id, content FROM snapshots WHERE id = ?1",
        params![id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    document::set_document_content(root, doc_id, content)
}

/// Rename a snapshot ("before the rewrite", "clean draft", …). The label is
/// free text; the kind stays untouched (it drives pruning semantics).
#[tauri::command]
pub fn rename_snapshot(root: String, id: String, label: String) -> AppResult<SnapshotMeta> {
    let label = label.trim();
    if label.is_empty() {
        return Err(AppError::validation("the snapshot name is empty"));
    }
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let changed = conn.execute(
        "UPDATE snapshots SET label = ?2 WHERE id = ?1",
        params![id, label],
    )?;
    if changed == 0 {
        return Err(AppError::not_found(format!("no snapshot with id {id}")));
    }
    conn.query_row(
        &format!("SELECT {SNAPSHOT_COLS} FROM snapshots WHERE id = ?1"),
        params![id],
        row_to_meta,
    )
    .map_err(Into::into)
}

#[tauri::command]
pub fn delete_snapshot(root: String, id: String) -> AppResult<()> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    conn.execute("DELETE FROM snapshots WHERE id = ?1", params![id])?;
    Ok(())
}