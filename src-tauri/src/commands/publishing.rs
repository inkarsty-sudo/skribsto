//! Publishing Studio: the release metadata and cover that ride into
//! the EPUB export.
//!
//! Imprint fields live in `project.json` (they belong to the book and
//! sync with it); the cover image is copied into `assets/cover.<ext>`.
//! Nothing here is a secret and nothing leaves the machine — the EPUB
//! simply picks all of it up at export time.

use serde::{Deserialize, Serialize};

use crate::commands::project::{expand_tilde, read_meta, write_meta};
use crate::error::{AppError, AppResult};
use crate::models::Imprint;

/// The cover file lives at the project root under `assets/cover.*`.
const COVER_PREFIX: &str = "assets/cover.";
const MAX_COVER_BYTES: u64 = 8 * 1024 * 1024;

/// Everything the export dialog's Publishing section shows.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishingInfo {
    pub publisher: String,
    pub copyright: String,
    pub description: String,
    pub isbn: String,
    pub has_cover: bool,
    /// The cover as a data URL (CSP allows `data:`), when present.
    pub cover_url: Option<String>,
}

fn info_from(root: &std::path::Path, imprint: &Imprint) -> AppResult<PublishingInfo> {
    let cover_url = imprint
        .cover
        .as_deref()
        .filter(|rel| rel.starts_with(COVER_PREFIX) && !rel.contains(".."))
        .and_then(|rel| {
            let path = root.join(rel);
            let ext = rel[COVER_PREFIX.len()..].to_lowercase();
            if !crate::commands::codex::IMAGE_EXTS.contains(&ext.as_str()) {
                return None;
            }
            let bytes = std::fs::read(path).ok()?;
            if bytes.len() as u64 > MAX_COVER_BYTES {
                return None;
            }
            Some(format!(
                "data:{};base64,{}",
                crate::commands::codex::mime_for(&ext),
                crate::commands::sync::encode_base64(&bytes)
            ))
        });
    Ok(PublishingInfo {
        publisher: imprint.publisher.clone(),
        copyright: imprint.copyright.clone(),
        description: imprint.description.clone(),
        isbn: imprint.isbn.clone(),
        has_cover: imprint.cover.is_some(),
        cover_url,
    })
}

#[tauri::command]
pub fn get_publishing(root: String) -> AppResult<PublishingInfo> {
    let root_path = expand_tilde(&root);
    let meta = read_meta(&root_path)?;
    info_from(&root_path, &meta.imprint)
}

/// Save the four imprint fields in one write (the dialog sends the
/// whole section — no partial patches to race).
#[tauri::command]
pub fn save_publishing(
    root: String,
    publisher: String,
    copyright: String,
    description: String,
    isbn: String,
) -> AppResult<PublishingInfo> {
    let root_path = expand_tilde(&root);
    let mut meta = read_meta(&root_path)?;
    if publisher.chars().count() > 200
        || copyright.chars().count() > 400
        || description.chars().count() > 4_000
        || isbn.chars().count() > 40
    {
        return Err(AppError::validation(
            "one of the imprint fields is too long",
        ));
    }
    meta.imprint.publisher = publisher;
    meta.imprint.copyright = copyright;
    meta.imprint.description = description;
    meta.imprint.isbn = isbn;
    write_meta(&root_path, &meta)?;
    info_from(&root_path, &meta.imprint)
}

/// Copy an image into `assets/cover.<ext>` and point the imprint at it.
#[tauri::command]
pub fn set_publishing_cover(root: String, source_path: String) -> AppResult<PublishingInfo> {
    let root_path = expand_tilde(&root);
    let mut meta = read_meta(&root_path)?;

    let source = expand_tilde(&source_path);
    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_lowercase)
        .filter(|value| crate::commands::codex::IMAGE_EXTS.contains(&value.as_str()))
        .ok_or_else(|| AppError::validation("use a PNG, JPEG or WebP image"))?;
    let file_meta = std::fs::metadata(&source)
        .map_err(|_| AppError::validation("that image file cannot be read"))?;
    if !file_meta.is_file() {
        return Err(AppError::validation("that image path is not a file"));
    }
    if file_meta.len() > MAX_COVER_BYTES {
        return Err(AppError::validation("covers are capped at 8 MB"));
    }

    let assets = root_path.join("assets");
    std::fs::create_dir_all(&assets)?;
    let rel = format!("{COVER_PREFIX}{ext}");
    let target = root_path.join(&rel);
    let same_file = matches!(
        (std::fs::canonicalize(&source), std::fs::canonicalize(&target)),
        (Ok(a), Ok(b)) if a == b
    );
    if !same_file {
        std::fs::copy(&source, &target)
            .map_err(|_| AppError::validation("the cover could not be copied into the book"))?;
    }
    // Drop a previous cover we own, when the extension changed.
    if let Some(old) = meta.imprint.cover.as_deref() {
        if old.starts_with(COVER_PREFIX) && old != rel && !old.contains("..") {
            let _ = std::fs::remove_file(root_path.join(old));
        }
    }
    meta.imprint.cover = Some(rel);
    write_meta(&root_path, &meta)?;
    info_from(&root_path, &meta.imprint)
}

#[tauri::command]
pub fn clear_publishing_cover(root: String) -> AppResult<PublishingInfo> {
    let root_path = expand_tilde(&root);
    let mut meta = read_meta(&root_path)?;
    if let Some(old) = meta.imprint.cover.take() {
        if old.starts_with(COVER_PREFIX) && !old.contains("..") {
            let _ = std::fs::remove_file(root_path.join(old));
        }
    }
    write_meta(&root_path, &meta)?;
    info_from(&root_path, &meta.imprint)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_novel() -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("skribsto-publishing-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("project.json"),
            "{\n  \"title\": \"T\",\n  \"author\": \"A\",\n  \"createdAt\": \"2026-01-01T00:00:00.000Z\",\n  \"updatedAt\": \"2026-01-01T00:00:00.000Z\"\n}\n",
        )
        .unwrap();
        dir
    }

    #[test]
    fn imprint_and_cover_roundtrip() {
        let dir = temp_novel();
        let root = dir.to_string_lossy().to_string();

        // Fields persist and come back.
        let saved = save_publishing(
            root.clone(),
            "Night Owl Press".into(),
            "© 2026 A. Writer".into(),
            "A tale of two bridges.".into(),
            "978-1-23456-789-0".into(),
        )
        .expect("save");
        assert_eq!(saved.publisher, "Night Owl Press");
        let fetched = get_publishing(root.clone()).expect("get");
        assert_eq!(fetched.isbn, "978-1-23456-789-0");
        assert!(!fetched.has_cover);

        // Cover: set (fake bytes are fine — content is never parsed),
        // read as a data URL, then cleared.
        let source =
            std::env::temp_dir().join(format!("cover-{}.png", ulid::Ulid::new()));
        std::fs::write(&source, b"cover-ish bytes").unwrap();
        let with_cover =
            set_publishing_cover(root.clone(), source.to_string_lossy().into()).expect("set");
        assert!(with_cover.has_cover);
        let url = with_cover.cover_url.expect("cover url");
        assert!(url.starts_with("data:image/png;base64,"));
        assert!(dir.join("assets").join(format!(
            "cover.{}",
            with_cover
                .has_cover
                .then_some("png")
                .unwrap()
        )).is_file());

        // Replacing with the same path is a no-op copy, not an error.
        let again =
            set_publishing_cover(root.clone(), dir.join("assets").join("cover.png").to_string_lossy().into())
                .expect("re-set");
        assert!(again.has_cover);

        let cleared = clear_publishing_cover(root.clone()).expect("clear");
        assert!(!cleared.has_cover);
        assert!(cleared.cover_url.is_none());
        assert!(!dir.join("assets").join("cover.png").exists());

        std::fs::remove_file(&source).ok();
        std::fs::remove_dir_all(&dir).ok();
    }
}
