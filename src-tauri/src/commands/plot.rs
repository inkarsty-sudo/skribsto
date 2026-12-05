//! Plot architect: the per-project beat blueprint and scene placements.
//!
//! Beats are an ordered list; a document sits on at most one beat, so
//! reassigning moves it. Every mutation returns the fresh board so the
//! view can refresh in one round trip. The file tree is untouched — the
//! blueprint is metadata beside the binder, never a rewrite of it.

use rusqlite::{params, Connection};

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::models::{PlotBeat, PlotBeatInput, PlotDocument};

/// A blueprint bigger than this is a wall, not a plan.
const MAX_BEATS: usize = 40;

const BEAT_COLS: &str = "id, position, name, intent, summary";

fn valid_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::validation("the beat name is empty"));
    }
    if name.chars().count() > 80 {
        return Err(AppError::validation(
            "the beat name is longer than 80 characters",
        ));
    }
    if name.chars().any(char::is_control) {
        return Err(AppError::validation(
            "the beat name contains control characters",
        ));
    }
    Ok(name.to_string())
}

fn valid_notes(label: &str, text: &str) -> AppResult<String> {
    let text = text.trim();
    if text.chars().count() > 4_000 {
        return Err(AppError::validation(format!(
            "the {label} is longer than 4,000 characters"
        )));
    }
    Ok(text.to_string())
}

/// The whole board: beats in order, each with its assigned documents
/// (binder order; deleted documents never show).
fn fetch_beats(conn: &Connection) -> AppResult<Vec<PlotBeat>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {BEAT_COLS} FROM plot_beats
         ORDER BY position ASC, id ASC"
    ))?;
    let beats: Vec<PlotBeat> = stmt
        .query_map([], |row| {
            Ok(PlotBeat {
                id: row.get("id")?,
                position: row.get::<_, i64>("position")? as u32,
                name: row.get("name")?,
                intent: row.get("intent")?,
                summary: row.get("summary")?,
                documents: Vec::new(),
            })
        })?
        .collect::<Result<_, _>>()?;

    let mut doc_stmt = conn.prepare(
        "SELECT pa.beat_id, d.id, d.title, d.doc_type
           FROM plot_assignments pa
           JOIN documents d ON d.id = pa.document_id
          WHERE d.deleted_at IS NULL
          ORDER BY d.sort_order ASC, d.id ASC",
    )?;
    let rows = doc_stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            PlotDocument {
                id: row.get(1)?,
                title: row.get(2)?,
                doc_type: row.get(3)?,
            },
        ))
    })?;

    let mut by_beat: std::collections::HashMap<String, Vec<PlotDocument>> =
        std::collections::HashMap::new();
    for row in rows {
        let (beat_id, doc) = row?;
        by_beat.entry(beat_id).or_default().push(doc);
    }

    Ok(beats
        .into_iter()
        .map(|mut beat| {
            beat.documents = by_beat.remove(&beat.id).unwrap_or_default();
            beat
        })
        .collect())
}

#[tauri::command]
pub fn list_plot_beats(root: String) -> AppResult<Vec<PlotBeat>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    fetch_beats(&conn)
}

/// Bootstrap or rebuild the blueprint (template or blank). Wipes every
/// beat and assignment — the view only calls this on the empty board or
/// behind an explicit "start over".
#[tauri::command]
pub fn replace_plot_beats(
    root: String,
    beats: Vec<PlotBeatInput>,
) -> AppResult<Vec<PlotBeat>> {
    if beats.len() > MAX_BEATS {
        return Err(AppError::validation(format!(
            "a blueprint holds at most {MAX_BEATS} beats"
        )));
    }
    let mut validated = Vec::with_capacity(beats.len());
    for beat in beats {
        validated.push((
            valid_name(&beat.name)?,
            valid_notes("intent", &beat.intent)?,
            valid_notes("summary", &beat.summary)?,
        ));
    }

    let root_path = expand_tilde(&root);
    let mut conn = open_project_conn(&root_path)?;
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM plot_assignments", [])?;
    tx.execute("DELETE FROM plot_beats", [])?;
    for (index, (name, intent, summary)) in validated.into_iter().enumerate() {
        tx.execute(
            "INSERT INTO plot_beats (id, position, name, intent, summary)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                ulid::Ulid::new().to_string(),
                (index + 1) as i64,
                name,
                intent,
                summary
            ],
        )?;
    }
    tx.commit()?;
    fetch_beats(&conn)
}

#[tauri::command]
pub fn update_plot_beat(
    root: String,
    id: String,
    name: String,
    intent: String,
    summary: String,
) -> AppResult<Vec<PlotBeat>> {
    let name = valid_name(&name)?;
    let intent = valid_notes("intent", &intent)?;
    let summary = valid_notes("summary", &summary)?;

    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let changed = conn.execute(
        "UPDATE plot_beats
         SET name = ?2, intent = ?3, summary = ?4,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![id, name, intent, summary],
    )?;
    if changed == 0 {
        return Err(AppError::not_found(format!("no beat with id {id}")));
    }
    fetch_beats(&conn)
}

/// Append one beat at the end of the blueprint (assignments untouched).
#[tauri::command]
pub fn add_plot_beat(
    root: String,
    name: String,
    intent: String,
    summary: String,
) -> AppResult<Vec<PlotBeat>> {
    let name = valid_name(&name)?;
    let intent = valid_notes("intent", &intent)?;
    let summary = valid_notes("summary", &summary)?;

    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let next_position: i64 = conn.query_row(
        "SELECT COALESCE(MAX(position), 0) + 1 FROM plot_beats",
        [],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO plot_beats (id, position, name, intent, summary)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            ulid::Ulid::new().to_string(),
            next_position,
            name,
            intent,
            summary
        ],
    )?;
    fetch_beats(&conn)
}

/// Slide a beat one step up or down the blueprint.
#[tauri::command]
pub fn move_plot_beat(root: String, id: String, delta: i64) -> AppResult<Vec<PlotBeat>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    let ordered: Vec<String> = {
        let mut stmt =
            conn.prepare("SELECT id FROM plot_beats ORDER BY position ASC, id ASC")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let index = ordered.iter().position(|beat| *beat == id).ok_or_else(|| {
        AppError::not_found(format!("no beat with id {id}"))
    })?;
    let target = (index as i64 + delta).clamp(0, ordered.len() as i64 - 1) as usize;
    if target == index {
        return fetch_beats(&conn);
    }

    let (a, b) = (ordered[index].clone(), ordered[target].clone());
    let position_of = |conn: &Connection, beat_id: &str| -> AppResult<i64> {
        Ok(conn.query_row(
            "SELECT position FROM plot_beats WHERE id = ?1",
            params![beat_id],
            |row| row.get(0),
        )?)
    };
    let a_pos = position_of(&conn, &a)?;
    let b_pos = position_of(&conn, &b)?;
    conn.execute(
        "UPDATE plot_beats SET position = ?2 WHERE id = ?1",
        params![a, b_pos],
    )?;
    conn.execute(
        "UPDATE plot_beats SET position = ?2 WHERE id = ?1",
        params![b, a_pos],
    )?;
    fetch_beats(&conn)
}

#[tauri::command]
pub fn delete_plot_beat(root: String, id: String) -> AppResult<Vec<PlotBeat>> {
    let root_path = expand_tilde(&root);
    let mut conn = open_project_conn(&root_path)?;
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM plot_assignments WHERE beat_id = ?1", params![id])?;
    let removed = tx.execute("DELETE FROM plot_beats WHERE id = ?1", params![id])?;
    if removed == 0 {
        return Err(AppError::not_found(format!("no beat with id {id}")));
    }
    tx.commit()?;
    fetch_beats(&conn)
}

/// Put a document on a beat (`None` lifts it back off). Reassigning
/// moves the document — one scene, one beat.
#[tauri::command]
pub fn assign_document_to_beat(
    root: String,
    document_id: String,
    beat_id: Option<String>,
) -> AppResult<Vec<PlotBeat>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    conn.query_row(
        "SELECT 1 FROM documents WHERE id = ?1 AND deleted_at IS NULL",
        params![document_id],
        |row| row.get::<_, i64>(0),
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no document with id {document_id}"))
        }
        other => other.into(),
    })?;

    match &beat_id {
        Some(beat) => {
            conn.query_row(
                "SELECT 1 FROM plot_beats WHERE id = ?1",
                params![beat],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|err| match err {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::not_found(format!("no beat with id {beat}"))
                }
                other => other.into(),
            })?;
            conn.execute(
                "INSERT INTO plot_assignments (document_id, beat_id)
                 VALUES (?1, ?2)
                 ON CONFLICT(document_id) DO UPDATE SET
                   beat_id = excluded.beat_id,
                   assigned_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                params![document_id, beat],
            )?;
        }
        None => {
            conn.execute(
                "DELETE FROM plot_assignments WHERE document_id = ?1",
                params![document_id],
            )?;
        }
    }

    fetch_beats(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_project() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("skribsto-plot-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("project.json"), "{}\n").unwrap();
        dir
    }

    fn input(name: &str) -> PlotBeatInput {
        PlotBeatInput {
            name: name.to_string(),
            intent: String::new(),
            summary: String::new(),
        }
    }

    #[test]
    fn blueprint_lifecycle_orders_moves_and_cascades() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        let beats =
            replace_plot_beats(root.clone(), vec![input("Setup"), input("Turn"), input("End")])
                .expect("bootstrap");
        assert_eq!(beats.len(), 3);
        assert_eq!(beats[0].name, "Setup");
        assert_eq!(beats[2].position, beats[0].position + 2);

        // Move the last beat up two places: it lands first, the beat it
        // skipped past keeps the middle.
        let moved = move_plot_beat(root.clone(), beats[2].id.clone(), -2).expect("move");
        assert_eq!(moved[0].name, "End");
        assert_eq!(moved[1].name, "Turn");
        assert_eq!(moved[2].name, "Setup");

        // Assign a scene, then delete its beat — the assignment goes too.
        let node = crate::commands::document::create_document(
            root.clone(),
            None,
            "scene".into(),
            "Scene".into(),
        )
        .expect("create doc");
        let with_doc =
            assign_document_to_beat(root.clone(), node.id.clone(), Some(moved[1].id.clone()))
                .expect("assign");
        assert_eq!(with_doc[1].documents.len(), 1);
        assert_eq!(with_doc[1].documents[0].id, node.id);

        // Reassigning moves the document; lifting it clears the board.
        let reassigned =
            assign_document_to_beat(root.clone(), node.id.clone(), Some(moved[2].id.clone()))
                .expect("reassign");
        assert!(reassigned[1].documents.is_empty());
        assert_eq!(reassigned[2].documents.len(), 1);
        let lifted =
            assign_document_to_beat(root.clone(), node.id.clone(), None).expect("lift");
        assert!(lifted.iter().all(|beat| beat.documents.is_empty()));

        // Deleting a beat leaves the others in place.
        let after_delete = delete_plot_beat(root.clone(), moved[0].id.clone()).expect("delete");
        assert_eq!(after_delete.len(), 2);
        assert!(after_delete.iter().all(|beat| beat.name != "End"));

        assert!(delete_plot_beat(root.clone(), "missing".into()).is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn names_and_notes_are_validated() {
        assert!(valid_name("   ").is_err());
        assert!(valid_name(&"x".repeat(81)).is_err());
        assert!(valid_name("two\nlines").is_err());
        assert_eq!(valid_name("  The Turn  ").unwrap(), "The Turn");
        assert!(valid_notes("intent", &"y".repeat(4_001)).is_err());
    }
}
