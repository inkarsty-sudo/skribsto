import { useEffect, useRef, useState } from "react";
import {
  BookMarked,
  Columns2,
  Download,
  EyeOff,
  GitBranch,
  Globe,
  HeartPulse,
  Image as ImageIcon,
  Library,
  ListTree,
  Milestone,
  PanelRight,
  PenLine,
  RefreshCw,
  Route,
  ScrollText,
  Search,
  Table,
  Waypoints,
  X,
} from "lucide-react";
import { highlightParts } from "../../lib/highlight";
import { useI18n } from "../../lib/i18n";
import { useEditorStore } from "../../stores/editorStore";
import { useCodex } from "../../stores/codexStore";
import { useAiStore } from "../../stores/aiStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { SearchEverythingHit, ViewMode } from "../../types";
import { BinderTree } from "../binder/BinderTree";
import { CodexEntryEditor } from "../codex/CodexEntryEditor";
import { CodexPanel } from "../codex/CodexPanel";
import { CommandPalette } from "../layout/CommandPalette";
import { SyncDialog } from "../sync/SyncDialog";
import { StatusBar } from "../layout/StatusBar";
import { ManuscriptPane } from "../editor/ManuscriptPane";
import { InspectorPane } from "../inspector/InspectorPane";
import { CorkboardView } from "../views/CorkboardView";
import { OutlinerView } from "../views/OutlinerView";
import { ScriveningsView } from "../views/ScriveningsView";
import { SplitView } from "../views/SplitView";
import { TimelineView } from "../views/TimelineView";
import { GraphView } from "../views/GraphView";
import { KnowledgeView } from "../views/KnowledgeView";
import { WhatIfView } from "../views/WhatIfView";
import { PlotView } from "../views/PlotView";
import { HealthView } from "../views/HealthView";
import { UniverseView } from "../views/UniverseView";
import { GalleryView } from "../views/GalleryView";
import { PluginsDialog } from "../ui/PluginsDialog";
import { usePluginStore } from "../../stores/pluginStore";
import { LanguagePicker } from "../ui/LanguagePicker";
import { ExportDialog } from "./ExportDialog";
import { ShortcutDialog } from "../layout/ShortcutDialog";
import { ShortcutListener } from "../layout/ShortcutListener";
import { InboxDialog } from "../ui/InboxDialog";
import { CitationsDialog } from "../ui/CitationsDialog";
import { BookmarksDialog } from "../ui/BookmarksDialog";
import { HealthDialog } from "../ui/HealthDialog";
import { AnthologyDialog } from "../ui/AnthologyDialog";

const VIEWS: {
  id: ViewMode;
  icon: typeof PenLine;
  labelKey: string;
}[] = [
  { id: "editor", icon: PenLine, labelKey: "view.editor" },
  { id: "corkboard", icon: Table, labelKey: "view.corkboard" },
  { id: "outliner", icon: ListTree, labelKey: "view.outliner" },
  { id: "scrivenings", icon: ScrollText, labelKey: "view.scrivenings" },
  { id: "timeline", icon: Route, labelKey: "view.timeline" },
  { id: "graph", icon: Waypoints, labelKey: "view.graph" },
  { id: "knowledge", icon: EyeOff, labelKey: "view.knowledge" },
  { id: "whatif", icon: GitBranch, labelKey: "view.whatif" },
  { id: "plot", icon: Milestone, labelKey: "view.plot" },
  { id: "health", icon: HeartPulse, labelKey: "view.health" },
  { id: "universe", icon: Globe, labelKey: "view.universe" },
  { id: "gallery", icon: ImageIcon, labelKey: "view.gallery" },
  { id: "split", icon: Columns2, labelKey: "view.split" },
  { id: "codex", icon: BookMarked, labelKey: "view.codex" },
];

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, index) =>
        part.hit ? (
          <mark key={index}>{part.text}</mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

function ResizeHandle({ side }: { side: "left" | "right" }) {
  const { t } = useI18n();
  const panes = useUI((s) => s.panes);
  const setPaneWidth = useUI((s) => s.setPaneWidth);
  const startRef = useRef<{ x: number; width: number } | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t(side === "left" ? "workspace.resizeLeft" : "workspace.resizeRight")}
      className="w-1 shrink-0 cursor-col-resize transition-colors hover:bg-edge"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        startRef.current = { x: event.clientX, width: panes[side] };
      }}
      onPointerMove={(event) => {
        if (!startRef.current) return;
        const delta = event.clientX - startRef.current.x;
        setPaneWidth(
          side,
          side === "left"
            ? startRef.current.width + delta
            : startRef.current.width - delta,
        );
      }}
      onPointerUp={() => {
        startRef.current = null;
      }}
    />
  );
}

/** The three-pane studio: binder/codex, the active view, inspector. */
export function Workspace() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const close = useProject((s) => s.close);
  const select = useProject((s) => s.select);
  const query = useProject((s) => s.query);
  const results = useProject((s) => s.results);
  const search = useProject((s) => s.search);
  const clearSearch = useProject((s) => s.clearSearch);
  const reindex = useProject((s) => s.reindex);

  const zen = useUI((s) => s.zen);
  const panes = useUI((s) => s.panes);
  const rightOpen = useUI((s) => s.rightOpen);
  const toggleRight = useUI((s) => s.toggleRight);
  const viewMode = useUI((s) => s.viewMode);
  const setViewMode = useUI((s) => s.setViewMode);
  const pluginsOpen = useUI((s) => s.pluginsOpen);
  const leftTab = useUI((s) => s.leftTab);
  const setLeftTab = useUI((s) => s.setLeftTab);
  const setInspectorTab = useUI((s) => s.setInspectorTab);

  /** The small badge on a search row: doc type, entry type, or chat role. */
  const badgeLabel = (hit: SearchEverythingHit): string => {
    if (hit.kind === "codex") return t(`codex.type.${hit.subtitle}`);
    if (hit.kind === "message") {
      return hit.subtitle === "user" ? t("search.you") : t("search.assistant");
    }
    return hit.subtitle;
  };

  /** Jump to a search hit: manuscript opens, codex selects, chat switches. */
  const openHit = (hit: SearchEverythingHit) => {
    setOpenResults(false);
    if (hit.kind === "manuscript") {
      void select(hit.id);
      setViewMode("editor");
      return;
    }
    if (hit.kind === "codex") {
      useCodex.getState().select(hit.id);
      setViewMode("codex");
      return;
    }
    if (hit.conversationId) {
      const root = useProject.getState().current?.root;
      if (root) {
        void useAiStore.getState().selectConversation(root, hit.conversationId);
      }
      setInspectorTab("chat");
      if (!rightOpen) toggleRight();
    }
  };
  const syncOpen = useUI((s) => s.syncOpen);
  const setSyncOpen = useUI((s) => s.setSyncOpen);

  const liveWords = useEditorStore((s) => s.liveWords);

  const [openResults, setOpenResults] = useState(false);
  const [zenCountVisible, setZenCountVisible] = useState(false);
  const exportOpen = useUI((s) => s.exportOpen);
  const setExportOpen = useUI((s) => s.setExportOpen);
  const shortcutsOpen = useUI((s) => s.shortcutsOpen);
  const setShortcutsOpen = useUI((s) => s.setShortcutsOpen);

  // Plugins belong to the open book: load them with the project and
  // drop every registration when the shelf closes.
  const projectRoot = useProject((s) => s.current?.root);
  useEffect(() => {
    if (!projectRoot) {
      usePluginStore.getState().unloadAll();
      return;
    }
    void usePluginStore.getState().load(projectRoot);
  }, [projectRoot]);
  const [reindexing, setReindexing] = useState(false);
  const zenCountTimer = useRef<number | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // The Story Bible is project-scoped: load it whenever a novel opens.
  useEffect(() => {
    void useCodex.getState().load();
  }, [current.root]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!searchBoxRef.current?.contains(event.target as Node)) {
        setOpenResults(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  if (zen) {
    return (
      <div
        className="relative h-screen bg-[var(--editor-bg)]"
        onMouseMove={() => {
          setZenCountVisible(true);
          if (zenCountTimer.current !== null) {
            window.clearTimeout(zenCountTimer.current);
          }
          zenCountTimer.current = window.setTimeout(
            () => setZenCountVisible(false),
            2200,
          );
        }}
      >
        <ManuscriptPane zen />
        <div
          className={`pointer-events-none fixed bottom-6 right-8 font-mono text-xs text-faint transition-opacity duration-500 ${
            zenCountVisible ? "opacity-100" : "opacity-0"
          }`}
        >
          {liveWords.toLocaleString("en-US")} {t("status.words")}
        </div>
      </div>
    );
  }

  const runReindex = async () => {
    if (reindexing) return;
    setReindexing(true);
    try {
      await reindex();
    } finally {
      setReindexing(false);
    }
  };

  return (
    // overflow-hidden: the workspace owns the viewport. Every pane scrolls
    // inside its own column; nothing may ever push the document taller than
    // the window (that used to scroll the header out of sight).
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-edge px-4">
        <button
          type="button"
          className="btn-icon"
          title={t("workspace.shelfTip")}
          aria-label={t("workspace.shelfTip")}
          onClick={close}
        >
          <Library className="h-4 w-4" aria-hidden />
        </button>
        <span aria-hidden className="h-4 w-px bg-edge" />
        <h1 className="truncate font-serif text-base">{current.meta.title}</h1>
        {current.meta.author && (
          <span className="hidden truncate text-xs text-faint sm:inline">
            {current.meta.author}
          </span>
        )}

        <nav
          aria-label={t("view.group")}
          className="ml-4 flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-edge p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {VIEWS.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={viewMode === view.id}
              aria-label={t(view.labelKey)}
              title={t(view.labelKey)}
              onClick={() => setViewMode(view.id)}
              className={`flex h-6 w-7 shrink-0 items-center justify-center rounded-md transition-colors ${
                viewMode === view.id
                  ? "bg-layer-2 text-ink"
                  : "text-faint hover:text-muted"
              }`}
            >
              <view.icon className="h-3.5 w-3.5" aria-hidden />
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            className="btn-icon"
            title={t("workspace.exportTip")}
            aria-label={t("workspace.exportTip")}
            onClick={() => setExportOpen(true)}
          >
            <Download className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            className="btn-icon"
            title={t("workspace.reindexTip")}
            aria-label={t("workspace.reindexTip")}
            disabled={reindexing}
            onClick={() => void runReindex()}
          >
            <RefreshCw
              className={`h-4 w-4 ${reindexing ? "animate-spin" : ""}`}
              aria-hidden
            />
          </button>
          <button
            type="button"
            aria-label={t("workspace.inspectorTip")}
            title={t("workspace.inspectorTip")}
            aria-pressed={rightOpen}
            className={`btn-icon ${rightOpen ? "text-accent" : ""}`}
            onClick={toggleRight}
          >
            <PanelRight className="h-4 w-4" aria-hidden />
          </button>

          <div ref={searchBoxRef} className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-0 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint"
            />
            <input
              value={query}
              onChange={(e) => void search(e.target.value)}
              onFocus={() => setOpenResults(true)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  clearSearch();
                  setOpenResults(false);
                  (e.target as HTMLInputElement).blur();
                }
              }}
              placeholder={t("workspace.searchPlaceholder")}
              aria-label={t("workspace.search")}
              className="w-56 input-underline py-1 pl-5 pr-5 text-sm placeholder:text-faint xl:w-72"
            />
            {query && (
              <button
                type="button"
                className="absolute right-0 top-1/2 -translate-y-1/2 text-faint transition-colors hover:text-ink"
                aria-label={t("workspace.clearSearch")}
                title={t("workspace.clearSearch")}
                onClick={() => {
                  clearSearch();
                  setOpenResults(false);
                }}
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            )}

            {openResults && results !== null && (
              <div className="panel absolute right-0 top-full z-30 mt-2 max-h-96 w-full min-w-80 overflow-y-auto p-1">
                {results.length === 0 ? (
                  <p className="px-3 py-4 font-serif text-sm italic text-faint">
                    {t("workspace.noResults")}
                  </p>
                ) : (
                  (["manuscript", "codex", "message"] as const).map((kind) => {
                    const hits = results.filter((hit) => hit.kind === kind);
                    if (hits.length === 0) return null;
                    return (
                      <div key={kind}>
                        <p className="label-caps px-2.5 pb-1 pt-2 text-faint">
                          {t(`search.group.${kind}`)}
                          <span className="ml-1.5 font-mono normal-case">
                            {kind === "manuscript"
                              ? hits.reduce((n, hit) => n + hit.matches, 0)
                              : hits.length}
                          </span>
                        </p>
                        {hits.map((hit) => (
                          <button
                            key={`${hit.kind}-${hit.id}`}
                            type="button"
                            className="block w-full rounded px-2.5 py-2 text-left hover:bg-layer-2"
                            onClick={() => openHit(hit)}
                          >
                            <span className="flex items-baseline gap-2">
                              <span className="min-w-0 flex-1 truncate text-sm">
                                <Highlighted text={hit.title} query={query} />
                              </span>
                              <span className="shrink-0 text-[10px] uppercase tracking-wider text-faint">
                                {badgeLabel(hit)}
                              </span>
                              {hit.kind === "manuscript" && hit.matches > 0 && (
                                <span
                                  className="shrink-0 rounded-full bg-layer-2 px-1.5 font-mono text-[10px] text-muted"
                                  title={t("search.matches")}
                                  aria-label={t("search.matches")}
                                >
                                  {hit.matches}
                                </span>
                              )}
                            </span>
                            {hit.snippet.trim() && (
                              <span className="mt-0.5 block truncate text-xs text-muted">
                                <Highlighted text={hit.snippet} query={query} />
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          <LanguagePicker compact />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className="flex min-h-0 shrink-0 flex-col overflow-hidden"
          style={{ width: panes.left }}
        >
          <div className="flex shrink-0 border-b border-edge">
            {(
              [
                ["binder", t("binder.heading"), Library],
                ["codex", t("view.codex"), BookMarked],
              ] as const
            ).map(([tab, label, Icon]) => (
              <button
                key={tab}
                type="button"
                aria-pressed={leftTab === tab}
                title={label}
                aria-label={label}
                onClick={() => setLeftTab(tab)}
                className={`flex flex-1 items-center justify-center gap-1.5 border-b px-3 py-2 text-xs transition-colors ${
                  leftTab === tab
                    ? "border-accent text-ink"
                    : "border-transparent text-faint hover:text-muted"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">
            {leftTab === "binder" ? <BinderTree /> : <CodexPanel />}
          </div>
        </div>
        <ResizeHandle side="left" />

        {viewMode === "editor" && <ManuscriptPane />}
        {viewMode === "corkboard" && <CorkboardView />}
        {viewMode === "outliner" && <OutlinerView />}
        {viewMode === "scrivenings" && <ScriveningsView />}
        {viewMode === "timeline" && <TimelineView />}
        {viewMode === "graph" && <GraphView />}
        {viewMode === "knowledge" && <KnowledgeView />}
        {viewMode === "whatif" && <WhatIfView />}
        {viewMode === "plot" && <PlotView />}
        {viewMode === "health" && <HealthView />}
        {viewMode === "universe" && <UniverseView />}
        {viewMode === "gallery" && <GalleryView />}
        {viewMode === "split" && <SplitView />}
        {viewMode === "codex" && <CodexEntryEditor />}

        {rightOpen && (
          <>
            <ResizeHandle side="right" />
            {/* flex-col + overflow-hidden: the column is the height boundary
                InspectorPane's internal scrolling hangs off. Without it the
                inspector grew past the window and scrolled the page. */}
            <div
              className="flex min-h-0 shrink-0 flex-col overflow-hidden"
              style={{ width: panes.right }}
            >
              <InspectorPane />
            </div>
          </>
        )}
      </div>

      <StatusBar />
      <CommandPalette />
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
      <ShortcutDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
      />
      <ShortcutListener />
      <InboxDialog />
      <CitationsDialog />
      <BookmarksDialog />
      <HealthDialog />
      <AnthologyDialog />
      <PluginsDialog
        open={pluginsOpen}
        onOpenChange={(next) => useUI.getState().setPluginsOpen(next)}
      />
      <SyncDialog open={syncOpen} onOpenChange={setSyncOpen} />
    </div>
  );
}
