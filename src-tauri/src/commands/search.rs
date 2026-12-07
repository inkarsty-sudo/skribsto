//! Full-text search across a project's manuscripts (SQLite FTS5).

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn};
use crate::error::AppResult;
use crate::models::{DocStatus, DocType, SearchEverythingHit, SearchHit};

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

/// A window of text around the first occurrence of `token` (case-
/// insensitive), for snippetting sources without an FTS index.
fn excerpt(content: &str, token: &str) -> String {
    let lowered = content.to_lowercase();
    let Some(byte_idx) = lowered.find(token) else {
        return content.chars().take(140).collect();
    };
    let start = byte_idx.saturating_sub(60);
    let end = (byte_idx + token.len() + 60).min(content.len());
    // Back off to char boundaries so multi-byte text never splits mid-glyph.
    let mut start = start;
    while start < content.len() && !content.is_char_boundary(start) {
        start += 1;
    }
    let mut end = end;
    while end > start && !content.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.push_str(&content[start..end]);
    if end < content.len() {
        out.push('…');
    }
    out
}

/// Sanitized LIKE tokens: alphanumeric/'/- only (the same filter the FTS
/// builder uses), so `%` and `_` can never reach the pattern, and 2+ chars
/// to keep single-letter noise out.
fn like_tokens(query: &str) -> Vec<String> {
    query
        .split_whitespace()
        .map(|token| {
            token
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '\'' || *c == '-')
                .collect::<String>()
                .to_lowercase()
        })
        .filter(|token| token.chars().count() >= 2)
        .take(6)
        .collect()
}

/// Occurrences of `needle` in `hay` (both lowercased by the caller) for
/// the per-document match counts (item 98). Empty needles never count.
fn count_in(hay: &str, needle: &str) -> u32 {
    if needle.is_empty() {
        return 0;
    }
    hay.matches(needle).count() as u32
}

/// Search the whole book in one pass: manuscript (FTS5), Story Bible
/// entries (name/aliases/summary), and chat messages (content). Groups are
/// concatenated manuscript → codex → messages; the UI renders them under
/// their own headers.
#[tauri::command]
pub fn search_everything(
    root: String,
    query: String,
    limit: Option<u32>,
) -> AppResult<Vec<SearchEverythingHit>> {
    let Some(match_expr) = build_match(&query) else {
        return Ok(Vec::new());
    };
    let tokens = like_tokens(&query);
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let limit = limit.unwrap_or(50).clamp(1, 200);
    let mut out: Vec<SearchEverythingHit> = Vec::new();

    // 1. Manuscript — the FTS5 index, ranked.
    let mut stmt = conn.prepare(
        "SELECT d.id, d.title, d.doc_type,
                snippet(documents_fts, 3, '', '', ' … ', 16),
                documents_fts.content
         FROM documents_fts
         JOIN documents d ON d.id = documents_fts.doc_id
         WHERE documents_fts MATCH ?1 AND d.deleted_at IS NULL
         ORDER BY rank
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![match_expr, limit], |row| {
        let title: String = row.get(1)?;
        let snippet: String = row.get(3)?;
        let content: String = row.get(4)?;
        // Item 98 — per-document match count: every query token's
        // occurrences across title + content, summed. Prefix matches
        // (the FTS `token*` form) fall out naturally because counting
        // is plain substring occurrence on the lowercased text.
        let lower_title = title.to_lowercase();
        let lower_content = content.to_lowercase();
        let matches: u32 = tokens
            .iter()
            .map(|token| {
                count_in(&lower_title, token) + count_in(&lower_content, token)
            })
            .sum();
        Ok(SearchEverythingHit {
            kind: "manuscript",
            id: row.get(0)?,
            title,
            subtitle: row.get::<_, String>(2)?,
            snippet,
            conversation_id: None,
            matches,
        })
    })?;
    out.extend(rows.filter_map(Result::ok));

    if tokens.is_empty() {
        return Ok(out);
    }

    // 2. Story Bible — name, aliases, and summary; notes are skipped
    //    (rich HTML makes poor snippets).
    //
    // The tokens are inlined rather than bound: like_tokens() guarantees
    // they contain only [a-z0-9'-], so after doubling apostrophes they can
    // neither break the literal nor introduce a LIKE wildcard. (Apostrophes
    // matter — novels are full of O'Brien.)
    let literal = |token: &str| format!("'%{}%'", token.replace('\'', "''"));
    let like_clause = tokens
        .iter()
        .map(|token| {
            let pattern = literal(token);
            format!(
                "(lower(name) LIKE {pattern} OR lower(aliases_json) LIKE {pattern} \
                 OR lower(summary) LIKE {pattern})"
            )
        })
        .collect::<Vec<_>>()
        .join(" OR ");
    let sql = format!(
        "SELECT id, name, entry_type, summary FROM codex_entries
          WHERE {like_clause}
          ORDER BY entry_type, name
          LIMIT 10"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| {
        Ok(SearchEverythingHit {
            kind: "codex",
            id: row.get(0)?,
            title: row.get(1)?,
            subtitle: row.get::<_, String>(2)?,
            snippet: {
                let summary: String = row.get(3)?;
                summary.chars().take(140).collect()
            },
            conversation_id: None,
            matches: 0,
        })
    })?;
    out.extend(rows.filter_map(Result::ok));

    // 3. Chat messages — content window around the first match. Same
    //    inlining contract as the codex query above.
    let msg_clause = tokens
        .iter()
        .map(|token| {
            let pattern = literal(token);
            format!("lower(m.content) LIKE {pattern}")
        })
        .collect::<Vec<_>>()
        .join(" OR ");
    let sql = format!(
        "SELECT m.id, m.content, m.role, c.id, c.title
           FROM ai_messages m
           JOIN ai_conversations c ON c.id = m.conversation_id
          WHERE {msg_clause}
          ORDER BY m.created_at DESC
          LIMIT 10"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| {
        let content: String = row.get(1)?;
        let token = tokens
            .iter()
            .find(|t| content.to_lowercase().contains(t.as_str()))
            .cloned()
            .unwrap_or_default();
        Ok(SearchEverythingHit {
            kind: "message",
            id: row.get(0)?,
            title: row.get(4)?,
            subtitle: row.get::<_, String>(2)?,
            snippet: excerpt(&content, &token),
            conversation_id: Some(row.get(3)?),
            matches: 0,
        })
    })?;
    out.extend(rows.filter_map(Result::ok));

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A throwaway novel folder `open_project_conn` accepts. The manifest
    /// must be a complete ProjectMeta: reindex_internal reads it strictly
    /// (title/author/created_at/updated_at are required).
    fn temp_project() -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("skribsto-search-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"Test Novel","author":"CI","createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        dir
    }

    #[test]
    fn like_tokens_are_sanitized_and_capped() {
        assert!(like_tokens("a b c").is_empty()); // single chars: noise
        assert_eq!(like_tokens("Bridge-keeper 42"), vec!["bridge-keeper", "42"]);
        // The filter strips %, _, quotes, and spaces — what remains can
        // never break a SQL literal or widen a LIKE pattern.
        assert!(like_tokens("%_\"").is_empty());
        let toks = like_tokens("br%idge _ke\"eper don't");
        assert!(toks.iter().all(|t| !t.contains('%')
            && !t.contains('_')
            && !t.contains('"')
            && !t.contains(' ')));
        assert!(toks.contains(&"bridge".to_string()));
        assert!(toks.contains(&"keeper".to_string()));
        let many = like_tokens("alpha beta gamma delta epsilon zeta eta theta");
        assert_eq!(many.len(), 6);
    }

    #[test]
    fn count_in_counts_occurrences() {
        assert_eq!(count_in("the cat and the hat", "the"), 2);
        assert_eq!(count_in("bridge bridge", "brid"), 2); // prefix form
        assert_eq!(count_in("anything", ""), 0);
        assert_eq!(count_in("nothing here", "zzz"), 0);
        // Non-overlapping: "aaa" contains "aa" once.
        assert_eq!(count_in("aaa", "aa"), 1);
    }

    #[test]
    fn excerpt_windows_around_the_match() {
        let text = "x".repeat(200) + "NEEDLE" + &"y".repeat(200);
        let out = excerpt(&text, "needle");
        assert!(out.starts_with('…') && out.ends_with('…'));
        assert!(out.contains("NEEDLE"));
        assert!(out.chars().count() < 140);
        // No match: leading window.
        assert!(!excerpt("hello world", "zzz").contains('…'));
    }

    #[test]
    fn search_everything_covers_codex_and_chat() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        // A Story Bible entry and a chat exchange the queries can find.
        let conn = open_project_conn(&dir).unwrap();
        conn.execute(
            "INSERT INTO codex_entries (id, entry_type, name, aliases_json, summary, traits_json, notes, inject_mode, file_path)
             VALUES ('e1', 'character', 'Elara', '[\"Lara\"]', 'Grew up on the coast, afraid of deep water.', '{}', '', 'always', 'codex/e1.md')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ai_conversations (id, title) VALUES ('c1', 'Plot ideas')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ai_messages (id, role, content, conversation_id)
             VALUES ('m1', 'user', 'The bridge crossed at dawn, and Lara waited.', 'c1')",
            [],
        )
        .unwrap();
        drop(conn);

        // Codex hit: the alias matches, the summary snippets.
        let hits = search_everything(root.clone(), "Lara".into(), None).unwrap();
        let codex: Vec<_> = hits.iter().filter(|h| h.kind == "codex").collect();
        assert_eq!(codex.len(), 1);
        assert_eq!(codex[0].title, "Elara");
        assert!(codex[0].snippet.contains("coast"));

        // Chat hit: the message window carries the match and its conversation.
        let hits = search_everything(root.clone(), "dawn".into(), None).unwrap();
        let msgs: Vec<_> = hits.iter().filter(|h| h.kind == "message").collect();
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0].conversation_id.as_deref(), Some("c1"));
        assert!(msgs[0].snippet.contains("dawn"));

        // Nothing matches anything.
        assert!(search_everything(root.clone(), "zzzqqq".into(), None).unwrap().is_empty());
    }

    #[test]
    fn search_everything_survives_hostile_input() {
        // A project with exactly one findable fixture: the point is that
        // the query builder, the FTS expression, and the inlined LIKEs all
        // absorb injection attempts without panicking, erroring, or
        // corrupting the database.
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        let conn = open_project_conn(&dir).unwrap();
        conn.execute(
            "INSERT INTO codex_entries (id, entry_type, name, aliases_json, summary, traits_json, notes, inject_mode, file_path)
             VALUES ('e1', 'character', 'Elara', '[\"Lara\"]', 'Coastal.', '{}', '', 'always', 'codex/e1.md')",
            [],
        )
        .unwrap();
        drop(conn);

        for hostile in [
            "\" OR 1=1 --",
            "'; DROP TABLE documents; --",
            "%_\" AND entry_type IN ('rule')",
            "a\"b'c%_",
        ] {
            assert!(search_everything(root.clone(), hostile.into(), None)
                .unwrap()
                .is_empty());
        }
        // The fixture is still findable — the hostile queries changed
        // nothing.
        let hits = search_everything(root, "Lara".into(), None).unwrap();
        assert!(hits.iter().any(|h| h.kind == "codex"));
    }

    #[test]
    fn search_everything_finds_manuscript_via_fts() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        std::fs::create_dir_all(dir.join("manuscript")).unwrap();
        std::fs::write(
            dir.join("manuscript/one.md"),
            "---\ntitle: The Crossing\n---\n\nThe bridge crossed at dawn.\n",
        )
        .unwrap();
        crate::commands::project::reindex_internal(&dir).unwrap();

        let hits = search_everything(root, "dawn".into(), None).unwrap();
        let docs: Vec<_> = hits.iter().filter(|h| h.kind == "manuscript").collect();
        assert_eq!(docs.len(), 1);
        assert_eq!(docs[0].title, "The Crossing");
        assert!(docs[0].snippet.contains("dawn"));
    }
}
