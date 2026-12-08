import { create } from "zustand";
import { haptic } from "../lib/haptics";
import { scheduledTheme } from "../lib/themeSchedule";
import type { ThemeName, UpdateInfo, ViewMode } from "../types";

/** Right-pane tabs, mirroring InspectorPane's TAB_DEFS. */
export type InspectorTab =
  | "page"
  | "session"
  | "prose"
  | "history"
  | "chat"
  | "spelling"
  | "changes";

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
  /** Auto light/dark by clock (07:00–18:59 light); manual picks turn it off. */
  themeAuto: boolean;
  toasts: Toast[];
  /** Distraction-free mode: hides all chrome except the page. */
  zen: boolean;
  /** Keeps the active line vertically centered. */
  typewriter: boolean;
  /** Dims everything but the current paragraph. */
  focus: boolean;
  paletteOpen: boolean;
  /** Find & replace bar over the open scene (mod+f, item 97). */
  findOpen: boolean;
  /** Command palette opened documents-only (mod+g, item 99). */
  paletteDocsOnly: boolean;
  /** Bookmark jump list dialog (mod+shift+b, item 102). */
  bookmarksOpen: boolean;
  healthOpen: boolean;
  /** Set by the jump list: the editor resolves this block, selects it,
   *  scrolls it into view, then clears the marker. */
  bookmarkJump: { docId: string; paraIndex: number; preview: string } | null;
  /** Plugin manager dialog (command palette → Manage plugins). */
  pluginsOpen: boolean;
  /** Cloud sync dialog (status bar / launcher header). */
  syncOpen: boolean;
  /** Export dialog — promoted from Workspace state so shortcuts can open it. */
  exportOpen: boolean;
  /** Update dialog — GitHub release notice (auto-checked once per launch). */
  updateInfo: UpdateInfo | null;
  /** Keyboard-shortcuts dialog (command palette → Keyboard shortcuts). */
  shortcutsOpen: boolean;
  /** Idea-inbox capture dialog (item 8). */
  inboxOpen: boolean;
  /** Citation manager dialog (item 14). */
  citationsOpen: boolean;
  /** Anthology builder dialog (item 17). */
  anthologyOpen: boolean;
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
  /** Apply a theme without touching the schedule (the clock uses this). */
  applyTheme: (theme: ThemeName) => void;
  setThemeAuto: (on: boolean) => void;
  cycleTheme: () => void;
  toast: (kind: Toast["kind"], text: string) => void;
  dismiss: (id: number) => void;
  setZen: (zen: boolean) => void;
  setTypewriter: (typewriter: boolean) => void;
  setFocus: (focus: boolean) => void;
  setPaletteOpen: (open: boolean, opts?: { docsOnly?: boolean }) => void;
  setFindOpen: (open: boolean) => void;
  setBookmarksOpen: (open: boolean) => void;
  setHealthOpen: (open: boolean) => void;
  setBookmarkJump: (
    jump: { docId: string; paraIndex: number; preview: string } | null,
  ) => void;
  setPluginsOpen: (open: boolean) => void;
  setSyncOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setUpdateInfo: (info: UpdateInfo | null) => void;
  setShortcutsOpen: (open: boolean) => void;
  setInboxOpen: (open: boolean) => void;
  setCitationsOpen: (open: boolean) => void;
  setAnthologyOpen: (open: boolean) => void;
  toggleRight: () => void;
  setPaneWidth: (side: "left" | "right", width: number) => void;
}

const THEME_ORDER: ThemeName[] = ["dark", "light", "sepia", "nord", "eink"];

let nextToastId = 1;

const THEME_AUTO_KEY = "skribsto.themeAuto";

function readThemeAuto(): boolean {
  try {
    return localStorage.getItem(THEME_AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

function writeThemeAuto(on: boolean): void {
  try {
    localStorage.setItem(THEME_AUTO_KEY, on ? "1" : "0");
  } catch {
    /* storage unavailable — the schedule simply won't persist */
  }
}

/** Apply the clock's theme while the schedule is on; a no-op otherwise. */
function applyScheduledTheme(): void {
  const state = useUI.getState();
  if (!state.themeAuto) return;
  const target = scheduledTheme(new Date().getHours());
  if (state.theme !== target) state.applyTheme(target);
}

export const useUI = create<UIState>((set, get) => ({
  theme: (document.documentElement.dataset.theme as ThemeName) || "dark",
  themeAuto: readThemeAuto(),
  toasts: [],
  zen: false,
  typewriter: false,
  focus: false,
  paletteOpen: false,
  paletteDocsOnly: false,
  findOpen: false,
  bookmarksOpen: false,
  healthOpen: false,
  bookmarkJump: null,
  pluginsOpen: false,
  syncOpen: false,
  exportOpen: false,
  updateInfo: null,
  shortcutsOpen: false,
  inboxOpen: false,
  citationsOpen: false,
  anthologyOpen: false,
  rightOpen: true,
  panes: loadPaneSizes(),
  viewMode: "editor",
  leftTab: "binder",
  inspectorTab: "page",

  setViewMode: (viewMode) => set({ viewMode }),
  setLeftTab: (leftTab) => set({ leftTab }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),

  applyTheme: (theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("skribsto.theme", theme);
    } catch {
      /* storage unavailable — theme simply won't persist */
    }
    set({ theme });
  },

  setTheme: (theme) => {
    // A manual pick is an explicit choice: the schedule steps aside.
    writeThemeAuto(false);
    set({ themeAuto: false });
    get().applyTheme(theme);
  },

  setThemeAuto: (on) => {
    writeThemeAuto(on);
    set({ themeAuto: on });
    if (on) applyScheduledTheme();
  },

  cycleTheme: () => {
    const current = get().theme;
    const index = THEME_ORDER.indexOf(current);
    get().setTheme(THEME_ORDER[(index + 1) % THEME_ORDER.length]);
  },

  toast: (kind, text) => {
    const id = nextToastId++;
    // Micro-interaction: the phone buzzes with the toast (no-op off
    // mobile / when the OEM disables vibration).
    if (kind === "error") haptic("error");
    else if (kind === "success") haptic("light");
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
  setPaletteOpen: (paletteOpen, opts) =>
    set({ paletteOpen, paletteDocsOnly: opts?.docsOnly ?? false }),
  setFindOpen: (findOpen) => set({ findOpen }),
  setBookmarksOpen: (bookmarksOpen) => set({ bookmarksOpen }),
  setHealthOpen: (healthOpen) => set({ healthOpen }),
  setBookmarkJump: (bookmarkJump) => set({ bookmarkJump }),
  setPluginsOpen: (pluginsOpen) => set({ pluginsOpen }),
  setSyncOpen: (syncOpen) => set({ syncOpen }),
  setExportOpen: (exportOpen) => set({ exportOpen }),
  setUpdateInfo: (updateInfo) => set({ updateInfo }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setInboxOpen: (inboxOpen) => set({ inboxOpen }),
  setCitationsOpen: (citationsOpen) => set({ citationsOpen }),
  setAnthologyOpen: (anthologyOpen) => set({ anthologyOpen }),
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

// The schedule ticks quietly once a minute and once at startup; switching
// the toggle on (setThemeAuto) also applies the current hour immediately.
if (typeof window !== "undefined") {
  applyScheduledTheme();
  window.setInterval(applyScheduledTheme, 60_000);
}
