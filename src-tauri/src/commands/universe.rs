//! Cross-book universe: this project's links to sibling books and a
//! read-only merge of their Story Bibles.
//!
//! Links live in `project.json` (`universeLinks`) — they travel with the
//! book through sync, hold no secrets, and degrade gracefully: a moved
//! or unmounted folder simply reports unreachable. Nothing here writes
//! into a linked book; the universe is a window, not a merge.

use std::path::Path;

use rusqlite::params;

use crate::commands::project::{counts, expand_tilde, open_project_conn, read_meta, write_meta};
use crate::error::{AppError, AppResult};
use crate::models::{UniverseBook, UniverseCodexEntry};

/// A book can only carry so many siblings.
const MAX_LINKS: usize = 24;
/// Read-only browse cap per book, and across the whole universe.
const MAX_ENTRIES_PER_BOOK: usize = 400;
const MAX_ENTRIES_TOTAL: usize = 3_000;

fn parse_entry_type(raw: &str) -> crate::models::CodexEntryType {
    use crate::models::CodexEntryType;
    match raw {
        "location" => CodexEntryType::Location,
        "item" => CodexEntryType::Item,
        "faction" => CodexEntryType::Faction,
        "subplot" => CodexEntryType::Subplot,
        "rule" => CodexEntryType::Rule,
        "promise" => CodexEntryType::Promise,
        "custom" => CodexEntryType::Custom,
        _ => CodexEntryType::Character,
    }
}

fn canonical(path: &Path) -> std::path::PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Is this folder a Skribsto novel (project.json present)?
fn is_novel(path: &Path) -> bool {
    path.join("project.json").exists()
}

fn fallback_title(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled".to_string())
}

/// Probe one linked folder: identity when reachable, honest zeros when
/// not — the view decides how to say "unreachable".
fn probe(link: &str) -> UniverseBook {
    let path = expand_tilde(link);
    if !is_novel(&path) {
        return UniverseBook {
            root: link.to_string(),
            title: fallback_title(&path),
            reachable: false,
            documents: 0,
            words: 0,
            codex: 0,
            updated_at: None,
        };
    }
    let meta = read_meta(&path).ok();
    let title = meta
        .as_ref()
        .map(|meta| meta.title.clone())
        .unwrap_or_else(|| fallback_title(&path));
    let updated_at = meta.and_then(|meta| meta.updated_at);
    let (mut documents, mut words) = (0u32, 0u32);
    let mut codex = 0u32;
    if let Ok(conn) = open_project_conn(&path) {
        if let Ok((docs, w)) = counts(&conn) {
            documents = docs;
            words = w;
        }
        if let Ok(count) = conn.query_row("SELECT COUNT(*) FROM codex_entries", [], |row| {
            row.get::<_, u32>(0)
        }) {
            codex = count;
        }
    }
    UniverseBook {
        root: link.to_string(),
        title,
        reachable: true,
        documents,
        words,
        codex,
        updated_at,
    }
}

fn read_links(root: &Path) -> AppResult<Vec<String>> {
    Ok(read_meta(root)?.universe_links)
}

fn save_links(root: &Path, links: Vec<String>) -> AppResult<()> {
    let mut meta = read_meta(root)?;
    meta.universe_links = links;
    write_meta(root, &meta)
}

#[tauri::command]
pub fn list_universe_books(root: String) -> AppResult<Vec<UniverseBook>> {
    let root_path = expand_tilde(&root);
    Ok(read_links(&root_path)?.iter().map(|link| probe(link)).collect())
}

/// Link a sibling book (a folder with project.json). The path is stored
/// as given — tilde forms survive sync; probes expand at read time.
#[tauri::command]
pub fn add_universe_book(root: String, book_root: String) -> AppResult<Vec<UniverseBook>> {
    let root_path = expand_tilde(&root);
    let link_path = expand_tilde(&book_root);
    if !is_novel(&link_path) {
        return Err(AppError::validation(
            "that folder has no project.json — it is not a Skribsto book",
        ));
    }
    let target = canonical(&link_path);
    if canonical(&root_path) == target {
        return Err(AppError::validation("a book cannot link to itself"));
    }
    let mut links = read_links(&root_path)?;
    if links.iter().any(|link| canonical(&expand_tilde(link)) == target) {
        return Err(AppError::validation("that book is already linked"));
    }
    if links.len() >= MAX_LINKS {
        return Err(AppError::validation(format!(
            "a book links to at most {MAX_LINKS} siblings"
        )));
    }
    links.push(book_root);
    save_links(&root_path, links)?;
    list_universe_books(root)
}

#[tauri::command]
pub fn remove_universe_book(root: String, book_root: String) -> AppResult<Vec<UniverseBook>> {
    let root_path = expand_tilde(&root);
    let target = canonical(&expand_tilde(&book_root));
    let links = read_links(&root_path)?;
    let kept: Vec<String> = links
        .into_iter()
        .filter(|link| canonical(&expand_tilde(link)) != target)
        .collect();
    save_links(&root_path, kept)?;
    list_universe_books(root)
}

/// The linked books' Story Bibles, read-only, capped — enough to browse
/// the universe without shipping anyone's private notes.
#[tauri::command]
pub fn list_universe_codex(root: String) -> AppResult<Vec<UniverseCodexEntry>> {
    let root_path = expand_tilde(&root);
    let links = read_links(&root_path)?;
    let own = canonical(&root_path);

    let mut out = Vec::new();
    for link in &links {
        if out.len() >= MAX_ENTRIES_TOTAL {
            break;
        }
        let path = expand_tilde(link);
        if canonical(&path) == own || !is_novel(&path) {
            continue;
        }
        let title = read_meta(&path)
            .map(|meta| meta.title)
            .unwrap_or_else(|_| fallback_title(&path));
        let Ok(conn) = open_project_conn(&path) else {
            continue;
        };
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, entry_type, name, aliases_json, summary
               FROM codex_entries
              ORDER BY entry_type, name
              LIMIT ?1",
        ) else {
            continue;
        };
        let budget = MAX_ENTRIES_PER_BOOK.min(MAX_ENTRIES_TOTAL - out.len());
        let Ok(rows) = stmt.query_map(params![budget as i64], |row| {
            Ok(UniverseCodexEntry {
                id: row.get(0)?,
                entry_type: parse_entry_type(&row.get::<_, String>(1)?),
                name: row.get(2)?,
                aliases_json: row.get(3)?,
                summary: row.get(4)?,
                book_root: link.clone(),
                book_title: title.clone(),
            })
        }) else {
            continue;
        };
        for row in rows {
            if let Ok(entry) = row {
                out.push(entry);
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_novel(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("skribsto-universe-{}-{name}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            format!(
                "{{\"title\":\"{name}\",\"author\":\"A\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"updatedAt\":\"2026-01-01T00:00:00.000Z\"}}\n"
            ),
        )
        .unwrap();
        dir
    }

    #[test]
    fn links_roundtrip_and_reject_self() {
        let home = temp_novel("home");
        let sibling = temp_novel("sibling");
        let home_root = home.to_string_lossy().to_string();
        let sibling_root = sibling.to_string_lossy().to_string();

        // Self-link is refused; a non-novel folder is refused.
        assert!(add_universe_book(home_root.clone(), home_root.clone()).is_err());
        let empty = std::env::temp_dir().join(format!("skribsto-empty-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&empty).unwrap();
        assert!(add_universe_book(home_root.clone(), empty.to_string_lossy().to_string()).is_err());

        // Link, duplicate-link refused, list probes the sibling.
        let books = add_universe_book(home_root.clone(), sibling_root.clone()).expect("add");
        assert_eq!(books.len(), 1);
        assert!(books[0].reachable);
        assert_eq!(books[0].title, "sibling");
        assert!(add_universe_book(home_root.clone(), sibling_root.clone()).is_err());

        // Unlink leaves nothing behind.
        let after = remove_universe_book(home_root.clone(), sibling_root.clone()).expect("remove");
        assert!(after.is_empty());
        let reread = read_links(&home).expect("read");
        assert!(reread.is_empty());

        std::fs::remove_dir_all(&home).ok();
        std::fs::remove_dir_all(&sibling).ok();
        std::fs::remove_dir_all(&empty).ok();
    }
}
