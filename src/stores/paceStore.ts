/**
 * Session pace: samples the running word total every 15 seconds so the
 * inspector can draw a live curve. The total is banked across document
 * switches exactly like a sprint — deltas on each open page, summed —
 * so moving between scenes never resets the session.
 */
import { create } from "zustand";
import type { PaceSample } from "../lib/pace";
import { useEditorStore } from "./editorStore";
import { useProject } from "./projectStore";

/** One hour of history at one sample per 15 seconds. */
const SAMPLE_MS = 15_000;
const MAX_SAMPLES = 240;

interface PaceState {
  samples: PaceSample[];
}

export const usePace = create<PaceState>(() => ({ samples: [] }));

/** Words written this session (banked across documents). */
let banked = 0;
let docStart = -1;

function sessionWords(): number | null {
  if (docStart < 0) return null;
  const live = useEditorStore.getState().liveWords;
  return banked + Math.max(0, live - docStart);
}

// Mid-session document switch: bank the old page's delta.
useProject.subscribe((state, prev) => {
  if (state.selectedId === prev.selectedId) return;
  const live = useEditorStore.getState().liveWords;
  if (docStart >= 0) banked += Math.max(0, live - docStart);
  docStart = -1;
});

// The new document's baseline arrives with its first count update.
useEditorStore.subscribe((state, prev) => {
  if (docStart >= 0) return;
  if (state.liveWords !== prev.liveWords) docStart = state.liveWords;
});

if (typeof window !== "undefined") {
  window.setInterval(() => {
    const words = sessionWords();
    if (words === null) return;
    const { samples } = usePace.getState();
    const next = [...samples, { t: Date.now(), w: words }];
    usePace.setState({
      samples: next.length > MAX_SAMPLES ? next.slice(-MAX_SAMPLES) : next,
    });
  }, SAMPLE_MS);
}
