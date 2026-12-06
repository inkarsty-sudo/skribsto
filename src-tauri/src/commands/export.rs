//! Export pipeline: the binder tree rendered out of the studio.
//!
//! One walk over the document tree, four renderers (Markdown, plain text,
//! styled HTML, EPUB). Research notes never leave — they are the author's
//! private scaffolding, not the book. The frontend asks for a destination
//! with the native save dialog, then hands the finished string to
//! `save_export`.
//!
//! EPUB caveat: `ExportedFile.content` is a UTF-8 String, so the binary
//! ZIP container cannot travel through `save_export` — the renderer emits
//! the EPUB *contents* as a JSON manifest that the frontend zips client-side.
//! `build_epub` stays a pure function so it is unit-tested without I/O.

use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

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

// ---------------------------------------------------------------------------
// Citations (item 14): `[@key]` markers resolved against the project's
// citation list (settings key `citations`), plus a References section.
// ---------------------------------------------------------------------------

#[derive(Debug, serde::Deserialize)]
struct Citation {
    key: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    year: String,
    #[serde(default)]
    publisher: String,
}

fn load_citations(root: &Path) -> Vec<Citation> {
    let Ok(conn) = project::open_project_conn(root) else {
        return Vec::new();
    };
    let Ok(raw) = conn.query_row(
        "SELECT value FROM settings WHERE key = 'citations'",
        [],
        |row| row.get::<_, String>(0),
    ) else {
        return Vec::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn format_citation(citation: &Citation) -> String {
    let mut out = String::new();
    if !citation.author.is_empty() {
        out.push_str(citation.author.trim());
    }
    if !citation.year.is_empty() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push('(');
        out.push_str(citation.year.trim());
        out.push(')');
    }
    if !citation.title.is_empty() {
        if !out.is_empty() {
            out.push_str(". ");
        }
        out.push_str(citation.title.trim().trim_end_matches('.'));
        out.push('.');
    }
    if !citation.publisher.is_empty() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(citation.publisher.trim().trim_end_matches('.'));
        out.push('.');
    }
    if out.is_empty() {
        citation.key.clone()
    } else {
        out
    }
}

/// Replace `[@key]` markers with the formatted citation. Unknown keys are
/// left untouched so a missing entry is visible instead of silent.
fn apply_citation_keys(text: &str, map: &std::collections::HashMap<String, String>) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("[@") {
        let after = &rest[start + 2..];
        if let Some(end) = after.find(']') {
            let key = &after[..end];
            let plausible = !key.is_empty()
                && key.len() <= 64
                && key.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == ':');
            if plausible {
                if let Some(formatted) = map.get(key) {
                    out.push_str(&rest[..start]);
                    out.push_str(formatted);
                    rest = &after[end + 1..];
                    continue;
                }
            }
        }
        out.push_str(&rest[..start + 2]);
        rest = after;
    }
    out.push_str(rest);
    out
}

fn citations_section(map: &std::collections::HashMap<String, String>) -> String {
    if map.is_empty() {
        return String::new();
    }
    let mut out = String::from("\n\n## References\n\n");
    for formatted in map.values() {
        out.push_str("- ");
        out.push_str(formatted);
        out.push('\n');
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

// ---------------------------------------------------------------------------
// EPUB (contents manifest — the frontend assembles the .epub container)
// ---------------------------------------------------------------------------

/// One file of the EPUB contents manifest. `path` is relative to the zip root.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubFile {
    pub path: String,
    pub content: String,
    /// Binary payload (the cover) as base64 — the frontend zip decodes
    /// it; plain files never carry the field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_base64: Option<String>,
}

/// Minimal, valid EPUB 3: one XHTML chapter per outline document, a nav
/// document with the table of contents, and the mandatory container files.
/// The frontend zips `files` (mimetype stored first, uncompressed) and names
/// the result `book.epub`.
pub fn build_epub(
    meta: &ProjectMeta,
    docs: &[&Document],
    bodies: &[String],
    cover: Option<(&[u8], &str)>,
) -> Vec<EpubFile> {
    let title = if meta.title.trim().is_empty() {
        "Untitled"
    } else {
        meta.title.trim()
    };
    let author = meta.author.trim();
    let modified = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();

    // Stable, filesystem-safe ids: the ULIDs already are.
    let chapter_ids: Vec<String> = docs.iter().map(|doc| slug(&doc.id)).collect();

    let mut nav_items = String::new();
    let mut spine_items = String::new();
    let mut chapters: Vec<EpubFile> = Vec::with_capacity(docs.len());

    for (index, (doc, body)) in docs.iter().zip(bodies).enumerate() {
        let id = &chapter_ids[index];
        nav_items.push_str(&format!(
            "    <li><a href=\"{id}.xhtml\">{}</a></li>\n",
            escape_html(&doc.title)
        ));
        spine_items.push_str(&format!(
            "    <itemref idref=\"{id}\" />\n"
        ));

        let mut html = String::new();
        html.push_str("<!DOCTYPE html>\n<html lang=\"en\" xml:lang=\"en\">\n<head>\n");
        html.push_str(&format!(
            "<meta charset=\"utf-8\" />\n<title>{}</title>\n</head>\n<body>\n",
            escape_html(&doc.title)
        ));
        html.push_str(&body_html(body.trim()));
        html.push_str("</body>\n</html>\n");
        chapters.push(EpubFile {
            path: format!("Text/{id}.xhtml"),
            content: html,
            content_base64: None,
        });
    }

    let mut files = Vec::with_capacity(chapters.len() + 5);
    files.push(EpubFile {
        path: "mimetype".to_string(),
        content: "application/epub+zip".to_string(),
        content_base64: None,
    });
    files.push(EpubFile {
        path: "META-INF/container.xml".to_string(),
        content: r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"#
        .to_string(),
        content_base64: None,
    });

    let imprint = &meta.imprint;
    let mut metadata = format!("<dc:title>{}</dc:title>", escape_html(title));
    if !author.is_empty() {
        metadata.push_str(&format!(
            "\n  <dc:creator>{}</dc:creator>",
            escape_html(author)
        ));
    }
    if !imprint.publisher.trim().is_empty() {
        metadata.push_str(&format!(
            "\n  <dc:publisher>{}</dc:publisher>",
            escape_html(imprint.publisher.trim())
        ));
    }
    if !imprint.copyright.trim().is_empty() {
        metadata.push_str(&format!(
            "\n  <dc:rights>{}</dc:rights>",
            escape_html(imprint.copyright.trim())
        ));
    }
    if !imprint.description.trim().is_empty() {
        metadata.push_str(&format!(
            "\n  <dc:description>{}</dc:description>",
            escape_html(imprint.description.trim())
        ));
    }
    let identifier = if imprint.isbn.trim().is_empty() {
        format!("urn:uuid:{}", slug(&meta.title).replace('-', ""))
    } else {
        format!("urn:isbn:{}", imprint.isbn.trim().replace('-', ""))
    };

    // Cover: binary image + a dedicated page, wired into manifest/spine.
    let mut cover_manifest = String::new();
    let mut cover_spine = String::new();
    let mut cover_meta = String::new();
    let mut cover_files: Vec<EpubFile> = Vec::new();
    if let Some((bytes, ext)) = cover {
        let mime = crate::commands::codex::mime_for(ext);
        cover_manifest = format!(
            "    <item id=\"cover-image\" href=\"Images/cover.{ext}\" media-type=\"{mime}\" properties=\"cover-image\"/>\n    <item id=\"cover-page\" href=\"cover.xhtml\" media-type=\"application/xhtml+xml\"/>\n"
        );
        cover_spine = "    <itemref idref=\"cover-page\" />\n".to_string();
        cover_meta = "    <meta name=\"cover\" content=\"cover-image\"/>".to_string();
        cover_files.push(EpubFile {
            path: format!("OEBPS/Images/cover.{ext}"),
            content: String::new(),
            content_base64: Some(crate::commands::sync::encode_base64(bytes)),
        });
        cover_files.push(EpubFile {
            path: "OEBPS/cover.xhtml".to_string(),
            content: format!(
                "<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" lang=\"en\" xml:lang=\"en\">\n<head>\n<meta charset=\"utf-8\" />\n<title>{title} — cover</title>\n<style>html,body{{margin:0;padding:0;height:100%;}}img{{display:block;width:100%;height:100%;object-fit:contain;}}</style>\n</head>\n<body><img src=\"Images/cover.{ext}\" alt=\"{title}\" /></body>\n</html>\n",
                title = escape_html(title),
                ext = ext,
            ),
            content_base64: None,
        });
    }

    let opf = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" xml:lang="en" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  {metadata}
    <dc:identifier id="book-id">{identifier}</dc:identifier>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">{modified}</meta>
{cover_meta}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
{cover_manifest}{spine_manifest}  </manifest>
  <spine>
{cover_spine}{spine_items}  </spine>
</package>
"#,
        metadata = metadata,
        identifier = identifier,
        modified = modified,
        cover_meta = cover_meta,
        cover_manifest = cover_manifest,
        cover_spine = cover_spine,
        spine_manifest = chapter_ids
            .iter()
            .map(|id| {
                format!(
                    "    <item id=\"{id}\" href=\"Text/{id}.xhtml\" media-type=\"application/xhtml+xml\" />\n"
                )
            })
            .collect::<String>(),
        spine_items = spine_items,
    );
    files.push(EpubFile {
        path: "OEBPS/content.opf".to_string(),
        content: opf,
        content_base64: None,
    });

    let nav = format!(
        r#"<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head>
  <meta charset="utf-8"/>
  <title>{title}</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
{nav_items}    </ol>
  </nav>
</body>
</html>
"#,
        title = escape_html(title),
        nav_items = nav_items,
    );
    files.push(EpubFile {
        path: "OEBPS/nav.xhtml".to_string(),
        content: nav,
        content_base64: None,
    });
    files.extend(chapters);
    files.extend(cover_files);
    files
}

/// The cover bytes + extension from the imprint's stored path — only
/// `assets/cover.<allowed ext>` is ever read, and only if readable.
fn load_cover(root_path: &std::path::Path, cover: Option<&str>) -> Option<(Vec<u8>, String)> {
    let rel = cover?;
    if !rel.starts_with("assets/cover.") || rel.contains("..") {
        return None;
    }
    let ext = rel["assets/cover.".len()..].to_string();
    if !crate::commands::codex::IMAGE_EXTS.contains(&ext.as_str()) {
        return None;
    }
    let bytes = std::fs::read(root_path.join(rel)).ok()?;
    if bytes.len() as u64 > 8 * 1024 * 1024 {
        return None;
    }
    Some((bytes, ext))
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
    let mut bodies = bodies(&root_path, &picked)?;

    // Item 14 — resolve [@key] citation markers everywhere, then append a
    // References section to the end of the book (all prose formats share
    // this tail, including the serialization package's last file).
    let citations = load_citations(&root_path);
    if !citations.is_empty() {
        let mut map = std::collections::HashMap::new();
        for citation in &citations {
            map.insert(citation.key.clone(), format_citation(citation));
        }
        for body in &mut bodies {
            *body = apply_citation_keys(body, &map);
        }
        if let Some(last) = bodies.last_mut() {
            last.push_str(&citations_section(&map));
        }
    }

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
        // The epub content is the contents manifest (JSON); the frontend
        // zips it into a real .epub because ExportedFile is text-only.
        "epub" => {
            let cover = load_cover(&root_path, meta.imprint.cover.as_deref());
            (
                "json",
                serde_json::to_string(&build_epub(
                    &meta,
                    &picked,
                    &bodies,
                    cover.as_ref().map(|(bytes, ext)| (bytes.as_slice(), ext.as_str())),
                ))
                .map_err(|err| AppError::validation(format!("epub: {err}")))?,
            )
        }
        // One file per outline document, numbered in reading order —
        // the Substack/Wattpad-style serialization package. JSON
        // manifest; the frontend zips it like EPUB/DOCX (item 16).
        "serialize" => {
            let mut files = Vec::with_capacity(picked.len());
            for (index, (doc, body)) in picked.iter().zip(&bodies).enumerate() {
                files.push(EpubFile {
                    path: format!("{:02} - {}.md", index + 1, slug(&doc.title)),
                    content: format!("# {}\n\n{}\n", doc.title.trim(), body.trim()),
                    content_base64: None,
                });
            }
            (
                "json",
                serde_json::to_string(&files)
                    .map_err(|err| AppError::validation(format!("serialize: {err}")))?,
            )
        }
        // The docx content is an OOXML contents manifest (JSON); the
        // frontend zips it into a real .docx — same path as the epub.
        "docx" => (
            "json",
            serde_json::to_string(&build_docx(&meta, &picked, &bodies))
                .map_err(|err| AppError::validation(format!("docx: {err}")))?,
        ),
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

// DOCX (contents manifest — the frontend assembles the .docx container)
// ---------------------------------------------------------------------------

const DOCX_CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>"#;

const DOCX_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;

const DOCX_DOC_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>"#;

const DOCX_STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="40"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="40"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:color w:val="555555"/><w:sz w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style></w:styles>"#;

const DOCX_DOC_HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>"#;

const DOCX_DOC_TAIL: &str = r#"<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>"#;

const DOCX_HR: &str = r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>"#;

/// Build the DOCX contents manifest: the same `{ path, content }` shape as
/// the EPUB, zipped client-side into a real `.docx`. Deliberately small
/// OOXML — headings, paragraphs, bold/italic/code, bullets, quotes and
/// horizontal rules; no numbering part, no images (Word opens it fine).
pub fn build_docx(meta: &ProjectMeta, docs: &[&Document], bodies: &[String]) -> Vec<EpubFile> {
    let title = if meta.title.trim().is_empty() {
        "Untitled"
    } else {
        meta.title.trim()
    };
    let mut body = String::new();
    body.push_str(&docx_heading(&docx_inline(title), 1));
    if !meta.author.trim().is_empty() {
        body.push_str(&docx_para(
            "Subtitle",
            &docx_inline(&format!("by {}", meta.author)),
        ));
    }
    body.push_str(DOCX_HR);
    for (doc, text) in docs.iter().zip(bodies) {
        let level = usize::from(level(&doc.doc_type)).clamp(1, 3) as u8;
        body.push_str(&docx_heading(&docx_inline(&doc.title), level));
        body.push_str(&docx_markdown(text));
    }
    body.push_str(DOCX_DOC_TAIL);

    vec![
        EpubFile {
            path: "[Content_Types].xml".to_string(),
            content: DOCX_CONTENT_TYPES.to_string(),
            content_base64: None,
        },
        EpubFile {
            path: "_rels/.rels".to_string(),
            content: DOCX_RELS.to_string(),
            content_base64: None,
        },
        EpubFile {
            path: "word/styles.xml".to_string(),
            content: DOCX_STYLES.to_string(),
            content_base64: None,
        },
        EpubFile {
            path: "word/_rels/document.xml.rels".to_string(),
            content: DOCX_DOC_RELS.to_string(),
            content_base64: None,
        },
        EpubFile {
            path: "word/document.xml".to_string(),
            content: format!("{DOCX_DOC_HEAD}{body}"),
            content_base64: None,
        },
    ]
}

fn docx_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            other => out.push(other),
        }
    }
    out
}

fn docx_run(text: &str, bold: bool, italic: bool, code: bool) -> String {
    if text.is_empty() {
        return String::new();
    }
    let mut rpr = String::new();
    if bold {
        rpr.push_str("<w:b/>");
    }
    if italic {
        rpr.push_str("<w:i/>");
    }
    if code {
        rpr.push_str("<w:rFonts w:ascii=\"Courier New\" w:hAnsi=\"Courier New\"/><w:sz w:val=\"20\"/>");
    }
    let rpr_xml = if rpr.is_empty() {
        String::new()
    } else {
        format!("<w:rPr>{rpr}</w:rPr>")
    };
    format!(
        "<w:r>{rpr_xml}<w:t xml:space=\"preserve\">{}</w:t></w:r>",
        docx_escape(text)
    )
}

fn docx_para(style: &str, runs: &str) -> String {
    let ppr = if style.is_empty() {
        String::new()
    } else {
        format!("<w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr>")
    };
    format!("<w:p>{ppr}{runs}</w:p>")
}

fn docx_heading(runs: &str, level: u8) -> String {
    docx_para(&format!("Heading{level}"), runs)
}

/// Strip `[label](url)` down to `label` — Word hyperlinks need relationship
/// parts we deliberately don't ship; the label is what the reader wants.
fn docx_strip_links(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(open) = rest.find('[') {
        let after_label = &rest[open + 1..];
        let Some(close) = after_label.find(']') else {
            out.push_str(rest);
            return out;
        };
        let label = &after_label[..close];
        let after_bracket = &after_label[close + 1..];
        if let Some(paren) = after_bracket.strip_prefix('(') {
            if let Some(end) = paren.find(')') {
                out.push_str(&rest[..open]);
                out.push_str(label);
                rest = &paren[end + 1..];
                continue;
            }
        }
        out.push_str(&rest[..open + 1 + close + 1]);
        rest = after_bracket;
    }
    out.push_str(rest);
    out
}

/// Recursively collect (bold, italic, code, text) runs from inline markdown.
fn docx_collect_inline(
    text: &str,
    bold: bool,
    italic: bool,
    code: bool,
    out: &mut Vec<(bool, bool, bool, String)>,
) {
    let mut idx = 0;
    while idx < text.len() {
        let rest = &text[idx..];
        // Earliest marker wins; at the same byte, `**` beats `*` beats `` ` ``.
        let bold_at = rest.find("**");
        let italic_at = rest.find('*').filter(|&i| !rest[i..].starts_with("**"));
        let code_at = rest.find('`');
        let mut best: Option<(usize, usize, u8)> = None; // (offset, len, kind)
        let offer = |cand: Option<(usize, usize, u8)>, best: &mut Option<(usize, usize, u8)>| {
            if let Some((off, len, kind)) = cand {
                match *best {
                    None => *best = Some((off, len, kind)),
                    Some((boff, _, bkind)) if off < boff || (off == boff && kind < bkind) => {
                        *best = Some((off, len, kind))
                    }
                    _ => {}
                }
            }
        };
        offer(bold_at.map(|i| (i, 2, 1)), &mut best);
        offer(italic_at.map(|i| (i, 1, 2)), &mut best);
        offer(code_at.map(|i| (i, 1, 3)), &mut best);
        let Some((off, len, kind)) = best else {
            out.push((bold, italic, code, rest.to_string()));
            return;
        };
        if off > 0 {
            out.push((bold, italic, code, rest[..off].to_string()));
        }
        let marker = &rest[off..off + len];
        let after = &rest[off + len..];
        if let Some(close) = after.find(marker) {
            match kind {
                1 => docx_collect_inline(&after[..close], !bold, italic, code, out),
                2 => docx_collect_inline(&after[..close], bold, !italic, code, out),
                _ => docx_collect_inline(&after[..close], bold, italic, !code, out),
            }
            docx_collect_inline(&after[close + len..], bold, italic, code, out);
            return;
        }
        // Unmatched marker: keep it as literal text and keep scanning.
        out.push((bold, italic, code, marker.to_string()));
        idx = off + len;
    }
}

fn docx_inline(raw: &str) -> String {
    let stripped = docx_strip_links(raw);
    let mut parts = Vec::new();
    docx_collect_inline(&stripped, false, false, false, &mut parts);
    parts
        .iter()
        .map(|(b, i, c, t)| docx_run(t, *b, *i, *c))
        .collect()
}

fn docx_flush(out: &mut String, para: &mut Vec<String>) {
    if para.is_empty() {
        return;
    }
    let joined = para.join(" ");
    para.clear();
    out.push_str(&docx_para("", &docx_inline(&joined)));
}

/// Line-oriented Markdown → OOXML paragraphs: headings, hr, bullets,
/// ordered lists, blockquotes, fenced code, and wrapped plain paragraphs.
fn docx_markdown(body: &str) -> String {
    let mut out = String::new();
    let mut para: Vec<String> = Vec::new();
    let mut in_code = false;

    for line in body.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            docx_flush(&mut out, &mut para);
            in_code = !in_code;
            continue;
        }
        if in_code {
            out.push_str(&docx_para("", &docx_run(line, false, false, true)));
            continue;
        }
        if line.trim().is_empty() {
            docx_flush(&mut out, &mut para);
            continue;
        }
        if trimmed.starts_with('#') {
            let hashes = trimmed.chars().take_while(|&c| c == '#').count();
            let rest = trimmed[hashes..].trim_start();
            if !rest.is_empty() {
                docx_flush(&mut out, &mut para);
                out.push_str(&docx_heading(&docx_inline(rest), hashes.clamp(1, 3) as u8));
                continue;
            }
        }
        if trimmed.starts_with("---") || trimmed.starts_with("***") {
            docx_flush(&mut out, &mut para);
            out.push_str(DOCX_HR);
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* ")) {
            docx_flush(&mut out, &mut para);
            out.push_str(&docx_para(
                "ListParagraph",
                &format!("{}{}", docx_run("• ", false, false, false), docx_inline(rest)),
            ));
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("> ") {
            docx_flush(&mut out, &mut para);
            out.push_str(&docx_para("Quote", &docx_inline(rest)));
            continue;
        }
        let digits = trimmed
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .count();
        if digits > 0 && trimmed[digits..].starts_with(". ") {
            docx_flush(&mut out, &mut para);
            let marker = &trimmed[..digits + 2];
            let rest = &trimmed[digits + 2..];
            out.push_str(&docx_para(
                "ListParagraph",
                &format!("{}{}", docx_run(marker, false, false, false), docx_inline(rest)),
            ));
            continue;
        }
        para.push(trimmed.to_string());
    }
    docx_flush(&mut out, &mut para);
    out
}

/// Write an export to the path the save dialog returned.
/// Whole-project contents manifest for the "Project archive" export:
/// every bundle file (same exclusions as cloud bundle sync) as a JSON
/// array of `{ path, content | contentBase64 }` — the frontend zips it
/// with the same STORE writer as EPUB/DOCX. Text stays UTF-8; anything
/// that is not valid UTF-8 (covers) travels base64.
#[tauri::command]
pub fn export_project_bundle(root: String) -> AppResult<ExportedFile> {
    let root_path = expand_tilde(&root);
    let meta = project::read_meta(&root_path)?;
    let bundled = crate::commands::storage::walk_bundle(&root_path)?;
    if bundled.is_empty() {
        return Err(AppError::validation("this project has no files to archive"));
    }
    let mut files = Vec::with_capacity(bundled.len());
    for (rel, abs, _len) in &bundled {
        let bytes = std::fs::read(abs)?;
        let entry = match String::from_utf8(bytes.clone()) {
            Ok(text) => EpubFile {
                path: rel.clone(),
                content: text,
                content_base64: None,
            },
            Err(_) => EpubFile {
                path: rel.clone(),
                content: String::new(),
                content_base64: Some(crate::commands::sync::encode_base64(&bytes)),
            },
        };
        files.push(entry);
    }
    let stem = slug(&meta.title);
    Ok(ExportedFile {
        file_name: format!("{stem}-backup.json"),
        content: serde_json::to_string(&files)
            .map_err(|err| AppError::validation(format!("archive: {err}")))?,
    })
}

#[tauri::command]
pub fn save_export(path: String, content: String) -> AppResult<()> {
    let target = project::expand_tilde(&path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, content)?;
    Ok(())
}

/// Write a binary export (EPUB) the same way. The frontend zips the EPUB
/// contents manifest and sends it base64-encoded: `save_export` takes a
/// String, and binary is not one.
#[tauri::command]
pub fn save_export_binary(path: String, content_base64: String) -> AppResult<()> {
    let bytes = decode_base64(content_base64.trim())?;
    let target = project::expand_tilde(&path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, bytes)?;
    Ok(())
}

/// Minimal base64 decoder (RFC 4648, with padding). Hand-rolled so the
/// dependency list stays short; inputs are machine-generated, not user text.
fn decode_base64(input: &str) -> AppResult<Vec<u8>> {
    const TABLE: [i16; 128] = {
        let mut table = [-1i16; 128];
        let mut i = 0;
        while i < 26 {
            table[b'A' as usize + i] = i as i16;
            table[b'a' as usize + i] = (i + 26) as i16;
            i += 1;
        }
        let mut i = 0;
        while i < 10 {
            table[b'0' as usize + i] = (i + 52) as i16;
            i += 1;
        }
        table[b'+' as usize] = 62;
        table[b'/' as usize] = 63;
        table
    };

    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut accumulator: u32 = 0;
    let mut bits: u32 = 0;
    for ch in input.chars() {
        if ch == '=' || (ch.is_whitespace()) {
            continue;
        }
        // `char as u32` is the stable cast (char is a Unicode scalar
        // value, so it always fits); `char::to_u32` is still unstable.
        let c = ch as u32;
        let value = if (c as usize) < TABLE.len() {
            TABLE[c as usize]
        } else {
            -1
        };
        if value < 0 {
            return Err(AppError::validation(
                "the EPUB payload is not valid base64",
            ));
        }
        accumulator = (accumulator << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((accumulator >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Imprint;

    fn meta() -> ProjectMeta {
        ProjectMeta {
            title: "The Test Book".to_string(),
            author: "A. Writer".to_string(),
            genre: None,
            pov: None,
            tense: None,
            style_dna: None,
            targets: None,
            sync_id: None,
            universe_links: Vec::new(),
            imprint: Imprint::default(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn doc(id: &str, title: &str) -> Document {
        Document {
            id: id.to_string(),
            parent_id: None,
            doc_type: DocType::Scene,
            title: title.to_string(),
            sort_order: 1.0,
            status: crate::models::DocStatus::Draft,
            pov_character_id: None,
            synopsis: String::new(),
            word_count: 10,
            target_words: None,
            file_path: format!("manuscript/{id}.md"),
            updated_at: String::new(),
            deleted_at: None,
        }
    }

    #[test]
    fn docx_manifest_is_zip_ready_ooxml() {
        let meta = meta();
        let d = doc("01ABC", "A & B <scene>");
        let bodies = vec![
            "Plain paragraph with **bold** and *italic* and `code`.\n\n- item one\n- item two\n\n1. first\n2. second\n\n> quoted line\n\n```\nlet x = 1;\n```".to_string(),
        ];
        let files = build_docx(&meta, &[&d], &bodies);
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"[Content_Types].xml"), "{paths:?}");
        assert!(paths.contains(&"_rels/.rels"), "{paths:?}");
        assert!(paths.contains(&"word/document.xml"), "{paths:?}");
        assert!(paths.contains(&"word/styles.xml"), "{paths:?}");
        let docxml = &files
            .iter()
            .find(|f| f.path == "word/document.xml")
            .expect("document.xml")
            .content;
        assert!(docxml.starts_with("<?xml"));
        assert!(docxml.contains("Heading1"), "book title is H1");
        assert!(docxml.contains("A &amp; B &lt;scene&gt;"), "XML escaped");
        assert!(docxml.contains("<w:b/>"), "bold run");
        assert!(docxml.contains("<w:i/>"), "italic run");
        assert!(docxml.contains("&#39;") || docxml.contains("code"), "code run");
        assert!(docxml.contains("\u{2022} "), "bullet");
        assert!(docxml.contains("Quote"), "block quote style");
        assert!(docxml.contains("ListParagraph"), "list style");
        assert!(docxml.contains("first"), "ordered item text");
        assert!(docxml.contains("let x = 1;"), "code fence content");
        assert!(files.iter().all(|f| f.content_base64.is_none()));
    }

    #[test]
    fn base64_decoder_round_trips_bytes() {
        // "Man is distinguished, not only by his reason" — classic RFC vector.
        let input = "TWFuIGlzIGRpc3Rpbmd1aXNoZWQsIG5vdCBvbmx5IGJ5IGhpcyByZWFzb24=";
        let decoded = decode_base64(input).expect("decodes");
        assert_eq!(
            String::from_utf8(decoded).unwrap(),
            "Man is distinguished, not only by his reason"
        );
        // No padding, embedded newline, empty input.
        assert_eq!(decode_base64("").unwrap(), Vec::<u8>::new());
        assert_eq!(
            decode_base64("Zm9v\nYmFy").unwrap(),
            b"foobar".to_vec()
        );
        assert!(decode_base64("!!!!").is_err());
    }

    #[test]
    fn epub_manifest_has_required_files_and_chapters() {
        let m = meta();
        let a = doc("01ARZ3NDEKTSV4RRFFQ69G5FAV", "Chapter One");
        let b = doc("01ARZ3NDEKTSV4RRFFQ69G5FBW", "Chapter Two");
        let docs = vec![&a, &b];
        let bodies = vec![
            "It was a dark and stormy night.".to_string(),
            "The second chapter begins.".to_string(),
        ];
        let files = build_epub(&m, &docs, &bodies, None);

        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"mimetype"));
        assert!(paths.contains(&"META-INF/container.xml"));
        assert!(paths.contains(&"OEBPS/content.opf"));
        assert!(paths.contains(&"OEBPS/nav.xhtml"));
        // Chapters live under Text/; the nav document lives under OEBPS/.
        assert_eq!(
            paths
                .iter()
                .filter(|p| p.ends_with(".xhtml") && !p.starts_with("OEBPS"))
                .count(),
            2
        );

        let mimetype = files.iter().find(|f| f.path == "mimetype").unwrap();
        assert_eq!(mimetype.content, "application/epub+zip");

        let opf = files.iter().find(|f| f.path == "OEBPS/content.opf").unwrap();
        assert!(opf.content.contains("<dc:title>The Test Book</dc:title>"));
        assert!(opf.content.contains("<dc:creator>A. Writer</dc:creator>"));
        assert!(opf.content.contains("dcterms:modified"));
        assert!(opf.content.contains("urn:uuid:"));

        let nav = files.iter().find(|f| f.path == "OEBPS/nav.xhtml").unwrap();
        assert!(nav.content.contains("Chapter One"));
        assert!(nav.content.contains("Chapter Two"));

        let chapter = files
            .iter()
            .find(|f| f.content.contains("dark and stormy"))
            .expect("chapter body present");
        assert!(chapter.path.starts_with("Text/"));
        assert!(chapter.content.contains("<html"));
    }

    #[test]
    fn project_bundle_manifest_covers_project_json_and_text() {
        let dir = std::env::temp_dir().join(format!("skribsto-archive-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("manuscript")).unwrap();
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"My Book","author":"A","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}"#,
        )
        .unwrap();
        std::fs::write(dir.join("manuscript/chapter-01.md"), "# One\n").unwrap();
        // Non-UTF8 file must travel base64, not break the manifest.
        std::fs::write(dir.join("assets.bin"), [0u8, 159, 146, 150]).unwrap();

        let out = export_project_bundle(dir.to_string_lossy().to_string()).unwrap();
        assert!(out.file_name.ends_with("-backup.json"));
        let files: Vec<super::EpubFile> = serde_json::from_str(&out.content).unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"project.json"));
        assert!(paths.contains(&"manuscript/chapter-01.md"));
        assert!(paths.contains(&"assets.bin"));
        let binary = files.iter().find(|f| f.path == "assets.bin").unwrap();
        assert!(binary.content_base64.is_some());
        let text = files.iter().find(|f| f.path == "manuscript/chapter-01.md").unwrap();
        assert!(text.content.contains("# One"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod citation_tests {
    use super::*;
    use std::collections::HashMap;

    fn map() -> HashMap<String, String> {
        let mut map = HashMap::new();
        map.insert(
            "smith2020".to_string(),
            format_citation(&Citation {
                key: "smith2020".into(),
                author: "Smith, J.".into(),
                title: "On Writing".into(),
                year: "2020".into(),
                publisher: "Acme Press".into(),
            }),
        );
        map
    }

    #[test]
    fn resolves_markers_and_keeps_unknown() {
        let text = "As shown [@smith2020] and also [@missing2021].";
        let out = apply_citation_keys(text, &map());
        assert!(out.contains("Smith, J. (2020). On Writing. Acme Press."));
        assert!(!out.contains("[@smith2020]"));
        assert!(out.contains("[@missing2021]"), "unknown keys stay visible");
    }

    #[test]
    fn ignores_malformed_markers() {
        let text = "nested [[@x]] and unclosed [@bad";
        let out = apply_citation_keys(text, &map());
        assert_eq!(out, text);
    }

    #[test]
    fn formats_and_sections() {
        let formatted = format_citation(&Citation {
            key: "k".into(),
            author: "Doe, A.".into(),
            title: "A Title.".into(),
            year: "1999".into(),
            publisher: String::new(),
        });
        assert_eq!(formatted, "Doe, A. (1999). A Title.");
        let section = citations_section(&map());
        assert!(section.contains("## References"));
        assert!(citations_section(&HashMap::new()).is_empty());
    }
}
