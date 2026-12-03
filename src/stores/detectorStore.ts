/**
 * Tier 1 prose detector state.
 *
 * The manuscript editor schedules analyses (300 ms debounce, per the spec);
 * a Web Worker does the heavy lifting and posts results back. Results are
 * tagged with a sequence number so a fast typist never sees stale findings,
 * and with the document id they belong to so several open editors (split,
 * scrivenings) never decorate each other's prose.
 */
import { create } from "zustand";
import {
  formatTauriError,
  getCustomSlopWords,
  setCustomSlopWords,
} from "../lib/tauri";
import { analyze } from "../lib/prose/analyze";
import type { AnalysisResult, Finding, ProseStats } from "../lib/prose/analyze";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";

const DEBOUNCE_MS = 300;
const STORAGE_KEY = "skribsto.detector";

function initialDecorationsOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

interface DetectorState {
  findings: Finding[];
  stats: ProseStats | null;
  running: boolean;
  error: string | null;
  /** Whether findings are underlined in the manuscript. */
  decorationsOn: boolean;
  /** The user's private tired-words list (.codex/custom_slop_words.json). */
  customWords: string[];
  customWordsLoaded: boolean;
  /** Document the current findings belong to. */
  docId: string | null;
  /** The exact text of the last dispatched analysis (for dedupe + rerun). */
  lastText: string | null;

  toggleDecorations: () => void;
  schedule: (docId: string, getPlainText: () => string) => void;
  rerun: () => void;
  clearFor: (docId: string) => void;
  loadCustomWords: () => Promise<void>;
  saveCustomWords: (words: string[]) => Promise<void>;
}

export const useDetectorStore = create<DetectorState>((set, get) => ({
  findings: [],
  stats: null,
  running: false,
  error: null,
  decorationsOn: initialDecorationsOn(),
  customWords: [],
  customWordsLoaded: false,
  docId: null,
  lastText: null,

  toggleDecorations: () => {
    const next = !get().decorationsOn;
    try {
      localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      /* private browsing: the toggle still works for this session */
    }
    set({ decorationsOn: next });
  },

  schedule: (docId, getPlainText) => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      const text = getPlainText();
      const state = get();
      // Nothing changed since the last successful run — stay quiet.
      if (state.docId === docId && state.lastText === text && !state.error) {
        return;
      }
      dispatch(docId, text);
    }, DEBOUNCE_MS);
  },

  rerun: () => {
    const { lastText, docId } = get();
    if (lastText === null || docId === null) return;
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    dispatch(docId, lastText);
  },

  clearFor: (docId) => {
    if (get().docId !== docId) return;
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    set({
      findings: [],
      stats: null,
      running: false,
      error: null,
      docId: null,
      lastText: null,
    });
  },

  loadCustomWords: async () => {
    if (get().customWordsLoaded) return;
    const root = useProject.getState().current?.root;
    if (!root) return;
    try {
      const words = await getCustomSlopWords(root);
      set({ customWords: words, customWordsLoaded: true });
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  saveCustomWords: async (words) => {
    const root = useProject.getState().current?.root;
    if (!root) return;
    try {
      await setCustomSlopWords(root, words);
      set({ customWords: words, customWordsLoaded: true });
      get().rerun();
      useUI.getState().toast("success", "Tired-words list saved.");
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },
}));

// ---------------------------------------------------------------------------
// Worker plumbing (module scope: one worker, one debounce timer, one counter)
// ---------------------------------------------------------------------------

let worker: Worker | null = null;
let timer: number | null = null;
let seq = 0;
let latestSeq = 0;

function ensureWorker(): Worker | null {
  if (!worker) {
    try {
      worker = new Worker(new URL("../workers/proseWorker.ts", import.meta.url));
    } catch {
      // Very old webviews reject the Worker constructor entirely; the
      // caller falls back to analyzing on the main thread.
      return null;
    }
    worker.onmessage = (
      event: MessageEvent<{
        seq: number;
        ok: boolean;
        result?: AnalysisResult;
        error?: string;
      }>,
    ) => {
      const data = event.data;
      if (data.seq !== latestSeq) return; // Superseded by a newer edit.
      if (data.ok && data.result) {
        useDetectorStore.setState({
          findings: data.result.findings,
          stats: data.result.stats,
          running: false,
          error: null,
        });
      } else {
        useDetectorStore.setState({
          running: false,
          error: data.error ?? "the analysis failed",
        });
      }
    };
    worker.onerror = () => {
      // Drop the broken worker; the next dispatch recreates it or falls
      // back to the main thread.
      worker = null;
      useDetectorStore.setState({
        running: false,
        error: "the analysis worker stopped responding",
      });
    };
  }
  return worker;
}

/** Above this size, main-thread analysis would jank; refuse instead. */
const MAIN_THREAD_LIMIT = 200_000;

function dispatch(docId: string, text: string): void {
  seq += 1;
  latestSeq = seq;
  useDetectorStore.setState({
    running: true,
    docId,
    lastText: text,
    error: null,
  });

  const w = ensureWorker();
  if (w) {
    w.postMessage({
      seq,
      text,
      customWords: useDetectorStore.getState().customWords,
    });
    return;
  }

  // No worker available (exotic webview): analyze inline for reasonable
  // document sizes so the detector still works, just without isolation.
  if (text.length > MAIN_THREAD_LIMIT) {
    useDetectorStore.setState({
      running: false,
      error: "this manuscript is too large to analyze without a worker",
    });
    return;
  }
  try {
    const result = analyze(text, useDetectorStore.getState().customWords);
    if (seq !== latestSeq) return;
    useDetectorStore.setState({
      findings: result.findings,
      stats: result.stats,
      running: false,
      error: null,
    });
  } catch (err) {
    useDetectorStore.setState({
      running: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}