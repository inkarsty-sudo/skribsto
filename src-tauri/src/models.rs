//! Wire-format models shared between Rust and TypeScript.
//!
//! CONTRACT RULE: every struct/enum here is mirrored 1:1 in
//! `src/types/index.ts`. All structs use `#[serde(rename_all = "camelCase")]`
//! so Rust `snake_case` fields cross the IPC boundary as TS `camelCase`.
//!
//! Phase 1 defines the complete data contract (documents, Story Bible,
//! snapshots, stats, diagnostics, AI chats, AI provider profiles). The command
//! surface that reads/writes these lands phase by phase; the structs are the
//! stable target both sides implement against.

#![allow(dead_code)] // Contracts are consumed by commands landing in Phases 2–7.

use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

/// Contents of a project's `project.json` (book-level metadata).
/// API keys are NEVER part of this — project folders must stay sync-safe.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMeta {
    pub title: String,
    pub author: String,
    #[serde(default)]
    pub genre: Option<String>,
    /// Default POV character id for new scenes.
    #[serde(default)]
    pub pov: Option<String>,
    #[serde(default)]
    pub tense: Option<Tense>,
    /// Extracted "Style DNA" guide injected into AI prompts (Phase 6).
    #[serde(default)]
    pub style_dna: Option<String>,
    #[serde(default)]
    pub targets: Option<WordTargets>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tense {
    Past,
    Present,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WordTargets {
    #[serde(default)]
    pub daily_words: Option<u32>,
    #[serde(default)]
    pub scene_words: Option<u32>,
    #[serde(default)]
    pub chapter_words: Option<u32>,
    #[serde(default)]
    pub book_words: Option<u32>,
}

// ---------------------------------------------------------------------------
// Documents (Binder tree: part → chapter → scene, plus research notes)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocType {
    Part,
    Chapter,
    Scene,
    Research,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocStatus {
    Idea,
    Outline,
    Draft,
    Revised,
    Final,
}

/// Row of the `documents` table. Prose lives in the `.md` file referenced by
/// `file_path`; this row is index/metadata only and is rebuildable.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub id: String, // ULID
    pub parent_id: Option<String>,
    pub doc_type: DocType,
    pub title: String,
    /// Fractional ordering key so inserts need no renumbering of siblings.
    pub sort_order: f64,
    pub status: DocStatus,
    pub pov_character_id: Option<String>,
    pub synopsis: String,
    pub word_count: u32,
    pub target_words: Option<u32>,
    /// Path relative to the project root, e.g. `manuscript/01J….md`.
    pub file_path: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

// ---------------------------------------------------------------------------
// Story Bible (Codex)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CodexEntryType {
    Character,
    Location,
    Item,
    Faction,
    Subplot,
    Custom,
}

/// How an entry participates in AI prompts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InjectMode {
    /// Always inject (e.g. protagonist, setting).
    Always,
    /// Inject only when a name/alias appears in the active text.
    OnMention,
    /// Never inject automatically.
    Never,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexEntry {
    pub id: String,
    pub entry_type: CodexEntryType,
    pub name: String,
    /// JSON array of strings: nicknames, alternate spellings, epithets.
    pub aliases_json: String,
    pub summary: String,
    /// JSON object of structured traits (key → value).
    pub traits_json: String,
    /// Rich notes (TipTap HTML).
    pub notes: String,
    pub inject_mode: InjectMode,
    /// Thumbnail/portrait path relative to `codex/assets/`.
    #[serde(default)]
    pub image_path: Option<String>,
    pub file_path: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexLink {
    pub source_id: String,
    pub target_id: String,
    pub relation_label: String,
}

// ---------------------------------------------------------------------------
// Snapshots, stats, diagnostics
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SnapshotKind {
    /// User-named snapshot.
    Manual,
    /// Periodic/size-triggered automatic snapshot.
    Auto,
    /// Taken right before a bulk AI edit.
    PreAi,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub document_id: String,
    pub label: String,
    pub content: String,
    pub word_count: u32,
    pub kind: SnapshotKind,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyStat {
    /// Local date, `YYYY-MM-DD`.
    pub date: String,
    pub words_added: u32,
    pub words_deleted: u32,
    pub net_words: i32,
    pub minutes_written: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IgnoredDiagnostic {
    pub id: String,
    pub document_id: String,
    /// e.g. `slop:tapestry`, `passive`, `filter:felt`.
    pub rule_id: String,
    /// Hash of the flagged text so the ignore survives edits elsewhere.
    pub text_hash: String,
    pub created_at: String,
}

// ---------------------------------------------------------------------------
// AI chats
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AiChatMode {
    /// Book-aware chat with FTS5 retrieval across scenes.
    Book,
    /// Roleplay interview with a Codex character.
    Character,
    /// Freeform brainstorm.
    Brainstorm,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChat {
    pub id: String,
    /// Optional grounding document (scene the chat is about).
    #[serde(default)]
    pub document_id: Option<String>,
    pub title: String,
    pub mode: AiChatMode,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AiRole {
    System,
    User,
    Assistant,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessage {
    pub id: String,
    pub chat_id: String,
    pub role: AiRole,
    pub content: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub tokens_used: Option<u32>,
    pub created_at: String,
}

// ---------------------------------------------------------------------------
// AI provider profiles (contract finalized in Phase 6)
//
// USER REQUIREMENT: the user plugs in their own provider + API key.
// `api_key_ref` is a keyring reference (Linux Secret Service), never a raw
// key, so profiles are safe to export; keys live outside the project folder.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AiProviderKind {
    /// Auto-discovered local Ollama (`http://localhost:11434`).
    Ollama,
    Openai,
    Anthropic,
    Gemini,
    /// Any OpenAI-compatible endpoint: LM Studio, vLLM, llama.cpp server,
    /// OpenRouter, Groq, Together, ... — user supplies the base URL.
    OpenaiCompatible,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProfile {
    pub id: String,
    /// Display name, e.g. "Fast Local Model" or "Smart Cloud Model".
    pub name: String,
    pub kind: AiProviderKind,
    /// Model identifier, e.g. `llama3.1:8b`, `gpt-4o`, `claude-sonnet-4-5`.
    pub model: String,
    /// Base URL override (required for OpenaiCompatible; optional elsewhere).
    #[serde(default)]
    pub base_url: Option<String>,
    /// Keyring entry name holding this profile's API key (never the key).
    #[serde(default)]
    pub api_key_ref: Option<String>,
    #[serde(default)]
    pub temperature: Option<f32>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub context_window: Option<u32>,
}

// ---------------------------------------------------------------------------
// System / diagnostics wire types (used by Phase 1 commands today)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XdgPaths {
    pub config_dir: String,
    pub data_dir: String,
    pub cache_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: String,
    pub os_family: String,
    pub arch: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub app_name: String,
    pub version: String,
    pub xdg: XdgPaths,
    pub platform: PlatformInfo,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationInfo {
    pub version: i64,
    pub name: String,
    pub applied_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub name: String,
    /// `table` or `view` (FTS5 virtual tables report as `table`).
    pub kind: String,
    pub row_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbStatus {
    pub path: String,
    pub sqlite_version: String,
    /// Schema version currently applied to this database.
    pub user_version: i64,
    pub migrations: Vec<MigrationInfo>,
    pub tables: Vec<TableInfo>,
}

// ---------------------------------------------------------------------------
// Projects & shelf (Phase 2)
// ---------------------------------------------------------------------------

/// One row of the app database's `recent_projects` table.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub path: String,
    pub title: String,
    pub author: String,
    pub last_opened_at: String,
    /// False when the folder vanished (moved, unmounted, deleted).
    pub exists: bool,
    /// Live counts from the project's own index (None when unreachable).
    pub documents: Option<u32>,
    pub words: Option<u32>,
}

/// What the frontend gets after create/open: metadata + coarse counts.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub root: String,
    pub meta: ProjectMeta,
    pub documents: u32,
    pub words: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReindexReport {
    pub documents: u32,
    pub codex: u32,
    pub words: u32,
}

/// A document row plus its prose body (read from the `.md` file).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentContent {
    pub node: Document,
    pub body: String,
}

/// Result of writing prose back to disk.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    pub word_count: u32,
    /// Positive when words were added, negative when cut.
    pub word_delta: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub document_id: String,
    pub title: String,
    pub doc_type: DocType,
    pub status: DocStatus,
    /// FTS5 snippet of the matching content (plain text, no markup).
    pub snippet: String,
}


// ---------------------------------------------------------------------------
// AI engine (Phase 6)
// ---------------------------------------------------------------------------

/// Which wire protocol a profile speaks. `Custom` is any OpenAI-compatible
/// endpoint with a user-supplied base URL (the "insert your own" path).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProfileKind {
    Openai,
    Anthropic,
    Gemini,
    Ollama,
    Custom,
}

/// One provider configuration. The API key is *not* part of this struct —
/// it lives under `id` in the keyring (or the 0600 fallback file).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProfile {
    pub id: String,
    pub name: String,
    pub kind: ProfileKind,
    /// Empty means "the built-in default for this kind".
    pub base_url: String,
    pub model: String,
    pub temperature: f64,
    pub max_tokens: u32,
    pub is_default: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// One persisted chat turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    /// Estimated tokens the assistant had in context when it replied.
    pub context_tokens: u32,
    pub created_at: String,
}

/// Streaming chunks pushed to the frontend over a Tauri Channel.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AiChunk {
    Delta { text: String },
    Done { message_id: String, context_tokens: u32, elapsed_ms: u64 },
    Error { message: String },
}

/// One labelled slice of the assembled prompt (for "Inspect prompt").
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextPart {
    /// styleDna | book | codex | passages | history | question
    pub kind: String,
    pub label: String,
    pub chars: usize,
    /// Estimated tokens (≈ chars / 4).
    pub tokens: usize,
}

/// The fully assembled prompt plus its budget breakdown.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextPreview {
    pub system: String,
    pub question: String,
    pub parts: Vec<ContextPart>,
    pub estimated_tokens: usize,
}

/// Result of probing a profile with a one-token request.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileTest {
    pub ok: bool,
    pub detail: String,
    pub latency_ms: u64,
}

/// Ollama auto-detection result.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub running: bool,
    pub models: Vec<String>,
}

/// What `chat_stream` returns once the stream finishes (or is cancelled).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurn {
    pub user_message_id: String,
    pub assistant_message_id: String,
    pub context_tokens: u32,
    pub elapsed_ms: u64,
    pub aborted: bool,
}

/// One span flagged by the Tier 2 (LLM) auditor. `score` is the model's
/// confidence that this is worth fixing, 0–100.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditFinding {
    /// Exact substring of the audited text (the anchor for decoration).
    pub quote: String,
    /// Free-form category from the model (e.g. "telling", "mixed metaphor").
    pub category: String,
    /// "low" | "medium" | "high"
    pub severity: String,
    pub score: u32,
    pub explanation: String,
    /// 2–3 concrete rewrites the author can apply.
    pub suggestions: Vec<String>,
}

// ---------------------------------------------------------------------------
// Snapshots (Phase 8): per-scene version history. `content` is the Markdown
// body WITHOUT frontmatter — the same string the editor round-trips.
// ---------------------------------------------------------------------------

/// A history row without its payload (list views).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotMeta {
    pub id: String,
    pub document_id: String,
    pub label: String,
    /// "manual" | "auto" | "preAi"
    pub kind: String,
    pub word_count: u32,
    pub created_at: String,
}

/// One snapshot with its full body (diff viewer, restore).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotDetail {
    pub id: String,
    pub document_id: String,
    pub label: String,
    pub kind: String,
    pub word_count: u32,
    pub created_at: String,
    pub content: String,
}

/// A finished export awaiting the author's save dialog.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedFile {
    /// Suggested filename, e.g. `the-long-book.md`.
    pub file_name: String,
    /// Fully rendered export body.
    pub content: String,
}
