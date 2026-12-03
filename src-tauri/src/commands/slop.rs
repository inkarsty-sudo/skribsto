//! Custom slop words: the user's private "words I'm tired of" list.
//!
//! Stored as plain JSON at `<project>/.codex/custom_slop_words.json` so it
//! travels with the project folder and stays hand-editable. The Tier 1
//! detector (a Web Worker in the frontend) merges these with its built-in
//! dictionary at analysis time.

use std::path::Path;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};

const MAX_WORDS: usize = 500;
const MAX_WORD_LEN: usize = 80;

fn slop_path(root: &Path) -> std::path::PathBuf {
    root.join(".codex").join("custom_slop_words.json")
}

fn sanitize(words: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for word in words {
        let trimmed = word.trim().to_string();
        if trimmed.is_empty() || trimmed.len() > MAX_WORD_LEN {
            continue;
        }
        if seen.insert(trimmed.to_lowercase()) {
            out.push(trimmed);
            if out.len() >= MAX_WORDS {
                break;
            }
        }
    }
    out
}

#[tauri::command]
pub fn get_custom_slop_words(root: String) -> AppResult<Vec<String>> {
    let root_path = expand_tilde(&root);
    // Touch the project DB first: a missing/corrupt project should fail here
    // with the friendly error rather than later during analysis.
    let _conn = open_project_conn(&root_path)?;
    let path = slop_path(&root_path);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(&path)?;
    if raw.trim().is_empty() {
        return Ok(Vec::new());
    }
    let parsed: Vec<String> = serde_json::from_str(&raw)?;
    Ok(sanitize(parsed))
}

#[tauri::command]
pub fn set_custom_slop_words(root: String, words: Vec<String>) -> AppResult<()> {
    let root_path = expand_tilde(&root);
    let _conn = open_project_conn(&root_path)?;
    let clean = sanitize(words);
    let path = slop_path(&root_path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let rendered = serde_json::to_string_pretty(&clean)
        .map_err(|err| AppError::validation(format!("slop list: {err}")))?;
    std::fs::write(&path, format!("{rendered}\n"))?;
    Ok(())
}