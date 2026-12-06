/**
 * Word sprints: a 25-minute timer in the status bar that counts the words
 * you write while it runs (banking them across document switches), then
 * records a personal best locally. No accounts, no sync — the best lives
 * in localStorage beside the theme.
 */
import { create } from "zustand";
import { translate } from "../lib/i18n";
import { sprintWords } from "../lib/sprint";
import { useEditorStore } from "./editorStore";
import { useProject } from "./projectStore";
import { useUI } from "./uiStore";

const BEST_KEY = "skribsto.sprintBest";
const SPRINT_MS = 25 * 60_000;

interface SprintState {
  running: boolean;
  endsAt: number | null;
  remainingMs: number;
  /** Words already earned on documents left behind mid-sprint. */
  banked: number;
  /** liveWords when the open document started counting; -1 = not yet known. */
  docStart: number;
  best: number;

  start: () => void;
  finish: () => void;
  cancel: () => void;
  tick: () => void;
}

function readBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeBest(value: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(value));
  } catch {
    /* storage unavailable — the best simply won't persist */
  }
}

let timer: number | null = null;

function startTimer(): void {
  stopTimer();
  timer = window.setInterval(() => useSprint.getState().tick(), 500);
}

function stopTimer(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

export const useSprint = create<SprintState>((set, get) => ({
  running: false,
  endsAt: null,
  remainingMs: 0,
  banked: 0,
  docStart: -1,
  best: readBest(),

  start: () => {
    if (get().running) return;
    const live = useEditorStore.getState().liveWords;
    set({
      running: true,
      endsAt: Date.now() + SPRINT_MS,
      remainingMs: SPRINT_MS,
      banked: 0,
      docStart: live,
    });
    startTimer();
  },

  tick: () => {
    const { endsAt } = get();
    if (!endsAt) return;
    const remaining = endsAt - Date.now();
    if (remaining <= 0) {
      get().finish();
      return;
    }
    set({ remainingMs: remaining });
  },

  finish: () => {
    const state = get();
    if (!state.running) return;
    stopTimer();
    const live = useEditorStore.getState().liveWords;
    const total = sprintWords(state.banked, state.docStart, live);
    const best = Math.max(state.best, total);
    if (best > state.best) writeBest(best);
    set({
      running: false,
      endsAt: null,
      remainingMs: 0,
      banked: 0,
      docStart: -1,
      best,
    });
    useUI
      .getState()
      .toast(
        "success",
        translate("sprint.result")
          .replace("{n}", String(total))
          .replace("{b}", String(best)),
      );
  },

  cancel: () => {
    stopTimer();
    set({
      running: false,
      endsAt: null,
      remainingMs: 0,
      banked: 0,
      docStart: -1,
    });
  },
}));

// Mid-sprint document switch: bank what the old page gave us and wait for
// the new page's word count before counting again.
useProject.subscribe((state, prev) => {
  if (state.selectedId === prev.selectedId) return;
  const sprint = useSprint.getState();
  if (!sprint.running) return;
  const live = useEditorStore.getState().liveWords;
  const banked =
    sprint.banked +
    (sprint.docStart >= 0 ? Math.max(0, live - sprint.docStart) : 0);
  useSprint.setState({ banked, docStart: -1 });
});

// The new document's baseline arrives with its first count update.
useEditorStore.subscribe((state, prev) => {
  const sprint = useSprint.getState();
  if (!sprint.running || sprint.docStart >= 0) return;
  if (state.liveWords !== prev.liveWords) {
    useSprint.setState({ docStart: state.liveWords });
  }
});
