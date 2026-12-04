import { create } from "zustand";
import {
  isTauri,
  createDocument,
  createProject,
  deleteDocument,
  forgetProject,
  getDocument,
  listDocuments,
  listRecents,
  openProject,
  purgeDocument,
  rebalanceFolder,
  reindexProject,
  reorderDocument,
  restoreDocument,
  searchProject,
  setSetting,
  getSetting,
  statsProject,
  updateDocumentMeta,
  updateDocumentContent,
} from "../lib/tauri";
import { formatTauriError } from "../lib/tauri";
import { midpoint } from "../lib/ordering";
import type {
  DailyStat,
  DocumentNode,
  DocType,
  OpenedProject,
  RecentProject,
  SearchHit,
} from "../types";
import { useUI } from "./uiStore";

interface ProjectState {
  recents: RecentProject[] | null;
  current: OpenedProject | null;
  selectedId: string | null;
  /** Prose body of the selected document (read-only until Phase 3). */
  body: string | null;
  results: SearchHit[] | null;
  query: string;
  busy: boolean;
  /** Daily writing aggregates for the heatmap (last 90 days). */
  stats: DailyStat[] | null;
  /** Daily word goal, stored in project settings. */
  goal: number | null;

  loadRecents: () => Promise<void>;
  forget: (root: string) => Promise<void>;
  open: (root: string) => Promise<boolean>;
  createAndOpen: (root: string, title: string, author: string) => Promise<boolean>;
  close: () => void;
  select: (id: string | null) => Promise<void>;
  refreshTree: () => Promise<void>;
  reindex: () => Promise<void>;
  createDoc: (
    parentId: string | null,
    docType: DocType,
    title: string,
  ) => Promise<void>;
  patchMeta: (
    id: string,
    patch: {
      title?: string;
      status?: string;
      synopsis?: string;
      pov?: string | null;
      targetWords?: number | null;
    },
  ) => Promise<void>;
  /** Returns true on success. `silent` skips the word-delta toast (autosave). */
  saveContent: (
    id: string,
    content: string,
    opts?: { silent?: boolean },
  ) => Promise<boolean>;
  loadStats: () => Promise<void>;
  setGoal: (words: number | null) => Promise<void>;
  moveDoc: (
    id: string,
    parentId: string | null,
    afterId?: string | null,
    beforeId?: string | null,
  ) => Promise<void>;
  trashDoc: (id: string) => Promise<void>;
  restoreDoc: (id: string) => Promise<void>;
  purgeDoc: (id: string) => Promise<void>;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
}

const fail = (err: unknown) =>
  useUI.getState().toast("error", formatTauriError(err));

let searchSeq = 0;

const needsDesktop = () => {
  if (isTauri()) return false;
  useUI
    .getState()
    .toast("error", "The desktop runtime is required — run npm run tauri dev on Linux.");
  return true;
};

export const useProject = create<ProjectState>((set, get) => ({
  recents: null,
  current: null,
  selectedId: null,
  body: null,
  results: null,
  query: "",
  busy: false,
  stats: null,
  goal: null,

  loadRecents: async () => {
    if (!isTauri()) {
      set({ recents: [] });
      return;
    }
    try {
      set({ recents: await listRecents() });
    } catch (err) {
      set({ recents: [] });
      fail(err);
    }
  },

  forget: async (root) => {
    try {
      await forgetProject(root);
      await get().loadRecents();
    } catch (err) {
      fail(err);
    }
  },

  open: async (root) => {
    if (needsDesktop()) return false;
    set({ busy: true });
    try {
      const summary = await openProject(root);
      const nodes = await listDocuments(summary.root);
      set({
        current: { root: summary.root, meta: summary.meta, nodes },
        selectedId: null,
        body: null,
        results: null,
        query: "",
        stats: null,
        goal: null,
      });
      void get().loadRecents();
      void get().loadStats();
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      set({ busy: false });
    }
  },

  createAndOpen: async (root, title, author) => {
    if (needsDesktop()) return false;
    set({ busy: true });
    try {
      const summary = await createProject(root, title, author);
      const nodes = await listDocuments(summary.root);
      set({
        current: { root: summary.root, meta: summary.meta, nodes },
        selectedId: null,
        body: null,
        results: null,
        query: "",
        stats: [],
        goal: null,
      });
      void get().loadRecents();
      void get().loadStats();
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      set({ busy: false });
    }
  },

  close: () =>
    set({
      current: null,
      selectedId: null,
      body: null,
      results: null,
      query: "",
    }),

  select: async (id) => {
    set({ selectedId: id });
    if (!id) {
      set({ body: null });
      return;
    }
    const current = get().current;
    if (!current) return;
    try {
      const content = await getDocument(current.root, id);
      set({ body: content.body });
    } catch (err) {
      set({ body: "" });
      fail(err);
    }
  },

  refreshTree: async () => {
    const current = get().current;
    if (!current) return;
    try {
      const nodes = await listDocuments(current.root);
      set({ current: { ...current, nodes } });
    } catch (err) {
      fail(err);
    }
  },

  reindex: async () => {
    const current = get().current;
    if (!current) return;
    try {
      const report = await reindexProject(current.root);
      await get().refreshTree();
      useUI
        .getState()
        .toast(
          "info",
          `Index rebuilt — ${report.documents} documents, ${report.codex} codex entries.`,
        );
    } catch (err) {
      fail(err);
    }
  },

  createDoc: async (parentId, docType, title) => {
    const current = get().current;
    if (!current) return;
    try {
      const node = await createDocument(current.root, parentId, docType, title);
      await get().refreshTree();
      await get().select(node.id);
    } catch (err) {
      fail(err);
    }
  },

  patchMeta: async (id, patch) => {
    const current = get().current;
    if (!current) return;
    try {
      await updateDocumentMeta(
        current.root,
        id,
        patch.title,
        patch.status,
        patch.synopsis,
        patch.pov,
        patch.targetWords,
      );
      await get().refreshTree();
    } catch (err) {
      fail(err);
    }
  },

  saveContent: async (id, content, opts) => {
    const current = get().current;
    if (!current) return false;
    try {
      const outcome = await updateDocumentContent(current.root, id, content);
      await get().refreshTree();
      set({ body: content });
      if (!opts?.silent && outcome.wordDelta !== 0) {
        useUI
          .getState()
          .toast(
            "info",
            outcome.wordDelta > 0
              ? `+${outcome.wordDelta} words`
              : `${outcome.wordDelta} words`,
          );
      }
      void get().loadStats();
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  },

  loadStats: async () => {
    const current = get().current;
    if (!current) return;
    try {
      const [stats, goalRaw] = await Promise.all([
        statsProject(current.root, 90),
        getSetting(current.root, "dailyGoal"),
      ]);
      let goal: number | null = null;
      if (goalRaw) {
        const parsed: unknown = JSON.parse(goalRaw);
        if (typeof parsed === "number" && parsed > 0) goal = parsed;
      }
      set({ stats, goal });
    } catch (err) {
      fail(err);
    }
  },

  setGoal: async (words) => {
    const current = get().current;
    if (!current) return;
    try {
      await setSetting(current.root, "dailyGoal", JSON.stringify(words));
      set({ goal: words });
    } catch (err) {
      fail(err);
    }
  },

  moveDoc: async (id, parentId, afterId = null, beforeId = null) => {
    const current = get().current;
    if (!current) return;
    const nodes = current.nodes.filter((n) => !n.deletedAt);

    const place = (siblings: DocumentNode[]) => {
      const map = new Map(siblings.map((n) => [n.id, n]));
      const orderOf = (nid: string | null) =>
        nid ? map.get(nid)?.sortOrder : undefined;
      let left = orderOf(afterId);
      let right = orderOf(beforeId);
      if (left == null && right == null) {
        const max = siblings.reduce((m, n) => Math.max(m, n.sortOrder), 0);
        return { order: max + 1, exhausted: false };
      }
      if (left == null) left = (right as number) - 1;
      if (right == null) right = (left as number) + 1;
      const order = midpoint(left, right);
      const exhausted =
        !Number.isFinite(order) || order === left || order === right;
      return { order, exhausted };
    };

    const siblingsOf = (list: DocumentNode[]) =>
      list
        .filter((n) => n.parentId === parentId && n.id !== id)
        .sort((a, b) => a.sortOrder - b.sortOrder);

    try {
      let placed = place(siblingsOf(nodes));
      if (placed.exhausted) {
        await rebalanceFolder(current.root, parentId);
        const fresh = (get().current?.nodes ?? []).filter((n) => !n.deletedAt);
        placed = place(siblingsOf(fresh));
      }
      await reorderDocument(current.root, id, parentId, placed.order);
      await get().refreshTree();
    } catch (err) {
      fail(err);
      await get().refreshTree();
    }
  },

  trashDoc: async (id) => {
    const current = get().current;
    if (!current) return;
    try {
      await deleteDocument(current.root, id);
      await get().refreshTree();
      const { current: fresh, selectedId } = get();
      if (
        selectedId &&
        fresh &&
        !fresh.nodes.some((n) => n.id === selectedId && !n.deletedAt)
      ) {
        await get().select(null);
      }
    } catch (err) {
      fail(err);
    }
  },

  restoreDoc: async (id) => {
    const current = get().current;
    if (!current) return;
    try {
      const nodes = await restoreDocument(current.root, id);
      set({ current: { ...current, nodes } });
    } catch (err) {
      fail(err);
    }
  },

  purgeDoc: async (id) => {
    const current = get().current;
    if (!current) return;
    try {
      const nodes = await purgeDocument(current.root, id);
      set({ current: { ...current, nodes } });
      await get().select(get().selectedId);
    } catch (err) {
      fail(err);
    }
  },

  search: async (query) => {
    const current = get().current;
    set({ query });
    if (!current) return;
    if (!query.trim()) {
      set({ results: null });
      return;
    }
    // Out-of-order IPC responses must not clobber newer ones.
    const seq = (searchSeq += 1);
    try {
      const hits = await searchProject(current.root, query);
      if (seq === searchSeq) set({ results: hits });
    } catch (err) {
      if (seq === searchSeq) {
        set({ results: [] });
        fail(err);
      }
    }
  },

  clearSearch: () => set({ results: null, query: "" }),
}));
