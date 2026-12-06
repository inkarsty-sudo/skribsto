/**
 * Idea inbox (item 8): a per-project capture list that lives in the
 * project's settings (`ideas` key) so it travels with the book. Items are
 * plain text with a done flag — jot it now, triage later.
 */
import { create } from "zustand";
import { getSetting, setSetting } from "../lib/tauri";
import { useUI } from "./uiStore";

export interface IdeaItem {
  id: string;
  text: string;
  createdAt: string;
  done: boolean;
}

interface InboxState {
  items: IdeaItem[];
  loading: boolean;
  load: (root: string) => Promise<void>;
  add: (root: string, text: string) => Promise<void>;
  toggle: (root: string, id: string) => Promise<void>;
  remove: (root: string, id: string) => Promise<void>;
}

function parseItems(raw: string | null): IdeaItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is IdeaItem =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as IdeaItem).id === "string" &&
        typeof (entry as IdeaItem).text === "string",
    );
  } catch {
    return [];
  }
}

async function persist(root: string, items: IdeaItem[]): Promise<void> {
  await setSetting(root, "ideas", JSON.stringify(items));
}

let loadSeq = 0;

export const useInboxStore = create<InboxState>((set, get) => ({
  items: [],
  loading: false,

  load: async (root) => {
    const seq = ++loadSeq;
    set({ loading: true });
    try {
      const raw = await getSetting(root, "ideas");
      if (seq !== loadSeq) return;
      set({ items: parseItems(raw), loading: false });
    } catch {
      if (seq === loadSeq) set({ loading: false });
    }
  },

  add: async (root, text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const item: IdeaItem = {
      id: crypto.randomUUID(),
      text: trimmed,
      createdAt: new Date().toISOString(),
      done: false,
    };
    const items = [item, ...get().items];
    set({ items });
    try {
      await persist(root, items);
    } catch (err) {
      useUI.getState().toast("error", String(err));
    }
  },

  toggle: async (root, id) => {
    const items = get().items.map((item) =>
      item.id === id ? { ...item, done: !item.done } : item,
    );
    set({ items });
    try {
      await persist(root, items);
    } catch (err) {
      useUI.getState().toast("error", String(err));
    }
  },

  remove: async (root, id) => {
    const items = get().items.filter((item) => item.id !== id);
    set({ items });
    try {
      await persist(root, items);
    } catch (err) {
      useUI.getState().toast("error", String(err));
    }
  },
}));
