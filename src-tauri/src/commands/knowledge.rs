//! Knowledge & Secrets Engine: who knows what, and where it was revealed.
//!
//! The matrix is deliberately small: items (secrets, facts, foreshadows) and
//! per-character stances on them. A stance row only exists for a real stance
//! — "unknown" is the absence of a row — so the CHECK constraint stays
//! honest and the common case costs nothing. Deleting an item cascades its
//! states; deleting a character does the same from the codex side.
//!
//! Nothing here talks to the AI engine yet; the Continuity Guardian will
//! consult this table in a later batch to flag a character acting on
//! knowledge they shouldn't have.

use std::collections::BTreeMap;
use std::path::PathBuf;

use rusqlite::{params, Connection};

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::models::{KnowledgeCell, KnowledgeItem, KnowledgeMatrix};

const KINDS: [&str; 3] = ["secret", "fact", "foreshadow"];
const STATUSES: [&str; 2] = ["suspects", "knows"];

fn validate_kind(kind: &str) -> AppResult<()> {
    if KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(AppError::validation(format!(
            "unknown knowledge kind \"{kind}\""
        )))
    }
}

fn fetch_item(conn: &Connection, id: &str) -> AppResult<KnowledgeItem> {
    conn.query_row(
        "SELECT id, title, kind, summary, created_at, updated_at
           FROM knowledge_items WHERE id = ?1",
        params![id],
        |row| {
            Ok(KnowledgeItem {
                id: row.get(0)?,
                title: row.get(1)?,
                kind: row.get(2)?,
                summary: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        },
    )
    .map_err(|_| AppError::not_found("no such knowledge item"))
}

/// The whole matrix: items plus character → item → cell, in one round trip.
#[tauri::command]
pub fn list_knowledge(root: String) -> AppResult<KnowledgeMatrix> {
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;

    let mut stmt = conn.prepare(
        "SELECT id, title, kind, summary, created_at, updated_at
           FROM knowledge_items
          ORDER BY kind, title",
    )?;
    let items = stmt
        .query_map([], |row| {
            Ok(KnowledgeItem {
                id: row.get(0)?,
                title: row.get(1)?,
                kind: row.get(2)?,
                summary: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();

    let mut stmt = conn.prepare(
        "SELECT character_id, item_id, status, revealed_in, updated_at
           FROM knowledge_states",
    )?;
    let mut states: BTreeMap<String, BTreeMap<String, KnowledgeCell>> =
        BTreeMap::new();
    for row in stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
        ))
    })? {
        let (character_id, item_id, status, revealed_in, updated_at) = row?;
        states
            .entry(character_id)
            .or_default()
            .insert(
                item_id,
                KnowledgeCell {
                    status,
                    revealed_in,
                    updated_at,
                },
            );
    }
    Ok(KnowledgeMatrix { items, states })
}

#[tauri::command]
pub fn create_knowledge_item(
    root: String,
    title: String,
    kind: String,
    summary: String,
) -> AppResult<KnowledgeItem> {
    validate_kind(&kind)?;
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::validation("the item needs a title"));
    }
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;
    let id = ulid::Ulid::new().to_string();
    conn.execute(
        "INSERT INTO knowledge_items (id, title, kind, summary)
         VALUES (?1, ?2, ?3, ?4)",
        params![id, title, kind, summary.trim()],
    )?;
    fetch_item(&conn, &id)
}

#[tauri::command]
pub fn update_knowledge_item(
    root: String,
    id: String,
    title: String,
    kind: String,
    summary: String,
) -> AppResult<KnowledgeItem> {
    validate_kind(&kind)?;
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::validation("the item needs a title"));
    }
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;
    let affected = conn.execute(
        "UPDATE knowledge_items
            SET title = ?2, kind = ?3, summary = ?4,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?1",
        params![id, title, kind, summary.trim()],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("no such knowledge item"));
    }
    fetch_item(&conn, &id)
}

#[tauri::command]
pub fn delete_knowledge_item(root: String, id: String) -> AppResult<()> {
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;
    conn.execute("DELETE FROM knowledge_items WHERE id = ?1", params![id])?;
    Ok(())
}

/// Set a character's stance on an item. Upserts; the revealed_in note is
/// replaced wholesale so the UI never has to merge strings.
#[tauri::command]
pub fn set_knowledge_status(
    root: String,
    item_id: String,
    character_id: String,
    status: String,
    revealed_in: String,
) -> AppResult<()> {
    if !STATUSES.contains(&status.as_str()) {
        return Err(AppError::validation(format!(
            "unknown knowledge status \"{status}\""
        )));
    }
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;

    let item_exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM knowledge_items WHERE id = ?1",
        params![item_id],
        |r| r.get(0),
    )?;
    if item_exists == 0 {
        return Err(AppError::not_found("no such knowledge item"));
    }
    // The matrix's columns are characters, full stop: only codex character
    // entries may hold a stance.
    let entry_type: Option<String> = conn
        .query_row(
            "SELECT entry_type FROM codex_entries WHERE id = ?1",
            params![character_id],
            |r| r.get(0),
        )
        .ok();
    match entry_type.as_deref() {
        None => return Err(AppError::not_found("no such codex entry")),
        Some("character") => {}
        Some(_) => {
            return Err(AppError::validation(
                "only characters can hold knowledge",
            ))
        }
    }

    conn.execute(
        "INSERT INTO knowledge_states (item_id, character_id, status, revealed_in)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(item_id, character_id) DO UPDATE SET
            status = excluded.status,
            revealed_in = excluded.revealed_in,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![item_id, character_id, status, revealed_in.trim()],
    )?;
    Ok(())
}

/// Drop a stance back to "unknown" (the absence of a row).
#[tauri::command]
pub fn clear_knowledge_status(
    root: String,
    item_id: String,
    character_id: String,
) -> AppResult<()> {
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;
    conn.execute(
        "DELETE FROM knowledge_states WHERE item_id = ?1 AND character_id = ?2",
        params![item_id, character_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A throwaway novel folder with a complete ProjectMeta — reindex and
    /// friends read it strictly.
    fn temp_project() -> PathBuf {
        let dir = std::env::temp_dir()
            .join(format!("skribsto-knowledge-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"Test Novel","author":"CI","createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        dir
    }

    fn seed_character(root: &str, name: &str) -> String {
        let dir = expand_tilde(root);
        let conn = open_project_conn(&dir).unwrap();
        let id = ulid::Ulid::new().to_string();
        conn.execute(
            "INSERT INTO codex_entries
               (id, entry_type, name, aliases_json, summary, traits_json, notes,
                inject_mode, file_path)
             VALUES (?1, 'character', ?2, '[]', '', '{}', '', 'onMention', ?3)",
            params![id, name, format!("codex/{id}.md")],
        )
        .unwrap();
        id
    }

    fn matrix(root: &str) -> KnowledgeMatrix {
        list_knowledge(root.to_string()).unwrap()
    }

    #[test]
    fn the_matrix_cycles_and_validates() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        let hero = seed_character(&root, "Elara");
        let rival = seed_character(&root, "Corvin");

        // Empty matrix on a fresh project.
        let m = matrix(&root);
        assert!(m.items.is_empty());
        assert!(m.states.is_empty());

        // Validation first: nothing slips through.
        assert!(create_knowledge_item(root.clone(), "  ".into(), "secret".into(), "".into()).is_err());
        assert!(create_knowledge_item(root.clone(), "x".into(), "rumor".into(), "".into()).is_err());
        let item = create_knowledge_item(
            root.clone(),
            "The letter was forged".into(),
            "secret".into(),
            "Corvin wrote it".into(),
        )
        .unwrap();
        assert_eq!(item.title, "The letter was forged");
        assert_eq!(item.kind, "secret");

        // Unknown → suspects → knows, with the note surviving an update.
        set_knowledge_status(
            root.clone(), item.id.clone(), hero.clone(), "suspects".into(), "".into(),
        )
        .unwrap();
        set_knowledge_status(
            root.clone(), item.id.clone(), hero.clone(), "knows".into(), "ch. 12".into(),
        )
        .unwrap();
        set_knowledge_status(
            root.clone(), item.id.clone(), rival.clone(), "knows".into(), "the letter".into(),
        )
        .unwrap();

        let m = matrix(&root);
        assert_eq!(m.items.len(), 1);
        let hero_cell = &m.states[&hero][&item.id];
        assert_eq!(hero_cell.status, "knows");
        assert_eq!(hero_cell.revealed_in, "ch. 12");
        assert_eq!(m.states[&rival][&item.id].status, "knows");

        // Bad status, bad item, bad character: all rejected.
        assert!(set_knowledge_status(
            root.clone(), item.id.clone(), hero.clone(), "certain".into(), "".into()
        )
        .is_err());
        assert!(set_knowledge_status(
            root.clone(), "nope".into(), hero.clone(), "knows".into(), "".into()
        )
        .is_err());
        assert!(set_knowledge_status(
            root.clone(), item.id.clone(), "nope".into(), "knows".into(), "".into()
        )
        .is_err());

        // Clearing drops the row back to unknown.
        clear_knowledge_status(root.clone(), item.id.clone(), hero.clone()).unwrap();
        let m = matrix(&root);
        assert!(!m.states.contains_key(&hero));
        assert!(m.states.contains_key(&rival));

        // Update and delete.
        let updated = update_knowledge_item(
            root.clone(), item.id.clone(), "The letter".into(), "fact".into(), "".into(),
        )
        .unwrap();
        assert_eq!(updated.kind, "fact");
        assert!(update_knowledge_item(
            root.clone(), "nope".into(), "x".into(), "fact".into(), "".into()
        )
        .is_err());
        delete_knowledge_item(root.clone(), item.id.clone()).unwrap();
        let m = matrix(&root);
        assert!(m.items.is_empty());
    }

    #[test]
    fn states_cascade_with_items_and_characters() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        let hero = seed_character(&root, "Elara");
        let item =
            create_knowledge_item(root.clone(), "s".into(), "fact".into(), "".into())
                .unwrap();
        set_knowledge_status(
            root.clone(), item.id.clone(), hero.clone(), "knows".into(), "".into(),
        )
        .unwrap();

        // Deleting the item takes its states with it…
        delete_knowledge_item(root.clone(), item.id.clone()).unwrap();
        let m = matrix(&root);
        assert!(m.states.is_empty());

        // …and so does deleting the character (codex side, cascade).
        let item2 =
            create_knowledge_item(root.clone(), "s2".into(), "secret".into(), "".into())
                .unwrap();
        set_knowledge_status(
            root.clone(), item2.id.clone(), hero.clone(), "suspects".into(), "".into(),
        )
        .unwrap();
        let conn = open_project_conn(&expand_tilde(&root)).unwrap();
        conn.execute("DELETE FROM codex_entries WHERE id = ?1", params![hero])
            .unwrap();
        drop(conn);
        let m = matrix(&root);
        assert!(!m.states.contains_key(&hero));
        assert_eq!(m.items.len(), 1);
        // Only characters hold knowledge: a location entry is refused.
        let conn = open_project_conn(&expand_tilde(&root)).unwrap();
        let loc = ulid::Ulid::new().to_string();
        conn.execute(
            "INSERT INTO codex_entries
               (id, entry_type, name, aliases_json, summary, traits_json, notes,
                inject_mode, file_path)
             VALUES (?1, 'location', 'The Coast', '[]', '', '{}', '', 'onMention', ?2)",
            params![loc, format!("codex/{loc}.md")],
        )
        .unwrap();
        drop(conn);
        assert!(set_knowledge_status(
            root.clone(), item2.id.clone(), loc, "knows".into(), "".into()
        )
        .is_err());
    }
}