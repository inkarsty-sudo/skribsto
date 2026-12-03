/**
 * Tier 2 (LLM) audit state.
 *
 * One audit run per page: the caller hands in the exact plain text that was
 * sent to the model, findings come back as JSON spans, and we resolve each
 * `quote` against that same text so the list and the editor decorations can
 * never disagree about where a finding lives. If the prose changed after the
 * audit, the decoration layer simply stops drawing stale marks.
 */
import { create } from "zustand";
import { auditProse, formatTauriError } from "../lib/tauri";
import { useAiStore } from "./aiStore";
import { useUI } from "./uiStore";
import type { AuditFinding } from "../types";

export interface AuditSpan {
  start: number;
  end: number;
  text: string;
}

export interface AuditHit {
  finding: AuditFinding;
  /** Occurrences of `finding.quote` inside the audited text (usually one). */
  spans: AuditSpan[];
}

interface AuditState {
  docId: string | null;
  hits: AuditHit[];
  running: boolean;
  error: string | null;
  /** The text the current findings were resolved against (for staleness UI). */
  auditedText: string | null;

  run: (root: string, docId: string, text: string) => Promise<void>;
  clearFor: (docId: string) => void;
}

/** Resolve every finding's quote against the audited text, in order. */
function resolveHits(text: string, findings: AuditFinding[]): AuditHit[] {
  const hits: AuditHit[] = [];
  let cursor = 0;
  for (const finding of findings) {
    const quote = finding.quote.trim();
    if (!quote) continue;
    const start = text.indexOf(quote, cursor);
    if (start === -1) continue; // Model hallucinated the quote; drop it.
    hits.push({
      finding,
      spans: [{ start, end: start + quote.length, text: quote }],
    });
    cursor = start + quote.length;
    if (hits.length >= 30) break; // Backend caps at 30; this is the seatbelt.
  }
  return hits;
}

export const useAuditStore = create<AuditState>((set, get) => ({
  docId: null,
  hits: [],
  running: false,
  error: null,
  auditedText: null,

  run: async (root, docId, text) => {
    if (get().running) return;
    const requestId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `audit-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    set({ running: true, error: null, docId });
    try {
      const findings = await auditProse({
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
        auditedText: text,
        error: null,
      });
      useUI
        .getState()
        .toast(
          "success",
          findings.length === 0
            ? "The auditor found nothing to flag."
            : `The auditor flagged ${findings.length} ${
                findings.length === 1 ? "passage" : "passages"
              }.`,
        );
    } catch (err) {
      const message = formatTauriError(err);
      // A cancelled audit is the author changing their mind, not a failure.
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
    set({ docId: null, hits: [], running: false, error: null, auditedText: null });
  },
}));