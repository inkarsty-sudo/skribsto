/**
 * Citation manager (item 14): entries live in the project's settings
 * (`citations` key) as BibTeX-shaped records, markers are `[@key]`, and
 * the export pipeline renders them into a References section.
 */
import { create } from "zustand";
import { getSetting, setSetting } from "../lib/tauri";
import { bibToCitation, parseBibtex, type BibEntry } from "../lib/bibtex";
import { getActiveView } from "../components/editor/viewRegistry";
import { useUI } from "./uiStore";

export interface CitationEntry {
  key: string;
  author: string;
  title: string;
  year: string;
  publisher: string;
  url: string;
}

interface CitationsState {
  entries: CitationEntry[];
  load: (root: string) => Promise<void>;
  add: (root: string, entry: CitationEntry) => Promise<void>;
  remove: (root: string, key: string) => Promise<void>;
  /** Parse .bib text; returns how many entries were added. */
  importBibtex: (root: string, text: string) => Promise<number>;
  /** Insert `[@key]` at the cursor of the active editor. */
  insertMarker: (key: string) => boolean;
}

function parseEntries(raw: string | null): CitationEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is CitationEntry =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as CitationEntry).key === "string",
    );
  } catch {
    return [];
  }
}

async function persist(root: string, entries: CitationEntry[]): Promise<void> {
  await setSetting(root, "citations", JSON.stringify(entries));
}

let loadSeq = 0;

export const useCitationsStore = create<CitationsState>((set, get) => ({
  entries: [],

  load: async (root) => {
    const seq = ++loadSeq;
    try {
      const raw = await getSetting(root, "citations");
      if (seq !== loadSeq) return;
      set({ entries: parseEntries(raw) });
    } catch {
      /* leave the previous list */
    }
  },

  add: async (root, entry) => {
    const key = entry.key.trim();
    if (!key) return;
    const entries = [
      ...get().entries.filter((existing) => existing.key !== key),
      { ...entry, key },
    ];
    set({ entries });
    try {
      await persist(root, entries);
    } catch (err) {
      useUI.getState().toast("error", String(err));
    }
  },

  remove: async (root, key) => {
    const entries = get().entries.filter((entry) => entry.key !== key);
    set({ entries });
    try {
      await persist(root, entries);
    } catch (err) {
      useUI.getState().toast("error", String(err));
    }
  },

  importBibtex: async (root, text) => {
    let parsed: BibEntry[];
    try {
      parsed = parseBibtex(text);
    } catch (err) {
      useUI.getState().toast("error", String(err));
      return 0;
    }
    if (parsed.length === 0) {
      useUI.getState().toast("error", "No BibTeX entries found.");
      return 0;
    }
    const incoming = parsed.map(bibToCitation);
    const byKey = new Map(get().entries.map((entry) => [entry.key, entry]));
    for (const entry of incoming) byKey.set(entry.key, entry);
    const entries = [...byKey.values()];
    set({ entries });
    try {
      await persist(root, entries);
    } catch (err) {
      useUI.getState().toast("error", String(err));
    }
    return incoming.length;
  },

  insertMarker: (key) => {
    const view = getActiveView();
    if (!view) return false;
    const { from, to } = view.state.selection;
    view.dispatch(
      view.state.tr.insertText(`[@${key}]`, from, to).scrollIntoView(),
    );
    view.focus();
    return true;
  },
}));
