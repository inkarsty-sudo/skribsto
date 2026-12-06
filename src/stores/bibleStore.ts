import { create } from "zustand";
import {
  acceptBibleSuggestion,
  dismissBibleSuggestion,
  formatTauriError,
  listBibleSuggestions,
  restoreBibleSuggestions,
} from "../lib/tauri";
import { translate } from "../lib/i18n";
import type { BibleSuggestion } from "../types";
import { useCodex } from "./codexStore";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";

/**
 * Living Story Bible (wishlist #803): the manuscript proposes Story Bible
 * entries. Suggestions are recomputed from the prose on every scan — only
 * dismissals persist — so the panel never drifts from what the book says.
 */
interface BibleState {
  suggestions: BibleSuggestion[] | null;
  loading: boolean;

  load: () => Promise<void>;
  /** One-click accept: create the entry, rescan, refresh the codex list. */
  accept: (name: string) => Promise<boolean>;
  dismiss: (key: string) => Promise<void>;
  restore: () => Promise<void>;
}

const fail = (err: unknown) =>
  useUI.getState().toast("error", formatTauriError(err));

const rootOf = (): string | null =>
  useProject.getState().current?.root ?? null;

export const useBible = create<BibleState>((set, get) => ({
  suggestions: null,
  loading: false,

  load: async () => {
    const root = rootOf();
    if (!root) return;
    set({ loading: true });
    try {
      const suggestions = await listBibleSuggestions(root);
      set({ suggestions, loading: false });
    } catch (err) {
      set({ suggestions: null, loading: false });
      fail(err);
    }
  },

  accept: async (name) => {
    const root = rootOf();
    if (!root) return false;
    try {
      const entry = await acceptBibleSuggestion(root, name);
      useUI
        .getState()
        .toast(
          "success",
          translate("codex.suggestions.acceptedToast").replace(
            "{name}",
            entry.name,
          ),
        );
      // The new entry covers the candidate on the next scan, and the codex
      // list needs the fresh entry too.
      await Promise.all([get().load(), useCodex.getState().load()]);
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  },

  dismiss: async (key) => {
    const root = rootOf();
    if (!root) return;
    // Optimistic removal; the backend row makes it permanent across rescans.
    set({
      suggestions: (get().suggestions ?? []).filter((s) => s.key !== key),
    });
    try {
      await dismissBibleSuggestion(root, key);
    } catch (err) {
      fail(err);
      await get().load(); // Resync from the backend on failure.
    }
  },

  restore: async () => {
    const root = rootOf();
    if (!root) return;
    try {
      await restoreBibleSuggestions(root);
      useUI
        .getState()
        .toast("success", translate("codex.suggestions.restoredToast"));
      await get().load();
    } catch (err) {
      fail(err);
    }
  },
}));