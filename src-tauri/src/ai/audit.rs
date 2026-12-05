//! Tier 2 auditor: prompt building and *resilient* parsing of model output.
//!
//! Models wrap JSON in code fences, append trailing commas, and occasionally
//! leave an unmatched quote mid-sentence. None of that may crash the editor:
//! we extract the first balanced JSON value (string- and escape-aware), make
//! lenient retries (trailing commas stripped; truncated structures closed), validate field-by-field,
//! and return a kind error only when there is genuinely nothing to read.

use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::models::AuditFinding;

/// Cap so one audit can never flood the margin.
const MAX_FINDINGS: usize = 30;

/// The line-editor brief: the first half of the audit prompt, also the
/// `line` seat at the editorial board.
const LINE_BRIEF: &str = "You are an exacting line editor reviewing a passage of literary \
         fiction. Flag only what a working editor marks in the margin: \
         clichés and AI-isms, telling instead of showing, mixed or broken \
         metaphors, filter words, repeated imagery, flat rhythm, \
         contradictions, purple prose. Ignore grammar unless it obscures \
         meaning.\n\n";

/// The JSON contract every audit-family prompt ends with: the board's
/// personas share it so `parse_findings` can read all of them.
pub(crate) const FINDINGS_CONTRACT: &str =
    "Respond with ONLY a JSON array. Each element:\n\
         {\"quote\": \"exact substring of the passage\", \"category\": \"short \
         label\", \"severity\": \"low|medium|high\", \"score\": 0-100, \
         \"explanation\": \"one or two sentences\", \"suggestions\": [\"drop-in \
         rewrite 1\", \"drop-in rewrite 2\", \"drop-in rewrite 3\"]}\n\
         Rules: every quote must appear verbatim in the passage; suggestions \
         replace the quote as-is, in the author's voice; at most 30 items; \
         if the passage is clean, return []. No prose before or after the \
         JSON, no code fences.";

/// Append the book's Style DNA block when the project has one.
pub(crate) fn with_style_dna(mut prompt: String, style_dna: Option<&str>) -> String {
    if let Some(dna) = style_dna.map(str::trim).filter(|s| !s.is_empty()) {
        prompt.push_str(&format!(
            "\n\nThe book's Style DNA — judge against it:\n{dna}"
        ));
    }
    prompt
}

pub fn audit_system_prompt(style_dna: Option<&str>) -> String {
    with_style_dna(format!("{LINE_BRIEF}{FINDINGS_CONTRACT}"), style_dna)
}

/// The first balanced `{...}` or `[...]` in `raw`, skipping anything before
/// it (fences, apologies, thinking out loud). String- and escape-aware.
fn first_balanced(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i] != b'{' && bytes[i] != b'[' {
        i += 1;
    }
    if i >= bytes.len() {
        return None;
    }
    let start = i;
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escaped = false;
    while i < bytes.len() {
        let c = bytes[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if c == b'\\' {
                escaped = true;
            } else if c == b'"' {
                in_string = false;
            }
        } else if c == b'"' {
            in_string = true;
        } else if c == b'{' || c == b'[' {
            depth += 1;
        } else if c == b'}' || c == b']' {
            depth -= 1;
            if depth == 0 {
                return raw.get(start..=i).map(str::to_string);
            }
        }
        i += 1;
    }
    // Unbalanced (truncated stream, unmatched quote): hand back the remainder
    // and let the parser decide — never panic, never spin.
    raw.get(start..).map(str::to_string)
}

/// Remove trailing commas outside strings: `{a: 1,}` → `{a: 1}`.
fn strip_trailing_commas(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    let mut out = String::with_capacity(raw.len());
    let mut in_string = false;
    let mut escaped = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if c == '"' {
            in_string = true;
            out.push(c);
            i += 1;
            continue;
        }
        if c == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && (chars[j] == '}' || chars[j] == ']') {
                i += 1; // drop the comma
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

/// Close the brackets a truncated stream left open: `[{"a": 1` →
/// `[{"a": 1}]`. String- and escape-aware, same scanning rules as
/// `first_balanced`; a balanced input comes back unchanged.
fn close_open_brackets(raw: &str) -> String {
    let mut stack: Vec<char> = Vec::new();
    let mut in_string = false;
    let mut escaped = false;
    for &c in raw.as_bytes() {
        if in_string {
            if escaped {
                escaped = false;
            } else if c == b'\\' {
                escaped = true;
            } else if c == b'"' {
                in_string = false;
            }
            continue;
        }
        match c {
            b'"' => in_string = true,
            b'{' => stack.push('}'),
            b'[' => stack.push(']'),
            b'}' | b']' => {
                stack.pop();
            }
            _ => {}
        }
    }
    let mut out = raw.to_string();
    while let Some(closer) = stack.pop() {
        out.push(closer);
    }
    out
}

/// Extract the first JSON value from messy model output, with lenient
/// retries. Returns None only when there is no JSON-like structure at all.
pub fn extract_json(raw: &str) -> Option<Value> {
    let candidate = first_balanced(raw)?;
    if let Ok(value) = serde_json::from_str::<Value>(&candidate) {
        return Some(value);
    }
    // Retry 1: trailing commas.
    let lenient = strip_trailing_commas(&candidate);
    if let Ok(value) = serde_json::from_str::<Value>(&lenient) {
        return Some(value);
    }
    // Retry 2: the stream may be truncated mid-structure — close whatever
    // is left open, then strip the dangling comma the truncation exposed
    // (`[…,` → `[…]`).
    let closed = strip_trailing_commas(&close_open_brackets(&candidate));
    serde_json::from_str::<Value>(&closed).ok()
}

/// Parse the auditor's reply into validated findings. An empty array is a
/// clean bill of health (Ok, empty); garbage is a kind error.
pub fn parse_findings(raw: &str) -> AppResult<Vec<AuditFinding>> {
    let value = extract_json(raw).ok_or_else(|| {
        AppError::ai(
            "the model's reply held no readable JSON — run the audit again",
        )
    })?;

    let array: &[Value] = match &value {
        Value::Array(items) => items,
        Value::Object(map) => map
            .get("findings")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]),
        _ => {
            return Err(AppError::ai(
                "the auditor returned an unexpected shape — run it again",
            ))
        }
    };

    let mut findings = Vec::new();
    for item in array {
        if findings.len() >= MAX_FINDINGS {
            break;
        }
        let Some(obj) = item.as_object() else {
            continue;
        };
        let quote = obj
            .get("quote")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if quote.is_empty() {
            continue;
        }
        let severity = match obj
            .get("severity")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_lowercase()
            .as_str()
        {
            "high" => "high",
            "low" => "low",
            _ => "medium",
        };
        let score = obj
            .get("score")
            .and_then(Value::as_u64)
            .map(|score| u32::try_from(score).unwrap_or(100).min(100))
            .unwrap_or(50);
        let category = obj
            .get("category")
            .and_then(Value::as_str)
            .unwrap_or("note")
            .trim()
            .chars()
            .take(40)
            .collect();
        let explanation = obj
            .get("explanation")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let suggestions = obj
            .get("suggestions")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .take(3)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();

        findings.push(AuditFinding {
            quote,
            category,
            severity: severity.to_string(),
            score,
            explanation,
            suggestions,
        });
    }
    Ok(findings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fenced_json_is_recovered() {
        let raw = "Sure! Here is the audit:\n```json\n[{\"quote\": \"a\", \"suggestions\": []}]\n```\nHope that helps.";
        let findings = parse_findings(raw).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].quote, "a");
    }

    #[test]
    fn trailing_commas_are_tolerated() {
        let raw = r#"[{"quote": "x", "severity": "high", "suggestions": ["one",]},"#;
        // Unbalanced on purpose: remainder is handed to the lenient pass.
        let value = extract_json(raw);
        assert!(value.is_some());
    }

    #[test]
    fn clean_pass_is_ok_empty() {
        let findings = parse_findings("[]").unwrap();
        assert!(findings.is_empty());
    }

    #[test]
    fn garbage_is_a_kind_error() {
        assert!(parse_findings("I cannot help with that.").is_err());
    }

    #[test]
    fn unmatched_quotes_do_not_panic() {
        let raw = "[{\"quote\": \"he said \"quietly\", \"suggestions\": []}]";
        // Whatever happens, this must return, not hang or crash.
        let _ = parse_findings(raw);
    }

    #[test]
    fn wrapper_object_is_understood() {
        let raw = r#"{"findings": [{"quote": "q", "category": "cliché", "severity": "LOW", "score": 150, "explanation": "e", "suggestions": ["a", "b", "c", "d"]}]}"#;
        let findings = parse_findings(raw).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].severity, "low");
        assert_eq!(findings[0].score, 100);
        assert_eq!(findings[0].suggestions.len(), 3);
    }
}