//! AI engine commands: profiles, key storage, probes, streaming chat.
//!
//! Profiles live in the app database (user-level). Chat transcripts live in
//! each project's database. API keys never cross the IPC boundary in either
//! direction — the frontend can set, replace, and delete them, but never
//! read them back.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use rusqlite::params;
use tauri::ipc::Channel;
use tauri::State;

use crate::ai::{context, credentials, providers};
use crate::commands::project::{app_conn, expand_tilde, open_project_conn};
use crate::error::{AppError, AppResult};
use crate::models::{
    AiChunk, AiConversation, AiMessage, AiProfile, AuditFinding, BoardFinding, BoardMember,
    ChatTurn, ContinuityFinding, ContextPreview, OllamaStatus, PlotSuggestion, ProfileKind,
    ProfileTest, WhatIfEffect,
};
use crate::AppState;

const PROFILE_COLS: &str =
    "id, name, kind, base_url, model, temperature, max_tokens, is_default, created_at, updated_at";
const HISTORY_TURNS: i64 = 12;

fn row_to_profile(row: &rusqlite::Row) -> rusqlite::Result<AiProfile> {
    Ok(AiProfile {
        id: row.get("id")?,
        name: row.get("name")?,
        kind: match row.get::<_, String>("kind")?.as_str() {
            "anthropic" => ProfileKind::Anthropic,
            "gemini" => ProfileKind::Gemini,
            "ollama" => ProfileKind::Ollama,
            "custom" => ProfileKind::Custom,
            _ => ProfileKind::Openai,
        },
        base_url: row.get("base_url")?,
        model: row.get("model")?,
        temperature: row.get("temperature")?,
        max_tokens: row.get("max_tokens")?,
        is_default: row.get::<_, i64>("is_default")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn kind_str(kind: &ProfileKind) -> &'static str {
    match kind {
        ProfileKind::Openai => "openai",
        ProfileKind::Anthropic => "anthropic",
        ProfileKind::Gemini => "gemini",
        ProfileKind::Ollama => "ollama",
        ProfileKind::Custom => "custom",
    }
}

fn fetch_profile(conn: &rusqlite::Connection, id: &str) -> AppResult<AiProfile> {
    let sql = format!("SELECT {PROFILE_COLS} FROM ai_profiles WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_profile).map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found(format!("no AI profile with id {id}"))
        }
        other => other.into(),
    })
}

fn resolve_profile(
    state: &State<'_, AppState>,
    profile_id: Option<&str>,
) -> AppResult<AiProfile> {
    let conn = app_conn(state)?;
    match profile_id {
        Some(id) => fetch_profile(&conn, id),
        None => {
            let sql = format!(
                "SELECT {PROFILE_COLS} FROM ai_profiles
                 ORDER BY is_default DESC, created_at ASC LIMIT 1"
            );
            conn.query_row(&sql, [], row_to_profile).map_err(|err| match err {
                rusqlite::Error::QueryReturnedNoRows => AppError::validation(
                    "no AI profile yet — add one in the chat panel (Ollama works with no key)",
                ),
                other => other.into(),
            })
        }
    }
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_ai_profiles(state: State<'_, AppState>) -> AppResult<Vec<AiProfile>> {
    let conn = app_conn(&state)?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {PROFILE_COLS} FROM ai_profiles ORDER BY is_default DESC, name"
    ))?;
    let rows = stmt.query_map([], row_to_profile)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn save_ai_profile(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    kind: String,
    base_url: String,
    model: String,
    temperature: f64,
    max_tokens: u32,
) -> AppResult<AiProfile> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("the profile needs a name"));
    }
    let parsed_kind = match kind.as_str() {
        "anthropic" => ProfileKind::Anthropic,
        "gemini" => ProfileKind::Gemini,
        "ollama" => ProfileKind::Ollama,
        "custom" => ProfileKind::Custom,
        "openai" => ProfileKind::Openai,
        _ => {
            return Err(AppError::validation(format!("unknown provider \"{kind}\"")));
        }
    };
    if parsed_kind == ProfileKind::Custom && base_url.trim().is_empty() {
        return Err(AppError::validation(
            "a custom profile needs a base URL (any OpenAI-compatible endpoint)",
        ));
    }
    let temperature = temperature.clamp(0.0, 2.0);
    let max_tokens = max_tokens.clamp(1, 8192);

    let conn = app_conn(&state)?;
    let now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
    let profile_id = match &id {
        Some(existing) => {
            // Fail early on unknown ids before writing anything.
            fetch_profile(&conn, existing)?;
            conn.execute(
                &format!(
                    "UPDATE ai_profiles
                     SET name = ?2, kind = ?3, base_url = ?4, model = ?5,
                         temperature = ?6, max_tokens = ?7, updated_at = {now}
                     WHERE id = ?1"
                ),
                params![
                    existing,
                    name,
                    kind_str(&parsed_kind),
                    base_url.trim(),
                    model.trim(),
                    temperature,
                    max_tokens as i64,
                ],
            )?;
            existing.clone()
        }
        None => {
            let new_id = ulid::Ulid::new().to_string();
            let count: i64 =
                conn.query_row("SELECT COUNT(*) FROM ai_profiles", [], |row| row.get(0))?;
            conn.execute(
                &format!(
                    "INSERT INTO ai_profiles
                       (id, name, kind, base_url, model, temperature, max_tokens,
                        is_default, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, {now}, {now})"
                ),
                params![
                    new_id,
                    name,
                    kind_str(&parsed_kind),
                    base_url.trim(),
                    model.trim(),
                    temperature,
                    max_tokens as i64,
                    // The very first profile becomes the default.
                    i64::from(count == 0),
                ],
            )?;
            new_id
        }
    };
    fetch_profile(&conn, &profile_id)
}

#[tauri::command]
pub fn delete_ai_profile(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = app_conn(&state)?;
    conn.execute("DELETE FROM ai_profiles WHERE id = ?1", params![id])?;
    credentials::delete_key(&id)?;
    Ok(())
}

#[tauri::command]
pub fn set_default_ai_profile(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = app_conn(&state)?;
    conn.execute("UPDATE ai_profiles SET is_default = 0", [])?;
    conn.execute(
        "UPDATE ai_profiles SET is_default = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
        params![id],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Keys (write-only across IPC)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn set_ai_key(profile_id: String, key: String) -> AppResult<()> {
    credentials::store_key(&profile_id, &key)
}

#[tauri::command]
pub fn has_ai_key(profile_id: String) -> AppResult<bool> {
    Ok(credentials::load_key(&profile_id)?.is_some())
}

#[tauri::command]
pub fn clear_ai_key(profile_id: String) -> AppResult<()> {
    credentials::delete_key(&profile_id)
}

#[tauri::command]
pub fn key_backend(profile_id: String) -> AppResult<String> {
    Ok(credentials::backend_label(&profile_id).to_string())
}

// ---------------------------------------------------------------------------
// Probes & detection
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn test_ai_profile(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<ProfileTest> {
    let conn = app_conn(&state)?;
    let profile = fetch_profile(&conn, &id)?;
    let key = credentials::load_key(&profile.id)?;
    let started = Instant::now();
    let (ok, detail) = providers::test_profile(
        profile.kind,
        &profile.base_url,
        &profile.model,
        key.as_deref(),
    )
    .await;
    Ok(ProfileTest {
        ok,
        detail,
        latency_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn detect_ollama() -> OllamaStatus {
    providers::detect_ollama().await
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

fn cancels() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REGISTRY.get_or_init(Default::default)
}

#[tauri::command]
pub fn cancel_chat_stream(request_id: String) {
    if let Ok(registry) = cancels().lock() {
        if let Some(flag) = registry.get(&request_id) {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

// ---------------------------------------------------------------------------
// Conversations (several chats per book) + message editing
// ---------------------------------------------------------------------------

const CONVERSATION_COLS: &str =
    "c.id, c.title, c.created_at, c.updated_at,
     (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id)";

fn row_to_conversation(row: &rusqlite::Row) -> rusqlite::Result<AiConversation> {
    Ok(AiConversation {
        id: row.get(0)?,
        title: row.get(1)?,
        created_at: row.get(2)?,
        updated_at: row.get(3)?,
        message_count: row.get(4)?,
    })
}

fn fetch_conversation(
    conn: &rusqlite::Connection,
    id: &str,
) -> AppResult<AiConversation> {
    conn.query_row(
        &format!(
            "SELECT {CONVERSATION_COLS} FROM ai_conversations c WHERE c.id = ?1"
        ),
        params![id],
        row_to_conversation,
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::not_found("that conversation no longer exists")
        }
        other => AppError::from(other),
    })
}

/// Resolve the conversation a turn belongs to. `None` starts a new one;
/// an id that no longer exists (deleted while the frontend still had it
/// selected) is re-created as an empty shell so the turn is never lost.
fn ensure_conversation(conn: &rusqlite::Connection, id: Option<&str>) -> AppResult<String> {
    if let Some(id) = id {
        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM ai_conversations WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )?;
        if exists > 0 {
            return Ok(id.to_string());
        }
        conn.execute(
            "INSERT OR IGNORE INTO ai_conversations (id) VALUES (?1)",
            params![id],
        )?;
        return Ok(id.to_string());
    }
    let id = ulid::Ulid::new().to_string();
    conn.execute(
        "INSERT INTO ai_conversations (id) VALUES (?1)",
        params![id],
    )?;
    Ok(id)
}

/// Name an untitled conversation after its first message (truncated).
fn auto_title(conn: &rusqlite::Connection, conversation_id: &str, question: &str) {
    let _ = conn.execute(
        "UPDATE ai_conversations
            SET title = substr(?2, 1, 60)
          WHERE id = ?1 AND title = ''",
        params![conversation_id, question],
    );
}

fn touch_conversation(conn: &rusqlite::Connection, conversation_id: &str) {
    let _ = conn.execute(
        "UPDATE ai_conversations
            SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ?1",
        params![conversation_id],
    );
}

#[tauri::command]
pub fn list_conversations(root: String) -> AppResult<Vec<AiConversation>> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {CONVERSATION_COLS} FROM ai_conversations c
         ORDER BY c.updated_at DESC, c.id DESC"
    ))?;
    let rows = stmt.query_map([], row_to_conversation)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

#[tauri::command]
pub fn create_conversation(root: String, title: Option<String>) -> AppResult<AiConversation> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    let id = ulid::Ulid::new().to_string();
    conn.execute(
        "INSERT INTO ai_conversations (id, title) VALUES (?1, ?2)",
        params![id, title.map(|t| t.trim().to_string()).unwrap_or_default()],
    )?;
    fetch_conversation(&conn, &id)
}

#[tauri::command]
pub fn rename_conversation(root: String, id: String, title: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    let changed = conn.execute(
        "UPDATE ai_conversations SET title = ?2 WHERE id = ?1",
        params![id, title.trim()],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("that conversation no longer exists"));
    }
    Ok(())
}

#[tauri::command]
pub fn delete_conversation(root: String, id: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    // Explicit delete first: the FK cascade covers it too, but being
    // explicit keeps the intent obvious and works even on connections
    // opened without `foreign_keys`.
    conn.execute("DELETE FROM ai_messages WHERE conversation_id = ?1", params![id])?;
    conn.execute("DELETE FROM ai_conversations WHERE id = ?1", params![id])?;
    Ok(())
}

#[tauri::command]
pub fn list_chat_messages(root: String, conversation_id: String) -> AppResult<Vec<AiMessage>> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    let mut stmt = conn.prepare(
        "SELECT id, role, content, context_tokens, created_at
         FROM ai_messages WHERE conversation_id = ?1
         ORDER BY created_at, id",
    )?;
    let rows = stmt.query_map(params![conversation_id], |row| {
        Ok(AiMessage {
            id: row.get(0)?,
            role: row.get(1)?,
            content: row.get(2)?,
            context_tokens: row.get(3)?,
            created_at: row.get(4)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

#[tauri::command]
pub fn update_chat_message(root: String, id: String, content: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    // Only the author's own turns are editable. An edited assistant message
    // would later be reloaded and forwarded as role='assistant' content —
    // effectively rewriting the model's voice into higher-priority
    // instructions (code-scanning review, PR #13).
    let role: Option<String> = conn
        .query_row(
            "SELECT role FROM ai_messages WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .ok();
    match role.as_deref() {
        None => return Err(AppError::not_found("that message no longer exists")),
        Some("user") => {}
        Some(_) => {
            return Err(AppError::validation(
                "only your own messages can be edited",
            ))
        }
    }
    let changed = conn.execute(
        "UPDATE ai_messages SET content = ?2 WHERE id = ?1",
        params![id, content],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("that message no longer exists"));
    }
    Ok(())
}

#[tauri::command]
pub fn delete_chat_message(root: String, id: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute("DELETE FROM ai_messages WHERE id = ?1", params![id])?;
    Ok(())
}

#[tauri::command]
pub fn clear_chat(root: String, conversation_id: String) -> AppResult<()> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    conn.execute(
        "DELETE FROM ai_messages WHERE conversation_id = ?1",
        params![conversation_id],
    )?;
    Ok(())
}

#[tauri::command]
pub fn preview_context(
    root: String,
    question: String,
    conversation_id: Option<String>,
) -> AppResult<ContextPreview> {
    let conn = open_project_conn(&expand_tilde(&root))?;
    // No explicit conversation: preview against the most recent one so the
    // token estimate matches what sending would actually cost.
    let scoped = match conversation_id {
        Some(id) => Some(id),
        None => conn
            .query_row(
                "SELECT id FROM ai_conversations
                 ORDER BY updated_at DESC, id DESC LIMIT 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .ok(),
    };
    let history = load_history(&conn, scoped.as_deref())?;
    context::build(context::ContextInput {
        root: root.as_str(),
        question: question.as_str(),
        history: &history,
    })
}

/// The last `HISTORY_TURNS` messages of one conversation, oldest first.
/// `None` (or an unknown conversation) means no history at all.
fn load_history(
    conn: &rusqlite::Connection,
    conversation_id: Option<&str>,
) -> AppResult<Vec<(String, String)>> {
    let Some(conversation_id) = conversation_id else {
        return Ok(Vec::new());
    };
    let mut stmt = conn.prepare(
        "SELECT role, content FROM ai_messages
         WHERE conversation_id = ?1
         ORDER BY created_at DESC, id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![conversation_id, HISTORY_TURNS], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut turns: Vec<(String, String)> = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(AppError::from)?;
    turns.reverse(); // Oldest first, as providers expect.
    Ok(turns)
}

/// Stream one book-aware chat turn. Deltas flow over `channel`; the finished
/// (or cancelled) exchange is persisted and returned as a [`ChatTurn`].
#[tauri::command]
pub async fn chat_stream(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    request_id: String,
    content: String,
    conversation_id: Option<String>,
    channel: Channel<AiChunk>,
) -> AppResult<ChatTurn> {
    let question = content.trim().to_string();
    if question.is_empty() {
        return Err(AppError::validation("the message is empty"));
    }

    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;
    let root_path = expand_tilde(&root);

    // Cancellation flag for this request.
    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let conn = open_project_conn(&root_path)?;
    // `None` starts a fresh conversation; the id comes back in ChatTurn so
    // the frontend can adopt it.
    let conversation = ensure_conversation(&conn, conversation_id.as_deref())?;
    let history = load_history(&conn, Some(&conversation))?;
    let preview = context::build(context::ContextInput {
        root: root.as_str(),
        question: question.as_str(),
        history: &history,
    })?;

    let user_id = ulid::Ulid::new().to_string();
    conn.execute(
        "INSERT INTO ai_messages (id, role, content, context_tokens, conversation_id, created_at)
         VALUES (?1, 'user', ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        params![
            user_id,
            question,
            preview.estimated_tokens as i64,
            conversation
        ],
    )?;
    auto_title(&conn, &conversation, &question);

    let client = providers::chat_client()?;
    let history_messages: Vec<providers::ChatMessage> = history
        .iter()
        .map(|(role, text)| providers::ChatMessage {
            role: role.clone(),
            content: text.clone(),
        })
        .collect();
    let chat_request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: profile.temperature,
        max_tokens: profile.max_tokens,
        system: preview.system.as_str(),
        history: &history_messages,
        question: question.as_str(),
    };

    let started = Instant::now();
    let mut collected = String::new();
    let result = providers::stream_chat(&client, &chat_request, |delta| {
        collected.push_str(delta);
        channel
            .send(AiChunk::Delta {
                text: delta.to_string(),
            })
            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
        // Cancelled from the frontend? Stop pulling from the network.
        Ok(flag.load(Ordering::SeqCst))
    })
    .await;

    let aborted = flag.load(Ordering::SeqCst);
    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    let (text, _cancelled) = match result {
        Ok(pair) => pair,
        Err(err) => {
            // Keep whatever streamed before the failure; the user sees it.
            if !collected.is_empty() {
                let _ = persist_assistant(
                    &conn,
                    &conversation,
                    &collected,
                    preview.estimated_tokens,
                );
            }
            touch_conversation(&conn, &conversation);
            let _ = channel.send(AiChunk::Error {
                message: err.to_string(),
            });
            return Err(err);
        }
    };

    let assistant_id = persist_assistant(&conn, &conversation, &text, preview.estimated_tokens)?;
    touch_conversation(&conn, &conversation);
    let elapsed_ms = started.elapsed().as_millis() as u64;
    channel.send(AiChunk::Done {
        message_id: assistant_id.clone(),
        context_tokens: preview.estimated_tokens as u32,
        elapsed_ms,
    })
    .map_err(|err| AppError::ai(format!("channel: {err}")))?;

    Ok(ChatTurn {
        conversation_id: conversation,
        user_message_id: user_id,
        assistant_message_id: assistant_id,
        context_tokens: preview.estimated_tokens as u32,
        elapsed_ms,
        aborted,
    })
}

fn persist_assistant(
    conn: &rusqlite::Connection,
    conversation_id: &str,
    text: &str,
    context_tokens: usize,
) -> AppResult<String> {
    let id = ulid::Ulid::new().to_string();
    conn.execute(
        "INSERT INTO ai_messages (id, role, content, context_tokens, conversation_id, created_at)
         VALUES (?1, 'assistant', ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        params![id, text, context_tokens as i64, conversation_id],
    )?;
    Ok(id)
}

// ---------------------------------------------------------------------------
// Style DNA (lives in project.json — it belongs to the book)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_style_dna(root: String) -> AppResult<String> {
    let meta = crate::commands::project::read_meta(&expand_tilde(&root))?;
    Ok(meta.style_dna.unwrap_or_default())
}

#[tauri::command]
pub fn set_style_dna(root: String, dna: String) -> AppResult<()> {
    let root_path = expand_tilde(&root);
    let mut meta = crate::commands::project::read_meta(&root_path)?;
    let trimmed = dna.trim();
    meta.style_dna = if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    };
    meta.updated_at =
        chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    crate::commands::project::write_meta(&root_path, &meta)
}
// ---------------------------------------------------------------------------
// Editor AI tools (Phase 7): transforms, continue-writing, Tier 2 audit
// ---------------------------------------------------------------------------

fn transform_instruction(action: &str) -> AppResult<&'static str> {
    Ok(match action {
        "rephrase" => "Rewrite the passage so it reads differently while keeping its meaning, voice, and point of view. Add no events, remove none.",
        "shorten" => "Tighten the passage: cut redundancy and dead weight, keep every necessary beat. Return no more than 80% of the original length.",
        "expand" => "Expand the passage with concrete sensory detail and interiority consistent with what is already there. Contradict nothing.",
        "grammar" => "Correct grammar, spelling, and punctuation only. Do not restyle or reword beyond what correctness requires.",
        "formal" => "Rewrite in a more formal register, keeping meaning and voice intact.",
        "plain" => "Rewrite in plainer, colder prose: fewer modifiers, stronger verbs. Keep the meaning intact.",
        "summarize" => "Summarize the passage in two to four sentences of plain prose. No bullets, no headings.",
        // Writing toolkit: craft-level passes over the selection.
        "dialogue" => "Rewrite the dialogue so each speaker sounds distinct in rhythm, word choice, and turn-taking — one voice per character. Keep every event and every piece of information in the exchange.",
        "description" => "Sharpen the description: swap vague or generic detail for concrete, specific sensory observation that serves mood or character. Add no events and contradict nothing.",
        "tension" => "Raise the tension of the passage: tighten the beats, sharpen the stakes, and let an undercurrent of conflict run beneath the surface. Change what happens not at all.",
        "emotion" => "Deepen the emotional impact: ground feeling in physical sensation and precise action rather than naming emotions, and keep it clear of melodrama. The events stay the same.",
        "showtelling" => "Rewrite the passage's telling moments as showing: act the emotions and realizations out through behavior, dialogue, and sensory detail instead of stating them. Keep the meaning identical.",
        "filters" => "Remove filter words — saw, heard, felt, noticed, realized, watched, seemed, and their kin — so the reader stands inside the scene instead of behind the narrator's eyes. Change nothing else.",
        "active" => "Convert passive voice to active where it strengthens the prose; keep passives that are deliberate because the actor is unknown or irrelevant. Meaning unchanged.",
        "pacing" => "Adjust the pacing: vary sentence length and paragraph rhythm so the prose hurries where it should rush and slows where it should land. Keep every event and beat.",
        other => return Err(AppError::validation(format!("unknown action \"{other}\""))),
    })
}

fn style_dna_or_empty(root: &str) -> AppResult<Option<String>> {
    let meta = crate::commands::project::read_meta(&expand_tilde(root))?;
    Ok(meta.style_dna.filter(|s| !s.trim().is_empty()))
}

/// Bubble-menu transform: streams the rewritten selection over the channel
/// and returns the final text. Nothing is persisted — the editor decides.
#[tauri::command]
pub async fn ai_transform(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    action: String,
    selection: String,
    request_id: String,
    channel: Channel<AiChunk>,
) -> AppResult<String> {
    let instruction = transform_instruction(&action)?;
    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;
    let dna = style_dna_or_empty(&root)?;

    let mut system = String::from(
        "You are a line editor working inside a novelist's manuscript.",
    );
    if let Some(dna) = dna.as_deref() {
        system.push_str(&format!(
            "\nThe book's Style DNA — keep this voice:\n{dna}"
        ));
    }
    system.push_str(&format!(
        "\n\n{instruction}\nReturn only the rewritten text — no quotation marks around it, no commentary, no markdown."
    ));

    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let client = providers::chat_client()?;
    let request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: profile.temperature,
        max_tokens: profile.max_tokens,
        system: system.as_str(),
        history: &[],
        question: selection.as_str(),
    };

    let mut collected = String::new();
    let result = providers::stream_chat(&client, &request, |delta| {
        collected.push_str(delta);
        channel
            .send(AiChunk::Delta {
                text: delta.to_string(),
            })
            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
        Ok(flag.load(Ordering::SeqCst))
    })
    .await;

    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    let (text, _cancelled) = result?;
    Ok(text)
}

/// Continue-writing: streams a ghost continuation of `preceding` (the tail
/// of the current scene). Not persisted — acceptance is an editor action.
#[tauri::command]
pub async fn continue_writing(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    preceding: String,
    request_id: String,
    channel: Channel<AiChunk>,
) -> AppResult<String> {
    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;
    let meta = crate::commands::project::read_meta(&expand_tilde(&root))?;
    let dna = meta.style_dna.filter(|s| !s.trim().is_empty());

    // The model needs the recent prose, not the whole book: last ~2400 chars.
    let tail: String = preceding
        .chars()
        .rev()
        .take(2400)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    if tail.trim().is_empty() {
        return Err(AppError::validation(
            "write a few lines first — there is nothing to continue from",
        ));
    }

    let mut system = String::from(
        "You are continuing a novelist's manuscript. Continue the prose from \
         exactly where it stops: same voice, tense, and point of view; same \
         story world. Write only the continuation — prose only, no titles, \
         no summaries of what comes next, no commentary. Begin immediately \
         with the next sentence.",
    );
    if let Some(dna) = dna.as_deref() {
        system.push_str(&format!("\n\nThe book's Style DNA:\n{dna}"));
    }
    system.push_str(&format!(
        "\n\nThe novel: \"{}\" by {}.",
        meta.title, meta.author
    ));

    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let client = providers::chat_client()?;
    let request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: profile.temperature,
        max_tokens: profile.max_tokens.min(1200),
        system: system.as_str(),
        history: &[],
        question: tail.as_str(),
    };

    let mut collected = String::new();
    let result = providers::stream_chat(&client, &request, |delta| {
        collected.push_str(delta);
        channel
            .send(AiChunk::Delta {
                text: delta.to_string(),
            })
            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
        Ok(flag.load(Ordering::SeqCst))
    })
    .await;

    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    let (text, _cancelled) = result?;
    Ok(text)
}

/// Tier 2 audit: the model reads the passage and returns validated JSON
/// spans. Raw deltas stream over the channel (progress); the resolved value
/// is the parsed finding list. Garbage output becomes a kind error, never
/// a crash.
#[tauri::command]
pub async fn audit_prose(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    text: String,
    request_id: String,
    channel: Channel<AiChunk>,
) -> AppResult<Vec<AuditFinding>> {
    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;
    let dna = style_dna_or_empty(&root)?;
    let system = crate::ai::audit::audit_system_prompt(dna.as_deref());

    // One audit reads at most ~24k characters (~6k tokens).
    let capped: String = text.chars().take(24_000).collect();
    if capped.trim().is_empty() {
        return Err(AppError::validation("the page is empty"));
    }

    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let client = providers::chat_client()?;
    let request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: 0.3,
        max_tokens: 2048,
        system: system.as_str(),
        history: &[],
        question: capped.as_str(),
    };

    let mut collected = String::new();
    let result = providers::stream_chat(&client, &request, |delta| {
        collected.push_str(delta);
        channel
            .send(AiChunk::Delta {
                text: delta.to_string(),
            })
            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
        Ok(flag.load(Ordering::SeqCst))
    })
    .await;

    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    let (raw, cancelled) = result?;
    if cancelled {
        return Err(AppError::validation("audit cancelled"));
    }
    crate::ai::audit::parse_findings(&raw)
}

/// Suggest scene→beat placements for the current blueprint: one LLM call
/// over the beats and the binder's scenes; every id is validated against
/// those lists before a suggestion can reach the UI.
#[tauri::command]
pub async fn plot_suggest_assignments(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
) -> AppResult<Vec<PlotSuggestion>> {
    let root_path = expand_tilde(&root);
    let conn = open_project_conn(&root_path)?;

    // Scoped so the statements drop before the await — `Statement` is not
    // `Send` and the command future must be.
    let beats: Vec<(String, String, String)> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, intent FROM plot_beats
             ORDER BY position ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    if beats.is_empty() {
        return Err(AppError::validation(
            "build a plot blueprint before asking for placements",
        ));
    }

    let scenes: Vec<(String, String, String)> = {
        let mut stmt = conn.prepare(
            "SELECT id, title, synopsis FROM documents
              WHERE deleted_at IS NULL AND doc_type IN ('scene', 'chapter')
              ORDER BY sort_order ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    if scenes.is_empty() {
        return Err(AppError::validation(
            "the book has no scenes to place yet",
        ));
    }

    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;

    let payload = serde_json::json!({
        "beats": beats
            .iter()
            .map(|(id, name, intent)| serde_json::json!({
                "id": id, "name": name, "intent": intent
            }))
            .collect::<Vec<_>>(),
        "scenes": scenes
            .iter()
            .map(|(id, title, synopsis)| serde_json::json!({
                "id": id, "title": title, "synopsis": synopsis
            }))
            .collect::<Vec<_>>(),
    })
    .to_string();

    let system = crate::ai::plot::plot_system_prompt();
    let client = providers::chat_client()?;
    let request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: 0.2,
        max_tokens: 1500,
        system: system.as_str(),
        history: &[],
        question: payload.as_str(),
    };
    let (raw, _cancelled) = providers::stream_chat(&client, &request, |_delta| Ok(false)).await?;

    let known_documents: Vec<String> = scenes.iter().map(|(id, _, _)| id.clone()).collect();
    let known_beats: Vec<String> = beats.iter().map(|(id, _, _)| id.clone()).collect();
    crate::ai::plot::parse_suggestions(&raw, &known_documents, &known_beats)
}

/// The editorial board roster: the seats the UI offers, in roster order.
#[tauri::command]
pub fn list_board_members() -> AppResult<Vec<BoardMember>> {
    Ok(crate::ai::board::KNOWN_SEATS
        .iter()
        .map(|id| BoardMember {
            id: id.to_string(),
            name: crate::ai::board::member_name(id).to_string(),
        })
        .collect())
}

/// Convene the editorial board on a passage: each seat reviews it in turn
/// through the shared findings contract, streaming its notes over the
/// channel as they land. Seats are independent calls — one noisy or failing
/// seat never sinks the others; only a total failure (or cancellation
/// before any note) comes back as an error.
#[tauri::command]
pub async fn editorial_board(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    text: String,
    personas: Vec<String>,
    request_id: String,
    channel: Channel<BoardFinding>,
) -> AppResult<Vec<BoardFinding>> {
    let seats = crate::ai::board::resolve_seats(&personas)?;
    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;
    let dna = style_dna_or_empty(&root)?;

    // Same read cap as one audit (~6k tokens per seat).
    let capped: String = text.chars().take(24_000).collect();
    if capped.trim().is_empty() {
        return Err(AppError::validation("the page is empty"));
    }

    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let client = providers::chat_client()?;
    let mut notes: Vec<BoardFinding> = Vec::new();
    let mut first_error: Option<AppError> = None;

    for seat in &seats {
        if flag.load(Ordering::SeqCst) {
            break;
        }
        let system = crate::ai::board::seat_system_prompt(seat, dna.as_deref())?;
        let request = providers::ChatRequest {
            kind: profile.kind,
            base_url: profile.base_url.as_str(),
            model: profile.model.as_str(),
            api_key: api_key.as_deref(),
            temperature: 0.3,
            max_tokens: 2048,
            system: system.as_str(),
            history: &[],
            question: capped.as_str(),
        };

        let result = providers::stream_chat(&client, &request, |_delta| {
            Ok(flag.load(Ordering::SeqCst))
        })
        .await;

        match result {
            // The author stopped the board mid-seat: keep what arrived.
            Ok((_raw, true)) => break,
            Ok((raw, false)) => match crate::ai::audit::parse_findings(&raw) {
                Ok(findings) => {
                    for finding in findings.into_iter().take(crate::ai::board::MAX_PER_SEAT) {
                        let note = BoardFinding {
                            editor: seat.clone(),
                            finding,
                        };
                        channel
                            .send(note.clone())
                            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
                        notes.push(note);
                    }
                }
                Err(err) => {
                    if first_error.is_none() {
                        first_error = Some(err);
                    }
                }
            },
            Err(err) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
            }
        }
    }

    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    if notes.is_empty() {
        if flag.load(Ordering::SeqCst) {
            return Err(AppError::validation("audit cancelled"));
        }
        if let Some(err) = first_error {
            return Err(err);
        }
    }
    Ok(notes)
}

/// Assemble the canon-facts block for the continuity guardian: every Story
/// Bible entry as one line, capped so the prompt can never balloon. An empty
/// Story Bible is a kind error — there would be nothing to check against.
fn continuity_facts(root: &str) -> AppResult<String> {
    let dir = expand_tilde(root);
    let conn = open_project_conn(&dir)?;
    let mut stmt = conn.prepare(
        "SELECT name, entry_type, summary, aliases_json
           FROM codex_entries ORDER BY entry_type, name",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;

    let mut out = String::new();
    for row in rows {
        let (name, entry_type, summary, aliases_json) = row?;
        let aliases: Vec<String> = serde_json::from_str(&aliases_json).unwrap_or_default();
        let mut line = format!("- {name} ({entry_type})");
        if !aliases.is_empty() {
            line.push_str(&format!(" [aka {}]", aliases.join(", ")));
        }
        if !summary.trim().is_empty() {
            line.push_str(": ");
            line.push_str(summary.trim());
        }
        out.push_str(&line);
        out.push('\n');
        if out.len() > 8_000 {
            out.push_str("- …(truncated)\n");
            break;
        }
    }

    // Knowledge matrix: who knows which secrets. The complement is the
    // point — a character not named under an item does NOT know it, and
    // the guardian flags prose that contradicts that.
    let mut know_stmt = conn.prepare(
        "SELECT i.title, i.kind,
                COALESCE(GROUP_CONCAT(CASE WHEN s.status = 'knows' THEN c.name END), '') AS knows,
                COALESCE(GROUP_CONCAT(CASE WHEN s.status = 'suspects' THEN c.name END), '') AS suspects
           FROM knowledge_items i
           LEFT JOIN knowledge_states s ON s.item_id = i.id
           LEFT JOIN codex_entries c ON c.id = s.character_id
          GROUP BY i.id, i.title, i.kind
          ORDER BY i.kind, i.title",
    )?;
    let know_rows = know_stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    let mut knowledge = String::new();
    for row in know_rows {
        let (title, kind, knows, suspects) = row?;
        if knowledge.len() > 1_500 {
            knowledge.push_str("- …(truncated)\n");
            break;
        }
        let mut line = format!("- {kind} \"{title}\"");
        if knows.trim().is_empty() && suspects.trim().is_empty() {
            line.push_str(": no character knows it yet");
        } else {
            if !knows.trim().is_empty() {
                line.push_str(&format!(": known by {}", knows.trim()));
            }
            if !suspects.trim().is_empty() {
                line.push_str(&format!("; suspected by {}", suspects.trim()));
            }
        }
        knowledge.push_str(&line);
        knowledge.push('\n');
    }
    if !knowledge.is_empty() {
        out.push_str(
            "\nKnowledge matrix (who knows what) — a character not named \
             under an item does NOT know it:\n",
        );
        out.push_str(&knowledge);
    }

    if out.trim().is_empty() {
        return Err(AppError::validation(
            "the Story Bible is empty — add entries before running the continuity guardian",
        ));
    }
    Ok(out)
}

/// The Continuity Guardian: cross-check a passage against the Story Bible,
/// streaming progress over the channel and returning structured findings.
/// Nothing is persisted — the panel triages, the author decides.
#[tauri::command]
pub async fn continuity_check(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    text: String,
    request_id: String,
    channel: Channel<AiChunk>,
) -> AppResult<Vec<ContinuityFinding>> {
    let facts = continuity_facts(&root)?;
    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;

    // Same cap as the prose audit: one check reads at most ~24k characters.
    let capped: String = text.chars().take(24_000).collect();
    if capped.trim().is_empty() {
        return Err(AppError::validation("the page is empty"));
    }

    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let client = providers::chat_client()?;
    let system = crate::ai::continuity::system_prompt(&facts);
    let request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: 0.2,
        max_tokens: 2048,
        system: system.as_str(),
        history: &[],
        question: capped.as_str(),
    };

    let result = providers::stream_chat(&client, &request, |delta| {
        channel
            .send(AiChunk::Delta {
                text: delta.to_string(),
            })
            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
        Ok(flag.load(Ordering::SeqCst))
    })
    .await;

    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    let (raw, cancelled) = result?;
    if cancelled {
        return Err(AppError::validation("continuity check cancelled"));
    }
    crate::ai::continuity::parse_findings(&raw)
}

/// What the What-if simulator reads: the same facts the guardian gets (codex
/// + knowledge matrix), plus the binder shape — parts, chapters and scenes
/// with status, POV and synopsis, so ripples can be placed in the structure.
fn whatif_context(root: &str) -> AppResult<String> {
    let mut out = continuity_facts(root)?;

    let dir = expand_tilde(root);
    let conn = open_project_conn(&dir)?;
    let mut stmt = conn.prepare(
        "SELECT d.doc_type, d.title, d.status, d.word_count, d.synopsis, c.name
           FROM documents d
           LEFT JOIN codex_entries c ON c.id = d.pov_character_id
          WHERE d.deleted_at IS NULL AND d.doc_type != 'research'
          ORDER BY d.sort_order, d.id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, Option<String>>(5)?,
        ))
    })?;

    let mut outline = String::from("\nBook outline (structure at a glance):\n");
    let mut lines = 0u32;
    for row in rows {
        let (doc_type, title, status, word_count, synopsis, pov) = row?;
        if lines >= 120 || outline.len() > 14_000 {
            outline.push_str("- …(truncated)\n");
            break;
        }
        let indent = match doc_type.as_str() {
            "part" => "",
            "chapter" => "  ",
            _ => "    ",
        };
        outline.push_str(&format!("{indent}- {doc_type}: {title}"));
        if let Some(pov) = pov.as_deref().filter(|p| !p.trim().is_empty()) {
            outline.push_str(&format!(" (POV: {pov})"));
        }
        outline.push_str(&format!(" [{status}, {word_count}w]"));
        let synopsis = synopsis.trim();
        if !synopsis.is_empty() {
            outline.push_str(": ");
            outline.extend(synopsis.chars().take(200));
        }
        outline.push('\n');
        lines += 1;
    }
    out.push_str(&outline);
    Ok(out)
}

/// The What-if simulator: pose a hypothetical change to the story, get
/// structured ripple effects back. Streams progress over the channel like
/// the guardian does; nothing is persisted — the author triages in the panel.
#[tauri::command]
pub async fn whatif_simulate(
    state: State<'_, AppState>,
    root: String,
    profile_id: Option<String>,
    hypothesis: String,
    request_id: String,
    channel: Channel<AiChunk>,
) -> AppResult<Vec<WhatIfEffect>> {
    let facts = whatif_context(&root)?;
    let profile = resolve_profile(&state, profile_id.as_deref())?;
    let api_key = credentials::load_key(&profile.id)?;

    // The hypothesis is a question, not a chapter: 2k characters is plenty.
    let capped: String = hypothesis.chars().take(2_000).collect();
    if capped.trim().is_empty() {
        return Err(AppError::validation("pose a hypothesis first"));
    }

    let flag = Arc::new(AtomicBool::new(false));
    cancels()
        .lock()
        .map_err(|_| AppError::ai("cancellation registry unavailable"))?
        .insert(request_id.clone(), Arc::clone(&flag));

    let client = providers::chat_client()?;
    let system = crate::ai::whatif::system_prompt(&facts);
    let request = providers::ChatRequest {
        kind: profile.kind,
        base_url: profile.base_url.as_str(),
        model: profile.model.as_str(),
        api_key: api_key.as_deref(),
        temperature: 0.4,
        max_tokens: 2048,
        system: system.as_str(),
        history: &[],
        question: capped.as_str(),
    };

    let result = providers::stream_chat(&client, &request, |delta| {
        channel
            .send(AiChunk::Delta {
                text: delta.to_string(),
            })
            .map_err(|err| AppError::ai(format!("channel: {err}")))?;
        Ok(flag.load(Ordering::SeqCst))
    })
    .await;

    if let Ok(mut registry) = cancels().lock() {
        registry.remove(&request_id);
    }

    let (raw, cancelled) = result?;
    if cancelled {
        return Err(AppError::validation("simulation cancelled"));
    }
    crate::ai::whatif::parse_effects(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A throwaway novel folder that `open_project_conn` accepts.
    fn temp_project() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("skribsto-ai-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&dir).unwrap();
        // A complete ProjectMeta: anything that reads the manifest strictly
        // (title/author/created_at/updated_at) must not trip over fixtures.
        std::fs::write(
            dir.join("project.json"),
            r#"{"title":"Test Novel","author":"CI","createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        dir
    }

    #[test]
    fn conversations_are_isolated_and_messages_are_editable() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        assert!(list_conversations(root.clone()).unwrap().is_empty());

        let named = create_conversation(root.clone(), Some("Plot ideas".into())).unwrap();
        assert_eq!(named.title, "Plot ideas");
        let unnamed = create_conversation(root.clone(), None).unwrap();
        assert_eq!(unnamed.title, "");

        let mut titles: Vec<String> = list_conversations(root.clone())
            .unwrap()
            .into_iter()
            .map(|conversation| conversation.title)
            .collect();
        titles.sort();
        assert_eq!(titles, vec!["".to_string(), "Plot ideas".to_string()]);

        // Messages in one conversation must never leak into another.
        {
            let conn = open_project_conn(&dir).unwrap();
            conn.execute(
                "INSERT INTO ai_messages (id, role, content, conversation_id)
                 VALUES ('m1', 'user', 'What about the twin?', ?1)",
                params![named.id],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ai_messages (id, role, content, conversation_id)
                 VALUES ('m2', 'assistant', 'Good question.', ?1)",
                params![named.id],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ai_messages (id, role, content, conversation_id)
                 VALUES ('m3', 'user', 'Unrelated thought.', ?1)",
                params![unnamed.id],
            )
            .unwrap();
        }

        assert_eq!(list_chat_messages(root.clone(), named.id.clone()).unwrap().len(), 2);
        assert_eq!(
            list_chat_messages(root.clone(), unnamed.id.clone()).unwrap().len(),
            1
        );

        update_chat_message(root.clone(), "m1".into(), "What about the twins?".into()).unwrap();
        let edited = list_chat_messages(root.clone(), named.id.clone()).unwrap();
        assert_eq!(edited[0].content, "What about the twins?");

        delete_chat_message(root.clone(), "m2".into()).unwrap();
        assert_eq!(
            list_chat_messages(root.clone(), named.id.clone()).unwrap().len(),
            1
        );

        rename_conversation(root.clone(), named.id.clone(), "Twin arc".into()).unwrap();
        assert!(rename_conversation(root.clone(), "nope".into(), "x".into()).is_err());

        clear_chat(root.clone(), unnamed.id.clone()).unwrap();
        assert!(list_chat_messages(root.clone(), unnamed.id.clone()).unwrap().is_empty());

        delete_conversation(root.clone(), named.id.clone()).unwrap();
        let left = list_conversations(root.clone()).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].id, unnamed.id);
        assert!(list_chat_messages(root, named.id).unwrap().is_empty());
    }

    #[test]
    fn migration_four_gathers_legacy_messages() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();

        // Build a database as v0.1.5 would have left it: schema version 3
        // with a flat transcript and no conversations.
        let db_path = crate::commands::project::project_db_path(&dir);
        std::fs::create_dir_all(db_path.parent().unwrap()).unwrap();
        {
            let conn = rusqlite::Connection::open(&db_path).unwrap();
            for migration in &crate::db::MIGRATIONS[..3] {
                conn.execute_batch(migration.sql).unwrap();
            }
            conn.pragma_update(None, "user_version", 3).unwrap();
            conn.execute(
                "INSERT INTO ai_messages (id, role, content)
                 VALUES ('legacy-1', 'user', 'Chapter one begins in the rain')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ai_messages (id, role, content)
                 VALUES ('legacy-2', 'assistant', 'Understood.')",
                [],
            )
            .unwrap();
        }

        // Reopening through the normal path runs migration 4: the old rows
        // land in one legacy conversation titled after the first question.
        let conversations = list_conversations(root.clone()).unwrap();
        assert_eq!(conversations.len(), 1);
        assert_eq!(conversations[0].id, "legacy");
        assert_eq!(conversations[0].title, "Chapter one begins in the rain");
        assert_eq!(conversations[0].message_count, 2);

        let messages = list_chat_messages(root.clone(), "legacy".into()).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].role, "user");

        // Deleting it takes its messages along.
        delete_conversation(root.clone(), "legacy".into()).unwrap();
        assert!(list_conversations(root.clone()).unwrap().is_empty());
        assert!(list_chat_messages(root, "legacy".into()).unwrap().is_empty());
    }

    #[test]
    fn fresh_projects_start_without_conversations() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        // Opening migrates to the latest schema; an empty book must not get
        // a phantom legacy conversation.
        assert!(list_conversations(root).unwrap().is_empty());
    }

    #[test]
    fn every_bubble_action_has_an_instruction() {
        // Mirrors the TransformAction union in src/types/index.ts and the
        // ACTIONS array in AiBubbleMenu.tsx — if one side grows without the
        // others, this fails.
        for action in [
            "rephrase",
            "shorten",
            "expand",
            "grammar",
            "formal",
            "plain",
            "summarize",
            "dialogue",
            "description",
            "tension",
            "emotion",
            "showtelling",
            "filters",
            "active",
            "pacing",
        ] {
            assert!(
                transform_instruction(action).is_ok(),
                "missing instruction for \"{action}\""
            );
        }
        assert!(transform_instruction("nonsense").is_err());
    }

    #[test]
    fn only_user_messages_are_editable() {
        // Code-scanning review, PR #13: an edited assistant turn would be
        // re-sent as role='assistant' content — the model's voice rewritten
        // into instructions. The command must refuse it.
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        let conv = create_conversation(root.clone(), None).unwrap();
        {
            let conn = open_project_conn(&expand_tilde(&root)).unwrap();
            conn.execute(
                "INSERT INTO ai_messages (id, role, content, conversation_id)
                 VALUES ('u1', 'user', 'mine', ?1), ('a1', 'assistant', 'theirs', ?1)",
                params![conv.id],
            )
            .unwrap();
        }
        update_chat_message(root.clone(), "u1".into(), "edited mine".into()).unwrap();
        assert!(update_chat_message(root.clone(), "a1".into(), "hijack".into()).is_err());
        let conn = open_project_conn(&expand_tilde(&root)).unwrap();
        let content: String = conn
            .query_row("SELECT content FROM ai_messages WHERE id = 'a1'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(content, "theirs");
        // Unknown ids stay a not-found, not a silent no-op.
        assert!(update_chat_message(root, "ghost".into(), "x".into()).is_err());
    }

    #[test]
    fn continuity_facts_carries_the_knowledge_matrix() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        {
            let conn = open_project_conn(&expand_tilde(&root)).unwrap();
            for (id, name) in [("c1", "Elara"), ("c2", "Corvin")] {
                conn.execute(
                    "INSERT INTO codex_entries
                       (id, entry_type, name, aliases_json, summary, traits_json, notes,
                        inject_mode, file_path)
                     VALUES (?1, 'character', ?2, '[]', '', '{}', '', 'onMention', ?3)",
                    params![id, name, format!("codex/{id}.md")],
                )
                .unwrap();
            }
            conn.execute(
                "INSERT INTO knowledge_items (id, title, kind, summary)
                 VALUES ('k1', 'The letter was forged', 'secret', '')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO knowledge_items (id, title, kind, summary)
                 VALUES ('k2', 'The coast floods at dawn', 'fact', '')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO knowledge_states (item_id, character_id, status)
                 VALUES ('k1', 'c1', 'knows'), ('k1', 'c2', 'suspects')",
                [],
            )
            .unwrap();
        }
        let facts = continuity_facts(&root).unwrap();
        assert!(facts.contains("Knowledge matrix"));
        assert!(facts.contains("does NOT know it"));
        assert!(facts.contains("- secret \"The letter was forged\": known by Elara; suspected by Corvin"));
        assert!(facts.contains("- fact \"The coast floods at dawn\": no character knows it yet"));
    }

    #[test]
    fn whatif_context_carries_facts_plus_the_binder_outline() {
        let dir = temp_project();
        let root = dir.to_string_lossy().to_string();
        {
            let conn = open_project_conn(&expand_tilde(&root)).unwrap();
            conn.execute(
                "INSERT INTO codex_entries
                   (id, entry_type, name, aliases_json, summary, traits_json, notes,
                    inject_mode, file_path)
                 VALUES ('c1', 'character', 'Elara', '[]', 'the heir', '{}', '', 'onMention', 'codex/c1.md')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, status, word_count, synopsis, pov_character_id, sort_order, file_path)
                 VALUES ('p1', 'part', 'Act One', 'draft', 0, '', NULL, 1, '')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO documents (id, parent_id, doc_type, title, status, word_count, synopsis, pov_character_id, sort_order, file_path)
                 VALUES ('ch1', 'p1', 'chapter', 'The Fall', 'draft', 3200, 'Elara loses the city.', 'c1', 2, '')",
                [],
            )
            .unwrap();
            // Research notes stay out of the outline; so do trashed pages.
            conn.execute(
                "INSERT INTO documents (id, doc_type, title, status, word_count, synopsis, sort_order, file_path, deleted_at)
                 VALUES ('r1', 'research', 'Sources', 'idea', 10, 'notes', 3, '', '2024-01-01T00:00:00.000Z')",
                [],
            )
            .unwrap();
        }
        let facts = whatif_context(&root).unwrap();
        // The guardian's facts are there…
        assert!(facts.contains("- Elara (character): the heir"));
        // …plus the outline with indent, POV resolution and synopsis.
        assert!(facts.contains("Book outline"));
        assert!(facts.contains("- part: Act One [draft, 0w]"));
        assert!(facts.contains("  - chapter: The Fall (POV: Elara) [draft, 3200w]: Elara loses the city."));
        assert!(!facts.contains("Sources"));
    }
}
