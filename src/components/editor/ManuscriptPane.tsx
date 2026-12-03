import { useEffect, useMemo, useRef, useState } from "react";
import { SpellCheck } from "lucide-react";
import { useProject } from "../../stores/projectStore";
import { useDetectorStore } from "../../stores/detectorStore";
import { useEditorStore } from "../../stores/editorStore";
import type { DocumentNode } from "../../types";
import { ManuscriptEditor } from "./ManuscriptEditor";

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

/** Quiet on/off for the detector underlines; lives beside the breadcrumb. */
function DetectorToggle() {
  const decorationsOn = useDetectorStore((s) => s.decorationsOn);
  const toggle = useDetectorStore((s) => s.toggleDecorations);
  const findingsCount = useDetectorStore((s) =>
    s.findings.reduce((total, finding) => total + finding.spans.length, 0),
  );
  return (
    <button
      type="button"
      className={
        "btn-text shrink-0 !px-1 !py-0 text-[11px] " +
        (decorationsOn ? "text-accent" : "text-faint")
      }
      aria-pressed={decorationsOn}
      title={
        decorationsOn
          ? `Prose detector — ${findingsCount} marks. Click to hide.`
          : "Prose detector is hidden. Click to underline findings."
      }
      onClick={toggle}
    >
      <SpellCheck size={13} strokeWidth={1.75} className="mr-1 inline-block align-[-2px]" />
      prose {decorationsOn ? "on" : "off"}
    </button>
  );
}

/**
 * The center column of the workspace: a title, the prose, and the colophon.
 * Metadata lives in the inspector; prose lives here.
 */
export function ManuscriptPane({ zen = false }: { zen?: boolean }) {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const body = useProject((s) => s.body);
  const epoch = useEditorStore((s) => s.epoch);
  const patchMeta = useProject((s) => s.patchMeta);
  const createDoc = useProject((s) => s.createDoc);

  const scrollRef = useRef<HTMLDivElement>(null);
  const node = useMemo(
    () => current.nodes.find((n) => n.id === selectedId) ?? null,
    [current.nodes, selectedId],
  );

  const [titleDraft, setTitleDraft] = useState("");
  useEffect(() => {
    setTitleDraft(node?.title ?? "");
  }, [node?.id, node?.title]);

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
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div
          className={
            zen
              ? "mx-auto max-w-2xl px-8 pb-32 pt-24"
              : "mx-auto max-w-2xl px-8 pb-24 pt-10"
          }
        >
          {!zen && (
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate text-[11px] tracking-wide text-faint">
                {breadcrumb(current.nodes, node)}
              </p>
              <DetectorToggle />
            </div>
          )}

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

          <div className="mt-6">
            {body === null ? (
              <p className="text-sm text-faint">Reading the page…</p>
            ) : (
              <ManuscriptEditor
                key={`${node.id}-${epoch}`}
                documentId={node.id}
                body={body}
                scrollParent={scrollRef}
              />
            )}
          </div>

          <p className="mt-14 text-[11px] text-faint">
            Stored at {node.filePath} — the file is the source of truth.
          </p>
        </div>
      </div>
    </section>
  );
}
