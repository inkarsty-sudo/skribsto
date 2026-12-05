//! Story Bible (Codex) CRUD and relationship links.
//!
//! Entries live as Markdown files under `codex/` (name/type/aliases/summary/
//! inject/traits in frontmatter, rich notes as the body); `index.db` mirrors
//! them and is rebuilt by re-indexing, same as manuscripts.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, Row};

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::fs::markdown::{Frontmatter, FmValue};
use crate::models::{
    BibleSuggestion, CodexEntry, CodexEntryType, CodexLink, EntryAppearance, InjectMode,
};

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
    if let Some(image) = entry.image_path.as_deref().filter(|path| !path.is_empty()) {
        // The file is the single rendered artifact — reindex reads this back.
        fm.set("image", image.to_string());
    }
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

/// Allowed portrait/map extensions (lowercased on check).
pub(crate) const IMAGE_EXTS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];
const MAX_IMAGE_BYTES: u64 = 8 * 1024 * 1024;

pub(crate) fn mime_for(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

/// Resolve a stored `image_path` to an absolute file inside
/// `codex/assets/` — nothing outside that folder is ever read.
fn image_file(root: &std::path::Path, image_path: &str) -> Option<std::path::PathBuf> {
    if !image_path.starts_with("codex/assets/") || image_path.contains("..") {
        return None;
    }
    let path = root.join(image_path);
    path.is_file().then_some(path)
}

/// Attach an image (portrait, map, diagram) to an entry: copied into
/// `codex/assets/<id>.<ext>` and recorded in both the row and the
/// entry's Markdown, so reindexing and sync roundtrip it.
#[tauri::command]
pub fn set_codex_image(root: String, id: String, source_path: String) -> AppResult<CodexEntry> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let entry = fetch_entry(&conn, &id)?;
    if !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(AppError::validation("invalid entry id"));
    }
    let source = expand_tilde(&source_path);
    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_lowercase)
        .filter(|value| IMAGE_EXTS.contains(&value.as_str()))
        .ok_or_else(|| AppError::validation("use a PNG, JPEG or WebP image"))?;
    let meta = std::fs::metadata(&source)
        .map_err(|_| AppError::validation("that image file cannot be read"))?;
    if !meta.is_file() {
        return Err(AppError::validation("that image path is not a file"));
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err(AppError::validation("images are capped at 8 MB"));
    }

    let assets = root_path.join("codex").join("assets");
    std::fs::create_dir_all(&assets)?;
    let filename = format!("{id}.{ext}");
    let target = assets.join(&filename);
    let same_file = matches!(
        (std::fs::canonicalize(&source), std::fs::canonicalize(&target)),
        (Ok(a), Ok(b)) if a == b
    );
    if !same_file {
        std::fs::copy(&source, &target)
            .map_err(|_| AppError::validation("the image could not be copied into the book"))?;
    }
    // Drop the previous asset if we own it.
    if let Some(old) = entry.image_path.as_deref() {
        if old.starts_with("codex/assets/") && !old.contains("..") {
            let _ = std::fs::remove_file(root_path.join(old));
        }
    }

    let image_path = format!("codex/assets/{filename}");
    conn.execute(
        "UPDATE codex_entries
         SET image_path = ?2,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![id, image_path],
    )?;
    let entry = fetch_entry(&conn, &id)?;
    write_entry_file(&root_path, &entry)?;
    Ok(entry)
}

/// Lift the image off an entry (file removed, row and Markdown updated).
#[tauri::command]
pub fn clear_codex_image(root: String, id: String) -> AppResult<CodexEntry> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let entry = fetch_entry(&conn, &id)?;
    if let Some(old) = entry.image_path.as_deref() {
        if old.starts_with("codex/assets/") && !old.contains("..") {
            let _ = std::fs::remove_file(root_path.join(old));
        }
    }
    conn.execute(
        "UPDATE codex_entries
         SET image_path = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![id],
    )?;
    let entry = fetch_entry(&conn, &id)?;
    write_entry_file(&root_path, &entry)?;
    Ok(entry)
}

/// The entry's image as a data URL (CSP already allows `data:`). A
/// missing or unreadable file reads as no image, never an error.
#[tauri::command]
pub fn get_codex_image(root: String, id: String) -> AppResult<Option<String>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let entry = fetch_entry(&conn, &id)?;
    let Some(image_path) = entry.image_path else {
        return Ok(None);
    };
    let Some(file) = image_file(&root_path, &image_path) else {
        return Ok(None);
    };
    let bytes = std::fs::read(&file)?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Ok(None);
    }
    let ext = file
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_lowercase)
        .unwrap_or_default();
    Ok(Some(format!(
        "data:{};base64,{}",
        mime_for(&ext),
        crate::commands::sync::encode_base64(&bytes)
    )))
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
    // No substring filtering is needed: the word-boundary matcher in
    // count_mentions already refuses "Ann" inside "Anna" (the following
    // letter is alphanumeric), and dropping shorter needles would blind
    // the scan to legitimate standalone mentions like "El".
    let mut needles: Vec<String> = vec![entry.name.trim().to_lowercase()];
    let aliases: Vec<String> =
        serde_json::from_str(&entry.aliases_json).unwrap_or_default();
    for alias in aliases {
        let trimmed = alias.trim().to_lowercase();
        if !trimmed.is_empty() && !needles.contains(&trimmed) {
            needles.push(trimmed);
        }
    }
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

// ---------------------------------------------------------------------------
// Living Story Bible (wishlist #803): scan the manuscript for prominent
// orphan names that deserve a codex entry, suggest them, and let the author
// accept (one click) or dismiss (persisted) each candidate. The book stays
// the truth — suggestions are recomputed from the prose on every scan.
// ---------------------------------------------------------------------------

/// Hard cap on the suggestion list shown in the panel.
const MAX_SUGGESTIONS: usize = 12;
/// A single-word candidate must appear at least this many times to be
/// suggested; multi-word names ("Iron Concord") qualify on first sight.
const MIN_SINGLE_MENTIONS: u32 = 2;
/// Longest run of consecutive capitalised words treated as one name.
const MAX_RUN_WORDS: usize = 4;
/// Context window (chars) kept around a candidate's first mention.
const SNIPPET_AFTER: usize = 120;

/// Words that are never candidates on their own: pronouns, function words,
/// sentence-adverbs, interjections, titles, chapter furniture, numbers.
/// Lowercased; compared against lowercased runs.
const STOP_CAPS: &[&str] = &[
    // pronouns & determiners
    "i", "me", "my", "mine", "he", "she", "his", "her", "him", "it", "its",
    "we", "us", "our", "ours", "you", "your", "yours", "they", "them",
    "their", "theirs", "this", "that", "these", "those", "there", "here",
    "where", "when", "how", "why", "what", "who", "whom", "whose",
    // articles, conjunctions, prepositions
    "a", "an", "the", "and", "but", "or", "nor", "so", "yet", "as", "of",
    "in", "on", "at", "to", "for", "by", "with", "from", "into", "onto",
    "off", "out", "over", "under", "up", "down", "again", "once",
    // verb fragments & contractions
    "is", "are", "was", "were", "be", "been", "being", "am", "do", "does",
    "did", "done", "have", "has", "had", "not", "no", "yes", "all", "any",
    "both", "each", "few", "more", "most", "other", "others", "such",
    "only", "own", "same", "too", "very", "don't", "doesn't", "isn't",
    "aren't", "wasn't", "weren't", "can't", "won't", "wouldn't",
    "shouldn't", "couldn't", "ain't", "he's", "she's", "it's", "we're",
    "they're", "you're", "you've", "we've", "they've", "that's", "what's",
    "let's", "i'm", "i've", "i'll",
    // modals & adverbs opening a sentence (months like "may"/"march" stay
    // candidates on purpose — a dismissal is one click, a missed name forever)
    "could", "would", "should", "will", "might", "must",
    "actually", "soon", "later", "finally", "eventually", "meanwhile",
    "afterwards", "afterward", "however", "therefore", "thus", "moreover",
    "furthermore", "nevertheless", "although", "though", "instead",
    "anyway", "also", "perhaps", "maybe", "probably", "certainly",
    "surely", "obviously", "clearly", "exactly", "indeed", "somehow",
    "somewhere", "anywhere", "then", "twice", "suddenly", "yesterday",
    "tomorrow", "today", "tonight", "everything", "something", "nothing",
    "anything", "someone", "everyone", "nobody", "everybody", "much",
    "many",
    // interjections & address
    "oh", "ah", "eh", "hmm", "hey", "hello", "hi", "okay", "ok", "well",
    "now", "please", "thanks", "thank", "welcome", "sorry", "excuse",
    "pardon", "dear",
    // titles (single-word runs only — "Lord Vashkire" survives)
    "mr", "mrs", "ms", "dr", "sir", "lord", "lady", "madam", "monsieur",
    "madame", "mademoiselle", "professor", "saint",
    // chapter furniture
    "chapter", "part", "book", "volume", "page", "scene", "prologue",
    "epilogue", "interlude", "appendix", "excerpt",
    // numbers as words
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "twenty", "thirty", "forty",
    "fifty", "hundred", "thousand", "million", "first", "second", "third",
    // French sentence-openers
    "je", "tu", "il", "elle", "nous", "vous", "ils", "elles", "on", "se",
    "sa", "son", "ses", "mon", "ma", "mes", "ton", "ta", "tes", "notre",
    "vos", "me", "te", "lui", "y", "en", "ce", "cet", "cette", "ces",
    "mais", "et", "donc", "ni", "car", "si", "comme", "quand", "lorsque",
    "alors", "ensuite", "puis", "enfin", "cependant", "pourtant",
    "toutefois", "néanmoins", "maintenant", "toujours", "jamais",
    "encore", "souvent", "parfois", "déjà", "soudain", "tout", "toute",
    "tous", "toutes", "oui", "non", "bon", "bien", "voici", "voilà",
    "hier", "demain", "aujourd'hui", "beaucoup", "plusieurs", "tellement",
    "hé", "que", "qui", "dont", "où", "quoi", "est", "sont", "été", "ont",
    "avait", "était", "plus", "moins", "très", "est-ce",
];

/// Subset of [`STOP_CAPS`] allowed to open a multi-word run. Titles and
/// personal-address words are excluded here so "Lord Vashkire" survives
/// while "He entered" does not.
const FIRST_STOP: &[&str] = &[
    "i", "me", "my", "mine", "he", "she", "his", "her", "him", "it", "its",
    "we", "us", "our", "ours", "you", "your", "yours", "they", "them",
    "their", "theirs", "this", "that", "these", "those", "there", "here",
    "where", "when", "how", "why", "what", "who", "whom", "whose", "a",
    "an", "the", "and", "but", "or", "nor", "so", "yet", "as", "of", "in",
    "on", "at", "to", "for", "by", "with", "from", "into", "onto", "off",
    "out", "over", "under", "up", "down", "again", "once", "is", "are",
    "was", "were", "be", "been", "being", "am", "do", "does", "did",
    "done", "have", "has", "had", "not", "no", "yes", "all", "any",
    "both", "each", "few", "more", "most", "other", "others", "such",
    "only", "own", "same", "too", "very", "don't", "doesn't", "isn't",
    "aren't", "wasn't", "weren't", "can't", "won't", "wouldn't",
    "shouldn't", "couldn't", "ain't", "he's", "she's", "it's", "we're",
    "they're", "you're", "you've", "we've", "they've", "that's",
    "what's", "let's", "i'm", "i've", "i'll", "could", "would", "should",
    "will", "might", "must", "actually", "soon", "later", "finally",
    "eventually", "meanwhile", "afterwards", "afterward", "however",
    "therefore", "thus", "moreover", "furthermore", "nevertheless",
    "although", "though", "instead", "anyway", "also", "perhaps",
    "maybe", "probably", "certainly", "surely", "obviously", "clearly",
    "exactly", "indeed", "somehow", "somewhere", "anywhere", "then",
    "twice", "suddenly", "yesterday", "tomorrow", "today", "tonight",
    "everything", "something", "nothing", "anything", "someone",
    "everyone", "nobody", "everybody", "much", "many",
    "oh", "ah", "eh", "hmm", "hey", "hello", "hi", "okay", "ok",
    "well", "now", "please", "thanks", "thank", "welcome", "sorry",
    "excuse", "pardon", "dear", "chapter", "part", "book", "volume",
    "page", "scene", "prologue", "epilogue", "interlude", "appendix",
    "excerpt", "one", "two", "three", "four", "five", "six", "seven",
    "eight", "nine", "ten", "eleven", "twelve", "thirteen", "twenty",
    "thirty", "forty", "fifty", "hundred", "thousand", "million",
    "first", "second", "third", "je", "tu", "il", "elle", "nous", "vous",
    "ils", "elles", "on", "se", "sa", "son", "ses", "mon", "ma", "mes",
    "ton", "ta", "tes", "notre", "vos", "me", "te", "lui", "y", "en",
    "ce", "cet", "cette", "ces", "mais", "et", "donc", "ni", "car", "si",
    "comme", "quand", "lorsque", "alors", "ensuite", "puis", "enfin",
    "cependant", "pourtant", "toutefois", "néanmoins", "maintenant",
    "toujours", "jamais", "encore", "souvent", "parfois", "déjà",
    "soudain", "tout", "toute", "tous", "toutes", "oui", "non", "bon",
    "bien", "voici", "voilà", "hier", "demain", "aujourd'hui", "beaucoup",
    "plusieurs", "tellement", "hé", "que", "qui", "dont", "où", "quoi",
    "est", "sont", "été", "ont", "avait", "était", "plus", "moins",
    "très",
];

/// Leading articles are dropped when forming a candidate key so "The Iron
/// Concord" and "Iron Concord" merge into one suggestion.
const ARTICLES: &[&str] = &["the", "a", "an", "le", "la", "les", "un", "une", "du", "de", "des"];

/// A word token from the prose, with byte offsets for snippet extraction.
struct WordRef<'a> {
    text: &'a str,
    start: usize,
    end: usize,
    capped: bool,
}

/// Tokenise prose into words: runs of alphanumerics, keeping internal
/// apostrophes and hyphens ("d'Ardenne", "Jean-Luc", "O'Brien") so names
/// survive intact. Trailing punctuation is trimmed off each token.
fn words_in(text: &str) -> Vec<WordRef<'_>> {
    let is_join = |c: char| c == '\'' || c == '’' || c == '-';
    let mut words = Vec::new();
    let mut start: Option<usize> = None;
    let mut end: Option<usize> = None;
    let mut prev_alnum = false;
    for (idx, c) in text.char_indices() {
        let joins = is_join(c)
            && prev_alnum
            && text[idx + c.len_utf8()..]
                .starts_with(|n: char| n.is_alphanumeric());
        if c.is_alphanumeric() || joins {
            if start.is_none() {
                start = Some(idx);
            }
            end = Some(idx + c.len_utf8());
            prev_alnum = true;
        } else {
            if let (Some(s), Some(e)) = (start.take(), end.take()) {
                if let Some(w) = push_word(text, s, e) {
                    words.push(w);
                }
            }
            prev_alnum = false;
        }
    }
    if let (Some(s), Some(e)) = (start, end) {
        if let Some(w) = push_word(text, s, e) {
            words.push(w);
        }
    }
    words
}

/// Trim edge punctuation off a raw token; returns `None` when nothing
/// word-like remains (a stray quote, a lone hyphen...).
fn push_word(text: &str, s: usize, e: usize) -> Option<WordRef<'_>> {
    let raw = &text[s..e];
    let trimmed = raw.trim_matches(|c: char| c == '\'' || c == '’' || c == '-');
    if trimmed.is_empty() {
        return None;
    }
    let leading = raw.len() - raw.trim_start_matches(|c: char| c == '\'' || c == '’' || c == '-').len();
    let start = s + leading;
    Some(WordRef {
        text: trimmed,
        start,
        end: start + trimmed.len(),
        capped: trimmed.chars().next().is_some_and(|c| c.is_uppercase()),
    })
}

/// Maximal runs of consecutive capitalised words on one line — the shape
/// prose gives proper names. Runs longer than [`MAX_RUN_WORDS`] are cut.
fn candidate_runs(text: &str) -> Vec<Vec<&str>> {
    let words = words_in(text);
    let mut runs = Vec::new();
    let mut i = 0;
    while i < words.len() {
        if !words[i].capped || words[i].text.chars().count() < 2 {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < words.len() && j - i < MAX_RUN_WORDS {
            if !words[j].capped || words[j].text.chars().count() < 2 {
                break;
            }
            let gap = &text[words[j - 1].end..words[j].start];
            if gap.contains('\n') || !gap.chars().all(char::is_whitespace) {
                break;
            }
            j += 1;
        }
        runs.push(words[i..j].iter().map(|w| w.text).collect());
        i = j;
    }
    runs
}

/// Lowercase a run into its candidate key, or `None` when the run is noise.
fn run_key(words: &[&str]) -> Option<String> {
    if words.is_empty() {
        return None;
    }
    let mut lowered: Vec<String> = words.iter().map(|w| w.to_lowercase()).collect();
    while lowered.len() > 1 && ARTICLES.contains(&lowered[0].as_str()) {
        lowered.remove(0);
    }
    for w in &lowered {
        if w.chars().any(|c| c.is_numeric()) {
            return None; // "B-29", "C-3PO": codenames, not names.
        }
    }
    if lowered.len() == 1 {
        let w = lowered[0].as_str();
        if w.chars().count() < 3 || STOP_CAPS.contains(&w) {
            return None;
        }
    } else if FIRST_STOP.contains(&lowered[0].as_str()) {
        return None;
    }
    let key = lowered.join(" ");
    if key.chars().count() < 3 {
        return None;
    }
    Some(key)
}

/// Word list of a name with articles stripped, for coverage comparisons.
fn key_words(name: &str) -> Vec<String> {
    let mut words: Vec<String> = name
        .to_lowercase()
        .split_whitespace()
        .map(|w| w.to_string())
        .filter(|w| !w.is_empty())
        .collect();
    while words.len() > 1 && ARTICLES.contains(&words[0].as_str()) {
        words.remove(0);
    }
    words
}

/// Is `needle` a consecutive phrase inside `hay`? (Word-level, not
/// substring — "king" does not match "kingdom".)
fn phrase_in(hay: &[String], needle: &[String]) -> bool {
    !needle.is_empty() && needle.len() <= hay.len() && hay.windows(needle.len()).any(|w| w == needle)
}

/// First word-boundary match of `needle` in the lowered text, as a char
/// index, or `None`.
fn find_first(lowered: &[char], needle: &[char]) -> Option<usize> {
    if needle.is_empty() || needle.len() > lowered.len() {
        return None;
    }
    for i in 0..=(lowered.len() - needle.len()) {
        if lowered[i..i + needle.len()] != needle[..] {
            continue;
        }
        let before_ok = i == 0 || !lowered[i - 1].is_alphanumeric();
        let end = i + needle.len();
        let after_ok = end == lowered.len() || !lowered[end].is_alphanumeric();
        if before_ok && after_ok {
            return Some(i);
        }
    }
    None
}

/// All word-boundary matches (count only) — the counting twin of
/// [`find_first`], used instead of [`count_mentions`] because the candidate
/// scan needs per-document char offsets for snippets too.
fn count_all(lowered: &[char], needle: &[char]) -> u32 {
    let mut total = 0u32;
    if needle.is_empty() || needle.len() > lowered.len() {
        return 0;
    }
    for i in 0..=(lowered.len() - needle.len()) {
        if lowered[i..i + needle.len()] != needle[..] {
            continue;
        }
        let before_ok = i == 0 || !lowered[i - 1].is_alphanumeric();
        let end = i + needle.len();
        let after_ok = end == lowered.len() || !lowered[end].is_alphanumeric();
        if before_ok && after_ok {
            total += 1;
        }
    }
    total
}

/// A short window of prose around a candidate's first mention, whitespace
/// collapsed and ellipsised, for the suggestion row.
fn snippet(raw: &str, at: usize, needle_chars: usize) -> String {
    let raw_chars: Vec<char> = raw.chars().collect();
    if at + needle_chars > raw_chars.len() {
        return String::new();
    }
    let mut start = at;
    while start > 0 && !raw_chars[start - 1].is_whitespace() {
        start -= 1;
    }
    let mut end = at + needle_chars;
    while end < raw_chars.len() && !raw_chars[end].is_whitespace() {
        end += 1;
    }
    let mut stop = end;
    let mut extra = 0;
    while stop < raw_chars.len() && extra < SNIPPET_AFTER {
        stop += 1;
        extra += 1;
    }
    let mut collapsed = String::new();
    let mut last_ws = false;
    for c in &raw_chars[start..stop] {
        if c.is_whitespace() {
            if !last_ws && !collapsed.is_empty() {
                collapsed.push(' ');
            }
            last_ws = true;
        } else {
            collapsed.push(*c);
            last_ws = false;
        }
    }
    let mut out = collapsed.trim().to_string();
    if start > 0 {
        out.insert(0, '…');
    }
    if stop < raw_chars.len() {
        out.push('…');
    }
    if out.chars().count() > 200 {
        out = out.chars().take(199).collect::<String>() + "…";
    }
    out
}

/// Every prominent orphan name in the manuscript: capitalised runs that are
/// not already covered by a codex entry (name or alias, either direction)
/// and not dismissed by the author. Ranked by mentions, then documents.
#[tauri::command]
pub fn bible_suggestions(root: String) -> AppResult<Vec<BibleSuggestion>> {
    let dir = expand_tilde(&root);
    let conn = open_project_conn(&dir)?;

    let mut dismissed: HashSet<String> = HashSet::new();
    {
        let mut stmt = conn.prepare("SELECT key FROM bible_dismissals")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for key in rows {
            dismissed.insert(key?);
        }
    }

    // Coverage: every name and alias already in the Bible.
    let mut entry_phrases: Vec<Vec<String>> = Vec::new();
    {
        let mut stmt = conn.prepare("SELECT name, aliases_json FROM codex_entries")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (name, aliases_json) = row?;
            entry_phrases.push(key_words(&name));
            let aliases: Vec<String> = serde_json::from_str(&aliases_json).unwrap_or_default();
            for alias in aliases {
                let words = key_words(&alias);
                if !words.is_empty() {
                    entry_phrases.push(words);
                }
            }
        }
    }

    let mut stmt = conn.prepare(
        "SELECT title, file_path FROM documents
          WHERE deleted_at IS NULL AND doc_type != 'research' AND file_path != ''
          ORDER BY sort_order",
    )?;
    let docs: Vec<(String, String)> = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);

    struct Candidate {
        key: String,
        surface: String,
        words: usize,
        mentions: u32,
        docs: u32,
        sample: String,
        first_doc: String,
    }
    let mut candidates: Vec<Candidate> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();

    for (title, file_path) in &docs {
        let Ok(raw) = std::fs::read_to_string(dir.join(file_path)) else {
            continue; // Unwritten page or missing file.
        };
        let lowered = raw.to_lowercase();
        // `to_lowercase` can change the char count (e.g. Turkish İ); when it
        // does, offsets no longer map back and snippets are skipped.
        let low_chars: Vec<char> = lowered.chars().collect();
        let offsets_ok = low_chars.len() == raw.chars().count();

        // A key is counted once per document even when the run shows up
        // several times in it — count_all already covers every occurrence.
        let mut counted_here: HashSet<String> = HashSet::new();
        for run in candidate_runs(&raw) {
            let Some(key) = run_key(&run) else {
                continue;
            };
            if counted_here.contains(&key) {
                continue;
            }
            let needle: Vec<char> = key.chars().collect();
            let count = count_all(&low_chars, &needle);
            if count == 0 {
                continue;
            }
            counted_here.insert(key.clone());
            if let Some(&pos) = index.get(&key) {
                candidates[pos].mentions += count;
                candidates[pos].docs += 1;
                continue;
            }
            let sample = if offsets_ok {
                find_first(&low_chars, &needle)
                    .map(|at| snippet(&raw, at, needle.len()))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            index.insert(
                key.clone(),
                candidates.len(),
            );
            candidates.push(Candidate {
                key,
                surface: run.join(" "),
                words: run.len(),
                mentions: count,
                docs: 1,
                sample,
                first_doc: title.clone(),
            });
        }
    }

    let mut survivors: Vec<Candidate> = candidates
        .into_iter()
        .filter(|c| !dismissed.contains(&c.key))
        .filter(|c| c.mentions >= MIN_SINGLE_MENTIONS || c.words >= 2)
        .filter(|c| {
            let words: Vec<String> = c.key.split(' ').map(str::to_string).collect();
            !entry_phrases
                .iter()
                .any(|e| phrase_in(e, &words) || phrase_in(&words, e))
        })
        .collect();
    survivors.sort_by(|a, b| {
        b.mentions
            .cmp(&a.mentions)
            .then(b.docs.cmp(&a.docs))
            .then(a.key.cmp(&b.key))
    });
    survivors.truncate(MAX_SUGGESTIONS);

    Ok(survivors
        .into_iter()
        .map(|c| BibleSuggestion {
            name: c.surface,
            key: c.key,
            mentions: c.mentions,
            docs: c.docs,
            sample: c.sample,
            first_doc: c.first_doc,
        })
        .collect())
}

/// Best-guess codex type for an accepted suggestion. Titles and two-word
/// personal names read as characters; place/faction keywords decide the
/// rest. The author can always retype the entry afterwards.
fn infer_type(name: &str) -> CodexEntryType {
    const PERSON_TITLES: &[&str] = &[
        "lord", "lady", "king", "queen", "prince", "princess", "sir",
        "madam", "monsieur", "madame", "commander", "captain", "general",
        "colonel", "major", "ser", "knight", "doctor", "professor",
        "father", "mother", "sister", "brother", "aunt", "uncle", "master",
        "miss", "maester", "emperor", "empress", "sultan", "pharaoh",
        "cardinal", "bishop", "judge", "sergeant", "corporal", "private",
    ];
    const PLACE_WORDS: &[&str] = &[
        "city", "town", "village", "castle", "keep", "fort", "fortress",
        "citadel", "palace", "manor", "estate", "island", "mountain",
        "mount", "hill", "river", "stream", "forest", "woods", "grove",
        "valley", "canyon", "desert", "sea", "ocean", "lake", "coast",
        "bay", "cape", "cliff", "harbor", "harbour", "port", "dock",
        "road", "street", "avenue", "boulevard", "square", "plaza",
        "market", "bazaar", "temple", "shrine", "cathedral", "church",
        "mosque", "monastery", "abbey", "tower", "bridge", "hall", "inn",
        "tavern", "camp", "field", "farm", "garden", "park", "district",
        "quarter", "province", "region", "kingdom", "realm", "land",
        "country", "nation", "world", "cave", "cavern", "mine", "quarry",
        "ruins", "landing", "holdfast", "stronghold", "sanctuary",
    ];
    const FACTION_WORDS: &[&str] = &[
        "court", "guild", "house", "order", "syndicate", "clan", "tribe",
        "empire", "republic", "union", "pact", "council", "brigade",
        "company", "legion", "band", "sect", "cult", "academy", "school",
        "college", "university", "institute", "bank", "fellowship",
        "brotherhood", "sisterhood", "society", "alliance", "coalition",
        "league", "confederation", "federation", "dominion", "throne",
        "crown", "concord", "compact", "cartel", "mafia", "gang", "crew",
        "fleet", "navy", "army", "regiment", "battalion", "squadron",
        "troop",
    ];

    let words = key_words(name);
    if words.is_empty() {
        return CodexEntryType::Custom;
    }
    let first = words[0].as_str();
    let last = words[words.len() - 1].as_str();
    if PERSON_TITLES.contains(&first) {
        return CodexEntryType::Character;
    }
    if PLACE_WORDS.contains(&first) || PLACE_WORDS.contains(&last) {
        return CodexEntryType::Location;
    }
    if FACTION_WORDS.contains(&first) || FACTION_WORDS.contains(&last) {
        return CodexEntryType::Faction;
    }
    CodexEntryType::Character
}

/// Accept a suggestion: create the codex entry in one click with an
/// inferred type. The name then stops being suggested (coverage filter).
#[tauri::command]
pub fn accept_bible_suggestion(root: String, name: String) -> AppResult<CodexEntry> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::validation("the suggested name is empty"));
    }
    if trimmed.chars().count() > 120 {
        return Err(AppError::validation(
            "that name is too long for a Story Bible entry",
        ));
    }
    let type_str = match infer_type(trimmed) {
        CodexEntryType::Character => "character",
        CodexEntryType::Location => "location",
        CodexEntryType::Item => "item",
        CodexEntryType::Faction => "faction",
        CodexEntryType::Subplot => "subplot",
        CodexEntryType::Rule => "rule",
        CodexEntryType::Promise => "promise",
        CodexEntryType::Custom => "custom",
    };
    create_codex(root, type_str.to_string(), trimmed.to_string())
}

/// Hide a candidate for good: stored by key so the dismissal survives
/// re-scans of the manuscript.
#[tauri::command]
pub fn dismiss_bible_suggestion(root: String, key: String) -> AppResult<()> {
    let key = key.trim();
    if key.is_empty() || key.chars().count() > 200 {
        return Err(AppError::validation("that suggestion key is not usable"));
    }
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute(
        "INSERT OR IGNORE INTO bible_dismissals (key) VALUES (?1)",
        params![key],
    )?;
    Ok(())
}

/// Bring back every dismissed candidate ("undo all dismissals").
#[tauri::command]
pub fn restore_bible_suggestions(root: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute("DELETE FROM bible_dismissals", [])?;
    Ok(())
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

    /// A novel folder with a full project.json (reindex reads the meta).
    fn temp_novel() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("skribsto-codex-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            "{\"title\":\"T\",\"author\":\"A\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"updatedAt\":\"2026-01-01T00:00:00.000Z\"}\n",
        )
        .unwrap();
        dir
    }

    #[test]
    fn images_roundtrip_and_clear() {
        let dir = temp_novel();
        let root = dir.to_string_lossy().to_string();
        let entry =
            create_codex(root.clone(), "location".into(), "The Bridge".into()).unwrap();

        let source =
            std::env::temp_dir().join(format!("portrait-{}.png", ulid::Ulid::new()));
        std::fs::write(&source, b"png-ish bytes for the roundtrip").unwrap();

        let updated =
            set_codex_image(root.clone(), entry.id.clone(), source.to_string_lossy().into())
                .expect("set");
        let image_path = updated.image_path.expect("image_path set");
        assert!(image_path.starts_with("codex/assets/"));
        assert!(dir.join(&image_path).is_file());

        // The Markdown carries the key, so reindex roundtrips it.
        let md = std::fs::read_to_string(dir.join(&updated.file_path)).unwrap();
        assert!(md.contains("image:"));
        crate::commands::project::reindex_internal(&dir).expect("reindex");
        let after = get_codex(root.clone(), entry.id.clone()).expect("refetch");
        assert_eq!(after.image_path.as_deref(), Some(image_path.as_str()));

        // Data URL out; clear removes file and field.
        let url = get_codex_image(root.clone(), entry.id.clone())
            .expect("get")
            .expect("data url");
        assert!(url.starts_with("data:image/png;base64,"));

        let cleared = clear_codex_image(root.clone(), entry.id.clone()).expect("clear");
        assert!(cleared.image_path.is_none());
        assert!(!dir.join(&image_path).exists());
        assert!(get_codex_image(root, entry.id).expect("get after clear").is_none());

        std::fs::remove_file(&source).ok();
        std::fs::remove_dir_all(&dir).ok();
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

    #[test]
    fn candidates_catch_names_and_ignore_noise() {
        let text = "Aran Morveil entered. The Silver Court watched.\n\
                    He said nothing. Suddenly, the hour struck. One morning, \
                    the Iron Concord agreed.\nChapter Two begins here.";
        let keys: Vec<String> = candidate_runs(text)
            .iter()
            .filter_map(|r| run_key(r))
            .collect();
        assert!(keys.contains(&"aran morveil".to_string()));
        assert!(keys.contains(&"silver court".to_string()));
        assert!(keys.contains(&"iron concord".to_string()));
        // Sentence-opening noise never becomes a candidate.
        assert!(!keys.contains(&"he".to_string()));
        assert!(!keys.contains(&"suddenly".to_string()));
        assert!(!keys.contains(&"one".to_string()));
        assert!(!keys.contains(&"chapter two".to_string()));
        // Runs never span a line break.
        assert!(!keys.iter().any(|k| k.contains("struck")));
    }

    #[test]
    fn apostrophes_and_hyphens_survive_tokenising() {
        let text = "D'Ardenne met Jean-Luc and O'Brien at the gate.";
        let keys: Vec<String> = candidate_runs(text)
            .iter()
            .filter_map(|r| run_key(r))
            .collect();
        assert!(keys.contains(&"d'ardenne".to_string()));
        assert!(keys.contains(&"jean-luc".to_string()));
        assert!(keys.contains(&"o'brien".to_string()));
    }

    #[test]
    fn snippet_extracts_a_context_window() {
        // Longer than SNIPPET_AFTER so the window truncates on both ends.
        let raw = "Aran Morveil entered the hall quietly while the guards \
                   looked the other way, and the Iron Concord watched him \
                   from the far gallery windows of the old palace where \
                   nothing ever stayed hidden for long.";
        let lowered: Vec<char> = raw.to_lowercase().chars().collect();
        let needle: Vec<char> = "aran morveil".chars().collect();
        let at = find_first(&lowered, &needle).unwrap();
        let s = snippet(raw, at, needle.len());
        assert!(s.starts_with("Aran Morveil entered")); // No leading ellipsis.
        assert!(s.ends_with('…')); // Truncated: more prose follows.

        let needle2: Vec<char> = "iron concord".chars().collect();
        let at2 = find_first(&lowered, &needle2).unwrap();
        let s2 = snippet(raw, at2, needle2.len());
        assert!(s2.starts_with('…')); // Mid-text: leading ellipsis.
        assert!(s2.contains("Iron Concord"));
    }

    #[test]
    fn infer_type_guesses_sensibly() {
        assert_eq!(infer_type("Lord Vashkire"), CodexEntryType::Character);
        assert_eq!(infer_type("the Silver Court"), CodexEntryType::Faction);
        assert_eq!(infer_type("House Vashkire"), CodexEntryType::Faction);
        assert_eq!(infer_type("Winter Keep"), CodexEntryType::Location);
        assert_eq!(infer_type("Aran Morveil"), CodexEntryType::Character);
        // Articles are stripped before guessing.
        assert_eq!(infer_type("The Iron Concord"), CodexEntryType::Faction);
    }

    #[test]
    fn suggestions_hide_covered_and_dismissed_names() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        {
            let conn = open_project_conn(&dir).unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path)
                 VALUES ('d1', 'chapter', 'One', 1, 'ch1.md')",
                [],
            )
            .unwrap();
        }
        std::fs::write(
            dir.join("ch1.md"),
            "Aran Morveil entered the hall. The Iron Concord watched from the \
             gallery.\nAran Morveil said nothing. The Iron Concord agreed.",
        )
        .unwrap();

        let suggestions = bible_suggestions(root.clone()).unwrap();
        let keys: Vec<&str> = suggestions.iter().map(|s| s.key.as_str()).collect();
        assert!(keys.contains(&"aran morveil"));
        assert!(keys.contains(&"iron concord"));
        let aran = suggestions.iter().find(|s| s.key == "aran morveil").unwrap();
        assert_eq!(aran.mentions, 2);
        assert_eq!(aran.first_doc, "One");
        assert!(aran.sample.contains("Aran Morveil"));

        // An entry named "Aran" covers "Aran Morveil" (phrase containment).
        create_codex(root.clone(), "character".into(), "Aran".into()).unwrap();
        let suggestions = bible_suggestions(root.clone()).unwrap();
        assert!(!suggestions.iter().any(|s| s.key == "aran morveil"));
        assert!(suggestions.iter().any(|s| s.key == "iron concord"));

        // Dismissals persist across scans; restore brings them back.
        dismiss_bible_suggestion(root.clone(), "iron concord".into()).unwrap();
        let suggestions = bible_suggestions(root.clone()).unwrap();
        assert!(!suggestions.iter().any(|s| s.key == "iron concord"));
        restore_bible_suggestions(root.clone()).unwrap();
        let suggestions = bible_suggestions(root.clone()).unwrap();
        assert!(suggestions.iter().any(|s| s.key == "iron concord"));
    }

    #[test]
    fn accept_creates_the_entry_and_stops_suggesting() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        {
            let conn = open_project_conn(&dir).unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, sort_order, file_path)
                 VALUES ('d1', 'chapter', 'One', 1, 'ch1.md')",
                [],
            )
            .unwrap();
        }
        std::fs::write(
            dir.join("ch1.md"),
            "The Iron Concord rose. The Iron Concord marched. History waited.",
        )
        .unwrap();

        let entry = accept_bible_suggestion(root.clone(), "The Iron Concord".into()).unwrap();
        assert_eq!(entry.entry_type, CodexEntryType::Faction);
        assert_eq!(entry.name, "The Iron Concord");

        let suggestions = bible_suggestions(root.clone()).unwrap();
        assert!(!suggestions.iter().any(|s| s.key == "iron concord"));

        // Junk input is rejected, not stored.
        assert!(accept_bible_suggestion(root, "   ".into()).is_err());
    }
}
