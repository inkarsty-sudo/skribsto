//! Cloud sync commands (Supabase via PostgREST).
//!
//! Semantics (v1, deliberately simple and safe):
//! * **Push** makes the cloud mirror this device for this project: every
//!   local row is upserted with a fresh push stamp, then cloud rows of the
//!   project carrying a different stamp are deleted. Deletions therefore
//!   propagate — to whichever device syncs next.
//! * **Pull** merges into the local project and NEVER deletes local data:
//!   files are written when the cloud copy is newer, database-only rows
//!   (trash flags, snapshots, conversations, messages) are inserted or
//!   merged last-write-wins.
//! * Markdown files under `manuscript/` and `codex/` are the source of
//!   truth: after a pull writes files, `reindex_internal` rebuilds the
//!   documents/codex tables and FTS from disk, exactly like opening the
//!   project does.
//!
//! Credentials (project URL + publishable key) live in the keyring with the
//! same 0600 file fallback as AI keys — see `ai::credentials`.

use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::{json, Value};
use tauri::State;

use crate::ai::credentials;
use crate::commands::project::{
    app_conn, expand_tilde, open_project_conn, read_meta, reindex_internal, write_meta,
};
use crate::error::{AppError, AppResult};
use crate::models::{
    CloudProjectSummary, ProjectMeta, ProjectSyncInfo, SyncReport, SyncState,
};
use crate::AppState;

const URL_KEY: &str = "supabase_url";
const KEY_KEY: &str = "supabase_key";
const LAST_SYNC_KEY: &str = "sync.last";
const FILE_CHUNK: usize = 25;
const RECORD_CHUNK: usize = 200;
const PAGE: usize = 1000;

// ---------------------------------------------------------------------------
// Small codecs & path helpers (unit-tested below)
// ---------------------------------------------------------------------------

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub(crate) fn encode_base64(input: &[u8]) -> String {
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64[((triple >> 18) & 63) as usize] as char);
        out.push(B64[((triple >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64[((triple >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64[(triple & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub(crate) fn decode_base64(input: &str) -> AppResult<Vec<u8>> {
    let mut table = [255u8; 256];
    for (i, ch) in B64.iter().enumerate() {
        table[*ch as usize] = i as u8;
    }
    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut buf: u32 = 0;
    let mut bits = 0u32;
    for ch in input.bytes() {
        if ch == b'=' || ch.is_ascii_whitespace() {
            continue;
        }
        let value = table[ch as usize];
        if value == 255 {
            return Err(AppError::sync(format!(
                "corrupt base64 in cloud payload (byte {:?})",
                ch as char
            )));
        }
        buf = (buf << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Ok(out)
}

/// SystemTime → the fixed RFC3339-millis-Z format the whole app uses, so
/// timestamps compare correctly as plain strings everywhere.
fn system_time_to_rfc3339(time: SystemTime) -> String {
    match time.duration_since(UNIX_EPOCH) {
        Ok(delta) => chrono::DateTime::from_timestamp(delta.as_secs() as i64, delta.subsec_nanos())
            .map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
            .unwrap_or_default(),
        Err(_) => String::new(), // before the epoch sorts oldest
    }
}

/// Join a cloud-supplied relative path onto the project root, refusing
/// anything absolute, any `..`, and anything outside the two synced trees.
fn safe_relative(root: &Path, rel: &str) -> AppResult<PathBuf> {
    let path = Path::new(rel);
    if path.is_absolute() {
        return Err(AppError::validation(format!(
            "cloud file path is absolute: {rel}"
        )));
    }
    let mut cleaned = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => cleaned.push(part),
            _ => {
                return Err(AppError::validation(format!(
                    "unsafe cloud file path: {rel}"
                )));
            }
        }
    }
    let first = cleaned
        .components()
        .next()
        .and_then(|c| c.as_os_str().to_str())
        .unwrap_or("")
        .to_string();
    if first != "manuscript" && first != "codex" {
        return Err(AppError::validation(format!(
            "cloud file path escapes the synced trees: {rel}"
        )));
    }
    Ok(root.join(cleaned))
}

/// Title → folder name: keep letters/digits/space/_-., collapse runs of
/// dashes, trim, cap length, never return empty.
pub(crate) fn sanitize_folder_name(title: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in title.chars() {
        let keep = ch.is_alphanumeric() || ch == ' ' || ch == '_' || ch == '.' || ch == '-';
        if keep {
            out.push(ch);
            last_dash = ch == '-';
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim().trim_matches('-').to_string();
    let trimmed: String = trimmed.chars().take(80).collect();
    if trimmed.is_empty() {
        "novel".to_string()
    } else {
        trimmed
    }
}

/// First free path under `parent` for `base`, adding -2, -3, … on collision.
pub(crate) fn unique_dir(parent: &Path, base: &str) -> PathBuf {
    let mut candidate = parent.join(base);
    let mut suffix = 2;
    while candidate.exists() {
        candidate = parent.join(format!("{base}-{suffix}"));
        suffix += 1;
    }
    candidate
}

// ---------------------------------------------------------------------------
// PostgREST client
// ---------------------------------------------------------------------------

struct Cloud {
    client: Client,
    base: String,
    key: String,
}

fn network_err(err: reqwest::Error) -> AppError {
    AppError::sync(format!("network: {err}"))
}

fn cloud_error(table: &str, status: u16, body: &str) -> AppError {
    let body = body.trim();
    let detail = if body.is_empty() {
        String::new()
    } else {
        format!(" — {body}")
    };
    match status {
        401 | 403 => AppError::sync(format!("cloud rejected the API key{detail}")),
        404 => AppError::sync(
            "cloud schema not found — run docs/supabase-sync-setup.sql in the \
             Supabase SQL editor first"
                .to_string(),
        ),
        _ => AppError::sync(format!("cloud {table} failed ({status}){detail}")),
    }
}

impl Cloud {
    /// None when credentials are not configured.
    fn load() -> AppResult<Option<Cloud>> {
        let url = credentials::load_key(URL_KEY)?;
        let key = credentials::load_key(KEY_KEY)?;
        Ok(match (url, key) {
            (Some(url), Some(key))
                if !url.trim().is_empty() && !key.trim().is_empty() =>
            {
                let client = Client::builder()
                    .connect_timeout(Duration::from_secs(15))
                    .user_agent("skribsto/0.1")
                    .build()
                    .map_err(|err| AppError::sync(format!("http client: {err}")))?;
                Some(Cloud {
                    client,
                    base: format!("{}/rest/v1", url.trim().trim_end_matches('/')),
                    key: key.trim().to_string(),
                })
            }
            _ => None,
        })
    }

    fn require() -> AppResult<Cloud> {
        Cloud::load()?
            .ok_or_else(|| AppError::config("cloud sync is not configured"))
    }

    fn auth(&self) -> reqwest::header::HeaderMap {
        use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("apikey"),
            HeaderValue::from_str(&self.key).unwrap_or_else(|_| HeaderValue::from_static("")),
        );
        let bearer = format!("Bearer {}", self.key);
        headers.insert(
            reqwest::header::AUTHORIZATION,
            HeaderValue::from_str(&bearer).unwrap_or_else(|_| HeaderValue::from_static("")),
        );
        headers.insert(
            reqwest::header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers
    }

    /// SELECT every row matching `query` (which must include `select=`),
    /// paging past Supabase's 1000-row default cap.
    async fn get_all(&self, table: &str, query: &str) -> AppResult<Vec<Value>> {
        let mut out = Vec::new();
        let mut start = 0usize;
        loop {
            let url = format!("{}/{table}?{query}", self.base);
            let response = self
                .client
                .get(&url)
                .headers(self.auth())
                .header("Range", format!("{start}-{}", start + PAGE - 1))
                .send()
                .await
                .map_err(network_err)?;
            let status = response.status();
            if !status.is_success() {
                let text = response.text().await.unwrap_or_default();
                return Err(cloud_error(table, status.as_u16(), &text));
            }
            let page: Vec<Value> = response
                .json()
                .await
                .map_err(|err| AppError::sync(format!("bad cloud response: {err}")))?;
            let len = page.len();
            out.extend(page);
            if len < PAGE {
                return Ok(out);
            }
            start += PAGE;
        }
    }

    async fn upsert(&self, table: &str, rows: &[Value]) -> AppResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let url = format!("{}/{table}", self.base);
        let response = self
            .client
            .post(&url)
            .headers(self.auth())
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .json(rows)
            .send()
            .await
            .map_err(network_err)?;
        let status = response.status();
        if !status.is_success() {
            let text = response.text().await.unwrap_or_default();
            return Err(cloud_error(table, status.as_u16(), &text));
        }
        Ok(())
    }

    async fn upsert_chunked(&self, table: &str, rows: &[Value], chunk: usize) -> AppResult<()> {
        for part in rows.chunks(chunk) {
            self.upsert(table, part).await?;
        }
        Ok(())
    }

    async fn delete_filtered(&self, table: &str, query: &str) -> AppResult<()> {
        let url = format!("{}/{table}?{query}", self.base);
        let response = self
            .client
            .delete(&url)
            .headers(self.auth())
            .header("Prefer", "return=minimal")
            .send()
            .await
            .map_err(network_err)?;
        let status = response.status();
        if !status.is_success() {
            let text = response.text().await.unwrap_or_default();
            return Err(cloud_error(table, status.as_u16(), &text));
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Local collection (push side)
// ---------------------------------------------------------------------------

struct CloudFile {
    rel: String,
    encoding: &'static str,
    content: String,
    updated_at: String,
}

fn walk_files(dir: &Path, root: &Path, out: &mut Vec<CloudFile>) -> AppResult<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            walk_files(&path, root, out)?;
            continue;
        }
        if !file_type.is_file() {
            continue; // skips symlinks and anything exotic
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .map_err(|_| AppError::validation("file outside project root"))?
            .to_string_lossy()
            .replace('\\', "/");
        let bytes = std::fs::read(&path)?;
        let (encoding, content) = match std::str::from_utf8(&bytes) {
            Ok(text) => ("utf8", text.to_string()),
            Err(_) => ("base64", encode_base64(&bytes)),
        };
        let updated_at = system_time_to_rfc3339(entry.metadata()?.modified()?);
        out.push(CloudFile {
            rel,
            encoding,
            content,
            updated_at,
        });
    }
    Ok(())
}

fn collect_files(root: &Path) -> AppResult<Vec<CloudFile>> {
    let mut out = Vec::new();
    for tree in ["manuscript", "codex"] {
        let base = root.join(tree);
        if base.is_dir() {
            walk_files(&base, root, &mut out)?;
        }
    }
    Ok(out)
}

struct CloudRecord {
    kind: &'static str,
    row_id: String,
    payload: Value,
    updated_at: String,
}

fn collect_records(conn: &rusqlite::Connection) -> AppResult<Vec<CloudRecord>> {
    let mut out = Vec::new();

    // Trash flags: documents carry deleted_at but their files stay on disk,
    // so the flag itself has to travel as a record.
    {
        let mut rows = conn.prepare(
            "SELECT id, deleted_at FROM documents WHERE deleted_at IS NOT NULL",
        )?;
        let mapped = rows.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in mapped {
            let (id, deleted_at) = row?;
            out.push(CloudRecord {
                kind: "trash",
                row_id: id,
                payload: json!({ "deletedAt": deleted_at }),
                updated_at: deleted_at,
            });
        }
    }

    {
        let mut rows = conn.prepare(
            "SELECT id, document_id, label, content, word_count, kind, created_at \
             FROM snapshots",
        )?;
        let mapped = rows.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
            ))
        })?;
        for row in mapped {
            let (id, document_id, label, content, word_count, kind, created_at) = row?;
            out.push(CloudRecord {
                kind: "snapshot",
                row_id: id.clone(),
                payload: json!({
                    "id": id,
                    "documentId": document_id,
                    "label": label,
                    "content": content,
                    "wordCount": word_count,
                    "kind": kind,
                    "createdAt": created_at,
                }),
                updated_at: created_at.clone(),
            });
        }
    }

    {
        let mut rows = conn.prepare(
            "SELECT id, title, created_at, updated_at FROM ai_conversations",
        )?;
        let mapped = rows.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?;
        for row in mapped {
            let (id, title, created_at, updated_at) = row?;
            out.push(CloudRecord {
                kind: "conversation",
                row_id: id.clone(),
                payload: json!({
                    "id": id,
                    "title": title,
                    "createdAt": created_at,
                    "updatedAt": updated_at,
                }),
                updated_at: updated_at.clone(),
            });
        }
    }

    {
        let mut rows = conn.prepare(
            "SELECT id, role, content, context_tokens, conversation_id, created_at \
             FROM ai_messages",
        )?;
        let mapped = rows.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, String>(5)?,
            ))
        })?;
        for row in mapped {
            let (id, role, content, context_tokens, conversation_id, created_at) = row?;
            out.push(CloudRecord {
                kind: "message",
                row_id: id.clone(),
                payload: json!({
                    "id": id,
                    "role": role,
                    "content": content,
                    "contextTokens": context_tokens,
                    "conversationId": conversation_id,
                    "createdAt": created_at,
                }),
                updated_at: created_at.clone(),
            });
        }
    }

    Ok(out)
}

// ---------------------------------------------------------------------------
// Local application (pull side)
// ---------------------------------------------------------------------------

/// Write a cloud file when the cloud copy is newer than the local mtime.
/// Returns true when the file was (re)written.
fn write_file_if_newer(
    root: &Path,
    rel: &str,
    encoding: &str,
    content: &str,
    updated_at: &str,
) -> AppResult<bool> {
    let path = safe_relative(root, rel)?;
    if let Ok(metadata) = std::fs::metadata(&path) {
        if let Ok(mtime) = metadata.modified() {
            if system_time_to_rfc3339(mtime).as_str() >= updated_at {
                return Ok(false);
            }
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if encoding == "base64" {
        let bytes = decode_base64(content)?;
        std::fs::write(&path, bytes)?;
    } else {
        std::fs::write(&path, content)?;
    }
    Ok(true)
}

fn apply_record(conn: &rusqlite::Connection, record: &Value) -> AppResult<()> {
    let kind = record.get("kind").and_then(Value::as_str).unwrap_or("");
    let payload = record.get("payload");
    let payload = payload.and_then(|p| {
        // Payloads travel as JSON strings; parse defensively.
        if let Value::String(text) = p {
            serde_json::from_str::<Value>(text).ok()
        } else {
            Some(p.clone())
        }
    });
    let Some(payload) = payload else {
        return Ok(()); // unparseable payload: skip, never fail the sync
    };
    let field = |name: &str| payload.get(name).cloned().unwrap_or(Value::Null);

    match kind {
        "conversation" => {
            conn.execute(
                "INSERT INTO ai_conversations (id, title, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                   title = excluded.title,
                   updated_at = excluded.updated_at
                 WHERE ai_conversations.updated_at < excluded.updated_at",
                rusqlite::params![
                    field("id").as_str(),
                    field("title").as_str().unwrap_or(""),
                    field("createdAt").as_str().unwrap_or(""),
                    field("updatedAt").as_str().unwrap_or(""),
                ],
            )?;
        }
        "message" => {
            conn.execute(
                "INSERT OR IGNORE INTO ai_messages
                   (id, role, content, context_tokens, conversation_id, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![
                    field("id").as_str(),
                    field("role").as_str().unwrap_or("user"),
                    field("content").as_str().unwrap_or(""),
                    field("contextTokens").as_i64().unwrap_or(0),
                    field("conversationId").as_str(),
                    field("createdAt").as_str().unwrap_or(""),
                ],
            )?;
        }
        "snapshot" => {
            conn.execute(
                "INSERT OR IGNORE INTO snapshots
                   (id, document_id, label, content, word_count, kind, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                rusqlite::params![
                    field("id").as_str(),
                    field("documentId").as_str(),
                    field("label").as_str().unwrap_or(""),
                    field("content").as_str().unwrap_or(""),
                    field("wordCount").as_i64().unwrap_or(0),
                    field("kind").as_str().unwrap_or("manual"),
                    field("createdAt").as_str().unwrap_or(""),
                ],
            )?;
        }
        "trash" => {
            // The row id lives on the record, not in the payload.
            let row_id = record.get("row_id").and_then(Value::as_str).unwrap_or("");
            if let Some(deleted_at) = field("deletedAt").as_str() {
                conn.execute(
                    "UPDATE documents SET deleted_at = ?2
                     WHERE id = ?1
                       AND (deleted_at IS NULL OR deleted_at < ?2)",
                    rusqlite::params![row_id, deleted_at],
                )?;
            }
        }
        _ => {} // unknown kinds are ignored — forward compatibility
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

fn state_from_credentials() -> AppResult<SyncState> {
    let url = credentials::load_key(URL_KEY)?;
    let key = credentials::load_key(KEY_KEY)?;
    let configured = url.as_deref().is_some_and(|u| !u.trim().is_empty())
        && key.as_deref().is_some_and(|k| !k.trim().is_empty());
    Ok(SyncState {
        configured,
        url: url.filter(|u| !u.trim().is_empty()),
        backend: if configured {
            Some(credentials::backend_label(KEY_KEY).to_string())
        } else {
            None
        },
    })
}

#[tauri::command]
pub fn get_sync_state() -> AppResult<SyncState> {
    state_from_credentials()
}

#[tauri::command]
pub async fn save_sync_credentials(url: String, key: String) -> AppResult<SyncState> {
    let url = url.trim().trim_end_matches('/').to_string();
    if !url.starts_with("https://") || url.len() < "https://x.y".len() {
        return Err(AppError::validation(
            "the URL must look like https://<project-ref>.supabase.co",
        ));
    }
    if url.chars().any(char::is_whitespace) {
        return Err(AppError::validation("the URL contains whitespace"));
    }
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err(AppError::validation("the API key is empty"));
    }

    // Verify before storing: right key, right schema.
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent("skribsto/0.1")
        .build()
        .map_err(|err| AppError::sync(format!("http client: {err}")))?;
    let probe = Cloud {
        client,
        base: format!("{url}/rest/v1"),
        key: key.clone(),
    };
    probe
        .get_all("sync_projects", "select=id&limit=1")
        .await
        .map_err(|err| {
            AppError::validation(format!(
                "connection test failed before saving: {}",
                err
            ))
        })?;

    credentials::store_key(URL_KEY, &url)?;
    credentials::store_key(KEY_KEY, &key)?;
    state_from_credentials()
}

#[tauri::command]
pub fn clear_sync_credentials() -> AppResult<()> {
    credentials::delete_key(URL_KEY)?;
    credentials::delete_key(KEY_KEY)
}

#[tauri::command]
pub fn get_project_sync(root: String) -> AppResult<ProjectSyncInfo> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;
    let meta = read_meta(&root_path)?;
    let last: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            rusqlite::params![LAST_SYNC_KEY],
            |row| row.get(0),
        )
        .ok();
    let last_sync_at = last.and_then(|raw| {
        serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|value| {
                value
                    .get("at")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
    });
    Ok(ProjectSyncInfo {
        configured: Cloud::load()?.is_some(),
        sync_id: meta.sync_id,
        last_sync_at,
    })
}

#[tauri::command]
pub async fn sync_project(root: String) -> AppResult<SyncReport> {
    let root_path = expand_tilde(&root);
    let cloud = Cloud::require()?;
    let conn = open_project_conn(&root_path)?;

    // --- identity: assign (once) and persist a stable sync id -------------
    let mut meta = read_meta(&root_path)?;
    let sync_id = match meta.sync_id.clone() {
        Some(id) if !id.is_empty() => id,
        _ => {
            let id = ulid::Ulid::new().to_string();
            meta.sync_id = Some(id.clone());
            meta.updated_at = chrono::Utc::now()
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            write_meta(&root_path, &meta)?;
            id
        }
    };
    let stamp = ulid::Ulid::new().to_string();

    // --- push ---------------------------------------------------------------
    let files = collect_files(&root_path)?;
    let records = collect_records(&conn)?;

    let project_row = json!({
        "id": sync_id,
        "title": meta.title,
        "meta_json": serde_json::to_string(&meta)?,
        "updated_at": meta.updated_at,
        "pushed_at": stamp,
    });
    cloud.upsert("sync_projects", &[project_row]).await?;

    let file_rows: Vec<Value> = files
        .iter()
        .map(|file| {
            json!({
                "project_id": sync_id,
                "path": file.rel,
                "encoding": file.encoding,
                "content": file.content,
                "updated_at": file.updated_at,
                "pushed_at": stamp,
            })
        })
        .collect();
    cloud
        .upsert_chunked("sync_files", &file_rows, FILE_CHUNK)
        .await?;

    let record_rows: Vec<Value> = records
        .iter()
        .map(|record| {
            json!({
                "project_id": sync_id,
                "kind": record.kind,
                "row_id": record.row_id,
                "payload": record.payload.to_string(),
                "updated_at": record.updated_at,
                "pushed_at": stamp,
            })
        })
        .collect();
    cloud
        .upsert_chunked("sync_records", &record_rows, RECORD_CHUNK)
        .await?;

    // Mirror semantics: drop cloud rows this device did not just push.
    let filter = format!("project_id=eq.{sync_id}&pushed_at=neq.{stamp}");
    cloud.delete_filtered("sync_files", &filter).await?;
    cloud.delete_filtered("sync_records", &filter).await?;

    // --- pull (never deletes local data) ------------------------------------
    // Fetch happens async WITHOUT the connection; applying it is synchronous.
    // `&Connection` must never cross an await point (Connection is Send but
    // not Sync, and command futures must be Send).
    let state = fetch_cloud_state(&cloud, &sync_id).await?;
    let (pulled_files, pulled_records, project_updated) =
        apply_pulled(&root_path, &conn, &sync_id, &state)?;

    // --- remember when we last synced ---------------------------------------
    let at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        rusqlite::params![
            LAST_SYNC_KEY,
            serde_json::to_string(&json!({ "at": at, "syncId": sync_id }))?
        ],
    )?;

    Ok(SyncReport {
        sync_id,
        pushed_files: files.len(),
        pushed_records: records.len(),
        pulled_files,
        pulled_records,
        project_updated,
    })
}

/// Everything the cloud holds for one project.
///
/// Fetched in one async burst so the SQLite connection is never borrowed
/// across an `.await`: `rusqlite::Connection` is `Send` but not `Sync`, and
/// Tauri command futures must be `Send` — holding `&Connection` over an
/// await point fails the bound (learned the hard way in CI).
struct PulledState {
    project_row: Option<Value>,
    files: Vec<Value>,
    records: Vec<Value>,
}

async fn fetch_cloud_state(cloud: &Cloud, sync_id: &str) -> AppResult<PulledState> {
    let projects = cloud
        .get_all("sync_projects", &format!("id=eq.{sync_id}&select=*"))
        .await?;
    let files = cloud
        .get_all("sync_files", &format!("project_id=eq.{sync_id}&select=*"))
        .await?;
    let records = cloud
        .get_all("sync_records", &format!("project_id=eq.{sync_id}&select=*"))
        .await?;
    Ok(PulledState {
        project_row: projects.into_iter().next(),
        files,
        records,
    })
}

/// Apply the fetched cloud state. Returns
/// (files written, records applied, project.json replaced).
fn apply_pulled(
    root_path: &Path,
    conn: &rusqlite::Connection,
    sync_id: &str,
    state: &PulledState,
) -> AppResult<(usize, usize, bool)> {
    let mut project_updated = false;

    // project.json (carries Style DNA and targets)
    if let Some(row) = &state.project_row {
        let remote_updated = row.get("updated_at").and_then(Value::as_str).unwrap_or("");
        let local = read_meta(root_path)?;
        if remote_updated > local.updated_at.as_str() {
            if let Some(text) = row.get("meta_json").and_then(Value::as_str) {
                let mut remote_meta: ProjectMeta = serde_json::from_str(text)?;
                // Keep the local identity authoritative for future syncs.
                remote_meta.sync_id = Some(sync_id.to_string());
                write_meta(root_path, &remote_meta)?;
                project_updated = true;
            }
        }
    }

    // files, then rebuild the index from disk (house rule: .md is truth)
    let mut pulled_files = 0usize;
    for file in &state.files {
        let Some(rel) = file.get("path").and_then(Value::as_str) else {
            continue;
        };
        let encoding = file
            .get("encoding")
            .and_then(Value::as_str)
            .unwrap_or("utf8");
        let content = file
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("");
        let updated_at = file
            .get("updated_at")
            .and_then(Value::as_str)
            .unwrap_or("");
        if write_file_if_newer(root_path, rel, encoding, content, updated_at)? {
            pulled_files += 1;
        }
    }
    reindex_internal(root_path)?;

    // database-only records; conversations before messages (FK order),
    // trash last (needs the reindexed documents rows).
    let mut pulled_records = 0usize;
    for kind in ["conversation", "message", "snapshot", "trash"] {
        for record in state
            .records
            .iter()
            .filter(|r| r.get("kind").and_then(Value::as_str) == Some(kind))
        {
            apply_record(conn, record)?;
            pulled_records += 1;
        }
    }

    Ok((pulled_files, pulled_records, project_updated))
}

#[tauri::command]
pub async fn list_cloud_projects() -> AppResult<Vec<CloudProjectSummary>> {
    let cloud = Cloud::require()?;
    let rows = cloud
        .get_all("sync_projects", "select=id,title,updated_at&order=updated_at.desc")
        .await?;
    Ok(rows
        .iter()
        .map(|row| CloudProjectSummary {
            id: row
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            title: row
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            updated_at: row
                .get("updated_at")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
        })
        .collect())
}

#[tauri::command]
pub async fn download_cloud_project(
    cloud_id: String,
    parent_dir: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    let cloud = Cloud::require()?;
    let rows = cloud
        .get_all("sync_projects", &format!("id=eq.{cloud_id}&select=*"))
        .await?;
    let Some(row) = rows.first() else {
        return Err(AppError::not_found(format!(
            "no cloud project with id {cloud_id}"
        )));
    };
    let meta_text = row
        .get("meta_json")
        .and_then(Value::as_str)
        .unwrap_or("{}");
    let mut meta: ProjectMeta = serde_json::from_str(meta_text)
        .map_err(|err| AppError::validation(format!("cloud project meta is corrupt: {err}")))?;
    meta.sync_id = Some(cloud_id.clone());

    let parent = expand_tilde(&parent_dir);
    std::fs::create_dir_all(&parent)?;
    let target = unique_dir(&parent, &sanitize_folder_name(&meta.title));
    std::fs::create_dir_all(&target)?;
    write_meta(&target, &meta)?;

    // files first
    let remote_files = cloud
        .get_all("sync_files", &format!("project_id=eq.{cloud_id}&select=*"))
        .await?;
    for file in &remote_files {
        let Some(rel) = file.get("path").and_then(Value::as_str) else {
            continue;
        };
        let encoding = file
            .get("encoding")
            .and_then(Value::as_str)
            .unwrap_or("utf8");
        let content = file
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("");
        let updated_at = file
            .get("updated_at")
            .and_then(Value::as_str)
            .unwrap_or("");
        write_file_if_newer(&target, rel, encoding, content, updated_at)?;
    }

    // fresh index, then records, then a final reindex so trash flags land
    // on rows that exist.
    let conn = open_project_conn(&target)?;
    reindex_internal(&target)?;
    let remote_records = cloud
        .get_all("sync_records", &format!("project_id=eq.{cloud_id}&select=*"))
        .await?;
    for kind in ["conversation", "message", "snapshot", "trash"] {
        for record in remote_records
            .iter()
            .filter(|r| r.get("kind").and_then(Value::as_str) == Some(kind))
        {
            apply_record(&conn, record)?;
        }
    }
    reindex_internal(&target)?;

    // Put it on the shelf so the launcher offers it immediately.
    let app = app_conn(&state)?;
    app.execute(
        "INSERT INTO recent_projects (path, title, author, last_opened_at)
         VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(path) DO UPDATE SET
           title = excluded.title,
           author = excluded.author,
           last_opened_at = excluded.last_opened_at",
        rusqlite::params![
            target.display().to_string(),
            meta.title,
            meta.author,
        ],
    )?;

    Ok(target.display().to_string())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_round_trips_every_length() {
        for len in 0..17usize {
            let bytes: Vec<u8> = (0..len).map(|i| (i * 37 + 11) as u8).collect();
            let encoded = encode_base64(&bytes);
            let decoded = decode_base64(&encoded).expect("decode");
            assert_eq!(bytes, decoded, "len {len}");
            assert!(encoded.len() % 4 == 0 || encoded.contains('='));
        }
    }

    #[test]
    fn base64_decode_rejects_garbage() {
        assert!(decode_base64("ab*cd").is_err());
    }

    #[test]
    fn epoch_converts_to_fixed_format() {
        assert_eq!(
            system_time_to_rfc3339(UNIX_EPOCH),
            "1970-01-01T00:00:00.000Z"
        );
    }

    #[test]
    fn safe_relative_rejects_escapes() {
        let root = Path::new("/tmp/project");
        assert!(safe_relative(root, "manuscript/a.md").is_ok());
        assert!(safe_relative(root, "codex/assets/img.png").is_ok());
        assert!(safe_relative(root, "../secret.md").is_err());
        assert!(safe_relative(root, "manuscript/../../secret").is_err());
        assert!(safe_relative(root, "/etc/passwd").is_err());
        assert!(safe_relative(root, "project.json").is_err());
        assert!(safe_relative(root, "codex/../../../.bashrc").is_err());
    }

    #[test]
    fn folder_names_are_sane() {
        assert_eq!(sanitize_folder_name("My Novel: A Story!"), "My Novel- A Story");
        assert_eq!(sanitize_folder_name("  ***  "), "novel");
        assert_eq!(sanitize_folder_name("a/b\\c"), "a-b-c");
    }

    #[test]
    fn unique_dir_avoids_collisions() {
        let dir = std::env::temp_dir().join(format!("skribsto-sync-test-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = unique_dir(&dir, "Novel");
        std::fs::create_dir_all(&first).unwrap();
        let second = unique_dir(&dir, "Novel");
        assert_ne!(first, second);
        assert!(second.ends_with("Novel-2"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn write_file_if_newer_respects_mtime() {
        let dir = std::env::temp_dir().join(format!("skribsto-sync-test-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(dir.join("manuscript")).unwrap();
        let path = dir.join("manuscript/x.md");
        std::fs::write(&path, "old").unwrap();

        // Cloud copy older than the file on disk → untouched.
        let wrote = write_file_if_newer(&dir, "manuscript/x.md", "utf8", "new", "1970-01-01T00:00:00.000Z")
            .unwrap();
        assert!(!wrote);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");

        // Cloud copy newer → written, base64 and utf8 both.
        let wrote =
            write_file_if_newer(&dir, "manuscript/x.md", "utf8", "new", "2999-01-01T00:00:00.000Z")
                .unwrap();
        assert!(wrote);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");

        let bytes = encode_base64(b"\x00\x01\xff");
        let wrote =
            write_file_if_newer(&dir, "codex/assets/x.png", "base64", &bytes, "2999-01-01T00:00:00.000Z")
                .unwrap();
        assert!(wrote);
        assert_eq!(
            std::fs::read(dir.join("codex/assets/x.png")).unwrap(),
            vec![0u8, 1, 255]
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }
}