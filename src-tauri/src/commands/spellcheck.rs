//! Spellcheck support: the on-disk dictionary cache and the per-project
//! personal dictionary (words the author chose to ignore).
//!
//! The dictionaries themselves are fetched by the frontend from a public
//! GitHub repository (one `.aff` + one `.dic` per language); this module
//! caches the downloaded pair in the OS cache directory so switching
//! languages back never re-downloads, and keeps the ignore list in the
//! project database.

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::db::xdg_paths;
use crate::error::{AppError, AppResult};

/// Language codes accepted on disk: `fr`, `en-GB`, `es-MX`… Anything else is
/// refused, so a hostile lang string can never escape the cache directory.
fn sanitize_lang(lang: &str) -> AppResult<String> {
    let lang = lang.trim();
    let ok = lang.len() >= 2
        && lang.len() <= 12
        && lang
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !ok {
        return Err(AppError::validation(
            "that language code is not usable for a dictionary cache",
        ));
    }
    Ok(lang.to_string())
}

fn cache_subdir(lang: &str) -> AppResult<std::path::PathBuf> {
    let lang = sanitize_lang(lang)?;
    Ok(xdg_paths()?.cache_dir.join("spellcheck").join(lang))
}

/// The cached dictionary pair for a language, if an earlier download left
/// one. A missing half counts as missing — never serve a broken pair.
#[tauri::command]
pub fn read_cached_dictionary(lang: String) -> AppResult<Option<(String, String)>> {
    let dir = cache_subdir(&lang)?;
    let read = |name: &str| -> AppResult<Option<String>> {
        match std::fs::read_to_string(dir.join(name)) {
            Ok(text) => Ok(Some(text)),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(AppError::Io(err)),
        }
    };
    let aff = read("index.aff")?;
    let dic = read("index.dic")?;
    Ok(match (aff, dic) {
        (Some(aff), Some(dic)) => Some((aff, dic)),
        _ => None,
    })
}

/// Store a freshly downloaded pair under the OS cache directory.
#[tauri::command]
pub fn save_cached_dictionary(lang: String, aff: String, dic: String) -> AppResult<()> {
    if aff.is_empty() || dic.is_empty() {
        return Err(AppError::validation(
            "an empty dictionary pair was refused",
        ));
    }
    let dir = cache_subdir(&lang)?;
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join("index.aff"), aff)?;
    std::fs::write(dir.join("index.dic"), dic)?;
    Ok(())
}

/// Words this project agreed to stop flagging (lowercased on the way in).
#[tauri::command]
pub fn list_spell_ignores(root: String) -> AppResult<Vec<String>> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    let mut stmt = conn.prepare("SELECT word FROM spell_ignores ORDER BY word")?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
    let mut words = Vec::new();
    for word in rows {
        words.push(word?);
    }
    Ok(words)
}

#[tauri::command]
pub fn add_spell_ignore(root: String, word: String) -> AppResult<()> {
    let word = word.trim().to_lowercase();
    if word.is_empty() || word.chars().count() > 64 || !word.chars().all(|c| c.is_alphanumeric() || c == '\'' || c == '’' || c == '-' || c == ' ') {
        return Err(AppError::validation("that word is not ignorable"));
    }
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute(
        "INSERT OR IGNORE INTO spell_ignores (word) VALUES (?1)",
        params![word],
    )?;
    Ok(())
}

#[tauri::command]
pub fn clear_spell_ignores(root: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute("DELETE FROM spell_ignores", [])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_dictionaries_round_trip_and_refuse_hostile_langs() {
        // Real language codes are short (`es-MX`, `en-US`); the fixture must
        // fit the same budget the sanitizer allows. Suffix from the ULID's
        // RANDOM half — its time prefix is constant for ~9 hours, which made
        // the failure-mirror step's second `cargo test` collide with the
        // files the first run had just saved.
        let id = ulid::Ulid::new().to_string();
        let lang = format!("test-{}", &id[10..17]);
        let cached = read_cached_dictionary(lang.clone());
        let dir = cache_subdir(&lang).unwrap_or_default();
        let listing: Vec<String> = std::fs::read_dir(&dir)
            .map(|entries| {
                entries
                    .filter_map(|entry| entry.ok().map(|e| e.file_name().to_string_lossy().to_string()))
                    .collect()
            })
            .unwrap_or_default();
        assert!(
            matches!(&cached, Ok(None)),
            "fresh lang {lang} should have no cache; dir={dir:?} listing={listing:?} value={cached:?}"
        );
        save_cached_dictionary(
            lang.clone(),
            "SET UTF-8\n".to_string(),
            "5\nmot\n".to_string(),
        )
        .unwrap();
        let pair = read_cached_dictionary(lang.clone()).unwrap().unwrap();
        assert_eq!(pair.0, "SET UTF-8\n");
        assert_eq!(pair.1, "5\nmot\n");

        // Path escapes and junk never reach the filesystem.
        assert!(save_cached_dictionary("../escape".into(), "a".into(), "b".into()).is_err());
        assert!(read_cached_dictionary("x y".into()).is_err());
        assert!(save_cached_dictionary(lang, String::new(), "b".into()).is_err());
        // Leave no cache litter behind (best-effort — a panic skips this).
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ignores_round_trip_and_lower_case() {
        let dir = std::env::temp_dir().join(format!("skribsto-spell-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"Test","author":"CI","createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        let root = dir.to_string_lossy().to_string();

        assert!(list_spell_ignores(root.clone()).unwrap().is_empty());
        add_spell_ignore(root.clone(), "Skribsto".into()).unwrap();
        add_spell_ignore(root.clone(), "skribsto".into()).unwrap(); // same word
        add_spell_ignore(root.clone(), "d'Ardenne".into()).unwrap();
        let words = list_spell_ignores(root.clone()).unwrap();
        assert_eq!(words, vec!["d'ardenne".to_string(), "skribsto".to_string()]);

        assert!(add_spell_ignore(root.clone(), String::new()).is_err());
        assert!(add_spell_ignore(root.clone(), "bad/../word".into()).is_err());
        clear_spell_ignores(root).unwrap();
        assert!(list_spell_ignores(dir.to_string_lossy().to_string())
            .unwrap()
            .is_empty());
    }
}