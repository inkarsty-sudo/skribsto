import { useEffect, useRef, useState } from "react";
import { Download, PanelRight, Search } from "lucide-react";
import { highlightParts } from "../../lib/highlight";
import { useEditorStore } from "../../stores/editorStore";
import { useCodex } from "../../stores/codexStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { ViewMode } from "../../types";
import { BinderTree } from "../binder/BinderTree";
import { CodexEntryEditor } from "../codex/CodexEntryEditor";
import { CodexPanel } from "../codex/CodexPanel";
import { CommandPalette } from "../layout/CommandPalette";
import { StatusBar } from "../layout/StatusBar";
import { ManuscriptPane } from "../editor/ManuscriptPane";
import { InspectorPane } from "../inspector/InspectorPane";
import { CorkboardView } from "../views/CorkboardView";
import { OutlinerView } from "../views/OutlinerView";
import { ScriveningsView } from "../views/ScriveningsView";
import { SplitView } from "../views/SplitView";
import { ExportDialog } from "./ExportDialog";

const VIEWS: { id: ViewMode; label: string }[] = [
  { id: "editor", label: "Editor" },
  { id: "corkboard", label: "Cards" },
  { id: "outliner", label: "Table" },
  { id: "scrivenings", label: "Continuous" },
  { id: "split", label: "Split" },
  { id: "codex", label: "Codex" },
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
  const panes = useUI((s) => s.panes);
  const setPaneWidth = useUI((s) => s.setPaneWidth);
  const startRef = useRef<{ x: number; width: number } | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${side} pane`}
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
  const leftTab = useUI((s) => s.leftTab);
  const setLeftTab = useUI((s) => s.setLeftTab);

  const liveWords = useEditorStore((s) => s.liveWords);

  const [openResults, setOpenResults] = useState(false);
  const [zenCountVisible, setZenCountVisible] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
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
          {liveWords.toLocaleString("en-US")} words
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-edge px-4">
        <button type="button" className="btn-text !px-0" onClick={close}>
          Shelf
        </button>
        <span aria-hidden className="h-4 w-px bg-edge" />
        <h1 className="truncate font-serif text-base">{current.meta.title}</h1>
        {current.meta.author && (
          <span className="hidden truncate text-xs text-faint sm:inline">
            {current.meta.author}
          </span>
        )}

        <nav
          aria-label="Views"
          className="ml-4 hidden items-center gap-0.5 rounded-lg border border-edge p-0.5 lg:flex"
        >
          {VIEWS.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={viewMode === view.id}
              onClick={() => setViewMode(view.id)}
              className={`rounded-md px-2 py-0.5 text-xs transition-colors ${
                viewMode === view.id
                  ? "bg-layer-2 text-ink"
                  : "text-faint hover:text-muted"
              }`}
            >
              {view.label}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-4">
          <button
            type="button"
            className="btn-text !px-0 text-xs"
            title="Export the manuscript as Markdown, plain text, or styled HTML"
            onClick={() => setExportOpen(true)}
          >
            <Download
              className="mr-1 inline-block h-3 w-3 align-[-1px]"
              aria-hidden
            />
            Export
          </button>
          <button
            type="button"
            className="btn-text !px-0 text-xs"
            title="Rebuild the index from the Markdown on disk"
            onClick={() => void reindex()}
          >
            Re-index
          </button>
          <button
            type="button"
            aria-label={rightOpen ? "Hide inspector" : "Show inspector"}
            aria-pressed={rightOpen}
            className={`transition-colors ${rightOpen ? "text-accent" : "text-faint hover:text-muted"}`}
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
              placeholder="Search the manuscript…"
              aria-label="Search the manuscript"
              className="w-56 border-b border-edge bg-transparent py-1 pl-5 text-sm placeholder:text-faint focus:border-accent focus:outline-none xl:w-72"
            />

            {openResults && results !== null && (
              <div className="panel absolute right-0 top-full z-30 mt-2 max-h-96 w-full min-w-80 overflow-y-auto p-1">
                {results.length === 0 ? (
                  <p className="px-3 py-4 font-serif text-sm italic text-faint">
                    Nothing in the manuscript answers to that.
                  </p>
                ) : (
                  results.map((hit) => (
                    <button
                      key={hit.documentId}
                      type="button"
                      className="block w-full rounded px-2.5 py-2 text-left hover:bg-layer-2"
                      onClick={() => {
                        void select(hit.documentId);
                        setViewMode("editor");
                        setOpenResults(false);
                      }}
                    >
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm">
                          <Highlighted text={hit.title} query={query} />
                        </span>
                        <span className="shrink-0 text-[10px] uppercase tracking-wider text-faint">
                          {hit.docType}
                        </span>
                      </span>
                      {hit.snippet.trim() && (
                        <span className="mt-0.5 block truncate text-xs text-muted">
                          <Highlighted text={hit.snippet} query={query} />
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div
          className="flex min-h-0 shrink-0 flex-col"
          style={{ width: panes.left }}
        >
          <div className="flex shrink-0 border-b border-edge">
            {(
              [
                ["binder", "Binder"],
                ["codex", "Codex"],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                aria-pressed={leftTab === tab}
                onClick={() => setLeftTab(tab)}
                className={`flex-1 border-b px-3 py-2 text-xs transition-colors ${
                  leftTab === tab
                    ? "border-accent text-ink"
                    : "border-transparent text-faint hover:text-muted"
                }`}
              >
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
        {viewMode === "split" && <SplitView />}
        {viewMode === "codex" && <CodexEntryEditor />}

        {rightOpen && (
          <>
            <ResizeHandle side="right" />
            <div className="min-h-0 shrink-0" style={{ width: panes.right }}>
              <InspectorPane />
            </div>
          </>
        )}
      </div>

      <StatusBar />
      <CommandPalette />
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />
    </div>
  );
}
