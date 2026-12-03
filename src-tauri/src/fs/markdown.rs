//! Markdown file storage: YAML-frontmatter subset read/write.
//!
//! The frontmatter grammar is deliberately small and flat (the subset Skribsto
//! writes): `key: scalar` or `key: [flow, list]`, scalars optionally quoted.
//! That keeps novel files hand-editable in any editor while still being
//! machine-round-trippable. Prose bodies are passed through byte-for-byte.

use std::collections::BTreeMap;

use crate::error::{AppError, AppResult};

/// One frontmatter value: a scalar string or a flow-style list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FmValue {
    Scalar(String),
    List(Vec<String>),
}

/// Ordered (alphabetical) so rendered files are deterministic diffs.
pub type Frontmatter = BTreeMap<String, FmValue>;

impl Frontmatter {
    pub fn scalar(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(FmValue::Scalar(s)) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn list(&self, key: &str) -> Vec<String> {
        match self.get(key) {
            Some(FmValue::List(items)) => items.clone(),
            _ => Vec::new(),
        }
    }

    pub fn set(&mut self, key: &str, value: impl Into<String>) {
        self.insert(key.to_string(), FmValue::Scalar(value.into()));
    }

    pub fn set_list(&mut self, key: &str, items: Vec<String>) {
        self.insert(key.to_string(), FmValue::List(items));
    }
}

/// Split a document into (frontmatter, body). A file without a leading
/// `---` block is treated as all body (frontmatter empty).
pub fn split(raw: &str) -> AppResult<(Frontmatter, String)> {
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let mut lines = raw.lines();

    let Some(first) = lines.next() else {
        return Ok((Frontmatter::new(), String::new()));
    };
    if first.trim_end_matches('\r') != "---" {
        return Ok((Frontmatter::new(), raw.to_string()));
    }

    let mut fm = Frontmatter::new();
    let mut body_lines: Vec<&str> = Vec::new();
    let mut closed = false;

    for line in lines {
        let trimmed = line.trim_end_matches('\r');
        if !closed {
            if trimmed == "---" {
                closed = true;
                continue;
            }
            // Comments and blank lines inside the block are ignored.
            let t = trimmed.trim();
            if t.is_empty() || t.starts_with('#') {
                continue;
            }
            if let Some((key, value)) = t.split_once(':') {
                let key = key.trim();
                if !key.is_empty() {
                    fm.insert(key.to_string(), parse_value(value.trim()));
                }
            }
        } else {
            body_lines.push(line);
        }
    }

    if !closed {
        return Err(AppError::validation(
            "unterminated YAML frontmatter — the opening --- has no closing ---",
        ));
    }

    let mut body = body_lines.join("\n");
    if !body.is_empty() {
        body.push('\n');
    }
    Ok((fm, body))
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
    }
}

/// Render frontmatter + body into a complete file. The body is stored
/// verbatim after a single blank line following the closing `---`.
pub fn render(fm: &Frontmatter, body: &str) -> String {
    let mut out = String::from("---\n");
    for (key, value) in fm {
        out.push_str(key);
        out.push_str(": ");
        out.push_str(&render_value(value));
        out.push('\n');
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
    fn booleans_and_numbers_stay_strings() {
        let mut fm = Frontmatter::new();
        fm.set("title", "true");
        fm.set("order", "1.5");
        let rendered = render(&fm, "");
        let (parsed, _) = split(&rendered).unwrap();
        assert_eq!(parsed.scalar("title").unwrap(), "true");
        assert_eq!(parsed.scalar("order").unwrap(), "1.5");
    }
}
