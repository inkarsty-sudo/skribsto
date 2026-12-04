//! Export pipeline: the binder tree rendered out of the studio.
//!
//! One walk over the document tree, three renderers (Markdown, plain text,
//! styled HTML). Research notes never leave — they are the author's private
//! scaffolding, not the book. The frontend asks for a destination with the
//! native save dialog, then hands the finished string to `save_export`.

use std::collections::HashMap;
use std::path::Path;

use crate::commands::document;
use crate::commands::project::{self, expand_tilde};
use crate::error::{AppError, AppResult};
use crate::fs::markdown;
use crate::models::{DocType, Document, ExportedFile, ProjectMeta};

/// Heading depth per document type in the exported manuscript.
fn level(doc_type: &DocType) -> u8 {
    match doc_type {
        DocType::Part => 2,
        DocType::Chapter => 3,
        _ => 4, // Scene
    }
}

fn in_outline(doc: &Document) -> bool {
    doc.doc_type != DocType::Research
}

/// Children of each parent, in binder order.
fn children_map(docs: &[Document]) -> HashMap<Option<String>, Vec<&Document>> {
    let mut map: HashMap<Option<String>, Vec<&Document>> = HashMap::new();
    for doc in docs {
        map.entry(doc.parent_id.clone()).or_default().push(doc);
    }
    for list in map.values_mut() {
        // `sort_by_key` + `f64::total_cmp`: NaN-safe ordering (a poisoned
        // row must never make the comparator panic inside a sort).
        list.sort_by(|a, b| a.sort_order.total_cmp(&b.sort_order));
    }
    map
}

/// Depth-first walk of the outline, skipping research notes and deleted rows.
fn walk<'a>(docs: &'a [Document]) -> Vec<&'a Document> {
    // Built inline: a local `map` would die before `out` (which borrows it)
    // could be returned.
    fn visit<'a>(
        map: &HashMap<Option<String>, Vec<&'a Document>>,
        parent: Option<String>,
        out: &mut Vec<&'a Document>,
    ) {
        for doc in map.get(&parent).into_iter().flatten() {
            if in_outline(doc) {
                out.push(doc);
            }
            visit(map, Some(doc.id.clone()), out);
        }
    }
    let mut out = Vec::new();
    visit(&children_map(docs), None, &mut out);
    out
}

fn bodies(root: &Path, docs: &[&Document]) -> AppResult<Vec<String>> {
    let mut out = Vec::with_capacity(docs.len());
    for doc in docs {
        let raw = std::fs::read_to_string(root.join(&doc.file_path))?;
        let (_fm, body) = markdown::split_body(&raw)?;
        out.push(body);
    }
    Ok(out)
}

fn slug(raw: &str) -> String {
    let mut out = String::new();
    let mut last_dash = true;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        out.push_str("manuscript");
    }
    out
}

fn render_markdown(meta: &ProjectMeta, docs: &[&Document], bodies: &[String]) -> String {
    let mut out = format!("# {}\n\n", meta.title);
    if !meta.author.trim().is_empty() {
        out.push_str(&format!("by {}\n\n", meta.author));
    }
    out.push_str("---\n\n");
    for (doc, body) in docs.iter().zip(bodies) {
        let hashes = "#".repeat(usize::from(level(&doc.doc_type)));
        out.push_str(&format!("{hashes} {}\n\n", doc.title));
        let trimmed = body.trim();
        if !trimmed.is_empty() {
            out.push_str(trimmed);
            out.push_str("\n\n");
        }
    }
    out
}

fn render_text(meta: &ProjectMeta, docs: &[&Document], bodies: &[String]) -> String {
    let mut out = format!("{}\n", meta.title.to_uppercase());
    if !meta.author.trim().is_empty() {
        out.push_str(&format!("by {}\n", meta.author));
    }
    out.push_str(&"=".repeat(meta.title.chars().count().min(72)));
    out.push('\n');
    for (doc, body) in docs.iter().zip(bodies) {
        out.push('\n');
        out.push_str(&doc.title.to_uppercase());
        out.push('\n');
        out.push_str(&"-".repeat(doc.title.chars().count().min(72)));
        out.push('\n');
        out.push_str(&strip_markdown(body.trim()));
        out.push('\n');
    }
    out
}

/// A forgiving Markdown strip for plain-text exports: headings lose their
/// hashes, emphasis markers vanish, links keep their label.
fn strip_markdown(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    for line in body.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with('#') {
            let text = trimmed.trim_start_matches('#').trim();
            if !text.is_empty() {
                out.push_str(text);
                out.push('\n');
            }
            continue;
        }
        if trimmed.starts_with("```") || trimmed == "---" || trimmed == "***" {
            continue;
        }
        let line = trimmed.strip_prefix("> ").unwrap_or(trimmed);
        out.push_str(&strip_inline(line));
        out.push('\n');
    }
    // Collapse runs of blank lines left behind by removed markers.
    let mut collapsed = String::with_capacity(out.len());
    let mut blanks = 0;
    for ch in out.chars() {
        if ch == '\n' {
            blanks += 1;
            if blanks > 2 {
                continue;
            }
        } else {
            blanks = 0;
        }
        collapsed.push(ch);
    }
    collapsed.trim().to_string()
}

/// Remove inline markup: links keep their label, emphasis loses its fences.
fn strip_inline(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '[' => {
                // [label](url) -> label ; a bare [ stays.
                let mut label = String::new();
                let mut closed = false;
                while let Some(c) = chars.next() {
                    if c == ']' {
                        closed = true;
                        break;
                    }
                    label.push(c);
                }
                if closed && chars.peek() == Some(&'(') {
                    while let Some(c) = chars.next() {
                        if c == ')' {
                            break;
                        }
                    }
                    out.push_str(&label);
                } else {
                    out.push('[');
                    out.push_str(&label);
                    if closed {
                        out.push(']');
                    }
                }
            }
            '`' | '*' | '_' => {} // emphasis fences: drop
            _ => out.push(ch),
        }
    }
    out
}

fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Inline Markdown to HTML: strong, em, code, links. Escaping happens first,
/// so markup characters inside prose can never open a tag.
fn inline_html(text: &str) -> String {
    let escaped = escape_html(text);
    let mut out = String::with_capacity(escaped.len() + 16);
    let mut chars = escaped.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '*' if chars.peek() == Some(&'*') => {
                chars.next();
                let mut inner = String::new();
                while let Some(c) = chars.next() {
                    if c == '*' && chars.peek() == Some(&'*') {
                        chars.next();
                        break;
                    }
                    inner.push(c);
                }
                out.push_str(&format!("<strong>{inner}</strong>"));
            }
            '_' if chars.peek() == Some(&'_') => {
                chars.next();
                let mut inner = String::new();
                while let Some(c) = chars.next() {
                    if c == '_' && chars.peek() == Some(&'_') {
                        chars.next();
                        break;
                    }
                    inner.push(c);
                }
                out.push_str(&format!("<strong>{inner}</strong>"));
            }
            '*' | '_' => {
                let marker = ch;
                let mut inner = String::new();
                let mut closed = false;
                while let Some(c) = chars.next() {
                    if c == marker {
                        closed = true;
                        break;
                    }
                    inner.push(c);
                }
                if closed && !inner.is_empty() {
                    out.push_str(&format!("<em>{inner}</em>"));
                } else {
                    out.push(marker);
                    out.push_str(&inner);
                    if closed {
                        out.push(marker);
                    }
                }
            }
            '`' => {
                let mut inner = String::new();
                let mut closed = false;
                while let Some(c) = chars.next() {
                    if c == '`' {
                        closed = true;
                        break;
                    }
                    inner.push(c);
                }
                if closed {
                    out.push_str(&format!("<code>{inner}</code>"));
                } else {
                    out.push('`');
                    out.push_str(&inner);
                }
            }
            '[' => {
                let mut label = String::new();
                let mut closed = false;
                while let Some(c) = chars.next() {
                    if c == ']' {
                        closed = true;
                        break;
                    }
                    label.push(c);
                }
                if closed && chars.peek() == Some(&'(') {
                    chars.next();
                    let mut url = String::new();
                    while let Some(c) = chars.next() {
                        if c == ')' {
                            break;
                        }
                        url.push(c);
                    }
                    out.push_str(&format!(
                        "<a href=\"{url}\">{label}</a>"
                    ));
                } else {
                    out.push('[');
                    out.push_str(&label);
                    if closed {
                        out.push(']');
                    }
                }
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Block-level Markdown to HTML: headings, quotes, rules, paragraphs.
fn body_html(body: &str) -> String {
    let mut out = String::new();
    let mut paragraph: Vec<&str> = Vec::new();
    let mut in_quote = false;

    fn flush_paragraph(out: &mut String, paragraph: &mut Vec<&str>) {
        if paragraph.is_empty() {
            return;
        }
        let text = paragraph.join(" ");
        out.push_str(&format!("<p>{}</p>\n", inline_html(&text)));
        paragraph.clear();
    }
    fn close_quote(out: &mut String, in_quote: &mut bool) {
        if *in_quote {
            out.push_str("</blockquote>\n");
            *in_quote = false;
        }
    }

    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            flush_paragraph(&mut out, &mut paragraph);
            close_quote(&mut out, &mut in_quote);
            continue;
        }
        if let Some(text) = trimmed.strip_prefix("```") {
            let _ = text; // fenced code is rare in prose; skip the fence line
            continue;
        }
        if trimmed.starts_with('#') {
            flush_paragraph(&mut out, &mut paragraph);
            close_quote(&mut out, &mut in_quote);
            let hashes = trimmed.chars().take_while(|c| *c == '#').count();
            let text = trimmed.trim_start_matches('#').trim();
            let depth = (hashes + 1).clamp(1, 6);
            out.push_str(&format!(
                "<h{depth}>{}</h{depth}>\n",
                inline_html(text)
            ));
            continue;
        }
        if trimmed == "---" || trimmed == "***" || trimmed == "___" {
            flush_paragraph(&mut out, &mut paragraph);
            close_quote(&mut out, &mut in_quote);
            out.push_str("<hr />\n");
            continue;
        }
        if let Some(text) = trimmed.strip_prefix("> ") {
            flush_paragraph(&mut out, &mut paragraph);
            if !in_quote {
                out.push_str("<blockquote>\n");
                in_quote = true;
            }
            out.push_str(&format!("<p>{}</p>\n", inline_html(text)));
            continue;
        }
        close_quote(&mut out, &mut in_quote);
        paragraph.push(trimmed);
    }
    flush_paragraph(&mut out, &mut paragraph);
    close_quote(&mut out, &mut in_quote);
    out
}

const EXPORT_CSS: &str = r#"body{margin:0;background:#faf9f4;color:#20242c;font:18px/1.75 Georgia,'Source Serif 4',serif}main{max-width:34rem;margin:0 auto;padding:4rem 1.5rem 6rem}h1{font-size:2rem;letter-spacing:-.01em}h2{font-size:1.4rem;margin-top:3rem}h3{font-size:1.2rem;margin-top:2.4rem}h4{font-size:1.05rem;margin-top:2rem;color:#4a5160}p{margin:0 0 1.1em}blockquote{margin:1.4em 0;padding-left:1em;border-left:2px solid #d8d4c8;color:#4a5160;font-style:italic}hr{border:0;border-top:1px solid #d8d4c8;margin:2.5em auto;width:40%}code{font:0.85em/1.5 ui-monospace,monospace;background:#efede4;padding:.1em .3em;border-radius:3px}a{color:#20242c}.byline{font-style:italic;color:#6b7280;margin-bottom:3rem}"#;

fn render_html(meta: &ProjectMeta, docs: &[&Document], bodies: &[String]) -> String {
    let mut out = String::new();
    out.push_str("<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\" />\n");
    out.push_str(&format!(
        "<title>{}</title>\n<style>{EXPORT_CSS}</style>\n</head>\n<body>\n<main>\n",
        escape_html(&meta.title)
    ));
    out.push_str(&format!("<h1>{}</h1>\n", escape_html(&meta.title)));
    if !meta.author.trim().is_empty() {
        out.push_str(&format!(
            "<p class=\"byline\">by {}</p>\n",
            escape_html(&meta.author)
        ));
    }
    for (doc, body) in docs.iter().zip(bodies) {
        let depth = usize::from(level(&doc.doc_type));
        out.push_str(&format!(
            "<h{depth}>{}</h{depth}>\n",
            escape_html(&doc.title)
        ));
        out.push_str(&body_html(body.trim()));
    }
    out.push_str("</main>\n</body>\n</html>\n");
    out
}

/// Render the outline (or one scene) into the requested format. Nothing is
/// written: the author picks a destination in the save dialog first.
#[tauri::command]
pub fn export_manuscript(
    root: String,
    scope: String,
    doc_id: Option<String>,
    format: String,
) -> AppResult<ExportedFile> {
    let root_path = expand_tilde(&root);
    let meta = project::read_meta(&root_path)?;

    let docs: Vec<Document> = document::list_documents(root.clone())?;
    let picked: Vec<&Document> = match scope.as_str() {
        "book" => walk(&docs),
        "scene" => {
            let id = doc_id
                .as_deref()
                .ok_or_else(|| AppError::validation("no scene selected"))?;
            docs.iter()
                .filter(|doc| doc.id == id && in_outline(doc))
                .collect()
        }
        other => {
            return Err(AppError::validation(format!(
                "unknown export scope \"{other}\""
            )))
        }
    };
    if picked.is_empty() {
        return Err(AppError::validation("there is nothing to export yet"));
    }
    let bodies = bodies(&root_path, &picked)?;

    // Scene exports are named after the scene; book exports after the book.
    let stem = if scope == "scene" {
        slug(&picked[0].title)
    } else {
        slug(&meta.title)
    };
    let (extension, content) = match format.as_str() {
        "md" | "markdown" => ("md", render_markdown(&meta, &picked, &bodies)),
        "txt" | "text" => ("txt", render_text(&meta, &picked, &bodies)),
        "html" => ("html", render_html(&meta, &picked, &bodies)),
        other => {
            return Err(AppError::validation(format!(
                "unknown export format \"{other}\""
            )))
        }
    };
    Ok(ExportedFile {
        file_name: format!("{stem}.{extension}"),
        content,
    })
}

/// Write an export to the path the save dialog returned.
#[tauri::command]
pub fn save_export(path: String, content: String) -> AppResult<()> {
    let target = project::expand_tilde(&path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, content)?;
    Ok(())
}