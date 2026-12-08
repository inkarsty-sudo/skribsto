import { create } from "zustand";

export type SaveState = "idle" | "dirty" | "saving" | "saved";

interface EditorState {
  saveState: SaveState;
  lastSavedAt: string | null;
  /** Live word count of the open document (updates as you type). */
  liveWords: number;
  /** Live character count (whitespace excluded). */
  liveChars: number;
  /** Bumped when the open document must be re-read from disk (snapshot
   *  restore). The manuscript pane keys the editor with it, so a restored
   *  page remounts instead of being clobbered by the next autosave. */
  epoch: number;
  /** The manuscript pane whose editor currently owns the Find bar (and the
   *  insertion caret): scrivenings/split mount several editors at once, and
   *  only one may render the overlay at z-50. */
  activeDocId: string | null;

  setActiveDocId: (id: string) => void;
  markDirty: () => void;
  markSaving: () => void;
  markSaved: () => void;
  markIdle: () => void;
  setLiveCounts: (words: number, chars: number) => void;
  bumpEpoch: () => void;
}

export const useEditorStore = create<EditorState>((set) => ({
  saveState: "idle",
  lastSavedAt: null,
  liveWords: 0,
  liveChars: 0,
  epoch: 0,
  activeDocId: null,

  setActiveDocId: (id) => set({ activeDocId: id }),

  bumpEpoch: () => set((s) => ({ epoch: s.epoch + 1 })),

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
  setLiveCounts: (liveWords, liveChars) => set({ liveWords, liveChars }),
}));
