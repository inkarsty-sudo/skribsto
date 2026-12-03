//! Full-text search across a project's manuscripts (SQLite FTS5).

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::AppResult;
use crate::models::{DocStatus, DocType, SearchHit};

/// Build a safe FTS5 MATCH expression: every token becomes a quoted phrase
/// (prefix-matched when long enough), joined with AND. User input can never
/// inject query syntax.
pub(crate) fn build_match(query: &str) -> Option<String> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|token| {
            token
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '\'' || *c == '-')
                .collect::<String>()
                .to_lowercase()
        })
        .filter(|token| !token.is_empty())
        .map(|token| {
            if token.chars().count() >= 3 {
                format!("\"{token}\"*")
            } else {
                format!("\"{token}\"")
            }
        })
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" AND "))
    }
}

#[tauri::command]
pub fn search_project(root: String, query: String, limit: Option<u32>) -> AppResult<Vec<SearchHit>> {
    let Some(match_expr) = build_match(&query) else {
        return Ok(Vec::new());
    };
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let limit = limit.unwrap_or(50).clamp(1, 200);

    let mut stmt = conn.prepare(
        "SELECT d.id, d.title, d.doc_type, d.status,
                snippet(documents_fts, 3, '', '', ' … ', 18)
         FROM documents_fts
         JOIN documents d ON d.id = documents_fts.doc_id
         WHERE documents_fts MATCH ?1 AND d.deleted_at IS NULL
         ORDER BY rank
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![match_expr, limit], |row| {
        Ok(SearchHit {
            document_id: row.get(0)?,
            title: row.get(1)?,
            doc_type: match row.get::<_, String>(2)?.as_str() {
                "part" => DocType::Part,
                "chapter" => DocType::Chapter,
                "research" => DocType::Research,
                _ => DocType::Scene,
            },
            status: match row.get::<_, String>(3)?.as_str() {
                "outline" => DocStatus::Outline,
                "draft" => DocStatus::Draft,
                "revised" => DocStatus::Revised,
                "final" => DocStatus::Final,
                _ => DocStatus::Idea,
            },
            snippet: row.get(4)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}
