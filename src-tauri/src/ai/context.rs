//! Smart context: assembles the prompt inside a fixed token budget.
//!
//! Priority order (what gets cut first is at the bottom):
//! Style DNA → book facts → Story Bible (always + mentioned) → matching
//! passages → conversation history → the question itself.
//!
//! Tokens are *estimated* (≈ 4 chars per token) — cheap, deterministic, and
//! close enough for budgeting. The same assembly powers "Inspect prompt",
//! so what the user sees is exactly what the provider receives.

use rusqlite::params;

use crate::commands::project::{expand_tilde, open_project_conn, read_meta};
use crate::commands::search::build_match;
use crate::error::AppResult;
use crate::models::{ContextPart, ContextPreview};

/// Total target for system + history + question, in estimated tokens.
const BUDGET_TOKENS: usize = 6000;

pub fn est_tokens(text: &str) -> usize {
    (text.chars().count() + 3) / 4
}

fn clip(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

struct Assembler {
    parts: Vec<ContextPart>,
    sections: Vec<String>,
    used: usize,
}

impl Assembler {
    fn new() -> Self {
        Self {
            parts: Vec::new(),
            sections: Vec::new(),
            used: 0,
        }
    }

    /// Add a section while budget remains. `hard` sections (style DNA, book)
    /// are clipped to fit; `soft` ones (codex lines, passages, history turns)
    /// are added whole or not at all — a half-quoted passage misleads more
    /// than a missing one. Returns whether anything was added.
    fn add(&mut self, kind: &str, label: &str, text: &str, hard: bool) -> bool {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return false;
        }
        let remaining = BUDGET_TOKENS.saturating_sub(self.used);
        if remaining < 12 {
            return false;
        }
        let body = if hard {
            clip(trimmed, remaining.saturating_mul(4))
        } else {
            if est_tokens(trimmed) > remaining {
                return false;
            }
            trimmed.to_string()
        };
        let tokens = est_tokens(&body);
        self.used += tokens;
        self.parts.push(ContextPart {
            kind: kind.to_string(),
            label: label.to_string(),
            chars: body.chars().count(),
            tokens,
        });
        self.sections.push(body);
        true
    }

    fn system(&self) -> String {
        self.sections.join("\n\n")
    }
}

pub struct ContextInput<'a> {
    pub root: &'a str,
    pub question: &'a str,
    /// (role, content), oldest first — from the persisted transcript.
    pub history: &'a [(String, String)],
}

/// Assemble the smart context for `question`. Deterministic: same project
/// state + question always produces the same prompt.
pub fn build(input: ContextInput) -> AppResult<ContextPreview> {
    let root_path = expand_tilde(input.root);
    let meta = read_meta(&root_path)?;
    let conn = open_project_conn(&root_path)?;
    let question_lower = input.question.to_lowercase();

    let mut asm = Assembler::new();

    // 1. Style DNA — the book's voice overrides everything else.
    if let Some(dna) = meta.style_dna.as_deref().filter(|s| !s.trim().is_empty()) {
        asm.add(
            "styleDna",
            "Style DNA",
            &format!("The book's voice — write in this style:\n{dna}"),
            true,
        );
    }

    // 2. Book facts.
    let mut book = format!("Novel: \"{}\" by {}.", meta.title, meta.author);
    if let Some(genre) = meta.genre.as_deref().filter(|g| !g.is_empty()) {
        book.push_str(&format!(" Genre: {genre}."));
    }
    if let Some(tense) = meta.tense {
        book.push_str(&match tense {
            crate::models::Tense::Past => " Written in past tense.",
            crate::models::Tense::Present => " Written in present tense.",
        });
    }
    asm.add("book", "Book", &book, true);

    // 3. Story Bible: inject-always entries plus anything the question names.
    let mut codex_lines: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT name, entry_type, summary, aliases_json, inject_mode
             FROM codex_entries ORDER BY entry_type, name",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        })?;
        for row in rows.flatten() {
            let (name, entry_type, summary, aliases_json, inject_mode) = row;
            let mentioned = {
                let mut terms = vec![name.to_lowercase()];
                if let Ok(aliases) = serde_json::from_str::<Vec<String>>(&aliases_json) {
                    terms.extend(
                        aliases
                            .into_iter()
                            .map(|alias| alias.to_lowercase())
                            .filter(|alias| alias.chars().count() >= 3),
                    );
                }
                terms.iter().any(|term| {
                    term.chars().count() >= 3 && question_lower.contains(term.as_str())
                })
            };
            let always = inject_mode == "always";
            if !always && !mentioned {
                continue;
            }
            let summary = clip(summary.trim(), 220);
            let note = if mentioned && !always {
                " (mentioned)"
            } else {
                ""
            };
            codex_lines.push(format!(
                "- {name} [{entry_type}]{note}: {summary}"
            ));
        }
    }
    if !codex_lines.is_empty() {
        let mut combined = String::from("Story Bible:\n");
        for line in &codex_lines {
            // Whole lines or nothing — each gets its own budget check.
            let candidate = format!("{combined}{line}\n");
            if est_tokens(candidate.trim()) > BUDGET_TOKENS.saturating_sub(asm.used) {
                break;
            }
            combined = candidate;
        }
        asm.add("codex", "Story Bible", &combined, false);
    }

    // 4. Matching passages from the manuscripts (FTS5, ranked).
    if let Some(match_expr) = build_match(input.question) {
        let mut passages: Vec<String> = Vec::new();
        {
            let mut stmt = conn.prepare(
                "SELECT d.title, snippet(documents_fts, 3, '', '', ' … ', 40)
                 FROM documents_fts
                 JOIN documents d ON d.id = documents_fts.doc_id
                 WHERE documents_fts MATCH ?1 AND d.deleted_at IS NULL
                 ORDER BY rank
                 LIMIT 4",
            )?;
            let rows = stmt.query_map(params![match_expr], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            for row in rows.flatten() {
                passages.push(format!(
                    "From \"{}\": {}",
                    row.0,
                    clip(row.1.trim(), 300)
                ));
            }
        }
        if !passages.is_empty() {
            let combined = format!("Passages from the manuscript:\n{}", passages.join("\n"));
            asm.add("passages", "Passages", &combined, false);
        }
    }

    // 5. Conversation history (reported as a part; sent as real messages).
    let mut history_tokens = 0usize;
    if !input.history.is_empty() {
        let rendered = input
            .history
            .iter()
            .map(|(role, content)| {
                let who = if role == "assistant" { "assistant" } else { "you" };
                format!("{who}: {}", clip(content, 600))
            })
            .collect::<Vec<_>>()
            .join("\n");
        history_tokens = est_tokens(&rendered);
        asm.used += history_tokens;
        asm.parts.push(ContextPart {
            kind: "history".to_string(),
            label: "Conversation".to_string(),
            chars: rendered.chars().count(),
            tokens: history_tokens,
        });
    }

    // 6. The question.
    let question_tokens = est_tokens(input.question);
    asm.used += question_tokens;
    asm.parts.push(ContextPart {
        kind: "question".to_string(),
        label: "Your question".to_string(),
        chars: input.question.chars().count(),
        tokens: question_tokens,
    });

    Ok(ContextPreview {
        system: asm.system(),
        question: input.question.to_string(),
        parts: asm.parts,
        estimated_tokens: asm.used,
    })
}