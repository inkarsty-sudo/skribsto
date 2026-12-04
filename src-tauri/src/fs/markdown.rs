//! Markdown file storage: YAML-frontmatter subset read/write.
//!
//! The frontmatter grammar is deliberately small and flat (the subset Skribsto
//! writes): `key: scalar` or `key: [flow, list]`, scalars optionally quoted.
//! That keeps novel files hand-editable in any editor while still being
//! machine-round-trippable. Prose bodies are passed through byte-for-byte.

use std::collections::BTreeMap;

use crate::error::{AppError, AppResult};

/// One frontmatter value: a scalar, a flow-style list, or an indented mapping.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FmValue {
    Scalar(String),
    List(Vec<String>),
    /// `key:` followed by indented `sub: value` lines (used for traits).
    Map(Vec<(String, String)>),
}

/// Ordered (alphabetical) so rendered files are deterministic diffs.
///
/// A newtype rather than a bare `BTreeMap` alias: Rust forbids inherent
/// `impl` blocks for types defined outside the crate, so the accessor
/// methods below require a local type.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Frontmatter(BTreeMap<String, FmValue>);

impl Frontmatter {
    pub fn new() -> Self {
        Self(BTreeMap::new())
    }

    /// Insert a raw value (used by the parser and tests).
    pub fn insert(&mut self, key: String, value: FmValue) {
        self.0.insert(key, value);
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn remove(&mut self, key: &str) {
        self.0.remove(key);
    }

    pub fn scalar(&self, key: &str) -> Option<&str> {
        match self.0.get(key) {
            Some(FmValue::Scalar(s)) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn list(&self, key: &str) -> Vec<String> {
        match self.0.get(key) {
            Some(FmValue::List(items)) => items.clone(),
            _ => Vec::new(),
        }
    }

    pub fn set(&mut self, key: &str, value: impl Into<String>) {
        self.0.insert(key.to_string(), FmValue::Scalar(value.into()));
    }

    pub fn set_list(&mut self, key: &str, items: Vec<String>) {
        self.0.insert(key.to_string(), FmValue::List(items));
    }

    /// Indented `key:` mapping block (used by codex traits).
    pub fn map(&self, key: &str) -> Vec<(String, String)> {
        match self.0.get(key) {
            Some(FmValue::Map(pairs)) => pairs.clone(),
            _ => Vec::new(),
        }
    }
}

/// Split a document into (frontmatter, body). A file without a leading
/// `---` block is treated as all body (frontmatter empty).
pub fn split(raw: &str) -> AppResult<(Frontmatter, String)> {
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let lines: Vec<&str> = raw.lines().collect();

    let Some(first) = lines.first() else {
        return Ok((Frontmatter::new(), String::new()));
    };
    if first.trim_end_matches('\r') != "---" {
        return Ok((Frontmatter::new(), raw.to_string()));
    }

    let mut fm = Frontmatter::new();
    let mut body_start = lines.len();
    let mut closed = false;
    let mut index = 1;

    while index < lines.len() {
        let line = lines[index].trim_end_matches('\r');
        if !closed {
            if line == "---" {
                closed = true;
                index += 1;
                body_start = index;
                break;
            }
            let trimmed = line.trim();
            // Comments and blank lines inside the block are ignored.
            if trimmed.is_empty() || trimmed.starts_with('#') {
                index += 1;
                continue;
            }
            if let Some((key, value)) = trimmed.split_once(':') {
                let key = key.trim();
                if key.is_empty() {
                    index += 1;
                    continue;
                }
                if value.trim().is_empty() {
                    // Indented mapping: collect `  sub: value` lines.
                    let mut entries: Vec<(String, String)> = Vec::new();
                    index += 1;
                    while index < lines.len() {
                        let next = lines[index].trim_end_matches('\r');
                        let indent = next.len() - next.trim_start().len();
                        let next_trimmed = next.trim();
                        if next_trimmed.is_empty()
                            || next_trimmed.starts_with('#')
                            || indent == 0
                        {
                            break;
                        }
                        if let Some((sub_key, sub_value)) = next_trimmed.split_once(':') {
                            // Sub-values go through the same scalar parsing
                            // as top-level ones: render_scalar quotes values
                            // containing ": ", so they must come back
                            // unquoted or the round-trip grows literal quotes.
                            let text = match parse_value(sub_value.trim()) {
                                FmValue::Scalar(s) => s,
                                FmValue::List(items) => items.join(", "),
                                FmValue::Map(_) => String::new(),
                            };
                            entries.push((sub_key.trim().to_string(), text));
                        }
                        index += 1;
                    }
                    fm.insert(key.to_string(), FmValue::Map(entries));
                    continue;
                }
                fm.insert(key.to_string(), parse_value(value.trim()));
            }
            index += 1;
        }
    }

    if !closed {
        return Err(AppError::validation(
            "unterminated YAML frontmatter — the opening --- has no closing ---",
        ));
    }

    // render() writes one blank line after the closing --- as a separator;
    // that blank line is not content. Skip exactly one so a body that does
    // not start with a blank line round-trips byte-for-byte.
    let mut from = body_start;
    if from < lines.len() && lines[from].trim_end_matches('\r').is_empty() {
        from += 1;
    }
    let mut body = lines[from..].join("\n");
    if !body.is_empty() {
        body.push('\n');
    }
    Ok((fm, body))
}

/// Frontmatter keys the index owns in a manuscript file.
const MANAGED_KEYS: [&str; 8] = [
    "title",
    "type",
    "status",
    "parent",
    "pov",
    "synopsis",
    "order",
    "target",
];

/// Repair for files corrupted by old Skribsto versions: several code paths
/// read the WHOLE file (frontmatter included) and re-saved it as the body,
/// so the page shows `order: 1 / status: idea / …` as text. The damage
/// always starts with a `---` block whose non-empty lines are exclusively
/// `managed-key: value` pairs. Strip exactly that; a hand-written rule
/// (`---` around anything else, or no keys at all) is left untouched.
pub fn strip_embedded_frontmatter(body: &str) -> String {
    let mut lines: Vec<&str> = body.split('\n').collect();
    let trailing_newline = lines.len() > 1 && lines.last() == Some(&"");
    if trailing_newline {
        lines.pop();
    }
    if lines.first().map(|l| l.trim_end_matches('\r')) != Some("---") {
        return body.to_string();
    }
    let Some(close) = lines[1..]
        .iter()
        .position(|line| line.trim_end_matches('\r') == "---")
        .map(|pos| pos + 1)
    else {
        return body.to_string(); // no closing rule: not a frontmatter block
    };
    let mut managed = 0;
    for line in &lines[1..close] {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (key, _) = match trimmed.split_once(':') {
            Some(pair) => pair,
            None => return body.to_string(), // prose between the rules
        };
        if !MANAGED_KEYS.contains(&key.trim()) {
            return body.to_string(); // a key we do not own: user content
        }
        managed += 1;
    }
    if managed == 0 {
        return body.to_string(); // empty block: two horizontal rules, keep
    }
    let mut rest = lines[close + 1..].to_vec();
    // render() separates the block from the body with one blank line; the
    // embedded copy carries the same separator, so drop one more.
    if rest.first().map(|l| l.trim_end_matches('\r').is_empty()) == Some(true) {
        rest.remove(0);
    }
    let mut out = rest.join("\n");
    if !out.is_empty() && trailing_newline {
        out.push('\n');
    }
    out
}

/// The canonical way to read a manuscript file: frontmatter plus a body
/// that is guaranteed free of accidentally embedded frontmatter copies.
pub fn split_body(raw: &str) -> AppResult<(Frontmatter, String)> {
    let (fm, body) = split(raw)?;
    Ok((fm, strip_embedded_frontmatter(&body)))
}

fn parse_value(raw: &str) -> FmValue {
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        return FmValue::Scalar(unescape(&raw[1..raw.len() - 1]));
    }
    if raw.len() >= 2 && raw.starts_with('\'') && raw.ends_with('\'') {
        return FmValue::Scalar(raw[1..raw.len() - 1].replace("''", "'"));
    }
    if raw.starts_with('[') && raw.ends_with(']') {
        let inner = raw[1..raw.len() - 1].trim();
        if inner.is_empty() {
            return FmValue::List(Vec::new());
        }
        return FmValue::List(
            inner
                .split(',')
                .map(|item| unquote_scalar(item.trim()))
                .filter(|item| !item.is_empty())
                .collect(),
        );
    }
    FmValue::Scalar(raw.to_string())
}

fn unquote_scalar(raw: &str) -> String {
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        unescape(&raw[1..raw.len() - 1])
    } else if raw.len() >= 2 && raw.starts_with('\'') && raw.ends_with('\'') {
        raw[1..raw.len() - 1].replace("''", "'")
    } else {
        raw.to_string()
    }
}

fn unescape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some(escaped) => out.push(escaped),
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Characters that force quoting so the file stays unambiguous YAML.
fn needs_quoting(value: &str) -> bool {
    if value.is_empty() {
        return true;
    }
    const RESERVED: [&str; 8] = ["true", "false", "null", "yes", "no", "on", "off", "~"];
    if RESERVED.contains(&value) {
        return true;
    }
    let first = value.chars().next().unwrap();
    let last = value.chars().last().unwrap();
    if first.is_whitespace() || last.is_whitespace() {
        return true;
    }
    value
        .chars()
        .any(|c| matches!(c, '"' | ':' | '#' | '[' | ']' | '{' | '}' | ',' | '&' | '*' | '?' | '|' | '>' | '<' | '=' | '%' | '@' | '`' | '\n' | '\''))
}

fn render_scalar(value: &str) -> String {
    if needs_quoting(value) {
        let escaped = value.replace('\\', "\\\\").replace('"', "\\\"");
        format!("\"{escaped}\"")
    } else {
        value.to_string()
    }
}

fn render_value(value: &FmValue) -> String {
    match value {
        FmValue::Scalar(s) => render_scalar(s),
        FmValue::List(items) if items.is_empty() => "[]".to_string(),
        FmValue::List(items) => {
            let inner = items
                .iter()
                .map(|item| render_scalar(item))
                .collect::<Vec<_>>()
                .join(", ");
            format!("[{inner}]")
        }
        // Mappings render as an indented block; the caller appends them after
        // the key with a newline (see `render`).
        FmValue::Map(_) => String::new(),
    }
}

/// Render frontmatter + body into a complete file. The body is stored
/// verbatim after a single blank line following the closing `---`.
pub fn render(fm: &Frontmatter, body: &str) -> String {
    let mut out = String::from("---\n");
    for (key, value) in &fm.0 {
        match value {
            FmValue::Map(entries) if entries.is_empty() => {}
            FmValue::Map(entries) => {
                out.push_str(key);
                out.push_str(":\n");
                for (sub_key, sub_value) in entries {
                    out.push_str("  ");
                    out.push_str(&render_scalar(sub_key));
                    out.push_str(": ");
                    out.push_str(&render_scalar(sub_value));
                    out.push('\n');
                }
            }
            other => {
                out.push_str(key);
                out.push_str(": ");
                out.push_str(&render_value(other));
                out.push('\n');
            }
        }
    }
    out.push_str("---\n\n");
    out.push_str(body.trim_end_matches('\n'));
    if !body.trim().is_empty() {
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_tricky_values() {
        let mut fm = Frontmatter::new();
        fm.set("title", "Chapter: the end \"again\"");
        fm.set("status", "draft");
        fm.set_list("aliases", vec!["Ace".into(), "the old man".into(), "007".into()]);
        fm.set("synopsis", "");

        let body = "She waited. It was *not* the time.\n\nSecond paragraph.\n";
        let rendered = render(&fm, body);
        let (parsed, parsed_body) = split(&rendered).unwrap();

        assert_eq!(parsed.scalar("title").unwrap(), "Chapter: the end \"again\"");
        assert_eq!(parsed.scalar("status").unwrap(), "draft");
        assert_eq!(parsed.scalar("synopsis").unwrap(), "");
        assert_eq!(
            parsed.list("aliases"),
            vec!["Ace".to_string(), "the old man".to_string(), "007".to_string()]
        );
        assert_eq!(parsed_body, body);
    }

    #[test]
    fn plain_body_without_frontmatter() {
        let (fm, body) = split("just prose\n").unwrap();
        assert!(fm.is_empty());
        assert_eq!(body, "just prose\n");
    }

    #[test]
    fn unterminated_block_is_an_error() {
        assert!(split("---\ntitle: x\n").is_err());
    }

    #[test]
    fn roundtrips_indented_mappings() {
        let mut fm = Frontmatter::new();
        fm.set("name", "Mara Voss");
        fm.insert(
            "traits".to_string(),
            FmValue::Map(vec![
                ("role".to_string(), "protagonist".to_string()),
                ("age".to_string(), "34".to_string()),
                ("note".to_string(), "fears: open water".to_string()),
            ]),
        );
        let rendered = render(&fm, "She kept her own counsel.\n");
        let (parsed, body) = split(&rendered).unwrap();
        assert_eq!(parsed.scalar("name").unwrap(), "Mara Voss");
        assert_eq!(
            parsed.map("traits"),
            vec![
                ("role".to_string(), "protagonist".to_string()),
                ("age".to_string(), "34".to_string()),
                ("note".to_string(), "fears: open water".to_string()),
            ]
        );
        assert_eq!(body, "She kept her own counsel.\n");
        assert!(rendered.contains("traits:\n  role: protagonist\n"));
    }

    #[test]
    fn booleans_and_numbers_stay_strings() {
        let mut fm = Frontmatter::new();
        fm.set("title", "true");
        fm.set("order", "1.5");
        let rendered = render(&fm, "");
        let (parsed, _) = split(&rendered).unwrap();
        assert_eq!(parsed.scalar("title").unwrap(), "true");
        assert_eq!(parsed.scalar("order").unwrap(), "1.5");
    }

    #[test]
    fn strip_removes_the_duplicate_metadata_block() {
        // Exactly the shape the old buggy saves produced: the whole file
        // re-saved as the body, so the metadata block leads the body.
        let body = "---\norder: 1\nstatus: idea\nsynopsis: \"\"\ntitle: New scene\ntype: scene\n---\n\nThe rain continued.\n";
        assert_eq!(
            strip_embedded_frontmatter(body),
            "The rain continued.\n"
        );
    }

    #[test]
    fn strip_leaves_hand_written_rules_alone() {
        // No closing rule at all.
        let body = "---\n\nA scene that opens with a rule.\n";
        assert_eq!(strip_embedded_frontmatter(body), body);
        // Prose between the rules.
        let body = "---\nhello\n---\nrest\n";
        assert_eq!(strip_embedded_frontmatter(body), body);
        // A key the index does not own.
        let body = "---\nmynote: keep me\n---\nrest\n";
        assert_eq!(strip_embedded_frontmatter(body), body);
        // Two rules with nothing between them.
        let body = "---\n---\n";
        assert_eq!(strip_embedded_frontmatter(body), body);
    }

    #[test]
    fn split_body_round_trips_render() {
        let mut fm = Frontmatter::new();
        fm.set("title", "T");
        fm.set("type", "scene");
        let file = render(&fm, "Hello\n");
        let (parsed, body) = split_body(&file).unwrap();
        assert_eq!(parsed.scalar("title").unwrap(), "T");
        assert_eq!(body, "Hello\n");
    }
}
