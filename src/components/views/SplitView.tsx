import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Unlink } from "lucide-react";
import { useProject } from "../../stores/projectStore";
import { SceneSection } from "../editor/SceneSection";
import { useI18n } from "../../lib/i18n";
import type { DocumentNode } from "../../types";

/** Outline order: parents before children, siblings by sortOrder. */
function orderedDocs(nodes: DocumentNode[]): DocumentNode[] {
  const byParent = new Map<string | null, DocumentNode[]>();
  for (const node of nodes) {
    if (node.deletedAt || node.docType === "part") continue;
    const list = byParent.get(node.parentId) ?? [];
    list.push(node);
    byParent.set(node.parentId, list);
  }
  const out: DocumentNode[] = [];
  const walk = (parent: string | null) => {
    const children = [...(byParent.get(parent) ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    for (const child of children) {
      out.push(child);
      walk(child.id);
    }
  };
  walk(null);
  return out;
}

function Pane({
  docs,
  value,
  onChange,
  scrollRef,
  onScroll,
}: {
  docs: { id: string; title: string }[];
  value: string;
  onChange: (id: string) => void;
  scrollRef: React.RefObject<HTMLDivElement>;
  onScroll: (element: HTMLDivElement) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t("split.chooseDocument")}
        className="shrink-0 input-underline px-4 py-2 font-serif text-sm text-muted"
      >
        {docs.length === 0 && <option value="">{t("split.noScenes")}</option>}
        {docs.map((doc) => (
          <option key={doc.id} value={doc.id}>
            {doc.title}
          </option>
        ))}
      </select>
      <div
        ref={scrollRef}
        onScroll={(event) => onScroll(event.currentTarget)}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
      >
        {value ? (
          <SceneSection id={value} showHeader={false} scrollRef={scrollRef} />
        ) : (
          <p className="font-serif text-sm italic text-faint">{t("split.empty")}</p>
        )}
      </div>
    </div>
  );
}

/**
 * Two documents side by side, each a live autosaving editor — the
 * bilingual reading view (item 13): any non-part document in either
 * pane, and a scroll lock that mirrors one pane's scroll position onto
 * the other proportionally, so parallel texts stay aligned.
 */
export function SplitView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);

  const docs = useMemo(
    () =>
      orderedDocs(current.nodes).map((node) => ({
        id: node.id,
        title: node.title,
      })),
    [current.nodes],
  );

  const [leftId, setLeftId] = useState("");
  const [rightId, setRightId] = useState("");
  const [syncScroll, setSyncScroll] = useState(true);
  const leftScroll = useRef<HTMLDivElement>(null);
  const rightScroll = useRef<HTMLDivElement>(null);
  // Feedback guard: programmatic scrolls must not re-trigger the sync.
  const syncing = useRef(false);

  // Keep the pair valid as documents come and go.
  useEffect(() => {
    const ids = docs.map((s) => s.id);
    if (!ids.includes(leftId)) {
      setLeftId(
        ids.includes(selectedId ?? "") ? (selectedId as string) : (ids[0] ?? ""),
      );
    }
    if (!ids.includes(rightId)) {
      const leftIndex = ids.indexOf(leftId);
      setRightId(ids[leftIndex + 1] ?? ids[0] ?? "");
    }
  }, [docs, leftId, rightId, selectedId]);

  const mirror = (source: HTMLDivElement, target: HTMLDivElement | null) => {
    if (!syncScroll || syncing.current || !target) return;
    const sourceRange = source.scrollHeight - source.clientHeight;
    if (sourceRange <= 0) return;
    const ratio = source.scrollTop / sourceRange;
    const targetRange = target.scrollHeight - target.clientHeight;
    if (targetRange <= 0) return;
    syncing.current = true;
    target.scrollTop = ratio * targetRange;
    requestAnimationFrame(() => {
      syncing.current = false;
    });
  };

  return (
    <section className="flex min-w-0 flex-1 bg-[var(--editor-bg)]">
      <Pane
        docs={docs}
        value={leftId}
        onChange={setLeftId}
        scrollRef={leftScroll}
        onScroll={(element) => mirror(element, rightScroll.current)}
      />
      <div className="flex w-8 shrink-0 flex-col items-center border-x border-edge bg-layer pt-3">
        <button
          type="button"
          aria-pressed={syncScroll}
          aria-label={t("split.syncScroll")}
          title={t("split.syncScroll")}
          onClick={() => setSyncScroll((on) => !on)}
          className={`btn-icon !h-6 !w-6 ${
            syncScroll ? "text-accent" : "text-faint hover:text-muted"
          }`}
        >
          {syncScroll ? (
            <Link className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <Unlink className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      </div>
      <Pane
        docs={docs}
        value={rightId}
        onChange={setRightId}
        scrollRef={rightScroll}
        onScroll={(element) => mirror(element, leftScroll.current)}
      />
    </section>
  );
}
