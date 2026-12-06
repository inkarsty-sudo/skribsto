/**
 * Draft branches for the open scene.
 *
 * A branch is a named draft line: the file on disk always holds the live
 * draft, branch rows hold the alternatives, and switching flushes where you
 * are before writing the target through the normal save pipeline. The store
 * mirrors snapshotStore's shape so the History tab can host both lists.
 */
import { create } from "zustand";
import {
  createBranch,
  deleteBranch,
  formatTauriError,
  getBranch,
  listBranches,
  renameBranch,
  switchBranch,
  updateBranch,
} from "../lib/tauri";
import { flushEditor } from "../lib/editorFlush";
import { useEditorStore } from "./editorStore";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";
import type { BranchDetail, BranchMeta } from "../types";

interface BranchState {
  docId: string | null;
  items: BranchMeta[];
  selectedId: string | null;
  detail: BranchDetail | null;
  loading: boolean;
  switching: boolean;
  error: string | null;

  load: (root: string, docId: string) => Promise<void>;
  select: (root: string, id: string | null) => Promise<void>;
  create: (root: string, docId: string, name: string) => Promise<boolean>;
  switchTo: (root: string, docId: string, branchId: string) => Promise<void>;
  overwrite: (root: string, docId: string, branchId: string) => Promise<void>;
  rename: (root: string, branchId: string, name: string) => Promise<void>;
  remove: (root: string, branchId: string) => Promise<void>;
  clearFor: (docId: string) => void;
}

export const useBranchStore = create<BranchState>((set, get) => ({
  docId: null,
  items: [],
  selectedId: null,
  detail: null,
  loading: false,
  switching: false,
  error: null,

  load: async (root, docId) => {
    if (get().docId === docId && !get().loading) return;
    set({ loading: true, error: null, docId });
    try {
      const items = await listBranches(root, docId);
      set({ items, loading: false });
    } catch (err) {
      set({ loading: false, error: formatTauriError(err) });
    }
  },

  select: async (root, id) => {
    set({ selectedId: id, detail: null });
    if (!id) return;
    try {
      const detail = await getBranch(root, id);
      // A newer click may have landed while this one was in flight.
      if (get().selectedId === id) set({ detail });
    } catch (err) {
      set({ error: formatTauriError(err) });
    }
  },

  create: async (root, docId, name) => {
    try {
      await createBranch(root, docId, name);
      set({ items: await listBranches(root, docId), docId });
      useUI.getState().toast("success", "Branch created.");
      return true;
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
      return false;
    }
  },

  switchTo: async (root, docId, branchId) => {
    if (get().switching) return;
    set({ switching: true, error: null });
    try {
      // Land any debounced typing first: the backend flushes the departing
      // line from the file, so the file must hold the very latest text.
      await flushEditor(docId);
      await switchBranch(root, docId, branchId);
      // Remount onto the new text: epoch first, then re-read the body (it
      // goes null → refetch, so the editor unmounts and mounts fresh).
      useEditorStore.getState().bumpEpoch();
      await useProject.getState().select(docId);
      await useProject.getState().refreshTree();
      const items = await listBranches(root, docId);
      const target = items.find((b) => b.id === branchId) ?? null;
      set({
        items,
        docId,
        switching: false,
        // The page now *is* this line — show its hint, not a stale diff.
        selectedId: branchId,
        detail: null,
      });
      useUI
        .getState()
        .toast("success", `Switched to ${target?.isMain ? "Main" : target?.name ?? "branch"}.`);
    } catch (err) {
      const message = formatTauriError(err);
      set({ switching: false, error: message });
      useUI.getState().toast("error", message);
    }
  },

  overwrite: async (root, docId, branchId) => {
    try {
      await updateBranch(root, docId, branchId);
      set({ items: await listBranches(root, docId), docId });
      useUI.getState().toast("success", "Branch updated from the current page.");
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  rename: async (root, branchId, name) => {
    try {
      await renameBranch(root, branchId, name);
      const docId = get().docId;
      if (docId) set({ items: await listBranches(root, docId) });
      if (get().selectedId === branchId) {
        const detail = await getBranch(root, branchId);
        set({ detail });
      }
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  remove: async (root, branchId) => {
    // Deleting the live line moves the page back to Main — remember that
    // before the row (and its active flag) is gone.
    const wasActive = get().items.find((b) => b.id === branchId)?.isActive ?? false;
    const docId = get().docId;
    try {
      // Same discipline as switching: pending typing lands before the file
      // is rewritten (deleting the live line writes Main's text back).
      if (wasActive && docId) await flushEditor(docId);
      await deleteBranch(root, branchId);
      const items = docId ? await listBranches(root, docId) : [];
      const lostSelection = get().selectedId === branchId;
      set((s) => ({
        items,
        selectedId: lostSelection ? null : s.selectedId,
        detail: lostSelection ? null : s.detail,
      }));
      if (wasActive && docId) {
        useEditorStore.getState().bumpEpoch();
        await useProject.getState().select(docId);
        await useProject.getState().refreshTree();
      }
      useUI.getState().toast("success", "Branch deleted.");
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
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
      switching: false,
      error: null,
    });
  },
}));
