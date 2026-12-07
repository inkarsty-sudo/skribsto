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
    /// Stable cloud-sync identity (ULID). Assigned on first sync; lets the
    /// same novel keep its cloud rows across machines and folder renames.
    #[serde(default)]
    pub sync_id: Option<String>,
    /// Sibling books this project links to (cross-book universe). Paths,
    /// tilde-friendly; unreachable links degrade gracefully.
    #[serde(default)]
    pub universe_links: Vec<String>,
    /// Publishing imprint: EPUB metadata and the cover image path.
    #[serde(default)]
    pub imprint: Imprint,
    pub created_at: String,
    pub updated_at: String,
}

/// Release metadata carried into the EPUB (and shown in the export
/// dialog's Publishing section). `cover` is a project-relative path
/// under `assets/cover.*`; nothing here is a secret.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Imprint {
    pub publisher: String,
    pub copyright: String,
    pub description: String,
    pub isbn: String,
    pub cover: Option<String>,
}

/// One linked book as the universe view sees it: identity plus live
/// counts when the folder is reachable.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UniverseBook {
    pub root: String,
    pub title: String,
    pub reachable: bool,
    pub documents: u32,
    pub words: u32,
    pub codex: u32,
    /// Last edit of the linked book's manuscript (item 12 dashboard).
    pub updated_at: Option<String>,
}

/// A codex entry read from a linked book (or merged in the view for the
/// current book): enough to browse the universe bible, never the notes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UniverseCodexEntry {
    pub id: String,
    pub entry_type: CodexEntryType,
    pub name: String,
    pub aliases_json: String,
    pub summary: String,
    pub book_root: String,
    pub book_title: String,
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
    /// A world rule: magic system law, custom, or constraint the story
    /// must never break (checked by the continuity guardian).
    Rule,
    /// A planted setup the story owes the reader — foreshadowing with
    /// a debt attached.
    Promise,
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

/// One book document where a Story Bible entry is mentioned (name or
/// alias), with a word-boundary-safe occurrence count.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryAppearance {
    pub doc_id: String,
    pub title: String,
    /// "part" | "chapter" | "scene" (research notes are never scanned).
    pub doc_type: String,
    pub count: u32,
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
// System / diagnostics wire types (used by Phase 1 commands today)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XdgPaths {
    pub config_dir: std::path::PathBuf,
    pub data_dir: std::path::PathBuf,
    pub cache_dir: std::path::PathBuf,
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

/// Per-project integrity report (item 110): what is on disk, what the
/// index believes, and where the two disagree. Read-only — the fix is
/// always `reindex_project`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthReport {
    /// `.md` files currently under `manuscript/`.
    pub manuscript_files: u32,
    /// Live (non-trashed) rows in `documents`.
    pub documents: u32,
    /// On disk but no row: external edits waiting for a reindex import.
    pub orphaned_files: Vec<String>,
    /// A live row whose file vanished: index drift a rebuild clears.
    pub missing_files: Vec<String>,
    /// Rows in the FTS index (should equal `documents`).
    pub fts_documents: u32,
    pub fts_drift: bool,
    pub index_bytes: u64,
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

/// One hit from `search_everything`: the whole book, one list. `kind`
/// discriminates the source so the UI can group and jump correctly.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchEverythingHit {
    /// "manuscript" | "codex" | "message"
    pub kind: &'static str,
    /// Document id, codex entry id, or chat message id.
    pub id: String,
    /// Document title, entry name, or conversation title.
    pub title: String,
    /// doc_type, entry_type, or message role — the row's small badge.
    pub subtitle: String,
    /// Snippet: FTS snippet, entry summary, or a window around the match.
    pub snippet: String,
    /// Conversation to open when `kind` is "message".
    pub conversation_id: Option<String>,
    /// Per-document occurrence count of the query (item 98): manuscript
    /// rows count term hits across title + content; codex/message rows
    /// are already per-entry and report 0.
    pub matches: u32,
}

/// A bookmarked top-level block in a document (item 102). `para_index`
/// is the block position when the bookmark was taken and can drift as
/// the text is edited; `preview` (the block's opening) is the stable
/// half of the pair the frontend resolves against.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub doc_id: String,
    pub para_index: i64,
    pub preview: String,
    pub created_at: String,
}

// ---------------------------------------------------------------------------
// Knowledge & Secrets Engine (who knows what)
// ---------------------------------------------------------------------------

/// One tracked fact or secret in the Knowledge & Secrets Engine.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeItem {
    pub id: String,
    pub title: String,
    /// "secret" | "fact" | "foreshadow"
    pub kind: String,
    pub summary: String,
    pub created_at: String,
    pub updated_at: String,
}

/// One character's stance on one item. A row only exists for a real stance;
/// "unknown" is the absence of a row.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeCell {
    /// "suspects" | "knows"
    pub status: String,
    /// Free-form note: where the reveal happened ("ch. 12", "the letter").
    pub revealed_in: String,
    pub updated_at: String,
}

/// The whole matrix in one payload. BTreeMap keeps the JSON deterministic —
/// HashMap iteration order is random and would churn every diff.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeMatrix {
    pub items: Vec<KnowledgeItem>,
    /// character_id → item_id → cell
    pub states: std::collections::BTreeMap<
        String,
        std::collections::BTreeMap<String, KnowledgeCell>,
    >,
}


/// One "you may want an entry for this" candidate from the manuscript scan
/// (Living Story Bible, wishlist #803).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BibleSuggestion {
    /// The candidate as it first appears in the prose (surface form).
    pub name: String,
    /// Lowercased, trimmed key — what dismissals are stored under.
    pub key: String,
    /// Times the name appears in the scanned prose.
    pub mentions: u32,
    /// Distinct documents the name appears in.
    pub docs: u32,
    /// One short prose window showing the name in use.
    pub sample: String,
    /// Title of the first document the name appeared in.
    pub first_doc: String,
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

/// One conversation in a book's AI chat history. A book can hold several;
/// the transcript is scoped to the active one.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConversation {
    pub id: String,
    /// User-given, or derived from the first message. Empty until then.
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub message_count: i64,
}

// ---------------------------------------------------------------------------
// Cloud sync (Supabase)
// ---------------------------------------------------------------------------

/// Whether sync credentials are stored, and where the key lives.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    pub configured: bool,
    /// Project URL as entered (not a secret); null when unset.
    pub url: Option<String>,
    /// "keyring" or "file (0600)" — which backend holds the key.
    pub backend: Option<String>,
}

/// Per-project sync facts shown in the UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSyncInfo {
    pub configured: bool,
    pub sync_id: Option<String>,
    /// ISO timestamp of the last completed sync, from the project settings.
    pub last_sync_at: Option<String>,
}

/// Outcome of one push+pull cycle.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub sync_id: String,
    pub pushed_files: usize,
    pub pushed_records: usize,
    pub pulled_files: usize,
    pub pulled_records: usize,
    /// True when the cloud held a newer project.json and it was applied.
    pub project_updated: bool,
}

/// One row of the cloud project list ("download from cloud").
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudProjectSummary {
    pub id: String,
    pub title: String,
    pub updated_at: String,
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
    pub conversation_id: String,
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

/// A scene (or chapter) sitting on a plot beat.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotDocument {
    pub id: String,
    pub title: String,
    /// "scene" | "chapter" | …
    pub doc_type: String,
}

/// One beat of the plot blueprint, with the documents assigned to it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotBeat {
    pub id: String,
    pub position: u32,
    pub name: String,
    /// What the beat must accomplish (template text or the author's).
    pub intent: String,
    /// The author's plan for this beat.
    pub summary: String,
    pub documents: Vec<PlotDocument>,
}

/// A beat as the client sends it (template bootstrap / add).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotBeatInput {
    pub name: String,
    pub intent: String,
    pub summary: String,
}

/// One AI-suggested scene→beat placement.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlotSuggestion {
    pub document_id: String,
    pub beat_id: String,
    pub reason: String,
}

/// One seat on the editorial board (id + display name).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardMember {
    /// Stable id shared with the frontend roster and the prompt map.
    pub id: String,
    /// English display name (the UI prefers its translated label).
    pub name: String,
}

/// One note raised by a board seat: a normal audit finding tagged with the
/// editor who raised it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFinding {
    /// Seat id ("developmental", "line", …).
    pub editor: String,
    pub finding: AuditFinding,
}

/// One contradiction the continuity guardian found between a passage and
/// the Story Bible (or the passage's own internals).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContinuityFinding {
    /// Exact substring of the checked passage (the jump anchor).
    pub quote: String,
    /// "character" | "timeline" | "setting" | "object" | "promise" | "rule" | "other"
    pub kind: String,
    /// "low" | "medium" | "high"
    pub severity: String,
    /// Story Bible entry name this contradicts ("" when internal).
    pub codex_ref: String,
    pub explanation: String,
    /// One concrete, minimal fix.
    pub fix: String,
}

/// One ripple effect from the What-if simulator (wishlist: What-if
/// Simulator). Nothing is persisted — the panel shows them, the author
/// decides what (if anything) to write.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatIfEffect {
    /// "character" | "faction" | "plot" | "timeline" | "knowledge" | "rule"
    pub kind: String,
    /// The person, group, thread or rule the effect lands on ("" when general).
    pub subject: String,
    /// The ripple itself, one or two sentences.
    pub effect: String,
    /// "minor" | "moderate" | "major"
    pub severity: String,
    /// One concrete follow-up the author might want to write.
    pub action: String,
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

/// A draft branch without its payload (list views).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchMeta {
    pub id: String,
    pub document_id: String,
    pub name: String,
    pub word_count: u32,
    /// The implicit "Main" line every document has.
    pub is_main: bool,
    /// The line the on-disk draft currently belongs to.
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// One draft branch with its full body (diff viewer).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchDetail {
    pub id: String,
    pub document_id: String,
    pub name: String,
    pub word_count: u32,
    pub is_main: bool,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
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
