/**
 * Typed wrappers around Tauri's `invoke` — the single place the frontend
 * talks to Rust. Command names match the Rust `#[tauri::command]` functions.
 *
 * Argument keys are passed in the Rust (snake_case) spelling verbatim, so the
 * wire format never depends on Tauri's casing conventions.
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AiChunk,
  AiConversation,
  AiMessage,
  AiProfile,
  AppErrorPayload,
  AppInfo,
  AuditFinding,
  BoardFinding,
  BoardMember,
  BranchDetail,
  BranchMeta,
  PlotBeat,
  PlotBeatInput,
  PluginManifest,
  PlotSuggestion,
  PublishingInfo,
  UniverseBook,
  UniverseCodexEntry,
  ContinuityFinding,
  ChatTurn,
  CloudProject,
  CodexEntry,
  CodexLink,
  BibleSuggestion,
  EntryAppearance,
  KnowledgeItem,
  KnowledgeKind,
  KnowledgeMatrix,
  KnowledgeStatus,
  ContextPreview,
  DailyStat,
  DbStatus,
  DocumentContent,
  DocumentNode,
  DocType,
  ExportedFile,
  ExportFormat,
  ExportScope,
  FolderEntry,
  OllamaStatus,
  ProfileKind,
  ProfileTest,
  ProjectSummary,
  ProjectSyncInfo,
  RecentProject,
  HealthReport,
  ReindexReport,
  SaveOutcome,
  ShareConnectResult,
  ShareReport,
  ShareStatus,
  SearchEverythingHit,
  SearchHit,
  Bookmark,
  SnapshotDetail,
  SnapshotMeta,
  StorageProviderState,
  StorageStatus,
  StorageSyncReport,
  SyncReport,
  SyncState,
  TransformAction,
  UpdateInfo,
  WhatIfEffect,
} from "../types";

/** True when running inside the Tauri webview (false in a plain browser). */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Normalize whatever the IPC layer rejects with into a readable string. */
export function formatTauriError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    const payload = err as Partial<AppErrorPayload>;
    return payload.code ? `[${payload.code}] ${payload.message}` : String(payload.message);
  }
  return String(err);
}

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------

export async function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

export async function dbSelfTest(): Promise<DbStatus> {
  return invoke<DbStatus>("db_self_test");
}

// ---------------------------------------------------------------------------
// Projects & shelf
// ---------------------------------------------------------------------------

export async function createProject(
  root: string,
  title: string,
  author: string,
): Promise<ProjectSummary> {
  return invoke<ProjectSummary>("create_project", { root, title, author });
}

export async function openProject(root: string): Promise<ProjectSummary> {
  return invoke<ProjectSummary>("open_project", { root });
}

export async function listRecents(): Promise<RecentProject[]> {
  return invoke<RecentProject[]>("list_recents");
}

export async function forgetProject(root: string): Promise<void> {
  return invoke<void>("forget_project", { root });
}

export async function reindexProject(root: string): Promise<ReindexReport> {
  return invoke<ReindexReport>("reindex_project", { root });
}

/** One staged folder from the system file manager (Android import). */
export interface StagedFolder {
  path: string;
  hasProject: boolean;
}

/** Copy a webview-picked folder into the app's storage (issue #87). */
export async function stageFolder(
  dirName: string,
  entries: Array<{ relativePath: string; dataBase64: string }>,
): Promise<StagedFolder> {
  return invoke<StagedFolder>("stage_folder", { dirName, entries });
}

/** Result of fetching this platform's update bundle (issue #90). */
export interface DownloadedUpdate {
  path: string;
  /** "launch" — installer opened for us; "file" — run/open it manually. */
  action: string;
}

/** Download the newest release's bundle for this platform (issue #90). */
export async function downloadUpdate(): Promise<DownloadedUpdate> {
  return invoke<DownloadedUpdate>("download_update");
}

/** Does this folder already hold a novel (project.json present)? */
export async function projectExists(root: string): Promise<boolean> {
  return invoke<boolean>("project_exists", { root });
}

/** Read-only integrity scan: disk vs index vs FTS (item 110). */
export async function projectHealthCheck(root: string): Promise<HealthReport> {
  return invoke<HealthReport>("project_health_check", { root });
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export async function listDocuments(root: string): Promise<DocumentNode[]> {
  return invoke<DocumentNode[]>("list_documents", { root });
}

export async function getDocument(
  root: string,
  id: string,
): Promise<DocumentContent> {
  return invoke<DocumentContent>("get_document", { root, id });
}

export async function createDocument(
  root: string,
  parentId: string | null,
  docType: DocType,
  title: string,
): Promise<DocumentNode> {
  return invoke<DocumentNode>("create_document", {
    root,
    parentId: parentId,
    docType: docType,
    title,
  });
}

export async function updateDocumentMeta(
  root: string,
  id: string,
  title?: string,
  status?: string,
  synopsis?: string,
  pov?: string | null,
  targetWords?: number | null,
): Promise<DocumentNode> {
  return invoke<DocumentNode>("update_document_meta", {
    root,
    id,
    title,
    status,
    synopsis,
    // "" clears the POV; undefined leaves it untouched.
    pov: pov ?? undefined,
    // null clears the target; undefined leaves it untouched.
    targetWords: targetWords === null ? -1 : targetWords,
  });
}

export async function updateDocumentContent(
  root: string,
  id: string,
  content: string,
): Promise<SaveOutcome> {
  return invoke<SaveOutcome>("set_document_content", { root, id, content });
}

export async function reorderDocument(
  root: string,
  id: string,
  parentId: string | null,
  sortOrder: number,
): Promise<DocumentNode[]> {
  return invoke<DocumentNode[]>("reorder_document", {
    root,
    id,
    parentId: parentId,
    sortOrder: sortOrder,
  });
}

export async function rebalanceFolder(
  root: string,
  parentId: string | null,
): Promise<DocumentNode[]> {
  return invoke<DocumentNode[]>("rebalance_folder", {
    root,
    parentId: parentId,
  });
}

export async function deleteDocument(root: string, id: string): Promise<void> {
  return invoke<void>("delete_document", { root, id });
}

export async function restoreDocument(
  root: string,
  id: string,
): Promise<DocumentNode[]> {
  return invoke<DocumentNode[]>("restore_document", { root, id });
}

export async function purgeDocument(
  root: string,
  id: string,
): Promise<DocumentNode[]> {
  return invoke<DocumentNode[]>("purge_document", { root, id });
}

// ---------------------------------------------------------------------------
// Story Bible (Codex)
// ---------------------------------------------------------------------------

export async function listCodex(root: string): Promise<CodexEntry[]> {
  return invoke<CodexEntry[]>("list_codex", { root });
}

export async function getCodex(root: string, id: string): Promise<CodexEntry> {
  return invoke<CodexEntry>("get_codex", { root, id });
}

export async function createCodex(
  root: string,
  entryType: string,
  name: string,
): Promise<CodexEntry> {
  return invoke<CodexEntry>("create_codex", {
    root,
    entryType: entryType,
    name,
  });
}

export async function updateCodex(
  root: string,
  id: string,
  name: string,
  entryType: string,
  summary: string,
  aliases: string[],
  inject: string,
  traitsJson: string,
  notes: string,
): Promise<CodexEntry> {
  return invoke<CodexEntry>("update_codex", {
    root,
    id,
    name,
    entryType: entryType,
    summary,
    aliases,
    inject,
    traitsJson: traitsJson,
    notes,
  });
}

export async function deleteCodex(root: string, id: string): Promise<void> {
  return invoke<void>("delete_codex", { root, id });
}

export async function listCodexLinks(root: string): Promise<CodexLink[]> {
  return invoke<CodexLink[]>("list_codex_links", { root });
}

export async function linkCodex(
  root: string,
  sourceId: string,
  targetId: string,
  relationLabel: string,
): Promise<void> {
  return invoke<void>("link_codex", {
    root,
    sourceId: sourceId,
    targetId: targetId,
    relationLabel: relationLabel,
  });
}

export async function unlinkCodex(
  root: string,
  sourceId: string,
  targetId: string,
  relationLabel: string,
): Promise<void> {
  return invoke<void>("unlink_codex", {
    root,
    sourceId: sourceId,
    targetId: targetId,
    relationLabel: relationLabel,
  });
}

/** Where one Story Bible entry shows up across the whole book. */
export async function entryMentions(
  root: string,
  entryId: string,
): Promise<EntryAppearance[]> {
  return invoke<EntryAppearance[]>("entry_mentions", {
    root,
    entryId: entryId,
  });
}

/** Prominent orphan names in the manuscript that lack a Story Bible entry. */
export async function listBibleSuggestions(
  root: string,
): Promise<BibleSuggestion[]> {
  return invoke<BibleSuggestion[]>("bible_suggestions", { root });
}

/** One-click accept: create the entry with an inferred type. */
export async function acceptBibleSuggestion(
  root: string,
  name: string,
): Promise<CodexEntry> {
  return invoke<CodexEntry>("accept_bible_suggestion", { root, name });
}

/** Hide a candidate for good (persists across rescans). */
export async function dismissBibleSuggestion(
  root: string,
  key: string,
): Promise<void> {
  return invoke<void>("dismiss_bible_suggestion", { root, key });
}

/** Bring back every dismissed candidate. */
export async function restoreBibleSuggestions(root: string): Promise<void> {
  return invoke<void>("restore_bible_suggestions", { root });
}

// ---------------------------------------------------------------------------
// Stats & settings
// ---------------------------------------------------------------------------

export async function statsProject(
  root: string,
  days?: number,
): Promise<DailyStat[]> {
  return invoke<DailyStat[]>("stats_project", { root, days: days ?? null });
}

export async function getSetting(
  root: string,
  key: string,
): Promise<string | null> {
  return invoke<string | null>("get_setting", { root, key });
}

export async function setSetting(
  root: string,
  key: string,
  value: string,
): Promise<void> {
  return invoke<void>("set_setting", { root, key, value });
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export async function searchProject(
  root: string,
  query: string,
  limit?: number,
): Promise<SearchHit[]> {
  return invoke<SearchHit[]>("search_project", {
    root,
    query,
    limit: limit ?? null,
  });
}

/** The whole book in one pass: manuscript, Story Bible, and chat. */
export async function searchEverything(
  root: string,
  query: string,
  limit?: number,
): Promise<SearchEverythingHit[]> {
  return invoke<SearchEverythingHit[]>("search_everything", {
    root,
    query,
    limit: limit ?? null,
  });
}

// ---------------------------------------------------------------------------
// Paragraph bookmarks (item 102)
// ---------------------------------------------------------------------------

/** Toggle the bookmark on one top-level block; returns the refreshed
 *  project-wide list. */
export async function toggleBookmark(
  root: string,
  docId: string,
  paraIndex: number,
  preview: string,
): Promise<Bookmark[]> {
  return invoke<Bookmark[]>("toggle_bookmark", {
    root,
    docId,
    paraIndex,
    preview,
  });
}

/** Every bookmark in the project (the jump list's data source). */
export async function listBookmarks(root: string): Promise<Bookmark[]> {
  return invoke<Bookmark[]>("list_bookmarks", { root });
}

// ---------------------------------------------------------------------------
// Knowledge & Secrets Engine
// ---------------------------------------------------------------------------

export async function listKnowledge(root: string): Promise<KnowledgeMatrix> {
  return invoke<KnowledgeMatrix>("list_knowledge", { root });
}

export async function createKnowledgeItem(
  root: string,
  title: string,
  kind: KnowledgeKind,
  summary: string,
): Promise<KnowledgeItem> {
  return invoke<KnowledgeItem>("create_knowledge_item", {
    root,
    title,
    kind,
    summary,
  });
}

export async function updateKnowledgeItem(
  root: string,
  id: string,
  title: string,
  kind: KnowledgeKind,
  summary: string,
): Promise<KnowledgeItem> {
  return invoke<KnowledgeItem>("update_knowledge_item", {
    root,
    id,
    title,
    kind,
    summary,
  });
}

export async function deleteKnowledgeItem(
  root: string,
  id: string,
): Promise<void> {
  return invoke<void>("delete_knowledge_item", { root, id });
}

export async function setKnowledgeStatus(
  root: string,
  itemId: string,
  characterId: string,
  status: KnowledgeStatus,
  revealedIn: string,
): Promise<void> {
  return invoke<void>("set_knowledge_status", {
    root,
    itemId,
    characterId,
    status,
    revealedIn,
  });
}

export async function clearKnowledgeStatus(
  root: string,
  itemId: string,
  characterId: string,
): Promise<void> {
  return invoke<void>("clear_knowledge_status", { root, itemId, characterId });
}

// ---------------------------------------------------------------------------
// Custom slop words (Tier 1 detector dictionary, per project)
// ---------------------------------------------------------------------------

export async function getCustomSlopWords(root: string): Promise<string[]> {
  return invoke<string[]>("get_custom_slop_words", { root });
}

export async function setCustomSlopWords(
  root: string,
  words: string[],
): Promise<void> {
  return invoke<void>("set_custom_slop_words", { root, words });
}

// ---------------------------------------------------------------------------
// AI engine
// ---------------------------------------------------------------------------

export async function listAiProfiles(): Promise<AiProfile[]> {
  return invoke<AiProfile[]>("list_ai_profiles");
}

export async function saveAiProfile(args: {
  id?: string | null;
  name: string;
  kind: ProfileKind;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
}): Promise<AiProfile> {
  return invoke<AiProfile>("save_ai_profile", {
    id: args.id ?? null,
    name: args.name,
    kind: args.kind,
    baseUrl: args.baseUrl,
    model: args.model,
    temperature: args.temperature,
    maxTokens: args.maxTokens,
  });
}

export async function deleteAiProfile(id: string): Promise<void> {
  return invoke<void>("delete_ai_profile", { id });
}

export async function setDefaultAiProfile(id: string): Promise<void> {
  return invoke<void>("set_default_ai_profile", { id });
}

/** Keys are write-only across IPC: the frontend can never read one back. */
export async function setAiKey(profileId: string, key: string): Promise<void> {
  return invoke<void>("set_ai_key", { profileId, key });
}

export async function hasAiKey(profileId: string): Promise<boolean> {
  return invoke<boolean>("has_ai_key", { profileId });
}

export async function clearAiKey(profileId: string): Promise<void> {
  return invoke<void>("clear_ai_key", { profileId });
}

/** "keyring" or "file (0600)" — surfaced so users know where secrets live. */
export async function keyBackend(profileId: string): Promise<string> {
  return invoke<string>("key_backend", { profileId });
}

export async function testAiProfile(id: string): Promise<ProfileTest> {
  return invoke<ProfileTest>("test_ai_profile", { id });
}

export async function detectOllama(): Promise<OllamaStatus> {
  return invoke<OllamaStatus>("detect_ollama");
}

export async function listConversations(
  root: string,
): Promise<AiConversation[]> {
  return invoke<AiConversation[]>("list_conversations", { root });
}

export async function createConversation(
  root: string,
  title?: string,
): Promise<AiConversation> {
  return invoke<AiConversation>("create_conversation", {
    root,
    title: title ?? null,
  });
}

export async function renameConversation(
  root: string,
  id: string,
  title: string,
): Promise<void> {
  return invoke<void>("rename_conversation", { root, id, title });
}

export async function deleteConversation(root: string, id: string): Promise<void> {
  return invoke<void>("delete_conversation", { root, id });
}

export async function listChatMessages(
  root: string,
  conversationId: string,
): Promise<AiMessage[]> {
  return invoke<AiMessage[]>("list_chat_messages", {
    root,
    conversationId,
  });
}

export async function updateChatMessage(
  root: string,
  id: string,
  content: string,
): Promise<void> {
  return invoke<void>("update_chat_message", { root, id, content });
}

export async function deleteChatMessage(root: string, id: string): Promise<void> {
  return invoke<void>("delete_chat_message", { root, id });
}

export async function clearChat(root: string, conversationId: string): Promise<void> {
  return invoke<void>("clear_chat", { root, conversationId });
}

export async function previewContext(
  root: string,
  question: string,
  conversationId: string | null,
): Promise<ContextPreview> {
  return invoke<ContextPreview>("preview_context", {
    root,
    question,
    conversationId,
  });
}

export async function cancelChatStream(requestId: string): Promise<void> {
  return invoke<void>("cancel_chat_stream", { requestId });
}

/**
 * Stream one chat turn. Deltas arrive over the Tauri Channel; the promise
 * resolves with the persisted turn (or rejects — partial text is kept
 * server-side either way).
 */
export async function chatStream(args: {
  root: string;
  profileId: string | null;
  requestId: string;
  content: string;
  /** null = start a new conversation; Rust returns the id in ChatTurn. */
  conversationId: string | null;
  onChunk: (chunk: AiChunk) => void;
}): Promise<ChatTurn> {
  // The channel cleans itself up when Rust drops it at the end of the turn.
  const channel = new Channel<AiChunk>(args.onChunk);
  return invoke<ChatTurn>("chat_stream", {
    root: args.root,
    profileId: args.profileId,
    requestId: args.requestId,
    content: args.content,
    conversationId: args.conversationId,
    channel,
  });
}

export async function getStyleDna(root: string): Promise<string> {
  return invoke<string>("get_style_dna", { root });
}

export async function setStyleDna(root: string, dna: string): Promise<void> {
  return invoke<void>("set_style_dna", { root, dna });
}

// ---------------------------------------------------------------------------
// Editor AI tools (Phase 7)
// ---------------------------------------------------------------------------

export async function aiTransform(args: {
  root: string;
  profileId: string | null;
  action: TransformAction;
  selection: string;
  requestId: string;
  onChunk: (chunk: AiChunk) => void;
}): Promise<string> {
  const channel = new Channel<AiChunk>(args.onChunk);
  return invoke<string>("ai_transform", {
    root: args.root,
    profileId: args.profileId,
    action: args.action,
    selection: args.selection,
    requestId: args.requestId,
    channel,
  });
}

export async function continueWriting(args: {
  root: string;
  profileId: string | null;
  preceding: string;
  requestId: string;
  onChunk: (chunk: AiChunk) => void;
}): Promise<string> {
  const channel = new Channel<AiChunk>(args.onChunk);
  return invoke<string>("continue_writing", {
    root: args.root,
    profileId: args.profileId,
    preceding: args.preceding,
    requestId: args.requestId,
    channel,
  });
}

export async function auditProse(args: {
  root: string;
  profileId: string | null;
  text: string;
  requestId: string;
  onChunk: (chunk: AiChunk) => void;
}): Promise<AuditFinding[]> {
  const channel = new Channel<AiChunk>(args.onChunk);
  return invoke<AuditFinding[]>("audit_prose", {
    root: args.root,
    profileId: args.profileId,
    text: args.text,
    requestId: args.requestId,
    channel,
  });
}

// ---------------------------------------------------------------------------
// Plot architect
// ---------------------------------------------------------------------------

export async function listPlotBeats(root: string): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("list_plot_beats", { root });
}

/** Bootstrap or rebuild the whole blueprint (wipes assignments). */
export async function replacePlotBeats(
  root: string,
  beats: PlotBeatInput[],
): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("replace_plot_beats", { root, beats });
}

/** Append one beat at the end (assignments untouched). */
export async function addPlotBeat(
  root: string,
  name: string,
  intent: string,
  summary: string,
): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("add_plot_beat", { root, name, intent, summary });
}

export async function updatePlotBeat(args: {
  root: string;
  id: string;
  name: string;
  intent: string;
  summary: string;
}): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("update_plot_beat", { root: args.root, id: args.id, name: args.name, intent: args.intent, summary: args.summary });
}

/** Slide a beat one step up (-1) or down (+1). */
export async function movePlotBeat(
  root: string,
  id: string,
  delta: number,
): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("move_plot_beat", { root, id, delta });
}

export async function deletePlotBeat(root: string, id: string): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("delete_plot_beat", { root, id });
}

/** Put a document on a beat; `null` lifts it back off. */
export async function assignDocumentToBeat(
  root: string,
  documentId: string,
  beatId: string | null,
): Promise<PlotBeat[]> {
  return invoke<PlotBeat[]>("assign_document_to_beat", { root, documentId, beatId });
}

/** Ask the model to place the binder's scenes on the blueprint. */
export async function plotSuggestAssignments(
  root: string,
  profileId: string | null,
): Promise<PlotSuggestion[]> {
  return invoke<PlotSuggestion[]>("plot_suggest_assignments", { root, profileId });
}

// ---------------------------------------------------------------------------
// Codex images (portraits, maps, diagrams)
// ---------------------------------------------------------------------------

/** Attach an image file to an entry; copied into codex/assets/. */
export async function setCodexImage(
  root: string,
  id: string,
  sourcePath: string,
): Promise<CodexEntry> {
  return invoke<CodexEntry>("set_codex_image", { root, id, sourcePath });
}

export async function clearCodexImage(root: string, id: string): Promise<CodexEntry> {
  return invoke<CodexEntry>("clear_codex_image", { root, id });
}

/** The entry's image as a data URL, or null when it has none. */
export async function getCodexImage(root: string, id: string): Promise<string | null> {
  return invoke<string | null>("get_codex_image", { root, id });
}

// ---------------------------------------------------------------------------
// Plugins
// ---------------------------------------------------------------------------

export async function listPlugins(root: string): Promise<PluginManifest[]> {
  return invoke<PluginManifest[]>("list_plugins", { root });
}

export async function readPluginSource(root: string, id: string): Promise<string> {
  return invoke<string>("read_plugin_source", { root, id });
}

export async function setPluginEnabled(
  root: string,
  id: string,
  enabled: boolean,
): Promise<PluginManifest[]> {
  return invoke<PluginManifest[]>("set_plugin_enabled", { root, id, enabled });
}

export async function installExamplePlugin(root: string): Promise<PluginManifest[]> {
  return invoke<PluginManifest[]>("install_example_plugin", { root });
}
/** Download a public GitHub repo zipball, install, and enable it. */
export async function installPluginFromUrl(
  root: string,
  url: string,
): Promise<PluginManifest[]> {
  return invoke<PluginManifest[]>("install_plugin_from_url", { root, url });
}

// ---------------------------------------------------------------------------
// Publishing studio
// ---------------------------------------------------------------------------

export async function getPublishing(root: string): Promise<PublishingInfo> {
  return invoke<PublishingInfo>("get_publishing", { root });
}

export async function savePublishing(args: {
  root: string;
  publisher: string;
  copyright: string;
  description: string;
  isbn: string;
}): Promise<PublishingInfo> {
  return invoke<PublishingInfo>("save_publishing", { root: args.root, publisher: args.publisher, copyright: args.copyright, description: args.description, isbn: args.isbn });
}

export async function setPublishingCover(
  root: string,
  sourcePath: string,
): Promise<PublishingInfo> {
  return invoke<PublishingInfo>("set_publishing_cover", { root, sourcePath });
}

export async function clearPublishingCover(root: string): Promise<PublishingInfo> {
  return invoke<PublishingInfo>("clear_publishing_cover", { root });
}

// ---------------------------------------------------------------------------
// Cross-book universe
// ---------------------------------------------------------------------------

export async function listUniverseBooks(root: string): Promise<UniverseBook[]> {
  return invoke<UniverseBook[]>("list_universe_books", { root });
}

/** Link a sibling book folder (must contain project.json). */
export async function addUniverseBook(
  root: string,
  bookRoot: string,
): Promise<UniverseBook[]> {
  return invoke<UniverseBook[]>("add_universe_book", { root, bookRoot });
}

export async function removeUniverseBook(
  root: string,
  bookRoot: string,
): Promise<UniverseBook[]> {
  return invoke<UniverseBook[]>("remove_universe_book", { root, bookRoot });
}

/** Read-only merge of the linked books' Story Bibles (capped). */
export async function listUniverseCodex(root: string): Promise<UniverseCodexEntry[]> {
  return invoke<UniverseCodexEntry[]>("list_universe_codex", { root });
}

/** The editorial board roster (seats the UI offers, in roster order). */
export async function listBoardMembers(): Promise<BoardMember[]> {
  return invoke<BoardMember[]>("list_board_members");
}

/** Convene the board: each seat reviews the passage, notes stream back. */
export async function editorialBoard(args: {
  root: string;
  profileId: string | null;
  text: string;
  personas: string[];
  requestId: string;
  onNote: (note: BoardFinding) => void;
}): Promise<BoardFinding[]> {
  const channel = new Channel<BoardFinding>(args.onNote);
  return invoke<BoardFinding[]>("editorial_board", {
    root: args.root,
    profileId: args.profileId,
    text: args.text,
    personas: args.personas,
    requestId: args.requestId,
    channel,
  });
}

/** Continuity guardian: the page vs. the Story Bible, as structured findings. */
export async function continuityCheck(args: {
  root: string;
  profileId: string | null;
  text: string;
  requestId: string;
  onChunk: (chunk: AiChunk) => void;
}): Promise<ContinuityFinding[]> {
  const channel = new Channel<AiChunk>(args.onChunk);
  return invoke<ContinuityFinding[]>("continuity_check", {
    root: args.root,
    profileId: args.profileId,
    text: args.text,
    requestId: args.requestId,
    channel,
  });
}

/** What-if simulator: a hypothetical change, mapped to ripple effects. */
export async function whatifSimulate(args: {
  root: string;
  profileId: string | null;
  hypothesis: string;
  requestId: string;
  onChunk: (chunk: AiChunk) => void;
}): Promise<WhatIfEffect[]> {
  const channel = new Channel<AiChunk>(args.onChunk);
  return invoke<WhatIfEffect[]>("whatif_simulate", {
    root: args.root,
    profileId: args.profileId,
    hypothesis: args.hypothesis,
    requestId: args.requestId,
    channel,
  });
}

// ---------------------------------------------------------------------------
// Spellcheck
// ---------------------------------------------------------------------------

/** The cached dictionary pair for a language, if an earlier download left one. */
export async function readCachedDictionary(
  lang: string,
): Promise<[string, string] | null> {
  return invoke<[string, string] | null>("read_cached_dictionary", { lang });
}

/** Store a freshly downloaded dictionary pair under the OS cache directory. */
export async function saveCachedDictionary(
  lang: string,
  aff: string,
  dic: string,
): Promise<void> {
  return invoke<void>("save_cached_dictionary", { lang, aff, dic });
}

/** Words this project agreed to stop flagging. */
export async function listSpellIgnores(root: string): Promise<string[]> {
  return invoke<string[]>("list_spell_ignores", { root });
}

export async function addSpellIgnore(root: string, word: string): Promise<void> {
  return invoke<void>("add_spell_ignore", { root, word });
}

export async function clearSpellIgnores(root: string): Promise<void> {
  return invoke<void>("clear_spell_ignores", { root });
}

// ---------------------------------------------------------------------------
// Draft branching
// ---------------------------------------------------------------------------

export async function listBranches(root: string, docId: string): Promise<BranchMeta[]> {
  return invoke<BranchMeta[]>("list_branches", { root, docId });
}

/** Branch off from the current draft; the new line becomes the live one. */
export async function createBranch(
  root: string,
  docId: string,
  name: string,
): Promise<BranchMeta> {
  return invoke<BranchMeta>("create_branch", { root, docId, name });
}

/** Move the page onto another draft line (flushes where you were first). */
export async function switchBranch(
  root: string,
  docId: string,
  branchId: string,
): Promise<SaveOutcome> {
  return invoke<SaveOutcome>("switch_branch", { root, docId, branchId });
}

/** Overwrite a branch with the page as it stands now. */
export async function updateBranch(
  root: string,
  docId: string,
  branchId: string,
): Promise<BranchMeta> {
  return invoke<BranchMeta>("update_branch", { root, docId, branchId });
}

export async function renameBranch(
  root: string,
  branchId: string,
  name: string,
): Promise<BranchMeta> {
  return invoke<BranchMeta>("rename_branch", { root, branchId, name });
}

export async function deleteBranch(root: string, branchId: string): Promise<void> {
  return invoke<void>("delete_branch", { root, branchId });
}

export async function getBranch(root: string, id: string): Promise<BranchDetail> {
  return invoke<BranchDetail>("get_branch", { root, id });
}

// ---------------------------------------------------------------------------
// Snapshots and export (Phase 8)
// ---------------------------------------------------------------------------

export async function createSnapshot(args: {
  root: string;
  docId: string;
  kind: "manual" | "auto" | "preAi";
  label?: string;
}): Promise<SnapshotMeta> {
  return invoke<SnapshotMeta>("create_snapshot", {
    root: args.root,
    docId: args.docId,
    kind: args.kind,
    label: args.label ?? "",
  });
}

export async function listSnapshots(root: string, docId: string): Promise<SnapshotMeta[]> {
  return invoke<SnapshotMeta[]>("list_snapshots", { root, docId: docId });
}

export async function getSnapshot(root: string, id: string): Promise<SnapshotDetail> {
  return invoke<SnapshotDetail>("get_snapshot", { root, id });
}

export async function restoreSnapshot(root: string, id: string): Promise<SaveOutcome> {
  return invoke<SaveOutcome>("restore_snapshot", { root, id });
}

export async function deleteSnapshot(root: string, id: string): Promise<void> {
  return invoke<void>("delete_snapshot", { root, id });
}

/** Give a snapshot a human name ("before the rewrite", "clean draft"). */
export async function renameSnapshot(
  root: string,
  id: string,
  label: string,
): Promise<SnapshotMeta> {
  return invoke<SnapshotMeta>("rename_snapshot", { root, id, label });
}

export async function exportManuscript(args: {
  root: string;
  scope: ExportScope;
  docId: string | null;
  format: ExportFormat;
}): Promise<ExportedFile> {
  return invoke<ExportedFile>("export_manuscript", {
    root: args.root,
    scope: args.scope,
    docId: args.docId,
    format: args.format,
  });
}

export async function saveExport(path: string, content: string): Promise<void> {
  return invoke<void>("save_export", { path, content });
}
/** Whole-project JSON manifest; the frontend zips it (archive export). */
export async function exportProjectBundle(
  root: string,
): Promise<ExportedFile> {
  return invoke<ExportedFile>("export_project_bundle", { root });
}

/** Binary sibling of `saveExport` — used for the EPUB container. */
export async function saveExportBinary(
  path: string,
  contentBase64: string,
): Promise<void> {
  return invoke<void>("save_export_binary", {
    path,
    contentBase64,
  });
}

// ---------------------------------------------------------------------------
// Cloud sync (Supabase)
// ---------------------------------------------------------------------------

export async function getSyncState(): Promise<SyncState> {
  return invoke<SyncState>("get_sync_state");
}

/** Validates + connection-tests before storing; throws on failure. */
export async function saveSyncCredentials(
  url: string,
  key: string,
): Promise<SyncState> {
  return invoke<SyncState>("save_sync_credentials", { url, key });
}

export async function clearSyncCredentials(): Promise<void> {
  return invoke<void>("clear_sync_credentials");
}

export async function getProjectSync(root: string): Promise<ProjectSyncInfo> {
  return invoke<ProjectSyncInfo>("get_project_sync", { root });
}

/** One push+pull cycle for a project. Push mirrors; pull never deletes. */
export async function syncProject(root: string): Promise<SyncReport> {
  return invoke<SyncReport>("sync_project", { root });
}

export async function listCloudProjects(): Promise<CloudProject[]> {
  return invoke<CloudProject[]>("list_cloud_projects");
}

/** Downloads a cloud project into `parentDir`; returns the new folder. */
export async function downloadCloudProject(
  cloudId: string,
  parentDir: string,
): Promise<string> {
  return invoke<string>("download_cloud_project", { cloudId, parentDir });
}

// ---------------------------------------------------------------------------
// Storage providers (WebDAV / S3 bundle sync)
// ---------------------------------------------------------------------------

export async function getStorageState(): Promise<StorageProviderState[]> {
  return invoke<StorageProviderState[]>("get_storage_state");
}

/** Connection-tested (probe object round-trip) before storing. */
export async function saveStorageWebdav(
  url: string,
  username: string,
  password: string,
): Promise<void> {
  return invoke<void>("save_storage_webdav", { url, username, password });
}

/** Connection-tested (signed bucket list) before storing. */
export async function saveStorageS3(
  endpoint: string,
  region: string,
  bucket: string,
  accessKey: string,
  secretKey: string,
  prefix?: string,
): Promise<void> {
  return invoke<void>("save_storage_s3", {
    endpoint,
    region,
    bucket,
    accessKey,
    secretKey,
    prefix,
  });
}

export async function clearStorage(kind: "webdav" | "s3"): Promise<void> {
  return invoke<void>("clear_storage", { kind });
}

/** Local vs. cloud bundle stamps for the open book. */
export async function getStorageStatus(root: string): Promise<StorageStatus> {
  return invoke<StorageStatus>("get_storage_status", { root });
}

/** Uploads every file, then the manifest (last = completeness marker). */
export async function pushStorageBundle(
  root: string,
): Promise<StorageSyncReport> {
  return invoke<StorageSyncReport>("push_storage_bundle", { root });
}

/** Downloads + overwrites changed files, then reindexes from disk. */
export async function pullStorageBundle(
  root: string,
): Promise<StorageSyncReport> {
  return invoke<StorageSyncReport>("pull_storage_bundle", { root });
}

// ---------------------------------------------------------------------------
// Device sharing (encrypted Wi-Fi transfer)
// ---------------------------------------------------------------------------

/** Starts a one-shot listener; returns the status with the connection code. */
export async function shareStart(root: string): Promise<ShareStatus> {
  return invoke<ShareStatus>("share_start", { root });
}

export async function shareStop(): Promise<ShareStatus> {
  return invoke<ShareStatus>("share_stop");
}

export async function shareStatus(): Promise<ShareStatus> {
  return invoke<ShareStatus>("share_status");
}

/** Key exchange only — returns the SAS; nothing is applied until confirm. */
export async function shareConnect(addr: string): Promise<ShareConnectResult> {
  return invoke<ShareConnectResult>("share_connect", { addr });
}

/** Sends the typed security code, receives + decrypts, writes a fresh project folder. */
export async function shareConfirmReceive(
  parentDir: string,
  code: string,
): Promise<ShareReport> {
  return invoke<ShareReport>("share_confirm_receive", { parentDir, code });
}

export async function shareCancel(): Promise<ShareStatus> {
  return invoke<ShareStatus>("share_cancel");
}

/** Ask GitHub Releases for the latest version (the app update machine). */
export async function checkForUpdate(): Promise<UpdateInfo> {
  return invoke<UpdateInfo>("check_for_update");
}

/** Roots the mobile folder picker may start from (app storage only). */
export async function listStorageRoots(): Promise<FolderEntry[]> {
  return invoke<FolderEntry[]>("list_storage_roots");
}

/** Subfolders of one directory — mobile picker navigation. */
export async function listDirectory(path: string): Promise<FolderEntry[]> {
  return invoke<FolderEntry[]>("list_directory", { path });
}

/** Where mobile exports land (no usable save dialog under scoped storage). */
export async function defaultExportPath(fileName: string): Promise<string> {
  return invoke<string>("default_export_path", { fileName });
}

/** Park webview-selected image bytes on disk for the path-based commands. */
export async function stageImageBytes(dataBase64: string): Promise<string> {
  return invoke<string>("stage_image_bytes", { dataBase64 });
}
