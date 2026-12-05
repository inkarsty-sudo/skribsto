/**
 * The plot blueprint: ordered beats and the scenes sitting on them.
 *
 * Every mutation returns the fresh board from Rust, so this store just
 * swaps the list — no local reordering to drift out of sync. AI
 * suggestions arrive validated (only real scene and beat ids) and are
 * applied one by one or all at once; applying refreshes the board and
 * drops the suggestion.
 */
import { create } from "zustand";
import {
  addPlotBeat,
  assignDocumentToBeat,
  deletePlotBeat,
  formatTauriError,
  listPlotBeats,
  movePlotBeat,
  plotSuggestAssignments,
  replacePlotBeats,
  updatePlotBeat,
} from "../lib/tauri";
import { useAiStore } from "./aiStore";
import { useUI } from "./uiStore";
import type { PlotBeat, PlotBeatInput, PlotSuggestion } from "../types";

interface PlotState {
  beats: PlotBeat[];
  loading: boolean;
  error: string | null;
  suggestions: PlotSuggestion[];
  suggesting: boolean;

  load: (root: string) => Promise<void>;
  bootstrap: (root: string, beats: PlotBeatInput[]) => Promise<void>;
  /** Wipe the blueprint back to the empty (template) state. */
  clear: (root: string) => Promise<void>;
  add: (root: string, name: string) => Promise<void>;
  update: (
    root: string,
    id: string,
    name: string,
    intent: string,
    summary: string,
  ) => Promise<void>;
  move: (root: string, id: string, delta: number) => Promise<void>;
  remove: (root: string, id: string) => Promise<void>;
  assign: (root: string, documentId: string, beatId: string | null) => Promise<void>;
  suggest: (root: string) => Promise<void>;
  applySuggestion: (root: string, suggestion: PlotSuggestion) => Promise<void>;
  applyAll: (root: string) => Promise<void>;
  clearSuggestions: () => void;
}

// Newest-load-wins: a project switch mid-flight must not let the old
// project's response land on the new project's board.
let loadSeq = 0;

export const usePlotStore = create<PlotState>((set, get) => ({
  beats: [],
  loading: false,
  error: null,
  suggestions: [],
  suggesting: false,

  load: async (root) => {
    const mine = ++loadSeq;
    set({ loading: true, error: null });
    try {
      const beats = await listPlotBeats(root);
      if (mine !== loadSeq) return; // superseded by a newer load
      set({ beats, loading: false });
    } catch (err) {
      if (mine !== loadSeq) return;
      set({ loading: false, error: formatTauriError(err) });
    }
  },

  clear: async (root) => {
    try {
      set({
        beats: await replacePlotBeats(root, []),
        suggestions: [],
        error: null,
      });
      useUI.getState().toast("success", "Blueprint cleared.");
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  bootstrap: async (root, beats) => {
    try {
      set({
        beats: await replacePlotBeats(root, beats),
        error: null,
        suggestions: [],
      });
      useUI.getState().toast("success", "The blueprint is ready.");
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  add: async (root, name) => {
    try {
      set({ beats: await addPlotBeat(root, name, "", ""), error: null });
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  update: async (root, id, name, intent, summary) => {
    try {
      set({ beats: await updatePlotBeat({ root, id, name, intent, summary }), error: null });
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  move: async (root, id, delta) => {
    try {
      set({ beats: await movePlotBeat(root, id, delta), error: null });
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  remove: async (root, id) => {
    try {
      set({ beats: await deletePlotBeat(root, id), error: null });
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  assign: async (root, documentId, beatId) => {
    try {
      set({ beats: await assignDocumentToBeat(root, documentId, beatId), error: null });
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  suggest: async (root) => {
    if (get().suggesting) return;
    set({ suggesting: true, error: null });
    try {
      const suggestions = await plotSuggestAssignments(
        root,
        useAiStore.getState().activeProfileId,
      );
      set({ suggestions, suggesting: false });
      useUI
        .getState()
        .toast(
          "success",
          suggestions.length === 0
            ? "The model could not place any scenes."
            : `The model placed ${suggestions.length} ${
                suggestions.length === 1 ? "scene" : "scenes"
              }.`,
        );
    } catch (err) {
      const message = formatTauriError(err);
      set({ suggesting: false, error: message });
      useUI.getState().toast("error", message);
    }
  },

  applySuggestion: async (root, suggestion) => {
    try {
      const beats = await assignDocumentToBeat(
        root,
        suggestion.documentId,
        suggestion.beatId,
      );
      set((s) => ({
        beats,
        suggestions: s.suggestions.filter((entry) => entry !== suggestion),
        error: null,
      }));
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  applyAll: async (root) => {
    const pending = [...get().suggestions];
    try {
      let beats = get().beats;
      for (const suggestion of pending) {
        beats = await assignDocumentToBeat(
          root,
          suggestion.documentId,
          suggestion.beatId,
        );
      }
      set({ beats, suggestions: [], error: null });
      useUI.getState().toast("success", `Applied ${pending.length} placements.`);
    } catch (err) {
      const message = formatTauriError(err);
      set({ error: message });
      useUI.getState().toast("error", message);
    }
  },

  clearSuggestions: () => set({ suggestions: [] }),
}));
