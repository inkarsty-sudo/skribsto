/**
 * Typed wrappers around Tauri's `invoke` — the single place the frontend
 * talks to Rust. Command names match the Rust `#[tauri::command]` functions.
 *
 * Argument keys are passed in the Rust (snake_case) spelling verbatim, so the
 * wire format never depends on Tauri's casing conventions.
 */
import { invoke } from "@tauri-apps/api/core";
import type {
  AppErrorPayload,
  AppInfo,
  CodexEntry,
  CodexLink,
  DailyStat,
  DbStatus,
  DocumentContent,
  DocumentNode,
  DocType,
  ProjectSummary,
  RecentProject,
  ReindexReport,
  SaveOutcome,
  SearchHit,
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
    parent_id: parentId,
    doc_type: docType,
    title,
  });
}

export async function updateDocumentMeta(
  root: string,
  id: string,
  title?: string,
  status?: string,
  synopsis?: string,
  targetWords?: number | null,
): Promise<DocumentNode> {
  return invoke<DocumentNode>("update_document_meta", {
    root,
    id,
    title,
    status,
    synopsis,
    // null clears the target; undefined leaves it untouched.
    target_words: targetWords === null ? -1 : targetWords,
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
    parent_id: parentId,
    sort_order: sortOrder,
  });
}

export async function rebalanceFolder(
  root: string,
  parentId: string | null,
): Promise<DocumentNode[]> {
  return invoke<DocumentNode[]>("rebalance_folder", {
    root,
    parent_id: parentId,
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
    entry_type: entryType,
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
    entry_type: entryType,
    summary,
    aliases,
    inject,
    traits_json: traitsJson,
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
    source_id: sourceId,
    target_id: targetId,
    relation_label: relationLabel,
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
    source_id: sourceId,
    target_id: targetId,
    relation_label: relationLabel,
  });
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
