/**
 * Version history for the open scene.
 *
 * Snapshots live in the project index (SQLite); the bodies live there too,
 * so the diff viewer never needs the editor. Restoring runs the backend's
 * normal save pipeline and then bumps the editor epoch, which remounts the
 * manuscript pane so the restored text is what the author sees — and what
 * the next autosave writes.
 */
import { create } from "zustand";
import {
  createSnapshot,
  deleteSnapshot,
  formatTauriError,
  getSnapshot,
  listSnapshots,
  renameSnapshot,
  restoreSnapshot,
} from "../lib/tauri";
import { flushEditor } from "../lib/editorFlush";
import { useEditorStore } from "./editorStore";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";
import type { SnapshotDetail, SnapshotMeta } from "../types";

interface SnapshotState {
  docId: string | null;
  items: SnapshotMeta[];
  selectedId: string | null;
  detail: SnapshotDetail | null;
  loading: boolean;
  restoring: boolean;
  error: string | null;

  load: (root: string, docId: string) => Promise<void>;
  select: (root: string, id: string | null) => Promise<void>;
  snapshotNow: (
    root: string,
    docId: string,
    kind: "manual" | "auto" | "preAi",
    label?: string,
  ) => Promise<void>;
  remove: (root: string, id: string) => Promise<void>;
  rename: (root: string, id: string, label: string) => Promise<void>;
  restore: (root: string, id: string) => Promise<void>;
  clearFor: (docId: string) => void;
}

export const useSnapshotStore = create<SnapshotState>((set, get) => ({
  docId: null,
  items: [],
  selectedId: null,
  detail: null,
  loading: false,
  restoring: false,
  error: null,

  load: async (root, docId) => {
    if (get().docId === docId && !get().loading) return;
    set({ loading: true, error: null, docId });
    try {
      const items = await listSnapshots(root, docId);
      set({ items, loading: false });
    } catch (err) {
      set({ loading: false, error: formatTauriError(err) });
    }
  },

  select: async (root, id) => {
    set({ selectedId: id, detail: null });
    if (!id) return;
    try {
      const detail = await getSnapshot(root, id);
      // A newer click may have landed while this one was in flight.
      if (get().selectedId === id) set({ detail });
    } catch (err) {
      set({ error: formatTauriError(err) });
    }
  },

  snapshotNow: async (root, docId, kind, label) => {
    try {
      await createSnapshot({ root, docId, kind, label });
      const items = await listSnapshots(root, docId);
      set({ items, docId });
    } catch (err) {
      set({ error: formatTauriError(err) });
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  remove: async (root, id) => {
    try {
      await deleteSnapshot(root, id);
      const docId = get().docId;
      const items = docId ? await listSnapshots(root, docId) : [];
      set((s) => ({
        items,
        selectedId: s.selectedId === id ? null : s.selectedId,
        detail: s.selectedId === id ? null : s.detail,
      }));
    } catch (err) {
      set({ error: formatTauriError(err) });
    }
  },

  rename: async (root, id, label) => {
    try {
      await renameSnapshot(root, id, label);
      const docId = get().docId;
      if (docId) set({ items: await listSnapshots(root, docId) });
      if (get().selectedId === id) {
        const detail = await getSnapshot(root, id);
        set({ detail });
      }
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  restore: async (root, id) => {
    if (get().restoring) return;
    set({ restoring: true, error: null });
    try {
      // Land any debounced typing first — after the restore, the unmount
      // flush would otherwise write the pre-restore text over the file.
      const docId = get().docId;
      if (docId) await flushEditor(docId);
      await restoreSnapshot(root, id);
      // Re-read the body: the store's copy is the pre-restore text, and the
      // remounted editor only applies `content` at mount.
      useEditorStore.getState().bumpEpoch();
      if (docId) await useProject.getState().select(docId);
      // Refresh the tree so word counts and "last saved" agree with disk.
      await useProject.getState().refreshTree();
      useUI.getState().toast("success", "The page was restored.");
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    } finally {
      set({ restoring: false });
    }
  },

  clearFor: (docId) => {
    if (get().docId !== docId) return;
    set({
      docId: null,
      items: [],
      selectedId: null,
      detail: null,
      loading: false,
      error: null,
    });
  },
}));

/**
 * Fire-and-forget safety net before an AI edit lands: the author can always
 * roll back to the exact prose the model touched.
 */
export function snapshotBeforeAiEdit(
  root: string,
  docId: string,
  label: string,
): void {
  void createSnapshot({ root, docId, kind: "preAi", label }).catch(() => {
    // A failed safety snapshot must never block the author's edit.
  });
}