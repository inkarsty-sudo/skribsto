/**
 * The editorial board: specialist personas reviewing the open page.
 *
 * Each seat is one audit-style LLM pass tagged with the editor who raised
 * the note; quotes are resolved against the exact text that was sent, the
 * same discipline as auditStore, so the panel and the editor decorations
 * always agree about where a note lives. Seats stream in — notes appear as
 * each editor finishes — and the selection persists per project.
 */
import { create } from "zustand";
import {
  cancelChatStream,
  editorialBoard,
  formatTauriError,
  getSetting,
  listBoardMembers,
  setSetting,
} from "../lib/tauri";
import { useAiStore } from "./aiStore";
import { useUI } from "./uiStore";
import type { BoardFinding, BoardHit, BoardMember } from "../types";

const SETTING_KEY = "board.seats";
/** Seats convened until the author says otherwise (cost-conscious default). */
const DEFAULT_SEATS = ["developmental", "line"];

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `board-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Resolve one note's quote against the reviewed text (no cursor: seats
 * review independently, so their quotes arrive in whatever order). */
function resolveOne(text: string, finding: BoardFinding): BoardHit | null {
  const quote = finding.finding.quote.trim();
  if (!quote) return null;
  const start = text.indexOf(quote);
  if (start === -1) return null; // Model hallucinated the quote; drop it.
  return { finding, spans: [{ start, end: start + quote.length, text: quote }] };
}

/** Resolve a finished run's notes, keeping each seat's internal order. */
function resolveAll(text: string, findings: BoardFinding[]): BoardHit[] {
  const hits: BoardHit[] = [];
  const seen = new Set<string>();
  for (const finding of findings) {
    const key = `${finding.editor}:${finding.finding.quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hit = resolveOne(text, finding);
    if (hit) hits.push(hit);
    if (hits.length >= 48) break;
  }
  return hits;
}

interface BoardState {
  members: BoardMember[];
  selected: string[];
  running: boolean;
  error: string | null;
  docId: string | null;
  hits: BoardHit[];
  requestId: string | null;

  loadMembers: () => Promise<void>;
  loadSelection: (root: string) => Promise<void>;
  toggleSeat: (root: string, id: string) => void;
  run: (root: string, docId: string, text: string) => Promise<void>;
  stop: () => void;
  dismiss: (hit: BoardHit) => void;
  /** Drop one applied span from a hit (after a suggestion replaces it). */
  dropSpan: (hit: BoardHit, start: number, end: number) => void;
  clearFor: (docId: string) => void;
}

export const useBoardStore = create<BoardState>((set, get) => ({
  members: [],
  selected: DEFAULT_SEATS,
  running: false,
  error: null,
  docId: null,
  hits: [],
  requestId: null,

  loadMembers: async () => {
    if (get().members.length > 0) return;
    try {
      set({ members: await listBoardMembers() });
    } catch (err) {
      set({ error: formatTauriError(err) });
    }
  },

  loadSelection: async (root) => {
    try {
      const raw = await getSetting(root, SETTING_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const seats = parsed.filter(
          (seat): seat is string => typeof seat === "string" && seat.length > 0,
        );
        if (seats.length > 0) set({ selected: seats });
      }
    } catch {
      // A corrupt setting must not stop the board; the default stands.
    }
  },

  toggleSeat: (root, id) => {
    const current = get().selected;
    const next = current.includes(id)
      ? current.filter((seat) => seat !== id)
      : [...current, id];
    // Keep at least one seat: an empty board can't convene.
    const final = next.length > 0 ? next : current;
    set({ selected: final });
    void setSetting(root, SETTING_KEY, JSON.stringify(final)).catch(() => {
      // Persistence is best-effort; the in-memory pick still works.
    });
  },

  run: async (root, docId, text) => {
    if (get().running) return;
    const requestId = newRequestId();
    // A page switch clears the store mid-run; late results must not land
    // on the new page.
    const fresh = () => get().requestId === requestId;
    set({
      running: true,
      error: null,
      docId,
      hits: [],
      requestId,
    });
    try {
      const findings = await editorialBoard({
        root,
        profileId: useAiStore.getState().activeProfileId,
        text,
        personas: get().selected,
        requestId,
        onNote: (note) => {
          if (!fresh()) return;
          // Progressive display: each seat's notes land as it finishes.
          const hit = resolveOne(text, note);
          if (hit) set((s) => ({ hits: [...s.hits, hit] }));
        },
      });
      if (!fresh()) return;
      // The return is the source of truth — replace the progressive stream.
      set({
        running: false,
        requestId: null,
        hits: resolveAll(text, findings),
      });
      useUI
        .getState()
        .toast(
          "success",
          findings.length === 0
            ? "The board found nothing to flag."
            : `The board raised ${findings.length} ${
                findings.length === 1 ? "note" : "notes"
              }.`,
        );
    } catch (err) {
      if (!fresh()) return;
      const message = formatTauriError(err);
      // A stopped board is the author changing their mind, not a failure.
      if (/cancel/i.test(message)) {
        set({ running: false, requestId: null });
        return;
      }
      set({ running: false, requestId: null, error: message });
      useUI.getState().toast("error", message);
    }
  },

  stop: () => {
    const requestId = get().requestId;
    if (requestId) void cancelChatStream(requestId);
  },

  dismiss: (hit) => {
    set((s) => ({ hits: s.hits.filter((entry) => entry !== hit) }));
  },

  dropSpan: (hit, start, end) => {
    set((s) => ({
      hits: s.hits
        .map((entry) =>
          entry === hit
            ? {
                ...entry,
                spans: entry.spans.filter(
                  (span) => !(span.start === start && span.end === end),
                ),
              }
            : entry,
        )
        .filter((entry) => entry.spans.length > 0),
    }));
  },

  clearFor: (docId) => {
    if (get().docId !== docId) return;
    set({
      running: false,
      error: null,
      docId: null,
      hits: [],
      requestId: null,
    });
  },
}));
