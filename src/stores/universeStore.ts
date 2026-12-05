/**
 * The cross-book universe: linked sibling books and a read-only merge
 * of their Story Bibles.
 *
 * Links live in the project's own project.json (they sync with the
 * book, hold no secrets); unreachable folders stay listed and simply
 * report `reachable: false`. The local codex is merged in the view, not
 * here — the backend only ever reads other books.
 */
import { create } from "zustand";
import {
  addUniverseBook,
  formatTauriError,
  listUniverseBooks,
  listUniverseCodex,
  removeUniverseBook,
} from "../lib/tauri";
import { useUI } from "./uiStore";
import type { UniverseBook, UniverseCodexEntry } from "../types";

interface UniverseState {
  books: UniverseBook[];
  entries: UniverseCodexEntry[];
  loading: boolean;
  busy: boolean;
  error: string | null;

  load: (root: string) => Promise<void>;
  add: (root: string, bookRoot: string) => Promise<boolean>;
  remove: (root: string, bookRoot: string) => Promise<void>;
}

// Newest-load-wins (see plotStore): never let a stale project's
// response overwrite the current one.
let loadSeq = 0;

export const useUniverseStore = create<UniverseState>((set, get) => ({
  books: [],
  entries: [],
  loading: false,
  busy: false,
  error: null,

  load: async (root) => {
    const mine = ++loadSeq;
    set({ loading: true, error: null });
    try {
      const [books, entries] = await Promise.all([
        listUniverseBooks(root),
        listUniverseCodex(root),
      ]);
      if (mine !== loadSeq) return; // superseded by a newer load
      set({ books, entries, loading: false });
    } catch (err) {
      if (mine !== loadSeq) return;
      set({ loading: false, error: formatTauriError(err) });
    }
  },

  add: async (root, bookRoot) => {
    if (get().busy) return false;
    set({ busy: true, error: null });
    try {
      const books = await addUniverseBook(root, bookRoot);
      const entries = await listUniverseCodex(root);
      set({ books, entries, busy: false });
      useUI.getState().toast("success", "Book linked to the universe.");
      return true;
    } catch (err) {
      const message = formatTauriError(err);
      set({ busy: false, error: message });
      useUI.getState().toast("error", message);
      return false;
    }
  },

  remove: async (root, bookRoot) => {
    if (get().busy) return;
    set({ busy: true, error: null });
    try {
      const books = await removeUniverseBook(root, bookRoot);
      const entries = await listUniverseCodex(root);
      set({ books, entries, busy: false });
    } catch (err) {
      const message = formatTauriError(err);
      set({ busy: false, error: message });
      useUI.getState().toast("error", message);
    }
  },
}));
