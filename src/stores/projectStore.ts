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
  searchEverything,
  toggleBookmark as ipcToggleBookmark,
  listBookmarks as ipcListBookmarks,
  setSetting,
  getSetting,
  statsProject,
  updateDocumentMeta,
  updateDocumentContent,
} from "../lib/tauri";
import { formatTauriError } from "../lib/tauri";
import { midpoint } from "../lib/ordering";
import { goBack, goForward, recordVisit } from "../lib/navHistory";
import type {
  Bookmark,
  DailyStat,
  DocumentNode,
  DocType,
  OpenedProject,
  RecentProject,
  SearchEverythingHit,
} from "../types";
import { useUI } from "./uiStore";

interface ProjectState {
  recents: RecentProject[] | null;
  current: OpenedProject | null;
  selectedId: string | null;
  /** Prose body of the selected document (read-only until Phase 3). */
  body: string | null;
  results: SearchEverythingHit[] | null;
  query: string;
  /** Every bookmark in the project (item 102); loaded with the project. */
  bookmarks: Bookmark[];
  busy: boolean;
  /** Daily writing aggregates for the heatmap (last 90 days). */
  stats: DailyStat[] | null;
  /** Daily word goal, stored in project settings. */
  goal: number | null;
  /** Deadline (YYYY-MM-DD) for the countdown, stored in project settings. */
  deadline: string | null;

  loadRecents: () => Promise<void>;
  forget: (root: string) => Promise<void>;
  open: (root: string) => Promise<boolean>;
  createAndOpen: (root: string, title: string, author: string) => Promise<boolean>;
  close: () => void;
  /** `history: false` skips the back/forward recording (navBack/Forward). */
  select: (id: string | null, opts?: { history?: boolean }) => Promise<void>;
  /** Back/forward stacks for document navigation (item 101). */
  navPast: string[];
  navFuture: string[];
  navBack: () => void;
  navForward: () => void;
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
  setDeadline: (date: string | null) => Promise<void>;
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
  /** Toggle a block's bookmark; refreshes the project-wide list. */
  toggleBookmark: (
    docId: string,
    paraIndex: number,
    preview: string,
  ) => Promise<void>;
  /** Re-read the bookmark list (after external edits / reindex). */
  loadBookmarks: () => Promise<void>;
  clearSearch: () => void;
}

const fail = (err: unknown) =>
  useUI.getState().toast("error", formatTauriError(err));

let searchSeq = 0;
// Race-condition guards for the async store actions. Each action captures the
// counter value when it starts and only commits state when the counter is
// unchanged when its promise resolves — so a newer open/select invalidates
// every older in-flight request instead of letting it clobber fresh state.
let projectEpoch = 0;
let docEpoch = 0;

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
  navPast: [],
  navFuture: [],
  body: null,
  results: null,
  query: "",
  bookmarks: [],
  busy: false,
  stats: null,
  goal: null,
  deadline: null,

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
    const epoch = ++projectEpoch;
    set({ busy: true });
    try {
      const summary = await openProject(root);
      if (epoch !== projectEpoch) return false;
      const nodes = await listDocuments(summary.root);
      if (epoch !== projectEpoch) return false;
      // Invalidate any search still in flight for the previous project.
      searchSeq += 1;
      set({
        current: { root: summary.root, meta: summary.meta, nodes },
        selectedId: null,
        navPast: [], navFuture: [],
        body: null,
        results: null,
        query: "",
        bookmarks: [],
        stats: null,
        goal: null,
  deadline: null,
      });
      void get().loadRecents();
      void get().loadStats();
      void get().loadBookmarks();
      return true;
    } catch (err) {
      if (epoch === projectEpoch) {
        fail(err);
        return false;
      }
      return false;
    } finally {
      // Only the most recent open owns the busy flag; a superseded call
      // must not clear it while its replacement is still running.
      if (epoch === projectEpoch) set({ busy: false });
    }
  },

  createAndOpen: async (root, title, author) => {
    if (needsDesktop()) return false;
    const epoch = ++projectEpoch;
    set({ busy: true });
    try {
      const summary = await createProject(root, title, author);
      if (epoch !== projectEpoch) return false;
      const nodes = await listDocuments(summary.root);
      if (epoch !== projectEpoch) return false;
      searchSeq += 1;
      set({
        current: { root: summary.root, meta: summary.meta, nodes },
        selectedId: null,
        navPast: [], navFuture: [],
        body: null,
        results: null,
        query: "",
        bookmarks: [],
        stats: null,
        goal: null,
  deadline: null,
      });
      void get().loadRecents();
      void get().loadStats();
      void get().loadBookmarks();
      return true;
    } catch (err) {
      if (epoch === projectEpoch) {
        fail(err);
        return false;
      }
      return false;
    } finally {
      if (epoch === projectEpoch) set({ busy: false });
    }
  },

  close: () => {
    searchSeq += 1;
    set({
      current: null,
      selectedId: null,
      navPast: [], navFuture: [],
      body: null,
      results: null,
      query: "",
      bookmarks: [],
      stats: null,
      goal: null,
  deadline: null,
    });
  },

  select: async (id, opts) => {
    // Bump on every call — including `null` — so an in-flight fetch for a
    // previous document can never commit after the selection moved on.
    const epoch = ++docEpoch;
    if (!id) {
      set({ selectedId: null, body: null });
      return;
    }
    const current = get().current;
    if (!current) return;
    // Back/forward (item 101): remember where we came from — unless this
    // hop IS a history step, which would ping-pong the stacks.
    if (opts?.history !== false) {
      const nav = recordVisit(
        { past: get().navPast, future: get().navFuture },
        get().selectedId,
        id,
      );
      if (nav.past !== get().navPast || nav.future !== get().navFuture) {
        set({ navPast: nav.past, navFuture: nav.future });
      }
    }
    // Clear the body synchronously so the pane shows its "reading"
    // placeholder: the editor is keyed on the document id and TipTap only
    // applies `content` at mount, so a leftover body would render the
    // previous document's text under the new document's key — permanently,
    // and the autosave flush could even write it over the new document.
    set({ selectedId: id, body: null });
    try {
      const content = await getDocument(current.root, id);
      if (epoch !== docEpoch) return;
      set({ body: content.body });
    } catch (err) {
      if (epoch !== docEpoch) return;
      set({ body: "" });
      fail(err);
    }
  },

  navBack: () => {
    const { navPast, navFuture, selectedId } = get();
    const step = goBack({ past: navPast, future: navFuture }, selectedId);
    if (!step.target) return;
    set({ navPast: step.nav.past, navFuture: step.nav.future });
    void get().select(step.target, { history: false });
  },

  navForward: () => {
    const { navPast, navFuture, selectedId } = get();
    const step = goForward({ past: navPast, future: navFuture }, selectedId);
    if (!step.target) return;
    set({ navPast: step.nav.past, navFuture: step.nav.future });
    void get().select(step.target, { history: false });
  },

  refreshTree: async () => {
    const captured = get().current;
    if (!captured) return;
    try {
      const nodes = await listDocuments(captured.root);
      // Re-read the live project: this refresh may have spanned an open,
      // close, or re-open, and writing stale nodes over a newer project
      // would corrupt the tree.
      const live = get().current;
      if (!live || live.root !== captured.root) return;
      set({ current: { ...live, nodes } });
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
    const root = current.root;
    try {
      const outcome = await updateDocumentContent(root, id, content);
      // The write is committed either way; only mirror it into the store if
      // this project and document are still the open ones. Otherwise a late
      // autosave from a document the user already left would clobber the
      // freshly opened document's body (or a whole other project's tree).
      const live = get().current;
      if (!live || live.root !== root) return true;
      if (get().selectedId === id) {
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
      }
      await get().refreshTree();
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
    const root = current.root;
    try {
      const [stats, goalRaw, deadlineRaw] = await Promise.all([
        statsProject(root, 90),
        getSetting(root, "dailyGoal"),
        getSetting(root, "deadline"),
      ]);
      // Drop the result if the project changed while the query was in flight.
      if (get().current?.root !== root) return;
      let goal: number | null = null;
      if (goalRaw) {
        const parsed: unknown = JSON.parse(goalRaw);
        if (typeof parsed === "number" && parsed > 0) goal = parsed;
      }
      let deadline: string | null = null;
      if (deadlineRaw) {
        try {
          const parsed: unknown = JSON.parse(deadlineRaw);
          if (typeof parsed === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
            deadline = parsed;
          }
        } catch {
          /* corrupt value = no deadline */
        }
      }
      set({ stats, goal, deadline });
    } catch (err) {
      fail(err);
    }
  },

  setGoal: async (words) => {
    const current = get().current;
    if (!current) return;
    const root = current.root;
    try {
      await setSetting(root, "dailyGoal", JSON.stringify(words));
      if (get().current?.root === root) set({ goal: words });
    } catch (err) {
      fail(err);
    }
  },

  setDeadline: async (date) => {
    const current = get().current;
    if (!current) return;
    const root = current.root;
    try {
      await setSetting(root, "deadline", JSON.stringify(date));
      if (get().current?.root === root) set({ deadline: date });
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
      const live = get().current;
      if (live && live.root === current.root) {
        set({ current: { ...live, nodes } });
      }
    } catch (err) {
      fail(err);
    }
  },

  purgeDoc: async (id) => {
    const current = get().current;
    if (!current) return;
    try {
      const nodes = await purgeDocument(current.root, id);
      const live = get().current;
      if (!live || live.root !== current.root) return;
      set({ current: { ...live, nodes } });
      await get().select(get().selectedId);
    } catch (err) {
      fail(err);
    }
  },

  search: async (query) => {
    const current = get().current;
    set({ query });
    // Every call invalidates any search still in flight, including a
    // cleared/empty query — otherwise a late hit list would repopulate
    // results the user already dismissed.
    const seq = (searchSeq += 1);
    if (!current) return;
    if (!query.trim()) {
      set({ results: null });
      return;
    }
    // Out-of-order IPC responses must not clobber newer ones.
    try {
      const hits = await searchEverything(current.root, query);
      if (seq === searchSeq) set({ results: hits });
    } catch (err) {
      if (seq === searchSeq) {
        set({ results: [] });
        fail(err);
      }
    }
  },

  clearSearch: () => {
    // Bump the sequence too, so an in-flight searchEverything from the query
    // being cleared cannot repopulate results after the clear.
    searchSeq += 1;
    set({ results: null, query: "" });
  },

  toggleBookmark: async (docId, paraIndex, preview) => {
    const current = get().current;
    if (!current) return;
    try {
      const bookmarks = await ipcToggleBookmark(
        current.root,
        docId,
        paraIndex,
        preview,
      );
      set({ bookmarks });
    } catch (err) {
      fail(err);
    }
  },

  loadBookmarks: async () => {
    const current = get().current;
    if (!current) return;
    const epoch = projectEpoch;
    try {
      const bookmarks = await ipcListBookmarks(current.root);
      if (epoch === projectEpoch) set({ bookmarks });
    } catch (err) {
      if (epoch === projectEpoch) fail(err);
    }
  },
}));
