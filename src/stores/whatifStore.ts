/**
 * What-if simulator state (Batch 11).
 *
 * Hypotheses are ephemeral by design: effects live in memory until the next
 * run and nothing is ever written to the project. Cancellation mirrors the
 * guardian/audit flow — a cancelled simulation is a change of mind, not a
 * failure.
 */
import { create } from "zustand";
import { cancelChatStream, formatTauriError, whatifSimulate } from "../lib/tauri";
import { translate } from "../lib/i18n";
import type { WhatIfEffect } from "../types";
import { useAiStore } from "./aiStore";
import { useUI } from "./uiStore";

interface WhatIfState {
  hypothesis: string;
  running: boolean;
  effects: WhatIfEffect[] | null;
  error: string | null;
  requestId: string | null;
  /** The hypothesis the current effects were produced from (staleness UI). */
  ranFor: string | null;

  setHypothesis: (text: string) => void;
  run: (root: string) => Promise<void>;
  cancel: () => void;
  clear: () => void;
}

const newRequestId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `whatif-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const useWhatIfStore = create<WhatIfState>((set, get) => ({
  hypothesis: "",
  running: false,
  effects: null,
  error: null,
  requestId: null,
  ranFor: null,

  setHypothesis: (hypothesis) => set({ hypothesis }),

  run: async (root) => {
    if (get().running) return;
    const hypothesis = get().hypothesis.trim();
    if (!hypothesis) return;
    const requestId = newRequestId();
    set({ running: true, error: null, requestId, effects: null });
    try {
      const effects = await whatifSimulate({
        root,
        profileId: useAiStore.getState().activeProfileId,
        hypothesis,
        requestId,
        onChunk: () => {
          /* raw JSON streams in as progress; nothing to show yet */
        },
      });
      set({
        running: false,
        effects,
        ranFor: hypothesis,
        error: null,
        requestId: null,
      });
      useUI.getState().toast(
        "success",
        effects.length === 0
          ? translate("whatif.noRippleToast")
          : translate("whatif.doneToast").replace("{n}", String(effects.length)),
      );
    } catch (err) {
      const message = formatTauriError(err);
      // A cancelled simulation is the author changing their mind.
      if (/cancel/i.test(message)) {
        set({ running: false, requestId: null });
        return;
      }
      set({ running: false, error: message, requestId: null });
      useUI.getState().toast("error", message);
    }
  },

  cancel: () => {
    const { requestId, running } = get();
    if (!running || !requestId) return;
    void cancelChatStream(requestId);
  },

  clear: () => set({ effects: null, error: null, ranFor: null }),
}));