//! Provider wire protocols.
//!
//! One dispatcher (`stream_chat`) covers OpenAI, any OpenAI-compatible
//! endpoint, Ollama (NDJSON), Anthropic (SSE) and Gemini (SSE). Text deltas
//! are handed to a callback that may cancel the stream by returning `false`.
//!
//! Line decoding is UTF-8 safe: bytes are buffered and only whole lines (which
//! can only end on ASCII `\n`) are decoded, so multi-byte characters split
//! across chunk boundaries survive intact.

use std::time::Duration;

use futures_util::StreamExt;
use reqwest::Client;
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::models::{OllamaStatus, ProfileKind};

/// One conversation turn in provider-neutral form.
pub struct ChatMessage {
    pub role: String, // "system" | "user" | "assistant"
    pub content: String,
}

/// Everything a provider needs to run one completion.
pub struct ChatRequest<'a> {
    pub kind: ProfileKind,
    pub base_url: &'a str,
    pub model: &'a str,
    pub api_key: Option<&'a str>,
    pub temperature: f64,
    pub max_tokens: u32,
    pub system: &'a str,
    /// Prior turns (no system message), oldest first.
    pub history: &'a [ChatMessage],
    pub question: &'a str,
}

/// The built-in endpoint for each kind; profiles may override it.
pub fn default_base_url(kind: ProfileKind) -> &'static str {
    match kind {
        ProfileKind::Openai => "https://api.openai.com/v1",
        ProfileKind::Anthropic => "https://api.anthropic.com",
        ProfileKind::Gemini => "https://generativelanguage.googleapis.com/v1beta",
        ProfileKind::Ollama => "http://localhost:11434",
        ProfileKind::Custom => "",
    }
}

pub fn effective_base_url(kind: ProfileKind, base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    default_base_url(kind).to_string()
}

/// Build the shared HTTP client (no total timeout — streams run as long as
/// the model talks; connections still time out).
pub fn chat_client() -> AppResult<Client> {
    Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent("skribsto/0.1")
        .build()
        .map_err(|err| AppError::ai(format!("http client: {err}")))
}

/// Stream one completion. `on_delta` receives text fragments and returns
/// `true` to CANCEL (stop pulling from the network). Returns the full text
/// and whether the stream was cancelled.
///
/// NOTE: the convention is `true = cancel` in ALL FOUR provider readers.
/// An earlier revision had the callers return `!flag` ("true = keep going"),
/// which cancelled every stream after its first delta — the AI chat answered
/// with a single word. Do not flip one side without the other.
pub async fn stream_chat(
    client: &Client,
    req: &ChatRequest<'_>,
    mut on_delta: impl FnMut(&str) -> AppResult<bool> + Send,
) -> AppResult<(String, bool)> {
    match req.kind {
        ProfileKind::Openai | ProfileKind::Custom => {
            stream_openai_compatible(client, req, &mut on_delta).await
        }
        ProfileKind::Ollama => stream_ollama(client, req, &mut on_delta).await,
        ProfileKind::Anthropic => stream_anthropic(client, req, &mut on_delta).await,
        ProfileKind::Gemini => stream_gemini(client, req, &mut on_delta).await,
    }
}

// ---------------------------------------------------------------------------
// Line buffering (UTF-8 safe)
// ---------------------------------------------------------------------------

struct LineBuffer {
    buf: Vec<u8>,
}

impl LineBuffer {
    fn new() -> Self {
        Self { buf: Vec::new() }
    }

    /// Append raw bytes; return every complete line decoded so far.
    fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(bytes);
        let mut lines = Vec::new();
        loop {
            let Some(pos) = self.buf.iter().position(|&b| b == b'\n') else {
                break;
            };
            let line: Vec<u8> = self.buf.drain(..=pos).collect();
            let text = String::from_utf8_lossy(&line[..line.len().saturating_sub(1)]);
            lines.push(text.trim_end_matches('\r').to_string());
        }
        lines
    }
}

async fn error_detail(response: reqwest::Response) -> String {
    let body = response.text().await.unwrap_or_default();
    let collapsed = body.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(280).collect()
}

fn network_err(err: reqwest::Error) -> AppError {
    AppError::ai(format!("network: {err}"))
}

// ---------------------------------------------------------------------------
// OpenAI & OpenAI-compatible
// ---------------------------------------------------------------------------

fn openai_messages(req: &ChatRequest<'_>) -> Vec<Value> {
    let mut messages = Vec::new();
    if !req.system.is_empty() {
        messages.push(json!({ "role": "system", "content": req.system }));
    }
    for turn in req.history {
        messages.push(json!({ "role": turn.role, "content": turn.content }));
    }
    messages.push(json!({ "role": "user", "content": req.question }));
    messages
}

async fn stream_openai_compatible<F>(
    client: &Client,
    req: &ChatRequest<'_>,
    mut on_delta: F,
) -> AppResult<(String, bool)>
where
    F: FnMut(&str) -> AppResult<bool>,
{
    let base = effective_base_url(req.kind, req.base_url);
    if base.is_empty() {
        return Err(AppError::validation(
            "this profile has no base URL — set one (any OpenAI-compatible endpoint works)",
        ));
    }
    let url = format!("{base}/chat/completions");
    let body = json!({
        "model": req.model,
        "messages": openai_messages(req),
        "temperature": req.temperature,
        "max_tokens": req.max_tokens,
        "stream": true,
    });

    let mut request = client.post(&url).json(&body);
    if let Some(key) = req.api_key.filter(|k| !k.is_empty()) {
        request = request.bearer_auth(key);
    }
    let response = request.send().await.map_err(network_err)?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = error_detail(response).await;
        return Err(AppError::ai(format!("{status}: {detail}")));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = LineBuffer::new();
    let mut full = String::new();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(network_err)?;
        for line in buffer.push(&chunk) {
            let Some(payload) = line.strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if payload == "[DONE]" {
                return Ok((full, false));
            }
            if payload.is_empty() {
                continue;
            }
            let Ok(value) = serde_json::from_str::<Value>(payload) else {
                continue; // Tolerate keep-alives and partial frames.
            };
            // Standard `delta`, with a `message` fallback for servers that
            // ignore the stream flag and answer in one shot.
            let text = value
                .pointer("/choices/0/delta/content")
                .or_else(|| value.pointer("/choices/0/message/content"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if text.is_empty() {
                continue;
            }
            full.push_str(text);
            if on_delta(text)? {
                return Ok((full, true));
            }
        }
    }
    Ok((full, false))
}

// ---------------------------------------------------------------------------
// Ollama (NDJSON)
// ---------------------------------------------------------------------------

async fn stream_ollama<F>(
    client: &Client,
    req: &ChatRequest<'_>,
    mut on_delta: F,
) -> AppResult<(String, bool)>
where
    F: FnMut(&str) -> AppResult<bool>,
{
    let base = effective_base_url(req.kind, req.base_url);
    let url = format!("{base}/api/chat");
    let mut messages = Vec::new();
    if !req.system.is_empty() {
        messages.push(json!({ "role": "system", "content": req.system }));
    }
    for turn in req.history {
        messages.push(json!({ "role": turn.role, "content": turn.content }));
    }
    messages.push(json!({ "role": "user", "content": req.question }));

    let body = json!({
        "model": req.model,
        "messages": messages,
        "stream": true,
        "options": {
            "temperature": req.temperature,
            "num_predict": req.max_tokens,
        },
    });
    let response = client.post(&url).json(&body).send().await.map_err(network_err)?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = error_detail(response).await;
        return Err(AppError::ai(format!("ollama {status}: {detail}")));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = LineBuffer::new();
    let mut full = String::new();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(network_err)?;
        for line in buffer.push(&chunk) {
            if line.trim().is_empty() {
                continue;
            }
            let Ok(value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Some(error) = value.get("error").and_then(Value::as_str) {
                return Err(AppError::ai(format!("ollama: {error}")));
            }
            let text = value
                .pointer("/message/content")
                .and_then(Value::as_str)
                .unwrap_or("");
            if !text.is_empty() {
                full.push_str(text);
                if on_delta(text)? {
                    return Ok((full, true));
                }
            }
            if value.get("done").and_then(Value::as_bool) == Some(true) {
                return Ok((full, false));
            }
        }
    }
    Ok((full, false))
}

// ---------------------------------------------------------------------------
// Anthropic (SSE)
// ---------------------------------------------------------------------------

async fn stream_anthropic<F>(
    client: &Client,
    req: &ChatRequest<'_>,
    mut on_delta: F,
) -> AppResult<(String, bool)>
where
    F: FnMut(&str) -> AppResult<bool>,
{
    let base = effective_base_url(req.kind, req.base_url);
    let key = req
        .api_key
        .filter(|k| !k.is_empty())
        .ok_or_else(|| AppError::validation("this Anthropic profile has no API key"))?;
    let url = format!("{base}/v1/messages");

    let mut messages = Vec::new();
    for turn in req.history {
        messages.push(json!({ "role": turn.role, "content": turn.content }));
    }
    messages.push(json!({ "role": "user", "content": req.question }));

    let body = json!({
        "model": req.model,
        "max_tokens": req.max_tokens,
        "temperature": req.temperature,
        "stream": true,
        "system": req.system,
        "messages": messages,
    });
    let response = client
        .post(&url)
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(network_err)?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = error_detail(response).await;
        return Err(AppError::ai(format!("anthropic {status}: {detail}")));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = LineBuffer::new();
    let mut full = String::new();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(network_err)?;
        for line in buffer.push(&chunk) {
            let Some(payload) = line.strip_prefix("data:").map(str::trim) else {
                continue;
            };
            let Ok(value) = serde_json::from_str::<Value>(payload) else {
                continue;
            };
            match value.get("type").and_then(Value::as_str).unwrap_or("") {
                "content_block_delta" => {
                    let text = value
                        .pointer("/delta/text")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if !text.is_empty() {
                        full.push_str(text);
                        if on_delta(text)? {
                            return Ok((full, true));
                        }
                    }
                }
                "error" => {
                    let message = value
                        .pointer("/error/message")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown error");
                    return Err(AppError::ai(format!("anthropic: {message}")));
                }
                "message_stop" => return Ok((full, false)),
                _ => {}
            }
        }
    }
    Ok((full, false))
}

// ---------------------------------------------------------------------------
// Gemini (SSE)
// ---------------------------------------------------------------------------

async fn stream_gemini<F>(
    client: &Client,
    req: &ChatRequest<'_>,
    mut on_delta: F,
) -> AppResult<(String, bool)>
where
    F: FnMut(&str) -> AppResult<bool>,
{
    let base = effective_base_url(req.kind, req.base_url);
    let key = req
        .api_key
        .filter(|k| !k.is_empty())
        .ok_or_else(|| AppError::validation("this Gemini profile has no API key"))?;
    let url = format!(
        "{base}/models/{}:streamGenerateContent?alt=sse",
        encode_path_segment(req.model)
    );

    let mut contents = Vec::new();
    for turn in req.history {
        // Gemini knows "model", not "assistant".
        let role = if turn.role == "assistant" { "model" } else { "user" };
        contents.push(json!({ "role": role, "parts": [{ "text": turn.content }] }));
    }
    contents.push(json!({ "role": "user", "parts": [{ "text": req.question }] }));

    let mut body = json!({
        "contents": contents,
        "generationConfig": {
            "temperature": req.temperature,
            "maxOutputTokens": req.max_tokens,
        },
    });
    if !req.system.is_empty() {
        body["systemInstruction"] = json!({ "parts": [{ "text": req.system }] });
    }
    let response = client
        .post(&url)
        .header("x-goog-api-key", key)
        .json(&body)
        .send()
        .await
        .map_err(network_err)?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = error_detail(response).await;
        return Err(AppError::ai(format!("gemini {status}: {detail}")));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = LineBuffer::new();
    let mut full = String::new();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(network_err)?;
        for line in buffer.push(&chunk) {
            let Some(payload) = line.strip_prefix("data:").map(str::trim) else {
                continue;
            };
            let Ok(value) = serde_json::from_str::<Value>(payload) else {
                continue;
            };
            if let Some(error) = value.pointer("/error/message").and_then(Value::as_str) {
                return Err(AppError::ai(format!("gemini: {error}")));
            }
            let Some(parts) = value
                .pointer("/candidates/0/content/parts")
                .and_then(Value::as_array)
            else {
                continue;
            };
            for part in parts {
                let Some(text) = part.get("text").and_then(Value::as_str) else {
                    continue;
                };
                if text.is_empty() {
                    continue;
                }
                full.push_str(text);
                if on_delta(text)? {
                    return Ok((full, true));
                }
            }
        }
    }
    Ok((full, false))
}

/// Minimal percent-encoding for model ids inside a URL path (they are
/// `[A-Za-z0-9.-]` in practice; this only guards against paste accidents).
fn encode_path_segment(model: &str) -> String {
    let mut out = String::with_capacity(model.len());
    for byte in model.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'.' | b'-' | b'_' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Probes
// ---------------------------------------------------------------------------

fn probe_client() -> AppResult<Client> {
    Client::builder()
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(8))
        .user_agent("skribsto/0.1")
        .build()
        .map_err(|err| AppError::ai(format!("http client: {err}")))
}

/// One-token probe per provider. Never fails hard: the caller gets
/// `(ok, detail)` so the UI can show *why* a profile failed.
pub async fn test_profile(
    kind: ProfileKind,
    base_url: &str,
    model: &str,
    api_key: Option<&str>,
) -> (bool, String) {
    let client = match probe_client() {
        Ok(client) => client,
        Err(err) => return (false, err.to_string()),
    };
    let base = effective_base_url(kind, base_url);

    let result = match kind {
        ProfileKind::Ollama => {
            match client
                .get(format!("{base}/api/tags"))
                .send()
                .await
            {
                Ok(response) if response.status().is_success() => {
                    let count = response
                        .json::<Value>()
                        .await
                        .ok()
                        .and_then(|value| {
                            value
                                .get("models")
                                .and_then(Value::as_array)
                                .map(|models| models.len())
                        })
                        .unwrap_or(0);
                    (true, format!("reachable · {count} models installed"))
                }
                Ok(response) => (false, format!("HTTP {}", response.status())),
                Err(err) => (false, format!("network: {err}")),
            }
        }
        ProfileKind::Anthropic => {
            let key = api_key.unwrap_or("");
            if key.is_empty() {
                return (false, "no API key stored".to_string());
            }
            let body = json!({
                "model": model,
                "max_tokens": 1,
                "messages": [{ "role": "user", "content": "ping" }],
            });
            match client
                .post(format!("{base}/v1/messages"))
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01")
                .json(&body)
                .send()
                .await
            {
                Ok(response) if response.status().is_success() => {
                    (true, "reached the API".to_string())
                }
                Ok(response) => {
                    let status = response.status();
                    let detail = error_detail(response).await;
                    (false, format!("HTTP {status}: {detail}"))
                }
                Err(err) => (false, format!("network: {err}")),
            }
        }
        ProfileKind::Gemini => {
            let key = api_key.unwrap_or("");
            if key.is_empty() {
                return (false, "no API key stored".to_string());
            }
            let body = json!({
                "contents": [{ "role": "user", "parts": [{ "text": "ping" }] }],
                "generationConfig": { "maxOutputTokens": 1 },
            });
            match client
                .post(format!(
                    "{base}/models/{}:generateContent",
                    encode_path_segment(model)
                ))
                .header("x-goog-api-key", key)
                .json(&body)
                .send()
                .await
            {
                Ok(response) if response.status().is_success() => {
                    (true, "reached the API".to_string())
                }
                Ok(response) => {
                    let status = response.status();
                    let detail = error_detail(response).await;
                    (false, format!("HTTP {status}: {detail}"))
                }
                Err(err) => (false, format!("network: {err}")),
            }
        }
        ProfileKind::Openai | ProfileKind::Custom => {
            if base.is_empty() {
                return (false, "no base URL set".to_string());
            }
            let body = json!({
                "model": model,
                "messages": [{ "role": "user", "content": "ping" }],
                "max_tokens": 1,
            });
            let mut request = client.post(format!("{base}/chat/completions")).json(&body);
            if let Some(key) = api_key.filter(|k| !k.is_empty()) {
                request = request.bearer_auth(key);
            }
            match request.send().await {
                Ok(response) if response.status().is_success() => {
                    (true, "reached the API".to_string())
                }
                Ok(response) => {
                    let status = response.status();
                    let detail = error_detail(response).await;
                    (false, format!("HTTP {status}: {detail}"))
                }
                Err(err) => (false, format!("network: {err}")),
            }
        }
    };

    result
}

/// Auto-detect a local Ollama at the conventional address.
pub async fn detect_ollama() -> OllamaStatus {
    let client = match Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
    {
        Ok(client) => client,
        Err(_) => {
            return OllamaStatus {
                running: false,
                models: Vec::new(),
            }
        }
    };
    let Ok(response) = client.get("http://localhost:11434/api/tags").send().await else {
        return OllamaStatus {
            running: false,
            models: Vec::new(),
        };
    };
    let Ok(value) = response.json::<Value>().await else {
        return OllamaStatus {
            running: false,
            models: Vec::new(),
        };
    };
    let models = value
        .get("models")
        .and_then(Value::as_array)
        .map(|array| {
            array
                .iter()
                .filter_map(|model| model.get("name").and_then(Value::as_str))
                .filter_map(|name| name.split(':').next())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    OllamaStatus {
        running: true,
        models,
    }
}