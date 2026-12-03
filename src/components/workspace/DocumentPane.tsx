import { useEffect, useMemo, useState } from "react";
import { useProject } from "../../stores/projectStore";
import type { DocStatus, DocumentNode } from "../../types";

const STATUSES: { value: DocStatus; label: string }[] = [
  { value: "idea", label: "Idea" },
  { value: "outline", label: "Outline" },
  { value: "draft", label: "Draft" },
  { value: "revised", label: "Revised" },
  { value: "final", label: "Final" },
];

function breadcrumb(nodes: DocumentNode[], node: DocumentNode): string {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const chain: string[] = [];
  let cursor: DocumentNode | undefined = node;
  while (cursor) {
    chain.unshift(cursor.title);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return chain.join("  ·  ");
}

/** Center pane: the selected page — metadata now, prose editing in Phase 3. */
export function DocumentPane() {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const body = useProject((s) => s.body);
  const createDoc = useProject((s) => s.createDoc);
  const patchMeta = useProject((s) => s.patchMeta);

  const node = useMemo(
    () => current.nodes.find((n) => n.id === selectedId) ?? null,
    [current.nodes, selectedId],
  );

  const [titleDraft, setTitleDraft] = useState("");
  const [synopsisDraft, setSynopsisDraft] = useState("");

  useEffect(() => {
    setTitleDraft(node?.title ?? "");
    setSynopsisDraft(node?.synopsis ?? "");
  }, [node?.id, node?.title, node?.synopsis]);

  if (!node) {
    return (
      <section className="flex min-w-0 flex-1 items-center justify-center">
        <div className="max-w-sm text-center">
          <p className="font-serif text-lg italic text-muted">
            Choose a page from the binder — or begin a scene.
          </p>
          <button
            type="button"
            className="btn-text mt-4"
            onClick={() => void createDoc(null, "scene", "New scene")}
          >
            Begin a scene
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 py-10">
          <p className="truncate text-[11px] tracking-wide text-faint">
            {breadcrumb(current.nodes, node)}
          </p>

          <input
            className="mt-2 w-full border-b border-transparent bg-transparent font-serif text-2xl tracking-tight text-ink focus:border-edge focus:outline-none"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              if (titleDraft.trim() && titleDraft !== node.title) {
                void patchMeta(node.id, { title: titleDraft.trim() });
              }
            }}
            aria-label="Document title"
          />

          <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted">
            <select
              value={node.status}
              onChange={(e) =>
                void patchMeta(node.id, { status: e.target.value })
              }
              className="border-b border-edge bg-transparent py-0.5 text-xs text-muted focus:border-accent focus:outline-none"
              aria-label="Status"
            >
              {STATUSES.map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label}
                </option>
              ))}
            </select>
            <span className="text-faint">{node.wordCount.toLocaleString("en-US")} words</span>
            <span className="font-mono text-[11px] text-faint">
              {node.filePath}
            </span>
            <span className="text-faint">
              updated {node.updatedAt.slice(0, 16).replace("T", " ")}
            </span>
          </div>

          <textarea
            className="mt-6 w-full resize-none border-b border-edge bg-transparent py-1.5 text-sm text-muted placeholder:text-faint focus:border-accent focus:outline-none"
            rows={2}
            placeholder="Synopsis — one line for the corkboard (Phase 4)."
            value={synopsisDraft}
            onChange={(e) => setSynopsisDraft(e.target.value)}
            onBlur={() => {
              if (synopsisDraft !== node.synopsis) {
                void patchMeta(node.id, { synopsis: synopsisDraft });
              }
            }}
            aria-label="Synopsis"
          />

          <div className="my-8 border-t border-edge" />

          {body === null ? (
            <p className="text-sm text-faint">Reading the page…</p>
          ) : body.trim() === "" ? (
            <p className="font-serif italic text-faint">
              No prose stored yet. Writing here arrives in Phase 3 — this page
              already holds everything the disk knows.
            </p>
          ) : (
            <div className="whitespace-pre-wrap font-serif text-manuscript text-[var(--editor-ink)]">
              {body}
            </div>
          )}

          <p className="mt-12 text-[11px] text-faint">
            The file is the source of truth — everything else is an index.
          </p>
        </div>
      </div>
    </section>
  );
}
