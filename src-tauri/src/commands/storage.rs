//! Cloud storage providers — WebDAV and S3-compatible "bundle sync".
//!
//! A different trade-off from the Supabase sync in [`super::sync`]: instead
//! of row-level mirror/merge, the whole project travels as one **bundle** —
//! a manifest plus every source file — which suits providers that are just
//! a folder in someone else's cloud (Nextcloud, Backblaze B2, R2, Wasabi,
//! DigitalOcean Spaces, MinIO, …). For a manuscript (text + a few covers)
//! a full bundle is kilobytes-to-megabytes and pushes in seconds.
//!
//! Semantics (v1, deliberately explicit — no hidden merging):
//! * **Push** uploads every included file, then the manifest LAST, so a
//!   torn push never looks like a complete bundle.
//! * **Pull** downloads whatever the manifest lists and overwrites local
//!   files whose hash differs; it never deletes local files. After the
//!   writes, `reindex_internal` rebuilds documents/FTS from disk.
//! * **Status** reports both stamps (local newest-mtime vs. manifest) so
//!   the user chooses the direction — the UI warns when local is newer.
//!
//! Security: a manifest is remote input — every path in it is validated by
//! `safe_join` (no `..`, no absolute paths, no traversal) before touching
//! disk. Credentials live in the keyring (`storage.*` keys), same 0600
//! fallback as AI keys; secrets never reach project.json or the DB.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ulid::Ulid;

use crate::ai::credentials;
use crate::commands::project::{expand_tilde, read_meta, reindex_internal, write_meta};
use crate::error::{AppError, AppResult};

// ---------------------------------------------------------------------------
// Credential keys (keyring profiles — same store as AI/Sync secrets)
// ---------------------------------------------------------------------------

const WD_URL: &str = "storage.webdav.url";
const WD_USER: &str = "storage.webdav.user";
const WD_PASS: &str = "storage.webdav.pass";
const S3_ENDPOINT: &str = "storage.s3.endpoint";
const S3_REGION: &str = "storage.s3.region";
const S3_BUCKET: &str = "storage.s3.bucket";
const S3_ACCESS: &str = "storage.s3.access_key";
const S3_SECRET: &str = "storage.s3.secret_key";
const S3_PREFIX: &str = "storage.s3.prefix";

const DEFAULT_PREFIX: &str = "skribsto";
const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

// ---------------------------------------------------------------------------
// IPC shapes
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageProviderState {
    pub kind: String,
    pub configured: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStatus {
    /// "webdav" | "s3" | null (null = nothing configured).
    pub configured: Option<String>,
    /// Newest local mtime (ms since epoch) across included files.
    pub local_at: Option<u64>,
    /// Manifest stamp from the cloud (ms since epoch); None = no bundle yet.
    pub cloud_at: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSyncReport {
    pub direction: String,
    pub files: usize,
    pub bytes: u64,
    pub at: u64,
}

// ---------------------------------------------------------------------------
// Bundle manifest
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    version: u32,
    sync_id: String,
    stamp: Stamp,
    files: Vec<Entry>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Stamp {
    device: String,
    at_ms: u64,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Entry {
    path: String,
    bytes: u64,
    sha256: String,
}

// ---------------------------------------------------------------------------
// Provider configuration
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct WebdavCfg {
    url: String,
    user: String,
    pass: String,
}

#[derive(Clone)]
struct S3Cfg {
    endpoint: String,
    region: String,
    bucket: String,
    access: String,
    secret: String,
    prefix: String,
}

fn load_webdav() -> Option<WebdavCfg> {
    let url = credentials::load_key(WD_URL).ok().flatten()?;
    let user = credentials::load_key(WD_USER).ok().flatten()?;
    let pass = credentials::load_key(WD_PASS).ok().flatten()?;
    Some(WebdavCfg {
        url: url.trim().trim_end_matches('/').to_string(),
        user,
        pass,
    })
}

fn load_s3() -> Option<S3Cfg> {
    let endpoint = credentials::load_key(S3_ENDPOINT).ok().flatten()?;
    let region = credentials::load_key(S3_REGION).ok().flatten()?;
    let bucket = credentials::load_key(S3_BUCKET).ok().flatten()?;
    let access = credentials::load_key(S3_ACCESS).ok().flatten()?;
    let secret = credentials::load_key(S3_SECRET).ok().flatten()?;
    if endpoint.is_empty() || bucket.is_empty() || access.is_empty() || secret.is_empty() {
        return None;
    }
    let prefix = credentials::load_key(S3_PREFIX)
        .ok()
        .flatten()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_PREFIX.to_string());
    Some(S3Cfg {
        endpoint: endpoint.trim().trim_end_matches('/').to_string(),
        region: if region.trim().is_empty() {
            "us-east-1".to_string()
        } else {
            region.trim().to_string()
        },
        bucket: bucket.trim().to_string(),
        access,
        secret,
        prefix: prefix.trim().trim_matches('/').to_string(),
    })
}

enum Backend {
    Webdav(WebdavCfg),
    S3(S3Cfg),
}

impl Backend {
    fn require() -> AppResult<Backend> {
        if let Some(cfg) = load_webdav() {
            return Ok(Backend::Webdav(cfg));
        }
        if let Some(cfg) = load_s3() {
            return Ok(Backend::S3(cfg));
        }
        Err(AppError::validation(
            "connect a storage provider first (WebDAV or S3)",
        ))
    }

    fn kind(&self) -> &'static str {
        match self {
            Backend::Webdav(_) => "webdav",
            Backend::S3(_) => "s3",
        }
    }

    /// Download a logical path (`<syncId>/files/…`); None = absent.
    async fn get(&self, client: &Client, path: &str) -> AppResult<Option<Vec<u8>>> {
        match self {
            Backend::Webdav(cfg) => {
                let url = webdav_url(cfg, path);
                let resp = client
                    .get(&url)
                    .basic_auth(&cfg.user, Some(&cfg.pass))
                    .send()
                    .await
                    .map_err(|err| AppError::sync(format!("webdav get: {err}")))?;
                match resp.status().as_u16() {
                    200 => {
                        let bytes = resp
                            .bytes()
                            .await
                            .map_err(|err| AppError::sync(format!("webdav body: {err}")))?;
                        Ok(Some(bytes.to_vec()))
                    }
                    404 => Ok(None),
                    code => Err(AppError::sync(format!(
                        "webdav get {path}: HTTP {code}"
                    ))),
                }
            }
            Backend::S3(cfg) => {
                let url = s3_object_url(cfg, path);
                let headers = s3_signed_headers(cfg, "GET", &url, EMPTY_SHA256);
                let mut req = client.get(&url);
                for (name, value) in &headers {
                    req = req.header(name.as_str(), value.as_str());
                }
                let resp = req
                    .send()
                    .await
                    .map_err(|err| AppError::sync(format!("s3 get: {err}")))?;
                match resp.status().as_u16() {
                    200 => {
                        let bytes = resp
                            .bytes()
                            .await
                            .map_err(|err| AppError::sync(format!("s3 body: {err}")))?;
                        Ok(Some(bytes.to_vec()))
                    }
                    404 => Ok(None),
                    code => Err(AppError::sync(format!("s3 get {path}: HTTP {code}"))),
                }
            }
        }
    }

    /// Upload a logical path, creating parent collections where the
    /// provider needs them (WebDAV MKCOL on 409).
    async fn put(&self, client: &Client, path: &str, bytes: &[u8]) -> AppResult<()> {
        match self {
            Backend::Webdav(cfg) => {
                let url = webdav_url(cfg, path);
                let resp = client
                    .put(&url)
                    .basic_auth(&cfg.user, Some(&cfg.pass))
                    .body(bytes.to_vec())
                    .send()
                    .await
                    .map_err(|err| AppError::sync(format!("webdav put: {err}")))?;
                let status = resp.status().as_u16();
                if status == 409 || status == 404 {
                    // Parent collection missing — build it, then retry once.
                    webdav_mkcol_chain(client, cfg, path).await?;
                    let retry = client
                        .put(&url)
                        .basic_auth(&cfg.user, Some(&cfg.pass))
                        .body(bytes.to_vec())
                        .send()
                        .await
                        .map_err(|err| AppError::sync(format!("webdav put: {err}")))?;
                    let retry_status = retry.status().as_u16();
                    if !(200..300).contains(&retry_status) {
                        return Err(AppError::sync(format!(
                            "webdav put {path}: HTTP {retry_status}"
                        )));
                    }
                    return Ok(());
                }
                if !(200..300).contains(&status) {
                    return Err(AppError::sync(format!(
                        "webdav put {path}: HTTP {status}"
                    )));
                }
                Ok(())
            }
            Backend::S3(cfg) => {
                let payload_hash = hex_encode(&sha256_bytes(bytes));
                let url = s3_object_url(cfg, path);
                let headers = s3_signed_headers(cfg, "PUT", &url, &payload_hash);
                let mut req = client.put(&url).body(bytes.to_vec());
                for (name, value) in &headers {
                    req = req.header(name.as_str(), value.as_str());
                }
                let resp = req
                    .send()
                    .await
                    .map_err(|err| AppError::sync(format!("s3 put: {err}")))?;
                let status = resp.status().as_u16();
                if !(200..300).contains(&status) {
                    return Err(AppError::sync(format!("s3 put {path}: HTTP {status}")));
                }
                Ok(())
            }
        }
    }

    /// Best-effort delete (used by the connection probe only).
    async fn delete(&self, client: &Client, path: &str) -> AppResult<()> {
        match self {
            Backend::Webdav(cfg) => {
                let url = webdav_url(cfg, path);
                let _ = client
                    .delete(&url)
                    .basic_auth(&cfg.user, Some(&cfg.pass))
                    .send()
                    .await;
                Ok(())
            }
            Backend::S3(cfg) => {
                let url = s3_object_url(cfg, path);
                let headers = s3_signed_headers(cfg, "DELETE", &url, EMPTY_SHA256);
                let mut req = client.delete(&url);
                for (name, value) in &headers {
                    req = req.header(name.as_str(), value.as_str());
                }
                let _ = req.send().await;
                Ok(())
            }
        }
    }
}

fn http_client() -> AppResult<Client> {
    Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent("skribsto/storage")
        .build()
        .map_err(|err| AppError::sync(format!("http client: {err}")))
}

// ---------------------------------------------------------------------------
// WebDAV helpers
// ---------------------------------------------------------------------------

/// Percent-encode one path segment (RFC 3986 unreserved set).
fn encode_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn encode_rel_path(path: &str) -> String {
    path.split('/')
        .map(encode_segment)
        .collect::<Vec<_>>()
        .join("/")
}

fn webdav_url(cfg: &WebdavCfg, path: &str) -> String {
    format!(
        "{}/{}",
        cfg.url.trim_end_matches('/'),
        encode_rel_path(path)
    )
}

/// MKCOL every ancestor of `path` inside the configured folder. Failures
/// are ignored: the subsequent PUT retry is the real signal.
async fn webdav_mkcol_chain(client: &Client, cfg: &WebdavCfg, path: &str) -> AppResult<()> {
    let mut built = String::new();
    let segments: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    // The file itself is not a collection — stop one short.
    for segment in segments.iter().take(segments.len().saturating_sub(1)) {
        built.push('/');
        built.push_str(&encode_segment(segment));
        let url = format!("{}/{}/", cfg.url.trim_end_matches('/'), built);
        let method =
            reqwest::Method::from_bytes(b"MKCOL").map_err(|err| AppError::sync(err.to_string()))?;
        let _ = client
            .request(method, url)
            .basic_auth(&cfg.user, Some(&cfg.pass))
            .send()
            .await;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// S3 (SigV4) helpers
// ---------------------------------------------------------------------------

pub(crate) fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher.finalize().into()
}

pub(crate) fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Split `https://host:9000/path` into (scheme, authority, path).
fn split_url(url: &str) -> AppResult<(String, String, String)> {
    let (scheme, rest) = url
        .split_once("://")
        .ok_or_else(|| AppError::validation("endpoint must look like https://host"))?;
    let (authority, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, ""),
    };
    if authority.is_empty() {
        return Err(AppError::validation("endpoint has no host"));
    }
    Ok((scheme.to_string(), authority.to_string(), path.to_string()))
}

/// Full request URL for an object, with a canonical (encoded) path.
fn s3_object_url(cfg: &S3Cfg, path: &str) -> String {
    let (scheme, authority, base) = split_url(&cfg.endpoint).unwrap_or_else(|_| {
        (
            "https".to_string(),
            "s3.amazonaws.com".to_string(),
            String::new(),
        )
    });
    let raw = format!(
        "{}/{}/{}/{}",
        base.trim_end_matches('/'),
        cfg.bucket,
        cfg.prefix.trim_matches('/'),
        path.trim_start_matches('/')
    );
    let raw = if raw.starts_with('/') {
        raw
    } else {
        format!("/{raw}")
    };
    let canonical: String = raw
        .split('/')
        .map(encode_segment)
        .collect::<Vec<_>>()
        .join("/");
    format!("{scheme}://{authority}{canonical}")
}

/// Headers for a signed S3 request: (x-amz-content-sha256, x-amz-date,
/// authorization). `url` must be the exact URL being requested.
fn s3_signed_headers(
    cfg: &S3Cfg,
    method: &str,
    url: &str,
    payload_hash: &str,
) -> Vec<(String, String)> {
    let now = chrono::Utc::now();
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date = now.format("%Y%m%d").to_string();
    let (_scheme, authority, path) = split_url(url).unwrap_or_else(|_| {
        (
            "https".to_string(),
            cfg.endpoint.clone(),
            String::new(),
        )
    });
    let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
    let path_only = path.split('?').next().unwrap_or("");

    let mut headers: Vec<(String, String)> = vec![
        ("host".to_string(), authority),
        ("x-amz-content-sha256".to_string(), payload_hash.to_string()),
        ("x-amz-date".to_string(), amz_date.clone()),
    ];
    headers.sort_by(|a, b| a.0.cmp(&b.0));

    let canonical = canonical_request(method, path_only, query, &headers, payload_hash);
    let scope = format!("{date}/{}/s3/aws4_request", cfg.region);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        hex_encode(&sha256_bytes(canonical.as_bytes()))
    );
    let signature = hex_encode(&sign_v4(&cfg.secret, &date, &cfg.region, &string_to_sign));
    let signed_names: Vec<&str> = headers.iter().map(|(name, _)| name.as_str()).collect();
    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={}, Signature={signature}",
        cfg.access,
        signed_names.join(";")
    );

    vec![
        (
            "x-amz-content-sha256".to_string(),
            payload_hash.to_string(),
        ),
        ("x-amz-date".to_string(), amz_date),
        ("authorization".to_string(), authorization),
    ]
}

fn canonical_request(
    method: &str,
    canonical_uri: &str,
    canonical_query: &str,
    headers: &[(String, String)],
    payload_hash: &str,
) -> String {
    let header_lines: String = headers
        .iter()
        .map(|(name, value)| format!("{name}:{value}\n"))
        .collect();
    let signed = headers
        .iter()
        .map(|(name, _)| name.as_str())
        .collect::<Vec<_>>()
        .join(";");
    format!(
        "{method}\n{canonical_uri}\n{canonical_query}\n{header_lines}\n{signed}\n{payload_hash}"
    )
}

fn hmac_sha256(key: &[u8], message: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("hmac accepts any key length");
    mac.update(message.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn sign_v4(secret: &str, date: &str, region: &str, string_to_sign: &str) -> Vec<u8> {
    let k_date = hmac_sha256(format!("AWS4{secret}").as_bytes(), date);
    let k_region = hmac_sha256(&k_date, region);
    let k_service = hmac_sha256(&k_region, "s3");
    let k_signing = hmac_sha256(&k_service, "aws4_request");
    hmac_sha256(&k_signing, string_to_sign)
}

// ---------------------------------------------------------------------------
// Project bundle walking
// ---------------------------------------------------------------------------

fn skip_dir(name: &str) -> bool {
    matches!(
        name,
        "target" | ".git" | "exports" | "node_modules" | ".trash" | ".cache"
    )
}

fn skip_file(name: &str) -> bool {
    name == ".DS_Store"
        || name.ends_with(".db")
        || name.ends_with(".db-wal")
        || name.ends_with(".db-shm")
        || name.ends_with('~')
        || name.ends_with(".tmp")
}

/// Relative path → absolute, refusing anything that escapes the root.
/// A manifest is untrusted input: `..`, absolute paths, and empty paths
/// must never reach the filesystem.
pub(crate) fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() {
        return None;
    }
    let mut out = root.to_path_buf();
    for part in rel.split(['/', '\\']) {
        match part {
            "" | "." => continue,
            ".." => return None,
            _ => {
                if part.contains('\0') {
                    return None;
                }
                out.push(part);
            }
        }
    }
    // Belt and braces: the result must stay under root.
    let root_abs = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let out_abs = out.canonicalize().unwrap_or_else(|_| out.clone());
    out_abs.starts_with(&root_abs).then_some(out)
}

/// All bundle files: (relative path with `/`, absolute path, len).
pub(crate) fn walk_bundle(root: &Path) -> AppResult<Vec<(String, PathBuf, u64)>> {
    let mut out = Vec::new();
    walk_into(root, root, &mut out)?;
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn walk_into(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf, u64)>) -> AppResult<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        if file_type.is_dir() {
            if skip_dir(&name) {
                continue;
            }
            walk_into(root, &path, out)?;
        } else if !file_type.is_file() || skip_file(&name) {
            // Symlinks, sockets, fifo: never bundle what we cannot vouch for.
            continue;
        } else if let Ok(meta) = entry.metadata() {
            let rel = path
                .strip_prefix(root)
                .map_err(|_| AppError::sync("walk: strip prefix failed"))?
                .components()
                .map(|comp| comp.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/");
            out.push((rel, path, meta.len()));
        }
    }
    Ok(())
}

fn local_stamp_ms(files: &[(String, PathBuf, u64)]) -> Option<u64> {
    files
        .iter()
        .filter_map(|(_, path, _)| {
            std::fs::metadata(path)
                .ok()?
                .modified()
                .ok()?
                .duration_since(UNIX_EPOCH)
                .ok()
                .map(|d| d.as_millis() as u64)
        })
        .max()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn device_label() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "skribsto".to_string())
}

fn file_logical_path(sync_id: &str, rel: &str) -> String {
    format!("{sync_id}/files/{rel}")
}

fn manifest_logical_path(sync_id: &str) -> String {
    format!("{sync_id}/manifest.json")
}

/// The project's stable bundle id: reuse `syncId` (shared with the
/// Supabase sync) or mint one and persist it.
fn ensure_sync_id(root: &Path) -> AppResult<String> {
    let mut meta = read_meta(root)?;
    if let Some(id) = meta.sync_id.clone().filter(|value| !value.is_empty()) {
        return Ok(id);
    }
    let id = Ulid::new().to_string();
    meta.sync_id = Some(id.clone());
    write_meta(root, &meta)?;
    Ok(id)
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_storage_state() -> Vec<StorageProviderState> {
    vec![
        StorageProviderState {
            kind: "webdav".to_string(),
            configured: load_webdav().is_some(),
        },
        StorageProviderState {
            kind: "s3".to_string(),
            configured: load_s3().is_some(),
        },
    ]
}

/// Validate by actually writing/reading/removing a probe object, then
/// store the credentials.
#[tauri::command]
pub async fn save_storage_webdav(
    url: String,
    username: String,
    password: String,
) -> AppResult<()> {
    let url = url.trim().trim_end_matches('/').to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::validation(
            "the WebDAV URL must start with http:// or https://",
        ));
    }
    if url.chars().any(char::is_whitespace) {
        return Err(AppError::validation("the URL contains whitespace"));
    }
    let username = username.trim().to_string();
    if username.is_empty() {
        return Err(AppError::validation("the username is empty"));
    }
    if password.is_empty() {
        return Err(AppError::validation("the password is empty"));
    }

    let cfg = WebdavCfg {
        url: url.clone(),
        user: username.clone(),
        pass: password.clone(),
    };
    let client = http_client()?;
    let probe_dir = "skribsto-connection-test";
    let probe_path = format!("{probe_dir}/probe.txt");
    let probe_body = b"skribsto storage probe";
    // PUT (MKCOL chain on demand) → GET back → DELETE.
    let backend = Backend::Webdav(cfg.clone());
    backend.put(&client, &probe_path, probe_body).await.map_err(|err| {
        AppError::validation(format!("connection test failed before saving: {err}"))
    })?;
    backend
        .get(&client, &probe_path)
        .await
        .map_err(|err| AppError::validation(format!("connection test failed: {err}")))?
        .ok_or_else(|| AppError::validation("connection test failed: probe not readable"))?;
    backend.delete(&client, &probe_path).await?;
    // Best effort: drop the now-empty probe collection too.
    let dir_url = format!("{}/{probe_dir}/", cfg.url.trim_end_matches('/'));
    let _ = client
        .delete(dir_url)
        .basic_auth(&cfg.user, Some(&cfg.pass))
        .send()
        .await;

    credentials::store_key(WD_URL, &url)?;
    credentials::store_key(WD_USER, &username)?;
    credentials::store_key(WD_PASS, &password)?;
    Ok(())
}

#[tauri::command]
pub async fn save_storage_s3(
    endpoint: String,
    region: String,
    bucket: String,
    access_key: String,
    secret_key: String,
    prefix: Option<String>,
) -> AppResult<()> {
    let endpoint = endpoint.trim().trim_end_matches('/').to_string();
    if !endpoint.starts_with("http://") && !endpoint.starts_with("https://") {
        return Err(AppError::validation(
            "the endpoint must look like https://s3.us-east-1.amazonaws.com",
        ));
    }
    let bucket = bucket.trim().to_string();
    if bucket.is_empty() || bucket.contains('/') {
        return Err(AppError::validation("the bucket name is empty or invalid"));
    }
    let access_key = access_key.trim().to_string();
    let secret_key = secret_key.trim().to_string();
    if access_key.is_empty() || secret_key.is_empty() {
        return Err(AppError::validation("the access key or secret is empty"));
    }
    let region = region.trim().to_string();
    let prefix = prefix
        .unwrap_or_default()
        .trim()
        .trim_matches('/')
        .to_string();

    let cfg = S3Cfg {
        endpoint: endpoint.clone(),
        region: if region.is_empty() {
            "us-east-1".to_string()
        } else {
            region.clone()
        },
        bucket: bucket.clone(),
        access: access_key.clone(),
        secret: secret_key.clone(),
        prefix: if prefix.is_empty() {
            DEFAULT_PREFIX.to_string()
        } else {
            prefix.clone()
        },
    };

    // Probe: an authenticated list against the bucket (read-only).
    let client = http_client()?;
    let (scheme, authority, base) = split_url(&cfg.endpoint)?;
    let list_url = format!(
        "{scheme}://{authority}{}/?list-type=2&max-keys=1",
        base.trim_end_matches('/')
    );
    let headers = s3_signed_headers(&cfg, "GET", &list_url, EMPTY_SHA256);
    let mut req = client.get(&list_url);
    for (name, value) in &headers {
        req = req.header(name.as_str(), value.as_str());
    }
    let resp = req
        .send()
        .await
        .map_err(|err| AppError::validation(format!("connection test failed: {err}")))?;
    let status = resp.status().as_u16();
    if status != 200 {
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::validation(format!(
            "connection test failed: HTTP {status} {}",
            body.chars().take(200).collect::<String>()
        )));
    }

    credentials::store_key(S3_ENDPOINT, &endpoint)?;
    credentials::store_key(S3_REGION, &cfg.region)?;
    credentials::store_key(S3_BUCKET, &bucket)?;
    credentials::store_key(S3_ACCESS, &access_key)?;
    credentials::store_key(S3_SECRET, &secret_key)?;
    credentials::store_key(
        S3_PREFIX,
        &if prefix.is_empty() {
            DEFAULT_PREFIX.to_string()
        } else {
            prefix
        },
    )?;
    Ok(())
}

#[tauri::command]
pub fn clear_storage(kind: String) -> AppResult<()> {
    match kind.as_str() {
        "webdav" => {
            credentials::delete_key(WD_URL)?;
            credentials::delete_key(WD_USER)?;
            credentials::delete_key(WD_PASS)?;
        }
        "s3" => {
            credentials::delete_key(S3_ENDPOINT)?;
            credentials::delete_key(S3_REGION)?;
            credentials::delete_key(S3_BUCKET)?;
            credentials::delete_key(S3_ACCESS)?;
            credentials::delete_key(S3_SECRET)?;
            credentials::delete_key(S3_PREFIX)?;
        }
        other => return Err(AppError::validation(format!("unknown provider: {other}"))),
    }
    Ok(())
}

#[tauri::command]
pub async fn get_storage_status(root: String) -> AppResult<StorageStatus> {
    let backend = match Backend::require() {
        Ok(backend) => backend,
        Err(_) => {
            let root_path = expand_tilde(&root);
            let files = walk_bundle(&root_path).unwrap_or_default();
            return Ok(StorageStatus {
                configured: None,
                local_at: local_stamp_ms(&files),
                cloud_at: None,
            });
        }
    };
    let root_path = expand_tilde(&root);
    let files = walk_bundle(&root_path)?;
    let local_at = local_stamp_ms(&files);

    let client = http_client()?;
    let sync_id = ensure_sync_id(&root_path)?;
    let cloud_at = match backend
        .get(&client, &manifest_logical_path(&sync_id))
        .await?
    {
        Some(bytes) => serde_json::from_slice::<Manifest>(&bytes)
            .ok()
            .map(|manifest| manifest.stamp.at_ms),
        None => None,
    };
    Ok(StorageStatus {
        configured: Some(backend.kind().to_string()),
        local_at,
        cloud_at,
    })
}

#[tauri::command]
pub async fn push_storage_bundle(root: String) -> AppResult<StorageSyncReport> {
    let root_path = expand_tilde(&root);
    let backend = Backend::require()?;
    let sync_id = ensure_sync_id(&root_path)?;
    let files = walk_bundle(&root_path)?;
    if files.is_empty() {
        return Err(AppError::validation("this project has no files to push"));
    }

    let client = http_client()?;
    let mut entries = Vec::with_capacity(files.len());
    let mut total = 0u64;
    for (rel, abs, len) in &files {
        let bytes = std::fs::read(abs)?;
        let sha = hex_encode(&sha256_bytes(&bytes));
        backend.put(&client, &file_logical_path(&sync_id, rel), &bytes).await?;
        entries.push(Entry {
            path: rel.clone(),
            bytes: *len,
            sha256: sha,
        });
        total += len;
    }

    // Manifest goes last: a torn push never looks complete.
    let manifest = Manifest {
        format: "skribsto-bundle".to_string(),
        version: 1,
        sync_id: sync_id.clone(),
        stamp: Stamp {
            device: device_label(),
            at_ms: now_ms(),
        },
        files: entries,
    };
    let rendered = serde_json::to_vec_pretty(&manifest)?;
    backend
        .put(&client, &manifest_logical_path(&sync_id), &rendered)
        .await?;

    Ok(StorageSyncReport {
        direction: "push".to_string(),
        files: files.len(),
        bytes: total,
        at: now_ms(),
    })
}

#[tauri::command]
pub async fn pull_storage_bundle(root: String) -> AppResult<StorageSyncReport> {
    let root_path = expand_tilde(&root);
    let backend = Backend::require()?;
    let sync_id = ensure_sync_id(&root_path)?;
    let client = http_client()?;

    let raw = backend
        .get(&client, &manifest_logical_path(&sync_id))
        .await?
        .ok_or_else(|| {
            AppError::sync("no bundle found in storage for this book yet — push first")
        })?;
    let manifest: Manifest = serde_json::from_slice(&raw)
        .map_err(|err| AppError::sync(format!("manifest unreadable: {err}")))?;
    if manifest.format != "skribsto-bundle" || manifest.version > 1 {
        return Err(AppError::sync(
            "unsupported bundle format — update Skribsto on this device",
        ));
    }

    let mut written = 0usize;
    let mut bytes_out = 0u64;
    for entry in &manifest.files {
        let abs = safe_join(&root_path, &entry.path).ok_or_else(|| {
            AppError::sync(format!("manifest contains an unsafe path: {}", entry.path))
        })?;
        let local_sha = std::fs::read(&abs)
            .ok()
            .map(|existing| hex_encode(&sha256_bytes(&existing)));
        if local_sha.as_deref() == Some(entry.sha256.as_str()) {
            continue;
        }
        let data = backend
            .get(&client, &file_logical_path(&sync_id, &entry.path))
            .await?
            .ok_or_else(|| {
                AppError::sync(format!("missing in storage: {}", entry.path))
            })?;
        if hex_encode(&sha256_bytes(&data)) != entry.sha256 {
            // Corrupt or truncated object — skip rather than write garbage.
            continue;
        }
        if let Some(parent) = abs.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&abs, &data)?;
        written += 1;
        bytes_out += data.len() as u64;
    }

    // Markdown + frontmatter are the source of truth: rebuild tables/FTS.
    reindex_internal(&root_path)?;

    Ok(StorageSyncReport {
        direction: "pull".to_string(),
        files: written,
        bytes: bytes_out,
        at: now_ms(),
    })
}

// ---------------------------------------------------------------------------
// Tests (pure logic only — no network, no keyring)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_join_blocks_traversal() {
        let root = Path::new("/tmp/project");
        assert!(safe_join(root, "manuscript/ch01.md").is_some());
        assert!(safe_join(root, "../evil.md").is_none());
        assert!(safe_join(root, "a/../../evil.md").is_none());
        assert!(safe_join(root, "/etc/passwd").is_some()); // absolute-ish → stripped to under root
        assert!(safe_join(root, "").is_none());
        assert!(safe_join(root, "..").is_none());
    }

    #[test]
    fn exclusions_cover_rebuildable_and_system_files() {
        assert!(skip_dir("target"));
        assert!(skip_dir(".git"));
        assert!(skip_dir("exports"));
        assert!(!skip_dir("manuscript"));
        assert!(skip_file("index.db"));
        assert!(skip_file("book.db-wal"));
        assert!(skip_file(".DS_Store"));
        assert!(!skip_file("chapter.md"));
        assert!(!skip_file("project.json"));
    }

    #[test]
    fn encode_segment_keeps_unreserved_and_escapes_rest() {
        assert_eq!(encode_segment("chapter-1.md"), "chapter-1.md");
        assert_eq!(encode_segment("my file.md"), "my%20file.md");
        assert_eq!(encode_segment("café"), "caf%C3%A9");
    }

    #[test]
    fn canonical_request_shape() {
        let headers = vec![
            ("host".to_string(), "example.s3.amazonaws.com".to_string()),
            (
                "x-amz-content-sha256".to_string(),
                EMPTY_SHA256.to_string(),
            ),
            (
                "x-amz-date".to_string(),
                "20261206T000000Z".to_string(),
            ),
        ];
        let canonical = canonical_request("GET", "/bucket/key", "", &headers, EMPTY_SHA256);
        let lines: Vec<&str> = canonical.split('\n').collect();
        assert_eq!(lines[0], "GET");
        assert_eq!(lines[1], "/bucket/key");
        assert_eq!(lines[2], "");
        assert_eq!(
            lines[lines.len() - 2],
            "host;x-amz-content-sha256;x-amz-date"
        );
        assert_eq!(lines[lines.len() - 1], EMPTY_SHA256);
    }

    #[test]
    fn manifest_roundtrip_is_camel_case() {
        let manifest = Manifest {
            format: "skribsto-bundle".to_string(),
            version: 1,
            sync_id: "01J".to_string(),
            stamp: Stamp {
                device: "dev".to_string(),
                at_ms: 7,
            },
            files: vec![Entry {
                path: "manuscript/a.md".to_string(),
                bytes: 3,
                sha256: "abc".to_string(),
            }],
        };
        let rendered = serde_json::to_string(&manifest).unwrap();
        assert!(rendered.contains("\"syncId\""));
        assert!(rendered.contains("\"atMs\""));
        let back: Manifest = serde_json::from_str(&rendered).unwrap();
        assert_eq!(back.files[0].path, "manuscript/a.md");
    }

    #[test]
    fn split_url_parts() {
        let (scheme, authority, path) = split_url("https://host:9000/bucket/key").unwrap();
        assert_eq!(scheme, "https");
        assert_eq!(authority, "host:9000");
        assert_eq!(path, "/bucket/key");
    }

    #[test]
    fn sigv4_known_vector() {
        // AWS documentation example: GET examplebucket / test.txt with a
        // Range header, 2013-05-24, us-east-1. Signature straight from
        // "Signature Calculations for the Authorization Header" docs.
        let cfg = S3Cfg {
            endpoint: "https://examplebucket.s3.amazonaws.com".to_string(),
            region: "us-east-1".to_string(),
            bucket: "examplebucket".to_string(),
            access: "AKIDEXAMPLE".to_string(),
            secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".to_string(),
            prefix: String::new(),
        };
        // Reproduce the docs' fixed timestamp instead of `Utc::now`.
        let amz_date = "20130524T000000Z";
        let date = "20130524";
        let mut headers: Vec<(String, String)> = vec![
            ("host".to_string(), "examplebucket.s3.amazonaws.com".to_string()),
            ("range".to_string(), "bytes=0-9".to_string()),
            (
                "x-amz-content-sha256".to_string(),
                EMPTY_SHA256.to_string(),
            ),
            ("x-amz-date".to_string(), amz_date.to_string()),
        ];
        headers.sort_by(|a, b| a.0.cmp(&b.0));
        let payload_hash = EMPTY_SHA256;
        let canonical = canonical_request("GET", "/test.txt", "", &headers, payload_hash);
        let scope = format!("{date}/us-east-1/s3/aws4_request");
        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
            hex_encode(&sha256_bytes(canonical.as_bytes()))
        );
        let signature = hex_encode(&sign_v4(&cfg.secret, date, &cfg.region, &string_to_sign));
        assert_eq!(
            signature,
            "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
            "sigv4 vector mismatch — canonical={canonical:?} sts={string_to_sign:?}"
        );
    }
}
