//! Story Bible (Codex) CRUD and relationship links.
//!
//! Entries live as Markdown files under `codex/` (name/type/aliases/summary/
//! inject/traits in frontmatter, rich notes as the body); `index.db` mirrors
//! them and is rebuilt by re-indexing, same as manuscripts.

use rusqlite::{params, Connection, Row};

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::fs::markdown::{Frontmatter, FmValue};
use crate::models::{CodexEntry, CodexEntryType, CodexLink, EntryAppearance, InjectMode};

const CODEX_COLS: &str = "id, entry_type, name, aliases_json, summary, traits_json, \
                          notes, inject_mode, image_path, file_path, created_at, updated_at";

const ENTRY_TYPES: [&str; 8] = [
    "character",
    "location",
    "item",
    "faction",
    "subplot",
    "rule",
    "promise",
    "custom",
];
const INJECT_MODES: [&str; 3] = ["always", "onMention", "never"];

fn row_to_entry(row: &Row) -> rusqlite::Result<CodexEntry> {
    Ok(CodexEntry {
        id: row.get("id")?,
        entry_type: match row.get::<_, String>("entry_type")?.as_str() {
            "location" => CodexEntryType::Location,
            "item" => CodexEntryType::Item,
            "faction" => CodexEntryType::Faction,
            "subplot" => CodexEntryType::Subplot,
            "rule" => CodexEntryType::Rule,
            "promise" => CodexEntryType::Promise,
            "custom" => CodexEntryType::Custom,
            _ => CodexEntryType::Character,
        },
        name: row.get("name")?,
        aliases_json: row.get("aliases_json")?,
        summary: row.get("summary")?,
        traits_json: row.get("traits_json")?,
        notes: row.get("notes")?,
        inject_mode: match row.get::<_, String>("inject_mode")?.as_str() {
            "always" => InjectMode::Always,
            "never" => InjectMode::Never,
            _ => InjectMode::OnMention,
        },
        image_path: row.get("image_path")?,
        file_path: row.get("file_path")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn fetch_entry(conn: &Connection, id: &str) -> AppResult<CodexEntry> {
    let sql = format!("SELECT {CODEX_COLS} FROM codex_entries WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_entry).map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no codex entry with id {id}"))
        }
        other => other.into(),
    })
}

fn entry_frontmatter(entry: &CodexEntry) -> AppResult<Frontmatter> {
    let mut fm = Frontmatter::new();
    fm.set("name", entry.name.clone());
    fm.set("type", entry_type_str(&entry.entry_type));
    fm.set("inject", inject_mode_str(&entry.inject_mode));
    fm.set("summary", entry.summary.clone());
    fm.set_list("aliases", serde_json::from_str(&entry.aliases_json)?);
    let traits: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(&entry.traits_json)?;
    if !traits.is_empty() {
        let pairs: Vec<(String, String)> = traits
            .iter()
            .map(|(key, value)| {
                let text = match value {
                    serde_json::Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                (key.clone(), text)
            })
            .collect();
        fm.insert("traits".to_string(), FmValue::Map(pairs));
    }
    Ok(fm)
}

fn entry_type_str(value: &CodexEntryType) -> &'static str {
    match value {
        CodexEntryType::Character => "character",
        CodexEntryType::Location => "location",
        CodexEntryType::Item => "item",
        CodexEntryType::Faction => "faction",
        CodexEntryType::Subplot => "subplot",
        CodexEntryType::Rule => "rule",
        CodexEntryType::Promise => "promise",
        CodexEntryType::Custom => "custom",
    }
}

fn inject_mode_str(value: &InjectMode) -> &'static str {
    match value {
        InjectMode::Always => "always",
        InjectMode::OnMention => "onMention",
        InjectMode::Never => "never",
    }
}

fn write_entry_file(root: &std::path::Path, entry: &CodexEntry) -> AppResult<()> {
    let path = root.join(&entry.file_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let fm = entry_frontmatter(entry)?;
    std::fs::write(&path, crate::fs::markdown::render(&fm, &entry.notes))?;
    Ok(())
}

#[tauri::command]
pub fn list_codex(root: String) -> AppResult<Vec<CodexEntry>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {CODEX_COLS} FROM codex_entries ORDER BY entry_type, name"
    ))?;
    let rows = stmt.query_map([], row_to_entry)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

#[tauri::command]
pub fn get_codex(root: String, id: String) -> AppResult<CodexEntry> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    fetch_entry(&conn, &id)
}

#[tauri::command]
pub fn create_codex(root: String, entry_type: String, name: String) -> AppResult<CodexEntry> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    if !ENTRY_TYPES.contains(&entry_type.as_str()) {
        return Err(AppError::validation(format!(
            "unknown codex type \"{entry_type}\""
        )));
    }
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("the entry needs a name"));
    }
    let id = ulid::Ulid::new().to_string();
    let file_path = format!("codex/{id}.md");
    conn.execute(
        "INSERT INTO codex_entries
           (id, entry_type, name, aliases_json, summary, traits_json, notes,
            inject_mode, file_path, created_at, updated_at)
         VALUES (?1, ?2, ?3, '[]', '', '{}', '', 'onMention', ?4,
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        params![id, entry_type, name, file_path],
    )?;
    let entry = fetch_entry(&conn, &id)?;
    write_entry_file(&root_path, &entry)?;
    Ok(entry)
}

/// Full-state save: the frontend sends the whole entry, which keeps merge
/// semantics simple and makes the file the single rendered artifact.
#[tauri::command]
pub fn update_codex(
    root: String,
    id: String,
    name: String,
    entry_type: String,
    summary: String,
    aliases: Vec<String>,
    inject: String,
    traits_json: String,
    notes: String,
) -> AppResult<CodexEntry> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut entry = fetch_entry(&conn, &id)?;

    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("the entry needs a name"));
    }
    if !ENTRY_TYPES.contains(&entry_type.as_str()) {
        return Err(AppError::validation(format!(
            "unknown codex type \"{entry_type}\""
        )));
    }
    let inject_normalized = if inject.eq_ignore_ascii_case("onmention") {
        "onMention"
    } else {
        inject.as_str()
    };
    if !INJECT_MODES.contains(&inject_normalized) {
        return Err(AppError::validation(format!(
            "unknown inject mode \"{inject}\""
        )));
    }
    // Validate JSON shapes before touching disk.
    serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&traits_json)?;

    entry.name = name;
    entry.entry_type = match entry_type.as_str() {
        "location" => CodexEntryType::Location,
        "item" => CodexEntryType::Item,
        "faction" => CodexEntryType::Faction,
        "subplot" => CodexEntryType::Subplot,
        "custom" => CodexEntryType::Custom,
        _ => CodexEntryType::Character,
    };
    entry.summary = summary;
    entry.aliases_json = serde_json::to_string(&aliases)?;
    entry.traits_json = traits_json;
    entry.notes = notes;
    entry.inject_mode = match inject.as_str() {
        "always" => InjectMode::Always,
        "never" => InjectMode::Never,
        _ => InjectMode::OnMention,
    };

    conn.execute(
        "UPDATE codex_entries
         SET name = ?2, entry_type = ?3, summary = ?4, aliases_json = ?5,
             traits_json = ?6, notes = ?7, inject_mode = ?8,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![
            entry.id,
            entry.name,
            entry_type_str(&entry.entry_type),
            entry.summary,
            entry.aliases_json,
            entry.traits_json,
            entry.notes,
            inject_mode_str(&entry.inject_mode),
        ],
    )?;
    write_entry_file(&root_path, &entry)?;
    Ok(fetch_entry(&conn, &id)?)
}

#[tauri::command]
pub fn delete_codex(root: String, id: String) -> AppResult<()> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let entry = fetch_entry(&conn, &id)?;
    conn.execute("DELETE FROM codex_entries WHERE id = ?1", params![id])?;
    let path = root_path.join(&entry.file_path);
    if path.is_file() {
        std::fs::remove_file(&path)?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_codex_links(root: String) -> AppResult<Vec<CodexLink>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let mut stmt = conn.prepare(
        "SELECT source_id, target_id, relation_label FROM codex_links ORDER BY source_id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(CodexLink {
            source_id: row.get(0)?,
            target_id: row.get(1)?,
            relation_label: row.get(2)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

#[tauri::command]
pub fn link_codex(
    root: String,
    source_id: String,
    target_id: String,
    relation_label: String,
) -> AppResult<()> {
    if source_id == target_id {
        return Err(AppError::validation("an entry cannot link to itself"));
    }
    let label = relation_label.trim();
    if label.is_empty() {
        return Err(AppError::validation("the relationship needs a label"));
    }
    let conn = open_project_conn(&expand_tilde(&root))?;
    fetch_entry(&conn, &source_id)?;
    fetch_entry(&conn, &target_id)?;
    conn.execute(
        "INSERT OR IGNORE INTO codex_links (source_id, target_id, relation_label)
         VALUES (?1, ?2, ?3)",
        params![source_id, target_id, label],
    )?;
    Ok(())
}

#[tauri::command]
pub fn unlink_codex(
    root: String,
    source_id: String,
    target_id: String,
    relation_label: String,
) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute(
        "DELETE FROM codex_links
         WHERE source_id = ?1 AND target_id = ?2 AND relation_label = ?3",
        params![source_id, target_id, relation_label],
    )?;
    Ok(())
}

/// Count word-boundary-safe occurrences of every needle. The text must be
/// pre-lowercased; the boundary check uses Unicode alphanumerics so accented
/// names behave in French as well as English.
fn count_mentions(lowered: &str, needles: &[String]) -> u32 {
    let chars: Vec<char> = lowered.chars().collect();
    let mut total = 0u32;
    for needle in needles {
        let nchars: Vec<char> = needle.chars().collect();
        if nchars.is_empty() || nchars.len() > chars.len() {
            continue;
        }
        for i in 0..=(chars.len() - nchars.len()) {
            if chars[i..i + nchars.len()] != nchars[..] {
                continue;
            }
            let before_ok = i == 0 || !chars[i - 1].is_alphanumeric();
            let end = i + nchars.len();
            let after_ok = end == chars.len() || !chars[end].is_alphanumeric();
            if before_ok && after_ok {
                total += 1;
            }
        }
    }
    total
}

/// Scan the whole book for mentions of one Story Bible entry (its name plus
/// every alias) and report where it shows up. Story prose lives in `.md`
/// files, so this reads them from disk; research notes and trashed documents
/// are skipped. Cheap at book scale — a few megabytes, one pass.
#[tauri::command]
pub fn entry_mentions(root: String, entry_id: String) -> AppResult<Vec<EntryAppearance>> {
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;
    let entry = fetch_entry(&conn, &entry_id)?;

    // Needles: the name plus every alias, lowercased and de-duplicated.
    // Longest first, then drop any needle contained in a longer one so
    // "Ann" never double-counts inside "Anna".
    let mut candidates: Vec<String> = vec![entry.name.trim().to_lowercase()];
    let aliases: Vec<String> =
        serde_json::from_str(&entry.aliases_json).unwrap_or_default();
    for alias in aliases {
        let trimmed = alias.trim().to_lowercase();
        if !trimmed.is_empty() && !candidates.contains(&trimmed) {
            candidates.push(trimmed);
        }
    }
    candidates.sort_by_key(|candidate| std::cmp::Reverse(candidate.chars().count()));
    candidates.dedup();
    let needles: Vec<String> = candidates
        .iter()
        .filter(|needle| {
            !candidates.iter().any(|other| {
                other.as_str() != needle.as_str()
                    && other.contains(needle.as_str())
            })
        })
        .cloned()
        .collect();
    if needles.is_empty() {
        return Ok(Vec::new());
    }

    let mut stmt = conn.prepare(
        "SELECT id, title, doc_type, file_path FROM documents
          WHERE deleted_at IS NULL AND doc_type != 'research' AND file_path != ''
          ORDER BY sort_order",
    )?;
    let docs = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;

    let mut appearances = Vec::new();
    for doc in docs {
        let (doc_id, title, doc_type, file_path) = doc?;
        let Ok(raw) = std::fs::read_to_string(dir.join(&file_path)) else {
            continue; // Unwritten page or missing file: zero mentions.
        };
        let count = count_mentions(&raw.to_lowercase(), &needles);
        if count > 0 {
            appearances.push(EntryAppearance {
                doc_id,
                title,
                doc_type,
                count,
            });
        }
    }
    Ok(appearances)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A throwaway novel folder that `open_project_conn` accepts.
    fn temp_project() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("skribsto-codex-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("project.json"), "{}\n").unwrap();
        dir
    }

    #[test]
    fn rule_and_promise_types_round_trip() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        let rule = create_codex(root.clone(), "rule".into(), "No resurrection".into()).unwrap();
        assert_eq!(rule.entry_type, CodexEntryType::Rule);
        let promise =
            create_codex(root.clone(), "promise".into(), "The locket".into()).unwrap();
        assert_eq!(promise.entry_type, CodexEntryType::Promise);

        // The .md file on disk records the widened type.
        let file = std::fs::read_to_string(dir.join(&rule.file_path)).unwrap();
        assert!(file.contains("rule"));

        assert!(create_codex(root, "wizard".into(), "X".into()).is_err());
    }

    #[test]
    fn migration_five_preserves_data_and_widens_types() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        // Build the database exactly as v0.1.5 left it: schema version 4,
        // two entries, one link between them.
        let db_path = crate::commands::project::project_db_path(&dir);
        std::fs::create_dir_all(db_path.parent().unwrap()).unwrap();
        {
            let conn = rusqlite::Connection::open(&db_path).unwrap();
            for migration in &crate::db::MIGRATIONS[..4] {
                conn.execute_batch(migration.sql).unwrap();
            }
            conn.pragma_update(None, "user_version", 4).unwrap();
            conn.execute(
                "INSERT INTO codex_entries (id, entry_type, name, file_path)
                 VALUES ('e1', 'character', 'Elara', 'codex/e1.md')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO codex_entries (id, entry_type, name, file_path)
                 VALUES ('e2', 'location', 'The Bridge', 'codex/e2.md')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO codex_links (source_id, target_id, relation_label)
                 VALUES ('e1', 'e2', 'crosses')",
                [],
            )
            .unwrap();
        }

        // Reopening through the normal path runs migration 5: entries and
        // links must survive the table rebuild untouched.
        let entries = list_codex(root.clone()).unwrap();
        assert_eq!(entries.len(), 2);
        let links = list_codex_links(root.clone()).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].relation_label, "crosses");

        // The widened CHECK accepts the new types.
        let rule =
            create_codex(root.clone(), "rule".into(), "No resurrection".into()).unwrap();
        assert_eq!(rule.entry_type, CodexEntryType::Rule);

        // ON DELETE CASCADE still fires after the rebuild: linking the new
        // entry and deleting it must take the link with it.
        {
            let conn = open_project_conn(&dir).unwrap();
            conn.execute(
                "INSERT INTO codex_links (source_id, target_id, relation_label)
                 VALUES (?1, 'e1', 'forbids')",
                params![rule.id],
            )
            .unwrap();
            conn.execute("DELETE FROM codex_entries WHERE id = ?1", params![rule.id])
                .unwrap();
            let remaining: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM codex_links WHERE source_id = ?1 OR target_id = ?1",
                    params![rule.id],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(remaining, 0);
        }
    }

    #[test]
    fn entry_mentions_scans_the_book() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        let entry =
            create_codex(root.clone(), "character".into(), "Elara".into()).unwrap();

        // An alias pair plus the document zoo: two story chapters, one
        // trashed scene, one research note.
        {
            let conn = open_project_conn(&dir).unwrap();
            conn.execute(
                "UPDATE codex_entries SET aliases_json = '[\"El\", \"Lara\"]' WHERE id = ?1",
                params![entry.id],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path)
                 VALUES ('d1', 'chapter', 'One', 1, 'manuscript/one.md')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path)
                 VALUES ('d2', 'chapter', 'Two', 2, 'manuscript/two.md')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path, deleted_at)
                 VALUES ('d3', 'scene', 'Gone', 3, 'manuscript/gone.md', '2024-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path)
                 VALUES ('d4', 'research', 'Notes', 4, 'research/notes.md')",
                [],
            )
            .unwrap();
        }
        std::fs::create_dir_all(dir.join("manuscript")).unwrap();
        std::fs::create_dir_all(dir.join("research")).unwrap();
        std::fs::write(
            dir.join("manuscript/one.md"),
            "Elara crossed the bridge. ELARA waited. elara smiled.\n",
        )
        .unwrap();
        std::fs::write(dir.join("manuscript/two.md"), "Nothing here but Lara and El.\n")
            .unwrap();
        std::fs::write(dir.join("manuscript/gone.md"), "Elara everywhere in the trash.\n")
            .unwrap();
        std::fs::write(dir.join("research/notes.md"), "Elara research notes.\n").unwrap();

        let report = entry_mentions(root, entry.id).unwrap();
        // Case-insensitive in d1 (3), aliases in d2 (2); trashed and
        // research never appear.
        assert_eq!(report.len(), 2);
        assert_eq!(report[0].doc_id, "d1");
        assert_eq!(report[0].count, 3);
        assert_eq!(report[1].doc_id, "d2");
        assert_eq!(report[1].count, 2);
    }

    #[test]
    fn substring_aliases_do_not_double_count() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        let entry =
            create_codex(root.clone(), "character".into(), "Anna".into()).unwrap();
        {
            let conn = open_project_conn(&dir).unwrap();
            conn.execute(
                "UPDATE codex_entries SET aliases_json = '[\"Ann\"]' WHERE id = ?1",
                params![entry.id],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path)
                 VALUES ('d1', 'chapter', 'One', 1, 'manuscript/one.md')",
                [],
            )
            .unwrap();
        }
        std::fs::create_dir_all(dir.join("manuscript")).unwrap();
        // "Anna" twice; the shorter alias must not fire inside it, and a
        // word-boundary miss ("Annabelle") must not count either.
        std::fs::write(
            dir.join("manuscript/one.md"),
            "Anna walked. anna ran. Annabelle watched.\n",
        )
        .unwrap();

        let report = entry_mentions(root, entry.id).unwrap();
        assert_eq!(report.len(), 1);
        assert_eq!(report[0].count, 2);
    }
}
