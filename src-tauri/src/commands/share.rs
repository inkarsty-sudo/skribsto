//! Encrypted device-to-device sharing over Wi-Fi (LAN).
//!
//! Protocol v1 — specified in `docs/wifi-share.md` so the upcoming Android
//! app can implement the other side. One book travels as a single
//! encrypted JSON payload:
//!
//! 1. Receiver dials the sender's `host:port` (shown as a connection code).
//! 2. Both sides exchange **ephemeral X25519** public keys (32 B each).
//! 3. Both derive the same shared secret → HKDF-SHA256 → 32 B session key.
//! 4. Both display a **short security code (SAS)** — the first 6 hex digits
//!    of SHA-256(shared). The users compare it out of band; a mismatch
//!    means a man-in-the-middle and is grounds to cancel. This is the
//!    "code verification" step: nothing is applied until the receiver's
//!    user confirms the codes match.
//! 5. The receiver sends READY (only after that confirmation), the sender
//!    answers with the payload encrypted under ChaCha20-Poly1305
//!    (IETF AEAD, random 12-byte nonce, AAD = protocol tag).
//! 6. The receiver validates, writes into a fresh project folder (same
//!    traversal guard as bundle sync), and reindexes from disk.
//!
//! Primitives are deliberately libsodium-equivalent (X25519, SHA-256,
//! HKDF-SHA256, ChaCha20-Poly1305-IETF) so Android can speak them with
//! stock crypto. Everything runs in Rust — no frontend sockets, CSP
//! untouched.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::async_runtime::{spawn, JoinHandle};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{timeout, Duration};

use crate::commands::project::{expand_tilde, read_meta, reindex_internal, write_meta};
use crate::commands::storage::{safe_join, walk_bundle};
use crate::commands::sync::{decode_base64, encode_base64, sanitize_folder_name, unique_dir};
use crate::error::{AppError, AppResult};
use crate::models::ProjectMeta;

const MAGIC: &[u8; 4] = b"SKR1";
const AAD: &[u8] = b"skribsto-share-v1";
const HKDF_SALT: &[u8] = b"skribsto-share-v1";
/// Raw payload cap (pre-base64): 50 MB is far beyond any manuscript.
const MAX_PAYLOAD: usize = 50 * 1024 * 1024;
/// Frame cap: base64 overhead (~4/3) plus AEAD tag and nonce.
const MAX_FRAME: usize = 70 * 1024 * 1024;
const ACCEPT_TIMEOUT: Duration = Duration::from_secs(300);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(15);
const READY_TIMEOUT: Duration = Duration::from_secs(300);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

// ---------------------------------------------------------------------------
// IPC shapes
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShareStatus {
    pub sender_active: bool,
    pub receiver_active: bool,
    /// listening | waitingConfirm | sending | done | error (sender side).
    pub phase: Option<String>,
    /// "host:port" the receiver must dial — the best candidate.
    pub address: Option<String>,
    /// Every reachable "host:port" on this device, best first. The
    /// primary can be wrong (VPN, cellular+Wi-Fi) — the receiver can
    /// try the next one instead of giving up.
    pub addresses: Vec<String>,
    /// Short authentication string shown on both devices.
    pub sas: Option<String>,
    pub error: Option<String>,
    pub files: usize,
    pub bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareConnectResult {
    pub sas: String,
    pub address: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareReport {
    pub files: usize,
    pub bytes: u64,
    /// New project folder on the receiving side (None for the sender).
    pub root: Option<String>,
    pub title: String,
}

// ---------------------------------------------------------------------------
// Session state
// ---------------------------------------------------------------------------

struct SenderSlot {
    port: u16,
    address: String,
    addresses: Vec<String>,
    phase: String,
    sas: Option<String>,
    error: Option<String>,
    files: usize,
    bytes: u64,
    handle: Option<JoinHandle<()>>,
}

struct ReceiverSlot {
    stream: TcpStream,
    key: [u8; 32],
    sas: String,
    address: String,
}

static SENDER: Mutex<Option<SenderSlot>> = Mutex::new(None);
static RECEIVER: Mutex<Option<ReceiverSlot>> = Mutex::new(None);

/// Locks are only held for short, non-await sections; a poisoned mutex
/// still carries usable state (the inner Option), so recover it.
fn lock<T>(mutex: &'static Mutex<T>) -> MutexGuard<'static, T> {
    mutex.lock().unwrap_or_else(|err| err.into_inner())
}

fn set_sender(f: impl FnOnce(&mut SenderSlot)) {
    if let Some(slot) = lock(&SENDER).as_mut() {
        f(slot);
    }
}

// ---------------------------------------------------------------------------
// Crypto helpers (pure — unit-tested)
// ---------------------------------------------------------------------------

/// Session KDF: HMAC-SHA256 keyed by the ECDH shared secret over the
/// protocol salt and context label. The secret sits in the MAC key
/// position (the standard PRF usage for a uniform 32-byte DH output);
/// documented in docs/wifi-share.md for the Android side.
fn derive_key_ctx(shared: &[u8; 32], context: &[u8]) -> [u8; 32] {
    // Fully qualified: chacha20poly1305's KeyInit also has new_from_slice.
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(shared)
        .expect("hmac accepts keys of any length");
    mac.update(HKDF_SALT);
    mac.update(context);
    mac.finalize().into_bytes().into()
}

fn derive_key(shared: &[u8; 32]) -> [u8; 32] {
    derive_key_ctx(shared, b"payload")
}

/// Short authentication string: first 24 bits of SHA-256(shared), grouped
/// for humans ("A1B2-C3"). Identical on both sides iff the key exchange
/// was honest.
fn sas_for(shared: &[u8; 32]) -> String {
    let digest = Sha256::digest(shared);
    let hex: String = digest[..3].iter().map(|b| format!("{b:02X}")).collect();
    format!("{}-{}", &hex[..4], &hex[4..])
}

/// Codes are typed by humans: ignore case, spaces and dashes when comparing.
fn normalize_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, '-' | ' ' | '\t'))
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn encrypt(key: &[u8; 32], plaintext: &[u8]) -> AppResult<Vec<u8>> {
    let cipher = ChaCha20Poly1305::new(Key::from_slice(key));
    let nonce: [u8; 12] = rand::random();
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: plaintext,
                aad: AAD,
            },
        )
        .map_err(|err| AppError::sync(format!("encrypt failed: {err}")))?;
    let mut out = Vec::with_capacity(12 + ciphertext.len());
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

fn decrypt(key: &[u8; 32], blob: &[u8]) -> AppResult<Vec<u8>> {
    if blob.len() < 12 + 16 {
        return Err(AppError::sync("share payload is truncated"));
    }
    let cipher = ChaCha20Poly1305::new(Key::from_slice(key));
    cipher
        .decrypt(
            Nonce::from_slice(&blob[..12]),
            Payload {
                msg: &blob[12..],
                aad: AAD,
            },
        )
        .map_err(|_| AppError::sync("decryption failed — wrong device or tampered data"))
}

// ---------------------------------------------------------------------------
// Framing (u32 BE length + body)
// ---------------------------------------------------------------------------

async fn write_frame(stream: &mut TcpStream, body: &[u8]) -> AppResult<()> {
    if body.len() > MAX_FRAME {
        return Err(AppError::sync("share message too large"));
    }
    let len = (body.len() as u32).to_be_bytes();
    stream
        .write_all(&len)
        .await
        .map_err(|err| AppError::sync(format!("send failed: {err}")))?;
    stream
        .write_all(body)
        .await
        .map_err(|err| AppError::sync(format!("send failed: {err}")))?;
    Ok(())
}

async fn read_frame(stream: &mut TcpStream, max: usize) -> AppResult<Vec<u8>> {
    let mut len_buf = [0u8; 4];
    stream
        .read_exact(&mut len_buf)
        .await
        .map_err(|_| AppError::sync("peer disconnected"))?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > max {
        return Err(AppError::sync("incoming message exceeds the size limit"));
    }
    let mut body = vec![0u8; len];
    stream
        .read_exact(&mut body)
        .await
        .map_err(|_| AppError::sync("peer disconnected mid-message"))?;
    Ok(body)
}

// ---------------------------------------------------------------------------
// Payload
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SharePayload {
    format: String,
    version: u32,
    meta: ProjectMeta,
    files: Vec<ShareFile>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShareFile {
    path: String,
    /// Base64 — covers binary assets (covers) uniformly.
    data: String,
}

fn build_payload(root: &Path) -> AppResult<Vec<u8>> {
    let meta = read_meta(root)?;
    let bundled = walk_bundle(root)?;
    let mut files = Vec::with_capacity(bundled.len());
    let mut total = 0usize;
    for (rel, abs, _len) in &bundled {
        if rel == "project.json" {
            continue; // travels as `meta` instead
        }
        let bytes = std::fs::read(abs)?;
        total += bytes.len();
        if total > MAX_PAYLOAD {
            return Err(AppError::validation(
                "this book is too large to share (50 MB cap)",
            ));
        }
        files.push(ShareFile {
            path: rel.clone(),
            data: encode_base64(&bytes),
        });
    }
    let payload = SharePayload {
        format: "skribsto-share".to_string(),
        version: 1,
        meta,
        files,
    };
    serde_json::to_vec(&payload).map_err(|err| AppError::sync(err.to_string()))
}

fn apply_payload(raw: &[u8], parent_dir: &str) -> AppResult<ShareReport> {
    let payload: SharePayload = serde_json::from_slice(raw)
        .map_err(|err| AppError::sync(format!("share payload unreadable: {err}")))?;
    if payload.format != "skribsto-share" || payload.version > 1 {
        return Err(AppError::sync(
            "unsupported share format — update Skribsto on this device",
        ));
    }
    let mut meta = payload.meta;
    // A copy is a new book: never inherit the sender's sync identity.
    meta.sync_id = None;
    let now = chrono::Utc::now().to_rfc3339();
    meta.created_at = now.clone();
    meta.updated_at = now;

    let parent = expand_tilde(parent_dir);
    std::fs::create_dir_all(&parent)?;
    let target = unique_dir(&parent, &sanitize_folder_name(&meta.title));
    std::fs::create_dir_all(&target)?;
    write_meta(&target, &meta)?;

    let mut files = 0usize;
    let mut bytes = 0u64;
    for file in &payload.files {
        if file.path == "project.json" {
            continue;
        }
        let abs = safe_join(&target, &file.path).ok_or_else(|| {
            AppError::sync(format!("share contains an unsafe path: {}", file.path))
        })?;
        let data = decode_base64(&file.data)?;
        if let Some(dir) = abs.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&abs, &data)?;
        files += 1;
        bytes += data.len() as u64;
    }

    reindex_internal(&target)?;
    Ok(ShareReport {
        files,
        bytes,
        root: Some(target.to_string_lossy().to_string()),
        title: meta.title,
    })
}

// ---------------------------------------------------------------------------
// Sender
// ---------------------------------------------------------------------------

/// Rank candidate source IPs: the address a LAN peer can actually dial
/// first (private ranges), then everything else. Link-local and
/// loopback never qualify.
fn rank_ip(ip: std::net::Ipv4Addr) -> Option<u8> {
    let o = ip.octets();
    if ip.is_loopback() || ip.is_unspecified() || ip.is_link_local() {
        return None;
    }
    Some(match o {
        [192, 168, ..] => 0,
        [10, ..] => 1,
        [172, b, ..] if (16..=31).contains(&b) => 2,
        [100, b, ..] if (64..=127).contains(&b) => 3, // CGNAT (mobile data)
        _ => 4,
    })
}

/// Every "host:port" this device could be dialled on, best first.
///
/// A single UDP probe toward 8.8.8.8 answers with whatever interface the
/// DEFAULT route uses — on a VPN that is the tunnel, on a phone with
/// mobile data up it can be the cellular interface — so the receiver
/// gets an address it cannot reach. Instead, connect (no packets leave)
/// toward a probe per private range plus the public fallback: each
/// success reveals the source IP the kernel picks for that kind of
/// network, and the ranking prefers the ones a LAN peer can dial.
fn lan_candidates(port: u16) -> Vec<String> {
    const PROBES: [&str; 7] = [
        "192.168.1.1:80",
        "192.168.0.1:80",
        "10.0.0.1:80",
        "172.16.0.1:80",
        "100.100.100.100:80",
        "8.8.8.8:53",
        "1.1.1.1:53",
    ];
    let mut found: Vec<std::net::Ipv4Addr> = Vec::new();
    for target in PROBES {
        let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") else {
            continue;
        };
        if sock.connect(target).is_err() {
            continue;
        }
        let Ok(addr) = sock.local_addr() else {
            continue;
        };
        let std::net::SocketAddr::V4(v4) = addr else {
            continue;
        };
        let ip = *v4.ip();
        if rank_ip(ip).is_some() && !found.contains(&ip) {
            found.push(ip);
        }
    }
    found.sort_by_key(|ip| rank_ip(*ip).unwrap_or(u8::MAX));
    if found.is_empty() {
        return vec![format!("127.0.0.1:{port}")];
    }
    found
        .iter()
        .map(|ip| format!("{ip}:{port}"))
        .collect()
}

async fn sender_loop(root: PathBuf, listener: TcpListener) {
    let result = sender_session(&root, &listener).await;
    match result {
        Ok(()) => set_sender(|slot| {
            slot.phase = "done".to_string();
        }),
        Err(err) => {
            let message = err.to_string();
            set_sender(|slot| {
                slot.phase = "error".to_string();
                slot.error = Some(message);
            });
        }
    }
}

async fn sender_session(root: &Path, listener: &TcpListener) -> AppResult<()> {
    let (mut stream, _peer) = timeout(ACCEPT_TIMEOUT, listener.accept())
        .await
        .map_err(|_| AppError::sync("no device connected in time"))?
        .map_err(|err| AppError::sync(format!("accept: {err}")))?;
    let _ = stream.set_nodelay(true);

    // 1. Read the receiver's ephemeral public key.
    let hello = timeout(HANDSHAKE_TIMEOUT, read_frame(&mut stream, 1024))
        .await
        .map_err(|_| AppError::sync("handshake timed out"))??;
    if hello.len() != 4 + 32 || &hello[..4] != MAGIC {
        return Err(AppError::sync("peer speaks a different protocol"));
    }
    let mut peer_bytes = [0u8; 32];
    peer_bytes.copy_from_slice(&hello[4..]);
    let peer = x25519_dalek::PublicKey::from(peer_bytes);

    // 2. Answer with ours and derive the session key.
    let secret = x25519_dalek::EphemeralSecret::random_from_rng(rand::rngs::OsRng);
    let public = x25519_dalek::PublicKey::from(&secret);
    let shared = secret.diffie_hellman(&peer);
    let shared_bytes: [u8; 32] = shared.to_bytes();
    let key = derive_key(&shared_bytes);
    let sas = sas_for(&shared_bytes);

    let mut reply = Vec::with_capacity(36);
    reply.extend_from_slice(MAGIC);
    reply.extend_from_slice(public.as_bytes());
    write_frame(&mut stream, &reply).await?;

    // 3. Surface the SAS — both users must compare before anything moves.
    set_sender(|slot| {
        slot.phase = "waitingConfirm".to_string();
        slot.sas = Some(sas.clone());
    });

    // 4. The receiver must TYPE the code this device displays. Only the
    //    right device shows this SAS (a MITM holds its own shared secret,
    //    hence a different code), so a match proves the peer — and the
    //    typed value also travels over the just-authenticated channel.
    let typed = timeout(READY_TIMEOUT, read_frame(&mut stream, 128))
        .await
        .map_err(|_| AppError::sync("the other device never confirmed"))??;
    let typed = String::from_utf8_lossy(&typed);
    let typed = typed.strip_prefix("CODE:").unwrap_or(&typed);
    if normalize_code(typed) != normalize_code(&sas) {
        let _ = write_frame(&mut stream, b"ABORT").await;
        return Err(AppError::sync("the confirmation code does not match"));
    }
    write_frame(&mut stream, b"OK").await?;

    // 5. Build fresh, encrypt, send.
    set_sender(|slot| slot.phase = "sending".to_string());
    let payload = build_payload(root)?;
    let blob = encrypt(&key, &payload)?;
    write_frame(&mut stream, &blob).await?;

    let files_count = serde_json::from_slice::<SharePayload>(&payload)
        .map(|payload| payload.files.len())
        .unwrap_or(0);
    set_sender(|slot| {
        slot.files = files_count;
        slot.bytes = payload.len() as u64;
    });
    Ok(())
}

// ---------------------------------------------------------------------------
// Receiver
// ---------------------------------------------------------------------------

async fn receiver_session(addr: &str) -> AppResult<(String, String)> {
    let mut stream = timeout(CONNECT_TIMEOUT, TcpStream::connect(addr))
        .await
        .map_err(|_| AppError::sync("could not reach that device"))?
        .map_err(|err| AppError::sync(format!("connect: {err}")))?;
    let _ = stream.set_nodelay(true);

    let secret = x25519_dalek::EphemeralSecret::random_from_rng(rand::rngs::OsRng);
    let public = x25519_dalek::PublicKey::from(&secret);

    let mut hello = Vec::with_capacity(36);
    hello.extend_from_slice(MAGIC);
    hello.extend_from_slice(public.as_bytes());
    write_frame(&mut stream, &hello).await?;

    let reply = timeout(HANDSHAKE_TIMEOUT, read_frame(&mut stream, 1024))
        .await
        .map_err(|_| AppError::sync("handshake timed out"))??;
    if reply.len() != 4 + 32 || &reply[..4] != MAGIC {
        return Err(AppError::sync("peer speaks a different protocol"));
    }
    let mut peer_bytes = [0u8; 32];
    peer_bytes.copy_from_slice(&reply[4..]);
    let peer = x25519_dalek::PublicKey::from(peer_bytes);

    let shared = secret.diffie_hellman(&peer);
    let shared_bytes: [u8; 32] = shared.to_bytes();
    let key = derive_key(&shared_bytes);
    let sas = sas_for(&shared_bytes);

    // Keep the stream open: READY goes out only after the user confirms.
    let slot = ReceiverSlot {
        stream,
        key,
        sas: sas.clone(),
        address: addr.to_string(),
    };
    *lock(&RECEIVER) = Some(slot);
    Ok((sas, addr.to_string()))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn share_start(root: String) -> AppResult<ShareStatus> {
    if lock(&SENDER).is_some() {
        return Err(AppError::validation("sharing is already active"));
    }
    let root_path = expand_tilde(&root);
    if !root_path.join("project.json").is_file() {
        return Err(AppError::validation("open a book before sharing it"));
    }
    // Probe that a folder really is a project (validates meta too).
    read_meta(&root_path)?;

    let listener = TcpListener::bind("0.0.0.0:0")
        .await
        .map_err(|err| AppError::sync(format!("cannot listen: {err}")))?;
    let port = listener
        .local_addr()
        .map_err(|err| AppError::sync(err.to_string()))?
        .port();
    let addresses = lan_candidates(port);
    let address = addresses
        .first()
        .cloned()
        .unwrap_or_else(|| format!("127.0.0.1:{port}"));

    *lock(&SENDER) = Some(SenderSlot {
        port,
        address: address.clone(),
        addresses: addresses.clone(),
        phase: "listening".to_string(),
        sas: None,
        error: None,
        files: 0,
        bytes: 0,
        handle: None,
    });
    let handle = spawn(sender_loop(root_path, listener));
    if let Some(slot) = lock(&SENDER).as_mut() {
        slot.handle = Some(handle);
    }
    Ok(share_status())
}

#[tauri::command]
pub fn share_stop() -> AppResult<ShareStatus> {
    if let Some(slot) = lock(&SENDER).take() {
        if let Some(handle) = slot.handle {
            handle.abort();
        }
    }
    Ok(share_status())
}

#[tauri::command]
pub fn share_status() -> ShareStatus {
    let sender = {
        let guard = lock(&SENDER);
        guard.as_ref().map(|slot| {
            (
                slot.phase.clone(),
                slot.address.clone(),
                slot.addresses.clone(),
                slot.sas.clone(),
                slot.error.clone(),
                slot.files,
                slot.bytes,
            )
        })
    };
    let receiver = lock(&RECEIVER)
        .as_ref()
        .map(|slot| (slot.sas.clone(), slot.address.clone()));
    ShareStatus {
        sender_active: sender.is_some(),
        receiver_active: receiver.is_some(),
        phase: sender.as_ref().map(|(phase, ..)| phase.clone()),
        address: sender
            .as_ref()
            .map(|(_, address, ..)| address.clone())
            .or_else(|| receiver.as_ref().map(|(_, addr)| addr.clone())),
        addresses: sender
            .as_ref()
            .map(|(_, _, addresses, ..)| addresses.clone())
            .unwrap_or_default(),
        sas: sender
            .as_ref()
            .map(|(_, _, _, sas, ..)| sas.clone())
            .flatten()
            .or_else(|| receiver.as_ref().map(|(sas, _)| sas.clone())),
        error: sender
            .as_ref()
            .and_then(|(_, _, _, _, error, ..)| error.clone()),
        files: sender
            .as_ref()
            .map(|(_, _, _, _, _, files, _)| *files)
            .unwrap_or(0),
        bytes: sender
            .as_ref()
            .map(|(_, _, _, _, _, _, bytes)| *bytes)
            .unwrap_or(0),
    }
}

#[tauri::command]
pub async fn share_connect(addr: String) -> AppResult<ShareConnectResult> {
    let addr = addr.trim().to_string();
    validate_addr(&addr)?;
    if lock(&RECEIVER).is_some() {
        return Err(AppError::validation("already connected to a sender"));
    }
    let (sas, address) = receiver_session(&addr).await?;
    Ok(ShareConnectResult { sas, address })
}

fn validate_addr(addr: &str) -> AppResult<()> {
    if addr.is_empty() || addr.chars().any(char::is_whitespace) {
        return Err(AppError::validation("the connection code is empty"));
    }
    let (host, port) = addr.rsplit_once(':').ok_or_else(|| {
        AppError::validation("the connection code must look like 192.168.1.5:52123")
    })?;
    if host.is_empty() {
        return Err(AppError::validation("the connection code has no host"));
    }
    let port: u16 = port
        .parse()
        .map_err(|_| AppError::validation("the port in the connection code is not a number"))?;
    if port == 0 {
        return Err(AppError::validation("port 0 is not a share port"));
    }
    Ok(())
}

#[tauri::command]
pub async fn share_confirm_receive(
    parent_dir: String,
    code: String,
) -> AppResult<ShareReport> {
    let slot = lock(&RECEIVER)
        .take()
        .ok_or_else(|| AppError::validation("no pending share — connect first"))?;
    // The receiver must type the sender's security code. Check it before
    // any bytes move: a wrong code hands the session back so the user can
    // simply retype it — the sender is still waiting.
    if normalize_code(&code) != normalize_code(&slot.sas) {
        *lock(&RECEIVER) = Some(slot);
        return Err(AppError::validation(
            "that code doesn't match the sender's security code",
        ));
    }
    let code_frame = format!("CODE:{}", slot.sas);
    let ReceiverSlot {
        mut stream,
        key,
        ..
    } = slot;

    let result = async {
        write_frame(&mut stream, code_frame.as_bytes()).await?;
        let reply = timeout(HANDSHAKE_TIMEOUT, read_frame(&mut stream, 64))
            .await
            .map_err(|_| AppError::sync("the sender went away"))??;
        if reply.as_slice() != b"OK" {
            return Err(AppError::sync("the sender rejected the code"));
        }
        let blob = timeout(Duration::from_secs(120), read_frame(&mut stream, MAX_FRAME))
            .await
            .map_err(|_| AppError::sync("transfer timed out"))??;
        let raw = decrypt(&key, &blob)?;
        apply_payload(&raw, &parent_dir)
    }
    .await;
    if result.is_err() {
        *lock(&RECEIVER) = None; // stream is spent either way
    }
    result
}

#[tauri::command]
pub fn share_cancel() -> AppResult<ShareStatus> {
    *lock(&RECEIVER) = None;
    Ok(share_status())
}

// ---------------------------------------------------------------------------
// Tests (pure crypto/framing logic — no sockets, no keyring)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rank_prefers_lan_reachable_addresses() {
        // Private LAN beats VPN-tunnel beats CGNAT beats public;
        // link-local and loopback never qualify.
        let lan: std::net::Ipv4Addr = "192.168.1.7".parse().unwrap();
        let vpn: std::net::Ipv4Addr = "10.8.0.2".parse().unwrap();
        let cgnat: std::net::Ipv4Addr = "100.64.11.9".parse().unwrap();
        let public: std::net::Ipv4Addr = "203.0.113.5".parse().unwrap();
        let link: std::net::Ipv4Addr = "169.254.3.4".parse().unwrap();
        let loopback: std::net::Ipv4Addr = "127.0.0.1".parse().unwrap();

        assert_eq!(rank_ip(lan), Some(0));
        assert_eq!(rank_ip(vpn), Some(1));
        assert_eq!(rank_ip(cgnat), Some(3));
        assert_eq!(rank_ip(public), Some(4));
        assert_eq!(rank_ip(link), None);
        assert_eq!(rank_ip(loopback), None);

        let mut ips = vec![public, cgnat, lan, vpn];
        ips.sort_by_key(|ip| rank_ip(*ip).unwrap_or(u8::MAX));
        assert_eq!(ips, vec![lan, vpn, cgnat, public]);
    }

    #[test]
    fn candidates_always_produce_something_to_dial() {
        // Even with no route at all the UI must get a dialable string,
        // not an empty list it would render as "…".
        let candidates = lan_candidates(52123);
        assert!(!candidates.is_empty());
        assert!(candidates[0].ends_with(":52123"));
    }

    #[test]
    fn key_derivation_is_deterministic_and_context_scoped() {
        let shared = [7u8; 32];
        assert_eq!(derive_key(&shared), derive_key(&shared));
        let mut other = [7u8; 32];
        other[0] = 8;
        assert_ne!(derive_key(&shared), derive_key(&other));
        // A different context (protocol version / label) → different key.
        assert_ne!(derive_key(&shared), derive_key_ctx(&shared, b"payload-v2"));
    }

    #[test]
    fn code_comparison_ignores_case_dashes_and_spaces() {
        assert_eq!(normalize_code("ab12-c3"), normalize_code("AB12 C3"));
        assert_eq!(normalize_code(" AB-12\tc3 "), "AB12C3");
        assert_ne!(normalize_code("ab12c3"), normalize_code("ab12c4"));
        // The receiver's typed value must equal the sender's displayed SAS.
        let sas = sas_for(&[9u8; 32]);
        assert_eq!(normalize_code(&sas), normalize_code(&sas.to_lowercase()));
        let wire = format!("CODE:{sas}");
        let wire = wire.strip_prefix("CODE:").unwrap();
        assert_eq!(normalize_code(wire), normalize_code(&sas));
    }

    #[test]
    fn sas_is_six_hex_digits_grouped() {
        let sas = sas_for(&[42u8; 32]);
        let compact: String = sas.replace('-', "");
        assert_eq!(sas.len(), 7);
        assert_eq!(sas.chars().nth(4), Some('-'));
        assert_eq!(compact.len(), 6);
        assert!(compact.chars().all(|c| c.is_ascii_hexdigit()));
        // Same input → same code; different input → different code.
        assert_eq!(sas, sas_for(&[42u8; 32]));
        assert_ne!(sas, sas_for(&[43u8; 32]));
    }

    #[test]
    fn roundtrip_encryption() {
        let key = derive_key(&[1u8; 32]);
        let message = b"the whole manuscript, in one frame";
        let blob = encrypt(&key, message).unwrap();
        assert_eq!(decrypt(&key, &blob).unwrap(), message);
        // Tampering with one byte must fail closed.
        let mut bad = blob.clone();
        let last = bad.len() - 1;
        bad[last] ^= 0xFF;
        assert!(decrypt(&key, &bad).is_err());
        // Wrong key fails closed.
        let other = derive_key(&[2u8; 32]);
        assert!(decrypt(&other, &blob).is_err());
        // AAD binds the protocol tag: re-encrypting under a modified AAD
        // path is impossible here (const), so assert empty/truncated input.
        assert!(decrypt(&key, &blob[..8]).is_err());
    }

    #[test]
    fn addr_validation() {
        assert!(validate_addr("192.168.1.5:52123").is_ok());
        assert!(validate_addr("my-laptop.local:4000").is_ok());
        assert!(validate_addr("192.168.1.5").is_err());
        assert!(validate_addr("192.168.1.5:0").is_err());
        assert!(validate_addr("host:notaport").is_err());
        assert!(validate_addr("  ").is_err());
    }

    #[test]
    fn payload_rejects_unsafe_paths() {
        // apply_payload with a traversal path must refuse before writing.
        // Build a minimal payload by hand.
        let meta: ProjectMeta = serde_json::from_value(serde_json::json!({
            "title": "T",
            "author": "A",
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z"
        }))
        .expect("minimal project meta");
        let payload = SharePayload {
            format: "skribsto-share".to_string(),
            version: 1,
            meta,
            files: vec![ShareFile {
                path: "../../evil.md".to_string(),
                data: encode_base64(b"x"),
            }],
        };
        let raw = serde_json::to_vec(&payload).unwrap();
        let parent = std::env::temp_dir().join("skribsto-share-test");
        let _ = std::fs::remove_dir_all(&parent);
        std::fs::create_dir_all(&parent).unwrap();
        let result = apply_payload(&raw, parent.to_string_lossy().as_ref());
        assert!(result.is_err(), "traversal path must be rejected");
        // Nothing escaped the parent.
        assert!(!parent.parent().unwrap().join("evil.md").exists());
        let _ = std::fs::remove_dir_all(&parent);
    }
}
