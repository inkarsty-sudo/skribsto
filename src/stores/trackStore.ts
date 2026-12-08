/**
 * Tracked-changes state: whether recording is on for this project (a
 * persisted setting — no new IPC, `setSetting` already exists) and a
 * revision counter the Changes tab subscribes to so it refreshes while
 * the writer types. The redlines themselves live in the document marks;
 * this store never holds them.
 */
import { create } from "zustand";
import {
  formatTauriError,
  getSetting,
  setSetting,
} from "../lib/tauri";
import { useUI } from "./uiStore";

interface TrackState {
  enabled: boolean;
  /** Bumped on every edit and accept/reject; the Changes tab re-reads. */
  revision: number;

  load: (root: string) => Promise<void>;
  setEnabled: (root: string, on: boolean) => Promise<void>;
  bump: () => void;
}

export const useTrackStore = create<TrackState>((set, get) => ({
  enabled: false,
  revision: 0,

  load: async (root) => {
    try {
      const raw = await getSetting(root, "trackEnabled");
      let enabled = false;
      if (raw !== null) {
        try {
          enabled = Boolean(JSON.parse(raw));
        } catch {
          enabled = raw === "1";
        }
      }
      set({ enabled });
    } catch {
      // No project database (browser preview): keep the session default.
      set({ enabled: false });
    }
  },

  setEnabled: async (root, on) => {
    set({ enabled: on });
    try {
      await setSetting(root, "trackEnabled", JSON.stringify(on));
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  bump: () => set({ revision: get().revision + 1 }),
}));
