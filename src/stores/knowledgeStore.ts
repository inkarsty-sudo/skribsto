import { create } from "zustand";
import {
  clearKnowledgeStatus,
  createKnowledgeItem,
  deleteKnowledgeItem,
  formatTauriError,
  listKnowledge,
  setKnowledgeStatus,
  updateKnowledgeItem,
} from "../lib/tauri";
import type {
  KnowledgeItem,
  KnowledgeKind,
  KnowledgeMatrix,
  KnowledgeStatus,
} from "../types";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";

interface KnowledgeState {
  matrix: KnowledgeMatrix | null;
  busy: boolean;

  load: () => Promise<void>;
  createItem: (
    title: string,
    kind: KnowledgeKind,
    summary: string,
  ) => Promise<KnowledgeItem | null>;
  updateItem: (
    id: string,
    title: string,
    kind: KnowledgeKind,
    summary: string,
  ) => Promise<boolean>;
  removeItem: (id: string) => Promise<void>;
  /** status === null clears the stance back to unknown. */
  setStatus: (
    itemId: string,
    characterId: string,
    status: KnowledgeStatus | null,
    revealedIn?: string,
  ) => Promise<void>;
}

const fail = (err: unknown) =>
  useUI.getState().toast("error", formatTauriError(err));

const rootOf = (): string | null =>
  useProject.getState().current?.root ?? null;

export const useKnowledge = create<KnowledgeState>((set, get) => ({
  matrix: null,
  busy: false,

  load: async () => {
    const root = rootOf();
    if (!root) return;
    try {
      const matrix = await listKnowledge(root);
      set({ matrix });
    } catch (err) {
      fail(err);
    }
  },

  createItem: async (title, kind, summary) => {
    const root = rootOf();
    if (!root) return null;
    set({ busy: true });
    try {
      const item = await createKnowledgeItem(root, title, kind, summary);
      await get().load();
      return item;
    } catch (err) {
      fail(err);
      return null;
    } finally {
      set({ busy: false });
    }
  },

  updateItem: async (id, title, kind, summary) => {
    const root = rootOf();
    if (!root) return false;
    set({ busy: true });
    try {
      await updateKnowledgeItem(root, id, title, kind, summary);
      await get().load();
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      set({ busy: false });
    }
  },

  removeItem: async (id) => {
    const root = rootOf();
    if (!root) return;
    set({ busy: true });
    try {
      await deleteKnowledgeItem(root, id);
      await get().load();
    } catch (err) {
      fail(err);
    } finally {
      set({ busy: false });
    }
  },

  setStatus: async (itemId, characterId, status, revealedIn) => {
    const root = rootOf();
    if (!root) return;
    set({ busy: true });
    try {
      if (status === null) {
        await clearKnowledgeStatus(root, itemId, characterId);
      } else {
        await setKnowledgeStatus(root, itemId, characterId, status, revealedIn ?? "");
      }
      await get().load();
    } catch (err) {
      fail(err);
    } finally {
      set({ busy: false });
    }
  },
}));