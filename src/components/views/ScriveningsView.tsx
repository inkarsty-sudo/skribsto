import { useMemo, useRef } from "react";
import { useProject } from "../../stores/projectStore";
import { SceneSection } from "../editor/SceneSection";
import type { DocumentNode } from "../../types";

/** Descendant scenes in binder order (depth-first). */
function collectScenes(nodes: DocumentNode[], containerId: string | null): DocumentNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, DocumentNode[]>();
  for (const node of nodes) {
    const key = node.parentId && byId.has(node.parentId) ? node.parentId : null;
    const list = children.get(key) ?? [];
    list.push(node);
    children.set(key, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  const out: DocumentNode[] = [];
  const walk = (id: string | null) => {
    for (const child of children.get(id) ?? []) {
      if (child.docType === "scene") out.push(child);
      walk(child.id);
    }
  };
  walk(containerId);
  return out;
}

/**
 * Continuous view: every scene under the selected act/chapter (or the whole
 * book) as one seamless scroll, each scene still its own autosaving editor.
 */
export function ScriveningsView() {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const scrollRef = useRef<HTMLDivElement>(null);

  const nodes = useMemo(
    () => current.nodes.filter((n) => !n.deletedAt),
    [current.nodes],
  );

  const containerId = useMemo(() => {
    const sel = nodes.find((n) => n.id === selectedId);
    if (!sel) return null;
    if (sel.docType === "part" || sel.docType === "chapter") return sel.id;
    return sel.parentId;
  }, [nodes, selectedId]);

  const scenes = useMemo(
    () => collectScenes(nodes, containerId),
    [nodes, containerId],
  );

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 py-10">
          {scenes.length === 0 ? (
            <p className="font-serif italic text-faint">
              No scenes under this heading yet.
            </p>
          ) : (
            scenes.map((scene, index) => (
              <div key={scene.id}>
                {index > 0 && (
                  <div className="my-10 flex justify-center" aria-hidden>
                    <span className="h-px w-24 bg-edge" />
                  </div>
                )}
                <SceneSection id={scene.id} scrollRef={scrollRef} />
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
