import { create } from "zustand";
import type { ThemeName, ViewMode } from "../types";

/** Right-pane tabs, mirroring InspectorPane's TAB_DEFS. */
export type InspectorTab = "page" | "session" | "prose" | "history" | "chat";

export interface Toast {
  id: number;
  kind: "error" | "info" | "success";
  text: string;
}

const WIDTH_KEY = "skribsto.panes";

interface PaneSizes {
  left: number;
  right: number;
}

function loadPaneSizes(): PaneSizes {
  try {
    const raw = localStorage.getItem(WIDTH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PaneSizes>;
      return {
        left: clamp(parsed.left ?? 288, 200, 480),
        right: clamp(parsed.right ?? 320, 240, 560),
      };
    }
  } catch {
    /* fall through to defaults */
  }
  return { left: 288, right: 320 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface UIState {
  theme: ThemeName;
  toasts: Toast[];
  /** Distraction-free mode: hides all chrome except the page. */
  zen: boolean;
  /** Keeps the active line vertically centered. */
  typewriter: boolean;
  /** Dims everything but the current paragraph. */
  focus: boolean;
  paletteOpen: boolean;
  /** Plugin manager dialog (command palette → Manage plugins). */
  pluginsOpen: boolean;
  /** Cloud sync dialog (status bar / launcher header). */
  syncOpen: boolean;
  rightOpen: boolean;
  panes: PaneSizes;
  /** Which center view the studio is showing. */
  viewMode: ViewMode;
  /** Left pane tab: Binder tree or Story Bible list. */
  leftTab: "binder" | "codex";
  /** Right pane tab — controlled so search hits can jump into the chat. */
  inspectorTab: InspectorTab;

  setViewMode: (viewMode: ViewMode) => void;
  setLeftTab: (tab: "binder" | "codex") => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setTheme: (theme: ThemeName) => void;
  cycleTheme: () => void;
  toast: (kind: Toast["kind"], text: string) => void;
  dismiss: (id: number) => void;
  setZen: (zen: boolean) => void;
  setTypewriter: (typewriter: boolean) => void;
  setFocus: (focus: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  setPluginsOpen: (open: boolean) => void;
  setSyncOpen: (open: boolean) => void;
  toggleRight: () => void;
  setPaneWidth: (side: "left" | "right", width: number) => void;
}

const THEME_ORDER: ThemeName[] = ["dark", "light", "sepia", "nord", "eink"];

let nextToastId = 1;

export const useUI = create<UIState>((set, get) => ({
  theme: (document.documentElement.dataset.theme as ThemeName) || "dark",
  toasts: [],
  zen: false,
  typewriter: false,
  focus: false,
  paletteOpen: false,
  pluginsOpen: false,
  syncOpen: false,
  rightOpen: true,
  panes: loadPaneSizes(),
  viewMode: "editor",
  leftTab: "binder",
  inspectorTab: "page",

  setViewMode: (viewMode) => set({ viewMode }),
  setLeftTab: (leftTab) => set({ leftTab }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),

  setTheme: (theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("skribsto.theme", theme);
    } catch {
      /* storage unavailable — theme simply won't persist */
    }
    set({ theme });
  },

  cycleTheme: () => {
    const current = get().theme;
    const index = THEME_ORDER.indexOf(current);
    get().setTheme(THEME_ORDER[(index + 1) % THEME_ORDER.length]);
  },

  toast: (kind, text) => {
    const id = nextToastId++;
    set((state) => ({ toasts: [...state.toasts, { id, kind, text }] }));
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    }, 6000);
  },

  dismiss: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  setZen: (zen) => set({ zen }),
  setTypewriter: (typewriter) => set({ typewriter }),
  setFocus: (focus) => set({ focus }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setPluginsOpen: (pluginsOpen) => set({ pluginsOpen }),
  setSyncOpen: (syncOpen) => set({ syncOpen }),
  toggleRight: () => set((state) => ({ rightOpen: !state.rightOpen })),

  setPaneWidth: (side, width) => {
    const panes = {
      ...get().panes,
      [side]: side === "left" ? clamp(width, 200, 480) : clamp(width, 240, 560),
    };
    try {
      localStorage.setItem(WIDTH_KEY, JSON.stringify(panes));
    } catch {
      /* non-fatal */
    }
    set({ panes });
  },
}));
