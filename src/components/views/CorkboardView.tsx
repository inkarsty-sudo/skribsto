import { useMemo } from "react";
import { Plus } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useCodex } from "../../stores/codexStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { DocStatus, DocumentNode } from "../../types";

const STATUS_DOT: Record<DocStatus, string> = {
  idea: "var(--ink-faint)",
  outline: "var(--ink-muted)",
  draft: "var(--accent)",
  revised: "var(--success)",
  final: "var(--ink)",
};

const TYPE_LABEL: Record<DocumentNode["docType"], string> = {
  part: "Act",
  chapter: "Chapter",
  scene: "Scene",
  research: "Note",
};

function povName(
  id: string | null,
  entries: { id: string; name: string }[] | null,
): string | null {
  if (!id || !entries) return null;
  return entries.find((entry) => entry.id === id)?.name ?? null;
}

function Card({
  node,
  pov,
  onOpen,
}: {
  node: DocumentNode;
  pov: string | null;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: node.id });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
      {...attributes}
      {...listeners}
    >
      <button
        type="button"
        onClick={onOpen}
        className="panel flex h-48 w-full cursor-grab flex-col p-3 text-left active:cursor-grabbing"
      >
        <p className="flex items-baseline gap-2">
          <span className="text-[10px] uppercase tracking-wider text-faint">
            {TYPE_LABEL[node.docType]}
          </span>
          <span
            aria-hidden
            className="ml-auto h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: STATUS_DOT[node.status] }}
          />
        </p>
        <p className="mt-1 truncate font-serif text-base">{node.title}</p>
        <p className="mt-1 line-clamp-3 flex-1 text-xs italic leading-5 text-muted">
          {node.synopsis || "No synopsis yet."}
        </p>
        <p className="mt-2 flex items-baseline gap-2 font-mono text-[10px] text-faint">
          <span>{node.wordCount.toLocaleString("en-US")} words</span>
          {pov && <span className="truncate">· {pov}</span>}
          <span className="ml-auto uppercase">{node.status}</span>
        </p>
      </button>
    </div>
  );
}

/** Draggable index cards for one container's children. */
export function CorkboardView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const select = useProject((s) => s.select);
  const moveDoc = useProject((s) => s.moveDoc);
  const createDoc = useProject((s) => s.createDoc);
  const setViewMode = useUI((s) => s.setViewMode);
  const entries = useCodex((s) => s.entries);

  const nodes = useMemo(
    () => current.nodes.filter((n) => !n.deletedAt),
    [current.nodes],
  );

  const selectedId = useProject((s) => s.selectedId);
  const container = useMemo(() => {
    const sel = nodes.find((n) => n.id === selectedId);
    if (!sel) return null;
    if (sel.docType === "part" || sel.docType === "chapter") return sel.id;
    return sel.parentId;
  }, [nodes, selectedId]);

  const cards = useMemo(
    () =>
      nodes
        .filter((n) => n.parentId === container)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [nodes, container],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const onDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || overId === activeId || container === null) return;
    const siblings = cards.filter((c) => c.id !== activeId);
    const overIdx = siblings.findIndex((s) => s.id === overId);
    if (overIdx === -1) return;
    const activeIdx = cards.findIndex((c) => c.id === activeId);
    const overIdxVis = cards.findIndex((c) => c.id === overId);
    const draggingDown = activeIdx < overIdxVis;
    void moveDoc(
      activeId,
      container,
      draggingDown ? overId : (siblings[overIdx - 1]?.id ?? null),
      draggingDown ? (siblings[overIdx + 1]?.id ?? null) : overId,
    );
  };

  const open = (id: string) => {
    void select(id);
    setViewMode("editor");
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="p-6">
          {cards.length === 0 ? (
            <p className="font-serif italic text-faint">
              No cards under this heading. Drag scenes in from the binder, or
              add one.
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={onDragEnd}
            >
              <SortableContext
                items={cards.map((c) => c.id)}
                strategy={rectSortingStrategy}
              >
                <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
                  {cards.map((node) => (
                    <Card
                      key={node.id}
                      node={node}
                      pov={povName(node.povCharacterId, entries)}
                      onOpen={() => open(node.id)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
          {container !== null && (
            <button
              type="button"
              onClick={() => void createDoc(container, "scene", "New scene")}
              title={t("binder.addScene")}
              aria-label={t("binder.addScene")}
              className="mt-3 flex h-48 w-full max-w-[220px] items-center justify-center rounded-panel border border-dashed border-edge text-faint transition-colors hover:border-accent hover:text-muted"
            >
              <Plus className="h-5 w-5" aria-hidden />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
