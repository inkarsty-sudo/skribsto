//! Document (scene/chapter/act/research-note) CRUD over the Binder tree.
//!
//! Every mutation writes the Markdown file first and the index second: if the
//! process dies mid-write, the next open simply re-indexes from disk.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, Row};

use crate::commands::project::{self, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::fs::markdown::{self, Frontmatter};
use crate::models::{DocStatus, DocType, Document, DocumentContent, SaveOutcome};
use crate::AppState;

const DOC_COLS: &str = "id, parent_id, doc_type, title, sort_order, status, \
                        pov_character_id, synopsis, word_count, target_words, \
                        file_path, updated_at, deleted_at";

fn row_to_document(row: &Row) -> rusqlite::Result<Document> {
    Ok(Document {
        id: row.get("id")?,
        parent_id: row.get("parent_id")?,
        doc_type: match row.get::<_, String>("doc_type")?.as_str() {
            "part" => DocType::Part,
            "chapter" => DocType::Chapter,
            "research" => DocType::Research,
            _ => DocType::Scene,
        },
        title: row.get("title")?,
        sort_order: row.get("sort_order")?,
        status: match row.get::<_, String>("status")?.as_str() {
            "outline" => DocStatus::Outline,
            "draft" => DocStatus::Draft,
            "revised" => DocStatus::Revised,
            "final" => DocStatus::Final,
            _ => DocStatus::Idea,
        },
        pov_character_id: row.get("pov_character_id")?,
        synopsis: row.get("synopsis")?,
        word_count: row.get("word_count")?,
        target_words: row.get("target_words")?,
        file_path: row.get("file_path")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn list_rows(conn: &Connection, include_deleted: bool) -> AppResult<Vec<Document>> {
    let sql = format!(
        "SELECT {DOC_COLS} FROM documents {}ORDER BY sort_order, id",
        if include_deleted { "" } else { "WHERE deleted_at IS NULL " }
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_document)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

fn fetch_row(conn: &Connection, id: &str) -> AppResult<Document> {
    let sql = format!("SELECT {DOC_COLS} FROM documents WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_document)
        .map_err(|err| match err {
            rusqlite::Error::QueryReturnedNoRows => {
                AppError::not_found(format!("no document with id {id}"))
            }
            other => other.into(),
        })
}

/// Frontmatter block for a document file, in the order we write them.
fn document_frontmatter(node: &Document) -> Frontmatter {
    let mut fm = Frontmatter::new();
    fm.set("title", node.title.clone());
    fm.set("type", doc_type_str(&node.doc_type));
    fm.set("status", doc_status_str(&node.status));
    if let Some(parent) = &node.parent_id {
        fm.set("parent", parent.clone());
    }
    if let Some(pov) = &node.pov_character_id {
        fm.set("pov", pov.clone());
    }
    fm.set("synopsis", node.synopsis.clone());
    fm.set("order", node.sort_order.to_string());
    if let Some(target) = node.target_words {
        fm.set("target", target.to_string());
    }
    fm
}

fn doc_type_str(value: &DocType) -> &'static str {
    match value {
        DocType::Part => "part",
        DocType::Chapter => "chapter",
        DocType::Scene => "scene",
        DocType::Research => "research",
    }
}

fn doc_status_str(value: &DocStatus) -> &'static str {
    match value {
        DocStatus::Idea => "idea",
        DocStatus::Outline => "outline",
        DocStatus::Draft => "draft",
        DocStatus::Revised => "revised",
        DocStatus::Final => "final",
    }
}

fn write_file(root: &Path, node: &Document, body: &str) -> AppResult<()> {
    let path = root.join(&node.file_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&path, markdown::render(&document_frontmatter(node), body))?;
    Ok(())
}

fn replace_fts(conn: &Connection, root: &Path, node: &Document) -> AppResult<()> {
    conn.execute("DELETE FROM documents_fts WHERE doc_id = ?1", params![node.id])?;
    let body = std::fs::read_to_string(root.join(&node.file_path)).unwrap_or_default();
    conn.execute(
        "INSERT INTO documents_fts (doc_id, title, synopsis, content)
         VALUES (?1, ?2, ?3, ?4)",
        params![node.id, node.title, node.synopsis, body],
    )?;
    Ok(())
}

fn touch(app: &Connection, node: &Document) -> AppResult<()> {
    app.execute(
        "UPDATE documents SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
        params![node.id],
    )?;
    Ok(())
}

#[tauri::command]
pub fn list_documents(root: String) -> AppResult<Vec<Document>> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    list_rows(&conn, false)
}

#[tauri::command]
pub fn get_document(root: String, id: String) -> AppResult<DocumentContent> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let node = fetch_row(&conn, &id)?;
    let body = std::fs::read_to_string(root_path.join(&node.file_path))?;
    Ok(DocumentContent { node, body })
}

#[tauri::command]
pub fn create_document(
    root: String,
    parent_id: Option<String>,
    doc_type: String,
    title: String,
) -> AppResult<Document> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    let doc_type = match doc_type.as_str() {
        "part" => DocType::Part,
        "chapter" => DocType::Chapter,
        "research" => DocType::Research,
        "scene" => DocType::Scene,
        other => {
            return Err(AppError::validation(format!(
                "unknown document type \"{other}\""
            )))
        }
    };
    let title = if title.trim().is_empty() {
        "Untitled".to_string()
    } else {
        title.trim().to_string()
    };
    if let Some(parent) = &parent_id {
        let parent_row = fetch_row(&conn, parent)?;
        if parent_row.deleted_at.is_some() {
            return Err(AppError::validation("cannot nest inside a trashed document"));
        }
    }

    let id = ulid::Ulid::new().to_string();
    let sort_order: f64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), 0.0) + 1.0 FROM documents
         WHERE deleted_at IS NULL AND parent_id IS ?1",
        params![parent_id],
        |row| row.get(0),
    )?;

    let node = Document {
        id: id.clone(),
        parent_id: parent_id.clone(),
        doc_type,
        title,
        sort_order,
        status: DocStatus::Idea,
        pov_character_id: None,
        synopsis: String::new(),
        word_count: 0,
        target_words: None,
        file_path: format!("manuscript/{id}.md"),
        updated_at: String::new(),
        deleted_at: None,
    };

    write_file(&root_path, &node, "")?;
    conn.execute(
        "INSERT INTO documents
           (id, parent_id, doc_type, title, sort_order, status,
            pov_character_id, synopsis, word_count, file_path, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, '', 0, ?7,
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        params![
            node.id,
            node.parent_id,
            doc_type_str(&node.doc_type),
            node.title,
            node.sort_order,
            doc_status_str(&node.status),
            node.file_path,
        ],
    )?;
    replace_fts(&conn, &root_path, &node)?;
    Ok(fetch_row(&conn, &id)?)
}

#[tauri::command]
pub fn update_document_meta(
    root: String,
    id: String,
    title: Option<String>,
    status: Option<String>,
    synopsis: Option<String>,
    pov: Option<String>,
    target_words: Option<i64>,
) -> AppResult<Document> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut node = fetch_row(&conn, &id)?;

    if let Some(title) = title.filter(|value| !value.trim().is_empty()) {
        node.title = title.trim().to_string();
    }
    if let Some(status) = status {
        node.status = match status.as_str() {
            "idea" => DocStatus::Idea,
            "outline" => DocStatus::Outline,
            "draft" => DocStatus::Draft,
            "revised" => DocStatus::Revised,
            "final" => DocStatus::Final,
            other => {
                return Err(AppError::validation(format!(
                    "unknown status \"{other}\""
                )))
            }
        };
    }
    if let Some(synopsis) = synopsis {
        node.synopsis = synopsis;
    }
    if let Some(pov) = pov {
        node.pov_character_id = if pov.is_empty() { None } else { Some(pov) };
    }
    if let Some(target) = target_words {
        node.target_words = if target >= 0 {
            Some(target as u32)
        } else {
            None
        };
    }

    let body = std::fs::read_to_string(root_path.join(&node.file_path))?;
    write_file(&root_path, &node, &body)?;
    conn.execute(
        "UPDATE documents
         SET title = ?2, status = ?3, synopsis = ?4, pov_character_id = ?5,
             target_words = ?6,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![
            node.id,
            node.title,
            doc_status_str(&node.status),
            node.synopsis,
            node.pov_character_id,
            node.target_words.map(i64::from),
        ],
    )?;
    replace_fts(&conn, &root_path, &node)?;
    Ok(fetch_row(&conn, &id)?)
}

#[tauri::command]
pub fn set_document_content(root: String, id: String, content: String) -> AppResult<SaveOutcome> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut node = fetch_row(&conn, &id)?;

    let raw = std::fs::read_to_string(root_path.join(&node.file_path))?;
    let (fm, _old_body) = markdown::split(&raw)?;
    // Keep whatever frontmatter the file already carries (hand-edited fields
    // survive), syncing only the keys the index owns.
    let mut fm = fm;
    for (key, value) in [
        ("title", node.title.clone()),
        ("type", doc_type_str(&node.doc_type).to_string()),
        ("status", doc_status_str(&node.status).to_string()),
        ("synopsis", node.synopsis.clone()),
        ("order", node.sort_order.to_string()),
    ] {
        fm.set(key, value);
    }
    match &node.parent_id {
        Some(parent) => fm.set("parent", parent.clone()),
        None => fm.remove("parent"),
    }

    let word_count = project::count_words(&content);
    let word_delta = word_count as i32 - node.word_count as i32;
    std::fs::write(root_path.join(&node.file_path), markdown::render(&fm, &content))?;

    conn.execute(
        "UPDATE documents
         SET word_count = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![node.id, word_count as i64],
    )?;
    node.word_count = word_count;

    // Daily writing stats feed the activity heatmap (Phase 3 UI).
    if word_delta != 0 {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let added = word_delta.max(0) as i64;
        let deleted = (-word_delta).max(0) as i64;
        conn.execute(
            "INSERT INTO daily_stats (date, words_added, words_deleted, net_words)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(date) DO UPDATE SET
               words_added   = words_added + excluded.words_added,
               words_deleted = words_deleted + excluded.words_deleted,
               net_words     = net_words + excluded.net_words",
            params![today, added, deleted, word_delta as i64],
        )?;
    }

    replace_fts(&conn, &root_path, &node)?;
    Ok(SaveOutcome {
        word_count,
        word_delta,
    })
}

#[tauri::command]
pub fn reorder_document(
    root: String,
    id: String,
    parent_id: Option<String>,
    sort_order: f64,
) -> AppResult<Vec<Document>> {
    if !sort_order.is_finite() {
        return Err(AppError::validation("sort order must be a finite number"));
    }
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut node = fetch_row(&conn, &id)?;
    if let Some(parent) = &parent_id {
        let parent_row = fetch_row(&conn, parent)?;
        if parent_row.deleted_at.is_some() {
            return Err(AppError::validation("cannot move into a trashed document"));
        }
    }

    node.parent_id = parent_id;
    node.sort_order = sort_order;
    let body = std::fs::read_to_string(root_path.join(&node.file_path))?;
    write_file(&root_path, &node, &body)?;
    conn.execute(
        "UPDATE documents SET parent_id = ?2, sort_order = ?3 WHERE id = ?1",
        params![node.id, node.parent_id, node.sort_order],
    )?;
    touch(&conn, &node)?;
    list_rows(&conn, false)
}

#[tauri::command]
pub fn rebalance_folder(root: String, parent_id: Option<String>) -> AppResult<Vec<Document>> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let children = {
        let mut list = list_rows(&conn, false)?;
        list.retain(|node| node.parent_id == parent_id);
        list
    };
    for (index, node) in children.iter().enumerate() {
        let mut updated = node.clone();
        updated.sort_order = index as f64 + 1.0;
        let body = std::fs::read_to_string(root_path.join(&updated.file_path))?;
        write_file(&root_path, &updated, &body)?;
        conn.execute(
            "UPDATE documents SET sort_order = ?2 WHERE id = ?1",
            params![updated.id, updated.sort_order],
        )?;
    }
    list_rows(&conn, false)
}

/// Soft-delete a document and its whole subtree (Trash).
#[tauri::command]
pub fn delete_document(root: String, id: String) -> AppResult<()> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    fetch_row(&conn, &id)?;
    conn.execute(
        "WITH RECURSIVE subtree(id) AS (
             SELECT ?1
             UNION
             SELECT d.id FROM documents d JOIN subtree s ON d.parent_id = s.id
         )
         UPDATE documents
         SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id IN (SELECT id FROM subtree) AND deleted_at IS NULL",
        params![id],
    )?;
    let _ = root_path;
    Ok(())
}

#[tauri::command]
pub fn restore_document(root: String, id: String) -> AppResult<Vec<Document>> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    conn.execute(
        "WITH RECURSIVE subtree(id) AS (
             SELECT ?1
             UNION
             SELECT d.id FROM documents d JOIN subtree s ON d.parent_id = s.id
         )
         UPDATE documents SET deleted_at = NULL
         WHERE id IN (SELECT id FROM subtree)",
        params![id],
    )?;
    let _ = root_path;
    list_rows(&conn, false)
}

/// Hard delete: rows + FTS + files on disk. No undo — the UI confirms first.
#[tauri::command]
pub fn purge_document(root: String, id: String) -> AppResult<Vec<Document>> {
    let root_path = project::expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let ids: Vec<String> = {
        let mut stmt = conn.prepare(
            "WITH RECURSIVE subtree(id) AS (
                 SELECT ?1
                 UNION
                 SELECT d.id FROM documents d JOIN subtree s ON d.parent_id = s.id
             )
             SELECT id FROM subtree",
        )?;
        let rows = stmt.query_map(params![id], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for doc_id in &ids {
        conn.execute("DELETE FROM documents_fts WHERE doc_id = ?1", params![doc_id])?;
    }
    let paths: Vec<String> = {
        let placeholders = vec!["?"; ids.len()].join(", ");
        let mut stmt = conn.prepare(&format!(
            "SELECT file_path FROM documents WHERE id IN ({placeholders})"
        ))?;
        let rows = stmt.query_map(rusqlite::params_from_iter(ids.iter()), |row| {
            row.get::<_, String>(0)
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    conn.execute(&format!(
        "DELETE FROM documents WHERE id IN ({})",
        vec!["?"; ids.len()].join(", ")
    ), rusqlite::params_from_iter(ids.iter()))?;
    for rel in paths {
        let path: PathBuf = root_path.join(rel);
        if path.is_file() {
            std::fs::remove_file(&path)?;
        }
    }
    list_rows(&conn, false)
}
