//! Draft branching: named draft lines per scene.
//!
//! The `.md` file always holds the *live* draft — whatever the editor is
//! writing right now. A branch row holds one alternative line's text, and
//! `document_active_branch` says which line the file belongs to. Invariants
//! that keep every line safe:
//!
//! - Before the author leaves a line (create/switch), that line's row is
//!   flushed with the file's current text, so nothing is lost on the way out.
//! - `main` is materialised lazily the first time the branch list is read,
//!   capturing the page exactly as it stood before any branching.
//! - Switching writes the target line through the normal save pipeline
//!   (FTS, word counts, stats) and then moves the pointer — the file is the
//!   source of truth, so a crash between the two statements can only leave a
//!   pointer that the next flush repairs, never a lost manuscript.
//! - Deleting the active line first drops the author back onto Main with
//!   Main's text, so the page is never left pointing at a vanished row.

use rusqlite::{params, Connection};
use std::path::Path;

use crate::commands::document;
use crate::commands::project::{self, expand_tilde, open_project_conn};
use crate::commands::snapshots;
use crate::error::{AppError, AppResult};
use crate::models::{BranchDetail, BranchMeta, SaveOutcome};

const BRANCH_COLS: &str =
    "id, document_id, name, word_count, is_main, created_at, updated_at";

/// The stored label of the implicit main line. The UI translates it; authors
/// never see this string directly.
const MAIN_NAME: &str = "Main";

fn valid_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::validation("the branch name is empty"));
    }
    if name.chars().count() > 64 {
        return Err(AppError::validation(
            "the branch name is longer than 64 characters",
        ));
    }
    if name.chars().any(char::is_control) {
        return Err(AppError::validation(
            "the branch name contains control characters",
        ));
    }
    Ok(name.to_string())
}

fn active_branch_id(conn: &Connection, doc_id: &str) -> AppResult<Option<String>> {
    let mut stmt =
        conn.prepare("SELECT branch_id FROM document_active_branch WHERE document_id = ?1")?;
    let mut rows = stmt.query_map(params![doc_id], |row| row.get::<_, String>(0))?;
    match rows.next() {
        Some(row) => Ok(Some(row?)),
        None => Ok(None),
    }
}

fn branch_exists(conn: &Connection, id: &str) -> AppResult<bool> {
    match conn.query_row("SELECT 1 FROM branches WHERE id = ?1", params![id], |r| {
        r.get::<_, i64>(0)
    }) {
        Ok(_) => Ok(true),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(false),
        Err(err) => Err(err.into()),
    }
}

/// The document's main row, created on first use from the file on disk.
fn ensure_main(conn: &Connection, root: &Path, doc_id: &str) -> AppResult<String> {
    match conn.query_row(
        "SELECT id FROM branches WHERE document_id = ?1 AND is_main = 1",
        params![doc_id],
        |row| row.get::<_, String>(0),
    ) {
        Ok(id) => Ok(id),
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            let (_title, body) = snapshots::read_body(root, doc_id)?;
            let id = ulid::Ulid::new().to_string();
            conn.execute(
                "INSERT INTO branches (id, document_id, name, content, word_count, is_main)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1)",
                params![id, doc_id, MAIN_NAME, body, project::count_words(&body) as i64],
            )?;
            Ok(id)
        }
        Err(err) => Err(err.into()),
    }
}

/// Point the document at `branch_id`, creating the pointer row if needed.
fn set_active(conn: &Connection, doc_id: &str, branch_id: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO document_active_branch (document_id, branch_id) VALUES (?1, ?2)
         ON CONFLICT(document_id) DO UPDATE SET branch_id = excluded.branch_id",
        params![doc_id, branch_id],
    )?;
    Ok(())
}

/// Write the live draft into the line the author is leaving, so switching
/// away can never take its text with it.
fn flush_active(conn: &Connection, doc_id: &str, body: &str) -> AppResult<()> {
    if let Some(active) = active_branch_id(conn, doc_id)? {
        conn.execute(
            "UPDATE branches
             SET content = ?2, word_count = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?1",
            params![active, body, project::count_words(body) as i64],
        )?;
    }
    Ok(())
}

fn meta_from_row(
    row: &rusqlite::Row,
    active: &Option<String>,
) -> rusqlite::Result<BranchMeta> {
    let id: String = row.get("id")?;
    Ok(BranchMeta {
        is_active: active.as_ref() == Some(&id),
        id,
        document_id: row.get("document_id")?,
        name: row.get("name")?,
        word_count: row.get::<_, i64>("word_count")? as u32,
        is_main: row.get::<_, i64>("is_main")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

/// The document's draft lines: Main first (materialised on first read), then
/// every branch in creation order, with the live line flagged.
#[tauri::command]
pub fn list_branches(root: String, doc_id: String) -> AppResult<Vec<BranchMeta>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let main_id = ensure_main(&conn, &root_path, &doc_id)?;

    // Repair a dangling pointer (e.g. a branch row removed behind the app's
    // back): the page belongs to Main until the author says otherwise.
    let active = match active_branch_id(&conn, &doc_id)? {
        Some(id) => {
            if branch_exists(&conn, &id)? {
                Some(id)
            } else {
                set_active(&conn, &doc_id, &main_id)?;
                Some(main_id)
            }
        }
        None => {
            set_active(&conn, &doc_id, &main_id)?;
            Some(main_id)
        }
    };

    let mut stmt = conn.prepare(&format!(
        "SELECT {BRANCH_COLS} FROM branches
         WHERE document_id = ?1
         ORDER BY is_main DESC, created_at ASC, id ASC"
    ))?;
    let rows = stmt.query_map(params![doc_id], |row| meta_from_row(row, &active))?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

/// Branch off from the current draft: the new line starts as a copy of the
/// page and immediately becomes the live line.
#[tauri::command]
pub fn create_branch(
    root: String,
    doc_id: String,
    name: String,
) -> AppResult<BranchMeta> {
    let name = valid_name(&name)?;
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let (_title, body) = snapshots::read_body(&root_path, &doc_id)?;

    // Flush the line we're leaving, then make sure Main exists so "switch
    // back" always has a target, even for the very first branch.
    flush_active(&conn, &doc_id, &body)?;
    ensure_main(&conn, &root_path, &doc_id)?;

    let duplicates: i64 = conn.query_row(
        "SELECT COUNT(*) FROM branches
         WHERE document_id = ?1 AND name = ?2 COLLATE NOCASE",
        params![doc_id, name],
        |row| row.get(0),
    )?;
    if duplicates > 0 {
        return Err(AppError::validation(format!(
            "a branch named \"{name}\" already exists"
        )));
    }

    let id = ulid::Ulid::new().to_string();
    conn.execute(
        "INSERT INTO branches (id, document_id, name, content, word_count)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, doc_id, name, body, project::count_words(&body) as i64],
    )?;
    set_active(&conn, &doc_id, &id)?;
    fetch_meta(&conn, &id)
}

/// Move the page onto another draft line: flush where we are, write the
/// target through the save pipeline, move the pointer.
#[tauri::command]
pub fn switch_branch(
    root: String,
    doc_id: String,
    branch_id: String,
) -> AppResult<SaveOutcome> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    let target_content: String = match conn.query_row(
        "SELECT content FROM branches WHERE id = ?1 AND document_id = ?2",
        params![branch_id, doc_id],
        |row| row.get(0),
    ) {
        Ok(content) => content,
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            return Err(AppError::not_found(format!(
                "no branch with id {branch_id}"
            )))
        }
        Err(err) => return Err(err.into()),
    };

    let (_title, body) = snapshots::read_body(&root_path, &doc_id)?;
    flush_active(&conn, &doc_id, &body)?;

    let outcome = document::set_document_content(root, doc_id.clone(), target_content)?;
    set_active(&conn, &doc_id, &branch_id)?;
    Ok(outcome)
}

/// Overwrite a branch with the page as it stands now (the mirror of
/// switching: pull the live draft into a line instead of pushing a line out).
#[tauri::command]
pub fn update_branch(root: String, doc_id: String, branch_id: String) -> AppResult<BranchMeta> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    if !branch_exists(&conn, &branch_id)? {
        return Err(AppError::not_found(format!(
            "no branch with id {branch_id}"
        )));
    }
    let (_title, body) = snapshots::read_body(&root_path, &doc_id)?;
    conn.execute(
        "UPDATE branches
         SET content = ?2, word_count = ?3,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND document_id = ?4",
        params![branch_id, body, project::count_words(&body) as i64, doc_id],
    )?;
    fetch_meta(&conn, &branch_id)
}

/// Rename a branch. Main keeps its name — the UI shows it translated.
#[tauri::command]
pub fn rename_branch(root: String, branch_id: String, name: String) -> AppResult<BranchMeta> {
    let name = valid_name(&name)?;
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    let (doc_id, is_main): (String, i64) = conn.query_row(
        "SELECT document_id, is_main FROM branches WHERE id = ?1",
        params![branch_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no branch with id {branch_id}"))
        }
        other => other.into(),
    })?;
    if is_main != 0 {
        return Err(AppError::validation(
            "the Main draft keeps its name — rename your branches instead",
        ));
    }

    let duplicates: i64 = conn.query_row(
        "SELECT COUNT(*) FROM branches
         WHERE document_id = ?1 AND name = ?2 COLLATE NOCASE AND id != ?3",
        params![doc_id, name, branch_id],
        |row| row.get(0),
    )?;
    if duplicates > 0 {
        return Err(AppError::validation(format!(
            "a branch named \"{name}\" already exists"
        )));
    }

    conn.execute(
        "UPDATE branches SET name = ?2 WHERE id = ?1",
        params![branch_id, name],
    )?;
    fetch_meta(&conn, &branch_id)
}

/// Delete a branch. Main is permanent; deleting the live line drops the
/// author back onto Main with Main's text first.
#[tauri::command]
pub fn delete_branch(root: String, branch_id: String) -> AppResult<()> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    let (doc_id, is_main): (String, i64) = conn.query_row(
        "SELECT document_id, is_main FROM branches WHERE id = ?1",
        params![branch_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no branch with id {branch_id}"))
        }
        other => other.into(),
    })?;
    if is_main != 0 {
        return Err(AppError::validation(
            "the Main draft can't be deleted",
        ));
    }

    if active_branch_id(&conn, &doc_id)?.as_deref() == Some(branch_id.as_str()) {
        let main_id = ensure_main(&conn, &root_path, &doc_id)?;
        let main_content: String = conn.query_row(
            "SELECT content FROM branches WHERE id = ?1",
            params![main_id],
            |row| row.get(0),
        )?;
        document::set_document_content(root, doc_id.clone(), main_content)?;
        set_active(&conn, &doc_id, &main_id)?;
    }

    conn.execute("DELETE FROM branches WHERE id = ?1", params![branch_id])?;
    Ok(())
}

/// One branch with its full body (the diff viewer).
#[tauri::command]
pub fn get_branch(root: String, id: String) -> AppResult<BranchDetail> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let detail: BranchDetail = conn
        .query_row(
            &format!("SELECT {BRANCH_COLS}, content FROM branches WHERE id = ?1"),
            params![id],
            |row| {
                Ok(BranchDetail {
                    id: row.get("id")?,
                    document_id: row.get("document_id")?,
                    name: row.get("name")?,
                    word_count: row.get::<_, i64>("word_count")? as u32,
                    is_main: row.get::<_, i64>("is_main")? != 0,
                    is_active: false,
                    created_at: row.get("created_at")?,
                    updated_at: row.get("updated_at")?,
                    content: row.get("content")?,
                })
            },
        )
        .map_err(|err| match err {
            rusqlite::Error::QueryReturnedNoRows => {
                AppError::not_found(format!("no branch with id {id}"))
            }
            other => other.into(),
        })?;
    let is_active = active_branch_id(&conn, &detail.document_id)?.as_deref() == Some(id.as_str());
    Ok(BranchDetail { is_active, ..detail })
}

fn fetch_meta(conn: &Connection, branch_id: &str) -> AppResult<BranchMeta> {
    let doc_id: String = conn
        .query_row(
            "SELECT document_id FROM branches WHERE id = ?1",
            params![branch_id],
            |row| row.get(0),
        )
        .map_err(|err| match err {
            rusqlite::Error::QueryReturnedNoRows => {
                AppError::not_found(format!("no branch with id {branch_id}"))
            }
            other => other.into(),
        })?;
    let active = active_branch_id(conn, &doc_id)?;
    conn.query_row(
        &format!("SELECT {BRANCH_COLS} FROM branches WHERE id = ?1"),
        params![branch_id],
        |row| meta_from_row(row, &active),
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no branch with id {branch_id}"))
        }
        other => other.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A throwaway novel folder that `open_project_conn` accepts.
    fn temp_project() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("skribsto-branch-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("project.json"), "{}\n").unwrap();
        dir
    }

    fn page_of(root: &str, doc_id: &str) -> String {
        document::get_document(root.to_string(), doc_id.to_string())
            .expect("get")
            .body
    }

    #[test]
    fn branch_lifecycle_creates_switches_and_deletes() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        let node = document::create_document(
            root.clone(),
            None,
            "scene".into(),
            "Scene".into(),
        )
        .expect("create");
        document::set_document_content(root.clone(), node.id.clone(), "Main text.".into())
            .expect("save");

        // First read materialises Main from the file and marks it live.
        let branches = list_branches(root.clone(), node.id.clone()).expect("list");
        assert_eq!(branches.len(), 1);
        assert!(branches[0].is_main && branches[0].is_active);

        // Branch off: the new line copies the page and takes the pointer.
        let darker = create_branch(root.clone(), node.id.clone(), "Darker".into())
            .expect("branch");
        assert!(darker.is_active && !darker.is_main);
        assert_eq!(darker.word_count, 2);

        // Write on the branch…
        document::set_document_content(
            root.clone(),
            node.id.clone(),
            "Darker text.".into(),
        )
        .expect("write on branch");

        // Back to Main: the page reads exactly as it did at the branch point.
        let main = list_branches(root.clone(), node.id.clone())
            .expect("list")
            .into_iter()
            .find(|b| b.is_main)
            .expect("main row");
        switch_branch(root.clone(), node.id.clone(), main.id.clone()).expect("switch");
        assert_eq!(page_of(&root, &node.id), "Main text.\n");

        // Forward again: the branch's edits survived the round trip.
        switch_branch(root.clone(), node.id.clone(), darker.id.clone()).expect("switch");
        assert_eq!(page_of(&root, &node.id), "Darker text.\n");

        // Deleting the live line drops the author onto Main with Main's text.
        delete_branch(root.clone(), darker.id.clone()).expect("delete");
        assert_eq!(page_of(&root, &node.id), "Main text.\n");
        let after = list_branches(root.clone(), node.id.clone()).expect("list");
        assert_eq!(after.len(), 1);
        assert!(after[0].is_main && after[0].is_active);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn branch_names_are_unique_and_main_is_protected() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        let node = document::create_document(
            root.clone(),
            None,
            "scene".into(),
            "Scene".into(),
        )
        .expect("create");
        document::set_document_content(root.clone(), node.id.clone(), "Draft one.".into())
            .expect("save");

        create_branch(root.clone(), node.id.clone(), "Twist".into()).expect("branch");
        let dup = create_branch(root.clone(), node.id.clone(), "twist".into());
        assert!(dup.is_err(), "case-insensitive duplicate must be refused");

        let branches = list_branches(root.clone(), node.id.clone()).expect("list");
        let main = branches.iter().find(|b| b.is_main).expect("main");
        assert!(rename_branch(root.clone(), main.id.clone(), "Renamed".into()).is_err());
        assert!(delete_branch(root.clone(), main.id.clone()).is_err());

        let twist = branches.iter().find(|b| b.name == "Twist").expect("twist");
        let renamed =
            rename_branch(root.clone(), twist.id.clone(), " The Twist ".into()).expect("rename");
        assert_eq!(renamed.name, "The Twist");

        // Another line may not take a name this one already holds, whatever
        // the casing.
        let alt = create_branch(root.clone(), node.id.clone(), "Alt".into()).expect("alt");
        assert!(rename_branch(root.clone(), alt.id.clone(), "the twist".into()).is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn hostile_names_are_refused() {
        assert!(valid_name("   ").is_err());
        assert!(valid_name(&"x".repeat(65)).is_err());
        assert!(valid_name("two\nlines").is_err());
        assert_eq!(valid_name("  Quiet room  ").unwrap(), "Quiet room");
    }
}
