/**
 * Spellcheck state: settings, dictionary lifecycle, personal dictionary and
 * the suggestions popover. The editor plugin reads the shared context in
 * lib/spellcheck.ts; this store owns the fetching and the persistence, and
 * bumps `generation` so the plugin rebuilds its decorations.
 */
import { create } from "zustand";
import { translate } from "../lib/i18n";
import {
  DEFAULT_SPELL_LANG,
  SPELL_LANGS,
  type SpellIssue,
  bumpSpellContext,
  loadDictionary,
} from "../lib/spellcheck";
import {
  addSpellIgnore,
  clearSpellIgnores,
  formatTauriError,
  getSetting,
  listSpellIgnores,
  setSetting,
} from "../lib/tauri";
import { useCodex } from "./codexStore";
import { useUI } from "./uiStore";

export interface SpellPopoverState {
  from: number;
  to: number;
  word: string;
  suggestions: string[];
  x: number;
  y: number;
}

/**
 * "Ignore only here" lists: one per document, local to this machine (a
 * spelling nuisance in scene 4 need not pollute the personal dictionary).
 * Read synchronously by the decoration plugin on every rebuild, so the
 * cache is the source of truth after the first touch of a document.
 */
const DOC_IGNORES_KEY = "skribsto:spell-ignores-here:";
const docIgnoreCache = new Map<string, Set<string>>();

function readDocIgnores(docId: string): Set<string> {
  let hit = docIgnoreCache.get(docId);
  if (hit) return hit;
  const words = new Set<string>();
  try {
    const raw = window.localStorage.getItem(DOC_IGNORES_KEY + docId);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      for (const word of parsed) {
        if (typeof word === "string" && word) words.add(word);
      }
    }
  } catch {
    /* no storage (private mode / node): session-only ignores */
  }
  docIgnoreCache.set(docId, words);
  return words;
}

/** The active "ignore here" set for a document (cached, sync). */
export function docIgnoresFor(docId: string): Set<string> {
  return readDocIgnores(docId);
}

/**
 * "Ignore once" — a single occurrence, session-only and never persisted.
 * Keyed by the occurrence's document position: edits elsewhere may shift
 * it (the word then simply re-flags), which is the honest cost of an
 * instance-scoped, non-destructive ignore.
 */
const onceIgnoreCache = new Map<string, Set<number>>();

export function onceIgnoresFor(docId: string): Set<number> {
  let hit = onceIgnoreCache.get(docId);
  if (!hit) {
    hit = new Set();
    onceIgnoreCache.set(docId, hit);
  }
  return hit;
}

function persistDocIgnores(docId: string, words: Set<string>): void {
  try {
    window.localStorage.setItem(
      DOC_IGNORES_KEY + docId,
      JSON.stringify([...words]),
    );
  } catch {
    /* storage unavailable: the set still lives for this session */
  }
}

export type SpellStatus = "idle" | "downloading" | "ready" | "error";

interface SpellState {
  enabled: boolean;
  lang: string;
  status: SpellStatus;
  error: string | null;
  /** Bumped on every context change; the editor plugin subscribes to this. */
  generation: number;
  ignores: string[];
  popover: SpellPopoverState | null;
  /** Misspellings grouped per document id — the spell panel's list. */
  issuesByDoc: Record<string, SpellIssue[]>;

  load: (root: string) => Promise<void>;
  ensureDictionary: (lang: string) => Promise<void>;
  setEnabled: (root: string, on: boolean) => Promise<void>;
  setLanguage: (root: string, lang: string) => Promise<void>;
  ignore: (root: string, word: string) => Promise<void>;
  ignoreHere: (docId: string, word: string) => void;
  /** Silence exactly one occurrence for this session. */
  ignoreOnce: (docId: string, from: number) => void;
  clearIgnores: (root: string) => Promise<void>;
  setIssues: (docId: string, issues: SpellIssue[]) => void;
  clearIssues: (docId: string) => void;
  openPopover: (popover: SpellPopoverState) => void;
  closePopover: () => void;
}

/** Story Bible names and aliases are never spelling mistakes. */
function allowedWords(): Set<string> {
  const set = new Set<string>();
  for (const entry of useCodex.getState().entries ?? []) {
    const names = [entry.name];
    try {
      const aliases = JSON.parse(entry.aliasesJson) as string[];
      names.push(...aliases);
    } catch {
      /* malformed aliases: the name alone still counts */
    }
    for (const name of names) {
      const lower = name.trim().toLowerCase();
      if (lower) set.add(lower);
    }
  }
  return set;
}

export const useSpellStore = create<SpellState>((set, get) => ({
  enabled: true,
  lang: DEFAULT_SPELL_LANG,
  status: "idle",
  error: null,
  generation: 0,
  ignores: [],
  popover: null,
  issuesByDoc: {},

  load: async (root) => {
    try {
      const [rawEnabled, rawLang, ignores] = await Promise.all([
        getSetting(root, "spellEnabled"),
        getSetting(root, "spellLang"),
        listSpellIgnores(root),
      ]);
      let enabled = true;
      if (rawEnabled !== null) {
        try {
          enabled = Boolean(JSON.parse(rawEnabled));
        } catch {
          enabled = rawEnabled === "1";
        }
      }
      const lang = SPELL_LANGS.some((l) => l.id === rawLang)
        ? (rawLang as string)
        : DEFAULT_SPELL_LANG;
      set({ enabled, lang, ignores, popover: null });
    } catch {
      // No project database (browser preview): defaults, in-memory ignores.
      set({ ignores: [], popover: null });
    }
    bumpSpellContext({
      enabled: get().enabled,
      ignores: new Set(get().ignores),
      allowed: allowedWords(),
    });
    set({ generation: get().generation + 1 });
    await get().ensureDictionary(get().lang);
  },

  ensureDictionary: async (lang) => {
    set({ status: "downloading", error: null });
    try {
      const typo = await loadDictionary(lang);
      bumpSpellContext({
        typo,
        enabled: get().enabled,
        ignores: new Set(get().ignores),
        allowed: allowedWords(),
      });
      set({ status: "ready", generation: get().generation + 1 });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({
        status: "error",
        error: message,
        generation: get().generation + 1,
      });
      useUI
        .getState()
        .toast("error", `${translate("spell.downloadError")} — ${message}`);
    }
  },

  setEnabled: async (root, on) => {
    set({ enabled: on, popover: null });
    bumpSpellContext({ enabled: on });
    set({ generation: get().generation + 1 });
    try {
      await setSetting(root, "spellEnabled", JSON.stringify(on));
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
    if (on && get().status !== "ready") await get().ensureDictionary(get().lang);
  },

  setLanguage: async (root, lang) => {
    if (!SPELL_LANGS.some((l) => l.id === lang)) return;
    set({ lang, popover: null });
    try {
      await setSetting(root, "spellLang", lang);
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
    await get().ensureDictionary(lang);
  },

  ignore: async (root, word) => {
    const lower = word.trim().toLowerCase();
    if (!lower) return;
    set({
      ignores: get().ignores.includes(lower) ? get().ignores : [...get().ignores, lower],
      popover: null,
    });
    bumpSpellContext({ ignores: new Set(get().ignores) });
    set({ generation: get().generation + 1 });
    try {
      await addSpellIgnore(root, word);
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  clearIgnores: async (root) => {
    set({ ignores: [] });
    bumpSpellContext({ ignores: new Set() });
    set({ generation: get().generation + 1 });
    try {
      await clearSpellIgnores(root);
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  ignoreHere: (docId, word) => {
    const lower = word.trim().toLowerCase();
    if (!lower || !docId) return;
    const words = readDocIgnores(docId);
    const already = words.has(lower);
    words.add(lower);
    persistDocIgnores(docId, words);
    set({ popover: null });
    if (!already) set({ generation: get().generation + 1 });
  },

  ignoreOnce: (docId, from) => {
    if (!docId || from < 0) return;
    const once = onceIgnoresFor(docId);
    const added = !once.has(from);
    once.add(from);
    set({ popover: null });
    if (added) set({ generation: get().generation + 1 });
  },

  setIssues: (docId, issues) => {
    const prev = get().issuesByDoc[docId];
    if (
      prev &&
      prev.length === issues.length &&
      prev.every((issue, i) =>
        issue.word === issues[i].word && issue.count === issues[i].count,
      )
    ) {
      return;
    }
    set({ issuesByDoc: { ...get().issuesByDoc, [docId]: issues } });
  },

  clearIssues: (docId) => {
    if (!(docId in get().issuesByDoc)) return;
    const next = { ...get().issuesByDoc };
    delete next[docId];
    set({ issuesByDoc: next });
  },

  openPopover: (popover) => set({ popover }),
  closePopover: () => set({ popover: null }),
}));

// Story Bible edits change what counts as a known name: follow them.
useCodex.subscribe((state, prev) => {
  if (state.entries === prev.entries) return;
  bumpSpellContext({ allowed: allowedWords() });
  useSpellStore.setState((s) => ({ generation: s.generation + 1 }));
});