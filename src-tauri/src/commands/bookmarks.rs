//! Paragraph bookmarks (ROADMAP §7 item 102): alt+click a block to
//! bookmark it, jump list walks the whole project.

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::AppResult;
use crate::models::Bookmark;

fn list_conn(conn: &rusqlite::Connection) -> AppResult<Vec<Bookmark>> {
    let mut stmt = conn.prepare(
        "SELECT doc_id, para_index, preview, created_at
           FROM bookmarks
          ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Bookmark {
            doc_id: row.get(0)?,
            para_index: row.get(1)?,
            preview: row.get(2)?,
            created_at: row.get(3)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Toggle the bookmark on one top-level block: present → remove,
/// absent → add. Returns the project's full bookmark list so the UI
/// refreshes both the in-document markers and the jump list from a
/// single round trip.
#[tauri::command]
pub fn toggle_bookmark(
    root: String,
    doc_id: String,
    para_index: i64,
    preview: String,
) -> AppResult<Vec<Bookmark>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let removed = conn.execute(
        "DELETE FROM bookmarks WHERE doc_id = ?1 AND para_index = ?2",
        params![doc_id, para_index],
    )?;
    if removed == 0 {
        conn.execute(
            "INSERT INTO bookmarks (doc_id, para_index, preview) VALUES (?1, ?2, ?3)",
            params![doc_id, para_index, preview],
        )?;
    }
    list_conn(&conn)
}

/// Every bookmark in the project (the jump list's data source).
#[tauri::command]
pub fn list_bookmarks(root: String) -> AppResult<Vec<Bookmark>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    list_conn(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Same throwaway novel folder pattern as the search tests: a
    /// complete ProjectMeta manifest so `open_project_conn` accepts it.
    fn temp_project() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "skribsto-bookmarks-{}",
            ulid::Ulid::new()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"Test Novel","author":"CI","createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        dir
    }

    #[test]
    fn toggle_adds_removes_and_lists() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        let first = toggle_bookmark(root.clone(), "doc-1".into(), 3, "The storm broke".into())
            .expect("add");
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].doc_id, "doc-1");
        assert_eq!(first[0].para_index, 3);

        // Same block again → removed, list back to empty.
        let second = toggle_bookmark(root.clone(), "doc-1".into(), 3, "The storm broke".into())
            .expect("remove");
        assert!(second.is_empty());

        // Two bookmarks across documents; list_bookmarks sees both.
        toggle_bookmark(root.clone(), "doc-1".into(), 0, "Opening line".into()).expect("a");
        toggle_bookmark(root.clone(), "doc-2".into(), 7, "Meanwhile, at sea".into()).expect("b");
        let all = list_bookmarks(root.clone()).expect("list");
        assert_eq!(all.len(), 2);
        // Newest first (created_at DESC); equal timestamps fall back to
        // insertion order in practice — just assert the set.
        let mut docs: Vec<&str> = all.iter().map(|b| b.doc_id.as_str()).collect();
        docs.sort_unstable();
        assert_eq!(docs, vec!["doc-1", "doc-2"]);

        // Cleanup so temp dirs do not accumulate across runs.
        let _ = std::fs::remove_dir_all(&dir);
    }
}
