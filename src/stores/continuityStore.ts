/**
 * Continuity guardian state (Batch 2).
 *
 * One check per page, mirroring the audit store: the caller hands in the
 * exact plain text that was sent to the model, findings come back with a
 * verbatim `quote`, and we resolve each quote against that same text so the
 * list and the editor can never disagree about where a finding lives. If
 * the prose changed after the check, stale findings simply stop resolving.
 */
import { create } from "zustand";
import { continuityCheck, formatTauriError } from "../lib/tauri";
import { useAiStore } from "./aiStore";
import { useUI } from "./uiStore";
import type { ContinuityFinding } from "../types";

export interface ContinuitySpan {
  start: number;
  end: number;
  text: string;
}

export interface ContinuityHit {
  finding: ContinuityFinding;
  /** Where `finding.quote` sits inside the checked text. */
  span: ContinuitySpan | null;
}

interface ContinuityState {
  docId: string | null;
  hits: ContinuityHit[];
  running: boolean;
  error: string | null;
  /** The text the current findings were resolved against (for staleness UI). */
  checkedText: string | null;

  run: (root: string, docId: string, text: string) => Promise<void>;
  clearFor: (docId: string) => void;
}

/** Resolve each finding's quote against the checked text, in order. */
function resolveHits(text: string, findings: ContinuityFinding[]): ContinuityHit[] {
  const hits: ContinuityHit[] = [];
  let cursor = 0;
  for (const finding of findings) {
    const quote = finding.quote.trim();
    if (!quote) continue;
    const start = text.indexOf(quote, cursor);
    if (start === -1) {
      // The model hallucinated the quote; keep the finding (the explanation
      // may still matter) but without a jump anchor.
      hits.push({ finding, span: null });
      continue;
    }
    hits.push({
      finding,
      span: { start, end: start + quote.length, text: quote },
    });
    cursor = start + quote.length;
    if (hits.length >= 20) break; // Backend caps at 20; this is the seatbelt.
  }
  return hits;
}

export const useContinuityStore = create<ContinuityState>((set, get) => ({
  docId: null,
  hits: [],
  running: false,
  error: null,
  checkedText: null,

  run: async (root, docId, text) => {
    if (get().running) return;
    const requestId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `continuity-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    set({ running: true, error: null, docId });
    try {
      const findings = await continuityCheck({
        root,
        profileId: useAiStore.getState().activeProfileId,
        text,
        requestId,
        onChunk: () => {
          /* raw JSON streams in as progress; nothing to show yet */
        },
      });
      set({
        running: false,
        hits: resolveHits(text, findings),
        checkedText: text,
        error: null,
      });
      useUI
        .getState()
        .toast(
          "success",
          findings.length === 0
            ? "The guardian found no contradictions."
            : `The guardian flagged ${findings.length} ${
                findings.length === 1 ? "contradiction" : "contradictions"
              }.`,
        );
    } catch (err) {
      const message = formatTauriError(err);
      // A cancelled check is the author changing their mind, not a failure.
      if (/cancel/i.test(message)) {
        set({ running: false });
        return;
      }
      set({ running: false, error: message });
      useUI.getState().toast("error", message);
    }
  },

  clearFor: (docId) => {
    if (get().docId !== docId) return;
    set({ docId: null, hits: [], running: false, error: null, checkedText: null });
  },
}));