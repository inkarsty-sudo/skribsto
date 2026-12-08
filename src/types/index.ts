/**
 * Shared TypeScript contracts — 1:1 mirror of `src-tauri/src/models.rs`.
 *
 * CONTRACT RULE: fields here must match the Rust structs exactly (Rust
 * snake_case ⇄ TS camelCase via `#[serde(rename_all = "camelCase")]`).
 * When you change one side, change the other in the same commit.
 */

// ---------------------------------------------------------------------------
// Project (project.json)
// ---------------------------------------------------------------------------

export type Tense = "past" | "present";

export interface WordTargets {
  dailyWords?: number | null;
  sceneWords?: number | null;
  chapterWords?: number | null;
  bookWords?: number | null;
}

/** Contents of a project's `project.json`. Never contains API keys. */
export interface ProjectMeta {
  title: string;
  author: string;
  genre?: string | null;
  /** Default POV character id for new scenes. */
  pov?: string | null;
  tense?: Tense | null;
  /** Extracted "Style DNA" guide injected into AI prompts (Phase 6). */
  styleDna?: string | null;
  targets?: WordTargets | null;
  /** Stable cloud-sync identity (ULID). */
  syncId?: string | null;
  /** Sibling books this project links to (cross-book universe). */
  universeLinks?: string[];
  /** Publishing imprint: EPUB metadata + cover path. */
  imprint?: Imprint;
  createdAt: string;
  updatedAt: string;
}

/** Release metadata carried into the EPUB export. */
export interface Imprint {
  publisher: string;
  copyright: string;
  description: string;
  isbn: string;
  /** Project-relative cover path (`assets/cover.<ext>`), when set. */
  cover?: string | null;
}

/** An installed plugin as the manager shows it. */
export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  api: number;
  description: string;
  entry: string;
  enabled: boolean;
}

/** What the export dialog's Publishing section shows. */
export interface PublishingInfo {
  publisher: string;
  copyright: string;
  description: string;
  isbn: string;
  hasCover: boolean;
  /** Cover as a data URL, when present. */
  coverUrl?: string | null;
}

// ---------------------------------------------------------------------------
// Documents (Binder tree)
// ---------------------------------------------------------------------------

export type DocType = "part" | "chapter" | "scene" | "research";
export type DocStatus = "idea" | "outline" | "draft" | "revised" | "final";

/**
 * Row of the `documents` table. Named `DocumentNode` in TS to avoid shadowing
 * the DOM `Document` global; the Rust side calls it `Document`.
 * Prose lives in the referenced `.md` file — this is metadata/index only.
 */
export interface DocumentNode {
  id: string;
  parentId: string | null;
  docType: DocType;
  title: string;
  /** Fractional ordering key: inserts never renumber siblings. */
  sortOrder: number;
  status: DocStatus;
  povCharacterId: string | null;
  synopsis: string;
  wordCount: number;
  targetWords: number | null;
  /** Path relative to the project root, e.g. `manuscript/01J….md`. */
  filePath: string;
  updatedAt: string;
  /** Soft delete → Trash. */
  deletedAt: string | null;
}

// ---------------------------------------------------------------------------
// Story Bible (Codex)
// ---------------------------------------------------------------------------

export type CodexEntryType =
  | "character"
  | "location"
  | "item"
  | "faction"
  | "subplot"
  // Keep in sync with CodexEntryType in src-tauri/src/models.rs and the
  // migration 005 CHECK constraint.
  | "rule"
  | "promise"
  | "custom";

/** How an entry participates in AI prompts. */
export type InjectMode = "always" | "onMention" | "never";

export interface CodexEntry {
  id: string;
  entryType: CodexEntryType;
  name: string;
  /** JSON array of strings: nicknames, alternate spellings, epithets. */
  aliasesJson: string;
  summary: string;
  /** JSON object of structured traits (key → value). */
  traitsJson: string;
  /** Rich notes (TipTap HTML). */
  notes: string;
  injectMode: InjectMode;
  /** Thumbnail/portrait path relative to `codex/assets/`. */
  imagePath?: string | null;
  filePath: string;
  createdAt: string;
  updatedAt: string;
}

export interface CodexLink {
  sourceId: string;
  targetId: string;
  relationLabel: string;
}

/** One document where a Story Bible entry is mentioned, with counts. */
export interface EntryAppearance {
  docId: string;
  title: string;
  docType: "part" | "chapter" | "scene";
  count: number;
}

/** A capitalised orphan name found in the manuscript (Living Story Bible). */
export interface BibleSuggestion {
  /** Surface form as it first appears in the prose. */
  name: string;
  /** Lowercased, article-stripped key — what dismissals are stored under. */
  key: string;
  mentions: number;
  /** Distinct documents the name appears in. */
  docs: number;
  /** Short prose window showing the name in use. */
  sample: string;
  /** Title of the first document it appeared in. */
  firstDoc: string;
}

// ---------------------------------------------------------------------------
// Knowledge & Secrets Engine (who knows what)
// ---------------------------------------------------------------------------

export type KnowledgeKind = "secret" | "fact" | "foreshadow";

/** A real stance; "unknown" is the absence of a cell, never a value. */
export type KnowledgeStatus = "suspects" | "knows";

export interface KnowledgeItem {
  id: string;
  title: string;
  kind: KnowledgeKind;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeCell {
  status: KnowledgeStatus;
  /** Free-form note: where the reveal happened. */
  revealedIn: string;
  updatedAt: string;
}

export interface KnowledgeMatrix {
  items: KnowledgeItem[];
  /** characterId → itemId → cell */
  states: Record<string, Record<string, KnowledgeCell>>;
}

// ---------------------------------------------------------------------------
// Snapshots, stats, diagnostics
// ---------------------------------------------------------------------------

export type SnapshotKind = "manual" | "auto" | "preAi";

export interface Snapshot {
  id: string;
  documentId: string;
  label: string;
  content: string;
  wordCount: number;
  kind: SnapshotKind;
  createdAt: string;
}

export interface DailyStat {
  /** Local date, `YYYY-MM-DD`. */
  date: string;
  wordsAdded: number;
  wordsDeleted: number;
  netWords: number;
  minutesWritten: number;
}

export interface IgnoredDiagnostic {
  id: string;
  documentId: string;
  /** e.g. `slop:tapestry`, `passive`, `filter:felt`. */
  ruleId: string;
  /** Hash of the flagged text so the ignore survives edits elsewhere. */
  textHash: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// System / diagnostics (used by the Phase 1 storage self-test today)
// ---------------------------------------------------------------------------

export interface XdgPaths {
  configDir: string;
  dataDir: string;
  cacheDir: string;
}

export interface PlatformInfo {
  os: string;
  osFamily: string;
  arch: string;
}

export interface AppInfo {
  appName: string;
  version: string;
  xdg: XdgPaths;
  platform: PlatformInfo;
}

export interface MigrationInfo {
  version: number;
  name: string;
  appliedAt: string;
}

export interface TableInfo {
  name: string;
  /** `table` or `view` (FTS5 virtual tables report as `table`). */
  kind: string;
  rowCount: number | null;
}

export interface DbStatus {
  path: string;
  sqliteVersion: string;
  userVersion: number;
  migrations: MigrationInfo[];
  tables: TableInfo[];
}

/** Shape of `AppError` as serialized across the IPC boundary. */
export interface AppErrorPayload {
  code: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Projects & shelf (Phase 2)
// ---------------------------------------------------------------------------

export interface RecentProject {
  path: string;
  title: string;
  author: string;
  lastOpenedAt: string;
  /** False when the folder vanished (moved, unmounted, deleted). */
  exists: boolean;
  /** Live counts from the project's own index (null when unreachable). */
  documents: number | null;
  words: number | null;
}

export interface ProjectSummary {
  root: string;
  meta: ProjectMeta;
  documents: number;
  words: number;
}

export interface ReindexReport {
  documents: number;
  codex: number;
  words: number;
}

/** Per-project integrity report (ROADMAP §8 item 110). */
export interface HealthReport {
  manuscriptFiles: number;
  documents: number;
  orphanedFiles: string[];
  missingFiles: string[];
  ftsDocuments: number;
  ftsDrift: boolean;
  indexBytes: number;
}

export interface DocumentContent {
  node: DocumentNode;
  body: string;
}

export interface SaveOutcome {
  wordCount: number;
  /** Positive when words were added, negative when cut. */
  wordDelta: number;
}

export interface SearchHit {
  documentId: string;
  title: string;
  docType: DocType;
  status: DocStatus;
  /** FTS5 snippet of the matching content (plain text, no markup). */
  snippet: string;
}

/** One hit from search-everything: the whole book, one list. */
export interface SearchEverythingHit {
  /** Which corner of the book this came from. */
  kind: "manuscript" | "codex" | "message";
  /** Document id, codex entry id, or chat message id. */
  id: string;
  /** Document title, entry name, or conversation title. */
  title: string;
  /** doc_type, entry_type, or message role — the row's small badge. */
  subtitle: string;
  /** FTS snippet, entry summary, or a window around the match. */
  snippet: string;
  /** Conversation to open when kind is "message". */
  conversationId: string | null;
  /** Per-document occurrence count of the query (item 98): manuscript
   *  rows count term hits across title + content; codex/message rows
   *  are per-entry already and report 0. */
  matches: number;
}

/** A bookmarked top-level block (item 102). `paraIndex` drifts as the
 *  text is edited; `preview` (the block's opening) is the stable half. */
export interface Bookmark {
  docId: string;
  paraIndex: number;
  preview: string;
  createdAt: string;
}

/** What the frontend holds after opening a novel. */
export interface OpenedProject {
  root: string;
  meta: ProjectMeta;
  nodes: DocumentNode[];
}

// ---------------------------------------------------------------------------
// Frontend-only contracts (landing in Phases 3–7)
// ---------------------------------------------------------------------------

export type ThemeName = "dark" | "light" | "sepia" | "nord" | "eink";

export type EditorViewMode =
  | "editor"
  | "corkboard"
  | "outliner"
  | "split"
  | "scrivenings"
  | "timeline"
  | "graph"
  | "knowledge"
  | "whatif"
  | "plot"
  | "health"
  | "universe"
  | "gallery"
  | "codex";

export type ViewMode = EditorViewMode;

/** Tier-1 local heuristic categories + Tier-2 AI auditor categories. */
export type DiagnosticCategory =
  | "slop"
  | "echo"
  | "rhythm"
  | "filter"
  | "adverb"
  | "passive"
  | "ai";

export type DiagnosticSeverity = "low" | "medium" | "high";

export interface Diagnostic {
  id: string;
  category: DiagnosticCategory;
  ruleId: string;
  /** ProseMirror doc positions. */
  from: number;
  to: number;
  text: string;
  message: string;
  severity?: DiagnosticSeverity;
}

// ---------------------------------------------------------------------------
// AI engine (Phase 6)
// ---------------------------------------------------------------------------

export type ProfileKind = "openai" | "anthropic" | "gemini" | "ollama" | "custom";

export interface AiProfile {
  id: string;
  name: string;
  kind: ProfileKind;
  /** Empty means the built-in default for this kind. */
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Estimated tokens in context when the assistant replied. */
  contextTokens: number;
  createdAt: string;
}

/** One conversation in a book's chat history; a book can hold several. */
export interface AiConversation {
  id: string;
  /** User-given or derived from the first message; "" = untitled. */
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export type AiChunk =
  | { kind: "delta"; text: string }
  | { kind: "done"; messageId: string; contextTokens: number; elapsedMs: number }
  | { kind: "error"; message: string };

export interface ContextPart {
  kind: string;
  label: string;
  chars: number;
  tokens: number;
}

export interface ContextPreview {
  system: string;
  question: string;
  parts: ContextPart[];
  estimatedTokens: number;
}

export interface ProfileTest {
  ok: boolean;
  detail: string;
  latencyMs: number;
}

export interface OllamaStatus {
  running: boolean;
  models: string[];
}

export interface ChatTurn {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  contextTokens: number;
  elapsedMs: number;
  aborted: boolean;
}

/** One span flagged by the Tier 2 (LLM) auditor. */
export interface AuditFinding {
  /** Exact substring of the audited text (decoration anchor). */
  quote: string;
  category: string;
  severity: "low" | "medium" | "high";
  /** Model confidence, 0–100. */
  score: number;
  explanation: string;
  /** Drop-in rewrites, at most 3. */
  suggestions: string[];
}

/** One contradiction the continuity guardian found against the Story Bible. */
export interface ContinuityFinding {
  /** Exact substring of the checked passage (jump anchor). */
  quote: string;
  /** Kinds the panel badges; anything else arrives as "other". */
  kind: "character" | "timeline" | "setting" | "object" | "promise" | "rule" | "other";
  severity: "low" | "medium" | "high";
  /** Story Bible entry name this contradicts ("" when internal). */
  codexRef: string;
  explanation: string;
  /** One concrete, minimal fix. */
  fix: string;
}

/** One ripple effect from the What-if simulator (backend-normalised). */
export interface WhatIfEffect {
  kind: "character" | "faction" | "plot" | "timeline" | "knowledge" | "rule";
  /** The person, group, thread or rule it lands on ("" when general). */
  subject: string;
  effect: string;
  severity: "minor" | "moderate" | "major";
  /** One concrete follow-up the author might want to write ("" when none). */
  action: string;
}

export type TransformAction =
  | "rephrase"
  | "shorten"
  | "expand"
  | "grammar"
  | "formal"
  | "plain"
  | "summarize"
  // Writing toolkit: craft-level passes over the selection. Keep in sync
  // with transform_instruction() in src-tauri/src/commands/ai.rs (a Rust
  // test enforces it) and the ACTIONS array in AiBubbleMenu.tsx.
  | "dialogue"
  | "description"
  | "tension"
  | "emotion"
  | "showtelling"
  | "filters"
  | "active"
  | "pacing";

/** One row of a scene's version history (payload excluded). */
export interface SnapshotMeta {
  id: string;
  documentId: string;
  label: string;
  /** "manual" | "auto" | "preAi" */
  kind: string;
  wordCount: number;
  createdAt: string;
}

/** A snapshot with its full Markdown body. */
export interface SnapshotDetail extends SnapshotMeta {
  content: string;
}

/** A scene or chapter sitting on a plot beat. */
export interface PlotDocument {
  id: string;
  title: string;
  /** "scene" | "chapter" | … */
  docType: string;
}

/** One beat of the plot blueprint, with its assigned documents. */
export interface PlotBeat {
  id: string;
  position: number;
  name: string;
  /** What the beat must accomplish. */
  intent: string;
  /** The author's plan for this beat. */
  summary: string;
  documents: PlotDocument[];
}

/** A beat as sent to the backend (template bootstrap / add). */
export interface PlotBeatInput {
  name: string;
  intent: string;
  summary: string;
}

/** One AI-suggested scene→beat placement. */
export interface PlotSuggestion {
  documentId: string;
  beatId: string;
  reason: string;
}

/** One linked sibling book in the cross-book universe. */
export interface UniverseBook {
  root: string;
  title: string;
  reachable: boolean;
  documents: number;
  words: number;
  codex: number;
  /** ISO timestamp of the linked book's last manuscript edit (null if none). */
  updatedAt: string | null;
}

/** A codex entry read from a linked book (read-only browse). */
export interface UniverseCodexEntry {
  id: string;
  entryType: CodexEntryType;
  name: string;
  aliasesJson: string;
  summary: string;
  bookRoot: string;
  bookTitle: string;
}

/** One seat on the AI editorial board. */
export interface BoardMember {
  /** Stable id shared with the Rust prompt map ("developmental", …). */
  id: string;
  /** English display name (the UI prefers its translated label). */
  name: string;
}

/** One note raised by a board seat: an audit finding tagged with its editor. */
export interface BoardFinding {
  /** Seat id that raised the note. */
  editor: string;
  finding: AuditFinding;
}

/** A board note with its quote resolved against the reviewed text. */
export interface BoardHit {
  finding: BoardFinding;
  /** Occurrences of the quote inside the reviewed text (usually one). */
  spans: { start: number; end: number; text: string }[];
}

/** A draft branch line of the open scene (no payload — see BranchDetail). */
export interface BranchMeta {
  id: string;
  documentId: string;
  name: string;
  wordCount: number;
  /** The implicit "Main" line every document has. */
  isMain: boolean;
  /** The line the on-disk draft currently belongs to. */
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One draft branch with its full body (diff viewer). */
export interface BranchDetail extends BranchMeta {
  content: string;
}

/** A rendered export awaiting the save dialog. */
export interface ExportedFile {
  fileName: string;
  content: string;
}

export type ExportScope = "book" | "scene";
export type ExportFormat =
  | "md"
  | "txt"
  | "html"
  | "epub"
  | "docx"
  | "pdf"
  | "archive"
  | "serialize";

// ---- cloud sync (Supabase) -------------------------------------------------

/** Whether sync credentials are stored, and where the key lives. */
export interface SyncState {
  configured: boolean;
  /** Project URL as entered (not a secret); null when unset. */
  url: string | null;
  /** "keyring" or "file (0600)" — which backend holds the key. */
  backend: string | null;
}

/** Per-project sync facts shown in the UI. */
export interface ProjectSyncInfo {
  configured: boolean;
  syncId: string | null;
  /** ISO timestamp of the last completed sync; null when never synced. */
  lastSyncAt: string | null;
}

/** Outcome of one push+pull cycle. */
export interface SyncReport {
  syncId: string;
  pushedFiles: number;
  pushedRecords: number;
  pulledFiles: number;
  pulledRecords: number;
  /** True when the cloud held a newer project.json and it was applied. */
  projectUpdated: boolean;
}

/** One row of the cloud project list ("download from cloud"). */
export interface CloudProject {
  id: string;
  title: string;
  updatedAt: string;
}

// ---- storage providers (WebDAV / S3 bundle sync) --------------------------

/** Which storage providers exist and whether one is connected. */
export interface StorageProviderState {
  kind: "webdav" | "s3";
  configured: boolean;
}

/** Bundle timestamps for the open book: local mtime vs. cloud manifest. */
export interface StorageStatus {
  /** "webdav" | "s3" | null — the active provider, if any. */
  configured: string | null;
  /** Newest local file mtime (ms since epoch); null when no files. */
  localAt: number | null;
  /** Cloud manifest stamp (ms since epoch); null when never pushed. */
  cloudAt: number | null;
}

/** Outcome of one whole-project bundle push or pull. */
export interface StorageSyncReport {
  direction: "push" | "pull";
  files: number;
  bytes: number;
  /** When the transfer finished (ms since epoch). */
  at: number;
}

// ---- update machine (GitHub Releases) -------------------------------------

/** Result of the Rust-side GitHub releases check. */
export interface UpdateInfo {
  updateAvailable: boolean;
  /** Latest tag as published (e.g. "v0.7.2"). */
  version: string;
  /** Release body — the "what's new" message straight from GitHub. */
  notes: string;
  publishedAt: string;
  url: string;
}

// ---- folder picking (mobile browser over app storage) --------------------

/** One row of the in-app folder picker (mobile). */
export interface FolderEntry {
  name: string;
  path: string;
  isDir: boolean;
}

// ---- device sharing (encrypted Wi-Fi transfer) ----------------------------

/** Live state of a share session (sender or receiver side). */
export interface ShareStatus {
  senderActive: boolean;
  receiverActive: boolean;
  /** listening | waitingConfirm | sending | done | error (sender). */
  phase: string | null;
  /** "host:port" the receiver must dial — the best candidate. */
  address: string | null;
  /** Every reachable "host:port" on this device, best first. */
  addresses: string[];
  /** Short authentication string — must match on both devices. */
  sas: string | null;
  error: string | null;
  files: number;
  bytes: number;
}

/** Result of the key exchange: the SAS both users must compare. */
export interface ShareConnectResult {
  sas: string;
  address: string;
}

/** Outcome of a received share (root = new project folder). */
export interface ShareReport {
  files: number;
  bytes: number;
  root: string | null;
  title: string;
}
