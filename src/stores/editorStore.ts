import { create } from "zustand";

export type SaveState = "idle" | "dirty" | "saving" | "saved";

interface EditorState {
  saveState: SaveState;
  lastSavedAt: string | null;
  /** Live word count of the open document (updates as you type). */
  liveWords: number;

  markDirty: () => void;
  markSaving: () => void;
  markSaved: () => void;
  markIdle: () => void;
  setLiveWords: (words: number) => void;
}

export const useEditorStore = create<EditorState>((set) => ({
  saveState: "idle",
  lastSavedAt: null,
  liveWords: 0,

  markDirty: () => set({ saveState: "dirty" }),
  markSaving: () => set({ saveState: "saving" }),
  markSaved: () =>
    set({
      saveState: "saved",
      lastSavedAt: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    }),
  markIdle: () => set({ saveState: "idle" }),
  setLiveWords: (liveWords) => set({ liveWords }),
}));
