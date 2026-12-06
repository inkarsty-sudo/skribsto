import { create } from "zustand";
import {
  createCodex,
  deleteCodex,
  linkCodex,
  listCodex,
  listCodexLinks,
  unlinkCodex,
  updateCodex,
} from "../lib/tauri";
import { formatTauriError } from "../lib/tauri";
import type { CodexEntry, CodexEntryType, CodexLink, InjectMode } from "../types";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";

interface CodexState {
  entries: CodexEntry[] | null;
  links: CodexLink[] | null;
  selectedId: string | null;
  /** Whether the editor underlines mentioned names/aliases. */
  highlight: boolean;

  load: () => Promise<void>;
  select: (id: string | null) => void;
  create: (
    entryType: CodexEntryType,
    name: string,
  ) => Promise<CodexEntry | null>;
  save: (
    entryId: string,
    patch: {
      name: string;
      entryType: CodexEntryType;
      summary: string;
      aliases: string[];
      inject: InjectMode;
      traits: Record<string, string>;
      notes: string;
    },
  ) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
  link: (sourceId: string, targetId: string, label: string) => Promise<void>;
  unlink: (sourceId: string, targetId: string, label: string) => Promise<void>;
  setHighlight: (on: boolean) => void;
}

const fail = (err: unknown) =>
  useUI.getState().toast("error", formatTauriError(err));

const rootOf = (): string | null =>
  useProject.getState().current?.root ?? null;

export const useCodex = create<CodexState>((set, get) => ({
  entries: null,
  links: null,
  selectedId: null,
  highlight: true,

  load: async () => {
    const root = rootOf();
    if (!root) return;
    try {
      const [entries, links] = await Promise.all([
        listCodex(root),
        listCodexLinks(root),
      ]);
      set({ entries, links });
    } catch (err) {
      fail(err);
    }
  },

  select: (selectedId) => set({ selectedId }),

  create: async (entryType, name) => {
    const root = rootOf();
    if (!root) return null;
    try {
      const entry = await createCodex(root, entryType, name);
      await get().load();
      set({ selectedId: entry.id });
      return entry;
    } catch (err) {
      fail(err);
      return null;
    }
  },

  save: async (entryId, patch) => {
    const root = rootOf();
    if (!root) return false;
    try {
      await updateCodex(
        root,
        entryId,
        patch.name,
        patch.entryType,
        patch.summary,
        patch.aliases,
        patch.inject,
        JSON.stringify(patch.traits),
        patch.notes,
      );
      await get().load();
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  },

  remove: async (id) => {
    const root = rootOf();
    if (!root) return;
    try {
      await deleteCodex(root, id);
      if (get().selectedId === id) set({ selectedId: null });
      await get().load();
    } catch (err) {
      fail(err);
    }
  },

  link: async (sourceId, targetId, label) => {
    const root = rootOf();
    if (!root) return;
    try {
      await linkCodex(root, sourceId, targetId, label);
      await get().load();
    } catch (err) {
      fail(err);
    }
  },

  unlink: async (sourceId, targetId, label) => {
    const root = rootOf();
    if (!root) return;
    try {
      await unlinkCodex(root, sourceId, targetId, label);
      await get().load();
    } catch (err) {
      fail(err);
    }
  },

  setHighlight: (highlight) => set({ highlight }),
}));
