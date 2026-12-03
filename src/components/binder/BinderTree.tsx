import { useMemo, useState } from "react";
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
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useProject } from "../../stores/projectStore";
import type { DocStatus, DocType, DocumentNode } from "../../types";

const MENU =
  "z-50 min-w-44 rounded-lg border border-edge bg-layer p-1 shadow-panel";
const ITEM =
  "cursor-pointer rounded px-2.5 py-1.5 text-sm text-muted outline-none focus:bg-layer-2 focus:text-ink";
const ITEM_DANGER = `${ITEM} focus:text-danger`;

const STATUS_DOT: Record<DocStatus, string> = {
  idea: "var(--ink-faint)",
  outline: "var(--ink-muted)",
  draft: "var(--accent)",
  revised: "var(--success)",
  final: "var(--ink)",
};

const TYPE_LABEL: Record<DocType, string> = {
  part: "Act",
  chapter: "Chapter",
  scene: "Scene",
  research: "Note",
};

interface Row {
  node: DocumentNode;
  depth: number;
}

/** Depth-first binder order; orphans (missing parent) surface at the root. */
function buildRows(nodes: DocumentNode[]): Row[] {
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
  const rows: Row[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const child of children.get(parent) ?? []) {
      rows.push({ node: child, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

function childrenMap(nodes: DocumentNode[]): Map<string | null, DocumentNode[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const map = new Map<string | null, DocumentNode[]>();
  for (const node of nodes) {
    const key = node.parentId && byId.has(node.parentId) ? node.parentId : null;
    const list = map.get(key) ?? [];
    list.push(node);
    map.set(key, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  return map;
}

interface RowProps {
  row: Row;
  selected: boolean;
  onSelect: (id: string) => void;
  onNewUnder: (node: DocumentNode) => void;
  onRename: (node: DocumentNode) => void;
  onTrash: (id: string) => void;
}

function BinderRow({ row, selected, onSelect, onNewUnder, onRename, onTrash }: RowProps) {
  const { node, depth } = row;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: node.id });

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
    >
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <div
            {...attributes}
            {...listeners}
            onClick={() => onSelect(node.id)}
            title={`${TYPE_LABEL[node.docType]} · ${node.status}`}
            className={`flex cursor-grab items-center gap-2 border-l-2 py-1.5 pr-2 active:cursor-grabbing ${
              selected
                ? "border-accent bg-layer-2"
                : "border-transparent hover:bg-layer"
            }`}
            style={{ paddingLeft: 10 + depth * 14 }}
          >
            <span
              aria-hidden
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: STATUS_DOT[node.status] }}
            />
            <span className="min-w-0 flex-1 truncate text-sm">{node.title}</span>
            {node.wordCount > 0 && (
              <span className="shrink-0 font-mono text-[10px] text-faint">
                {node.wordCount}
              </span>
            )}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Content className={MENU}>
          {(node.docType === "part" || node.docType === "chapter") && (
            <ContextMenu.Item className={ITEM} onSelect={() => onNewUnder(node)}>
              New scene under
            </ContextMenu.Item>
          )}
          <ContextMenu.Item className={ITEM} onSelect={() => onRename(node)}>
            Rename…
          </ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px bg-edge" />
          <ContextMenu.Item className={ITEM_DANGER} onSelect={() => onTrash(node.id)}>
            Move to trash
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Root>
    </li>
  );
}

const NEW_ITEMS: { type: DocType; label: string; title: string }[] = [
  { type: "part", label: "Act / Part", title: "Act I" },
  { type: "chapter", label: "Chapter", title: "Chapter" },
  { type: "scene", label: "Scene", title: "New scene" },
  { type: "research", label: "Research note", title: "Research note" },
];

/** Left pane: the Binder tree with drag-and-drop, rename, trash. */
export function BinderTree() {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const select = useProject((s) => s.select);
  const createDoc = useProject((s) => s.createDoc);
  const trashDoc = useProject((s) => s.trashDoc);
  const restoreDoc = useProject((s) => s.restoreDoc);
  const purgeDoc = useProject((s) => s.purgeDoc);
  const moveDoc = useProject((s) => s.moveDoc);
  const patchMeta = useProject((s) => s.patchMeta);

  const nodes = useMemo(
    () => current.nodes.filter((n) => !n.deletedAt),
    [current.nodes],
  );
  const rows = useMemo(() => buildRows(nodes), [nodes]);
  const kids = useMemo(() => childrenMap(nodes), [nodes]);

  const trashedRoots = useMemo(() => {
    const deleted = current.nodes.filter((n) => n.deletedAt);
    const deletedIds = new Set(deleted.map((n) => n.id));
    return deleted.filter(
      (n) => !n.parentId || !deletedIds.has(n.parentId),
    );
  }, [current.nodes]);

  const [showTrash, setShowTrash] = useState(false);
  const [renameTarget, setRenameTarget] = useState<DocumentNode | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [purgePending, setPurgePending] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const isDescendant = (candidateId: string, ancestorId: string): boolean => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    let cursor = byId.get(candidateId);
    while (cursor) {
      if (cursor.id === ancestorId) return true;
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return false;
  };

  const onDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || overId === activeId) return;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const active = byId.get(activeId);
    const over = byId.get(overId);
    if (!active || !over) return;
    if (isDescendant(overId, activeId)) return; // never into its own subtree

    // Dropping on an act/chapter nests inside it.
    if (over.docType === "part" || over.docType === "chapter") {
      void moveDoc(activeId, over.id);
      return;
    }

    const parentId = over.parentId;
    const siblings = (kids.get(parentId) ?? []).filter((s) => s.id !== activeId);
    const overIdx = siblings.findIndex((s) => s.id === overId);
    if (overIdx === -1) return;

    const activeIdx = rows.findIndex((r) => r.node.id === activeId);
    const overIdxVis = rows.findIndex((r) => r.node.id === overId);
    const draggingDown = activeIdx < overIdxVis;

    void moveDoc(
      activeId,
      parentId,
      draggingDown ? overId : (siblings[overIdx - 1]?.id ?? null),
      draggingDown ? (siblings[overIdx + 1]?.id ?? null) : overId,
    );
  };

  const newUnder = (parentId: string | null) => {
    const selected = nodes.find((n) => n.id === selectedId);
    const parent =
      parentId !== null
        ? parentId
        : selected && (selected.docType === "part" || selected.docType === "chapter")
          ? selected.id
          : (selected?.parentId ?? null);
    return parent;
  };

  const commitRename = () => {
    if (renameTarget && renameValue.trim() && renameValue.trim() !== renameTarget.title) {
      void patchMeta(renameTarget.id, { title: renameValue.trim() });
    }
    setRenameTarget(null);
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-edge">
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <span className="label-caps">Binder</span>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="btn-text !px-1 !py-0 text-xs">
              New
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" className={MENU}>
            {NEW_ITEMS.map((item) => (
              <DropdownMenu.Item
                key={item.type}
                className={ITEM}
                onSelect={() =>
                  void createDoc(newUnder(null), item.type, item.title)
                }
              >
                {item.label}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
        >
          <SortableContext
            items={rows.map((r) => r.node.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul>
              {rows.map((row) => (
                <BinderRow
                  key={row.node.id}
                  row={row}
                  selected={row.node.id === selectedId}
                  onSelect={(id) => void select(id)}
                  onNewUnder={(node) => void createDoc(node.id, "scene", "New scene")}
                  onRename={(node) => {
                    setRenameTarget(node);
                    setRenameValue(node.title);
                  }}
                  onTrash={(id) => void trashDoc(id)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        {rows.length === 0 && (
          <p className="px-4 py-8 font-serif text-sm italic text-faint">
            An empty binder. Add an act, a chapter, or a scene.
          </p>
        )}
      </div>

      <div className="border-t border-edge px-3 py-2">
        <button
          type="button"
          className="label-caps transition-colors hover:text-muted"
          onClick={() => setShowTrash((v) => !v)}
        >
          Trash{trashedRoots.length > 0 ? ` (${trashedRoots.length})` : ""}
        </button>
        {showTrash && (
          <ul className="mt-2 space-y-1">
            {trashedRoots.length === 0 && (
              <li className="text-xs text-faint">Nothing in the trash.</li>
            )}
            {trashedRoots.map((node) => (
              <li key={node.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm text-faint line-through decoration-edge">
                  {node.title}
                </span>
                <button
                  type="button"
                  className="btn-text !px-1 !py-0 text-xs"
                  onClick={() => void restoreDoc(node.id)}
                >
                  Restore
                </button>
                <button
                  type="button"
                  className="btn-text !px-1 !py-0 text-xs !text-danger"
                  onClick={() => {
                    if (purgePending === node.id) {
                      setPurgePending(null);
                      void purgeDoc(node.id);
                    } else {
                      setPurgePending(node.id);
                    }
                  }}
                >
                  {purgePending === node.id ? "Sure?" : "Delete forever"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog.Root
        open={renameTarget !== null}
        onOpenChange={(open) => !open && setRenameTarget(null)}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-panel border border-edge bg-layer p-5 shadow-panel">
            <Dialog.Title className="font-serif text-lg">Rename</Dialog.Title>
            <input
              className="mt-3 w-full border-b border-edge bg-transparent py-1.5 text-sm focus:border-accent focus:outline-none"
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && commitRename()}
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </button>
              <button type="button" className="btn-primary" onClick={commitRename}>
                Rename
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </aside>
  );
}
