/**
 * The History tab: version snapshots of the open scene.
 *
 * Picking a snapshot diffs it against the page as it stands now (word-level,
 * the same engine the rewrite card uses). Restore puts the snapshot back
 * through the normal save pipeline; the manuscript pane remounts so what you
 * see is what you get.
 */
import { useEffect } from "react";
import { Camera, RotateCcw, Trash2 } from "lucide-react";
import { diffWords } from "../../lib/diff";
import { useProject } from "../../stores/projectStore";
import { useSnapshotStore } from "../../stores/snapshotStore";

const KIND_LABEL: Record<string, string> = {
  manual: "manual",
  preAi: "before AI",
  auto: "auto",
};

function stamp(iso: string): string {
  return iso.slice(0, 16).replace("T", " ");
}

export function HistoryPanel() {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const body = useProject((s) => s.body);

  const items = useSnapshotStore((s) => s.items);
  const storeDocId = useSnapshotStore((s) => s.docId);
  const loading = useSnapshotStore((s) => s.loading);
  const error = useSnapshotStore((s) => s.error);
  const selectedSnapshot = useSnapshotStore((s) => s.selectedId);
  const detail = useSnapshotStore((s) => s.detail);
  const restoring = useSnapshotStore((s) => s.restoring);

  const load = useSnapshotStore((s) => s.load);
  const select = useSnapshotStore((s) => s.select);
  const snapshotNow = useSnapshotStore((s) => s.snapshotNow);
  const remove = useSnapshotStore((s) => s.remove);
  const restore = useSnapshotStore((s) => s.restore);

  // Follow the open page: load its history, drop any stale selection.
  useEffect(() => {
    if (!selectedId) return;
    void select(current.root, null);
    void load(current.root, selectedId);
  }, [selectedId, current.root, load, select]);

  const segments =
    detail && body !== null ? diffWords(detail.content, body) : null;
  const changed =
    segments !== null && segments.some((s) => s.op !== "equal");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="label-caps">Version history</p>
        <button
          type="button"
          className="btn-text !px-1 !py-0 text-[11px]"
          disabled={!selectedId || loading}
          title="Keep a version of the page as it stands"
          onClick={() =>
            selectedId &&
            void snapshotNow(current.root, selectedId, "manual", "")
          }
        >
          <Camera size={12} strokeWidth={1.75} className="mr-1 inline-block align-[-1px]" />
          snapshot now
        </button>
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}

      {!selectedId ? (
        <p className="font-serif text-sm italic leading-6 text-faint">
          Open a page and its history appears here.
        </p>
      ) : items.length === 0 && !loading ? (
        <p className="font-serif text-sm italic leading-6 text-faint">
          No versions yet. “Snapshot now” keeps one by hand — and every AI
          rewrite or continuation saves one for you before it touches the
          page.
        </p>
      ) : (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="group flex items-center gap-1">
              <button
                type="button"
                className={
                  "flex min-w-0 flex-1 items-baseline gap-2 rounded border px-2 py-1.5 text-left transition-colors " +
                  (selectedSnapshot === item.id
                    ? "border-accent bg-layer"
                    : "border-transparent hover:border-edge")
                }
                onClick={() => void select(current.root, item.id)}
              >
                <span className="shrink-0 font-mono text-[10px] uppercase tracking-wide text-faint">
                  {KIND_LABEL[item.kind] ?? item.kind}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">
                  {stamp(item.createdAt)}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-faint">
                  {item.wordCount.toLocaleString("en-US")} w
                </span>
                {item.label ? (
                  <span className="max-w-24 shrink-0 truncate text-[10px] italic text-faint">
                    {item.label}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="btn-text shrink-0 !px-1 text-faint opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
                title="Delete this snapshot"
                onClick={() => void remove(current.root, item.id)}
              >
                <Trash2 size={12} strokeWidth={1.75} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {detail ? (
        <section className="border-t border-edge pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="label-caps">
              {stamp(detail.createdAt)} → now
            </p>
            <button
              type="button"
              className="btn-text !px-1 !py-0 text-[11px] text-accent disabled:opacity-50"
              disabled={restoring}
              title="Replace the page with this snapshot"
              onClick={() => void restore(current.root, detail.id)}
            >
              <RotateCcw
                size={12}
                strokeWidth={1.75}
                className="mr-1 inline-block align-[-1px]"
              />
              restore
            </button>
          </div>
          <div className="mt-2 max-h-72 overflow-y-auto rounded-panel border border-edge bg-layer px-2.5 py-2">
            {changed ? (
              <p className="whitespace-pre-wrap font-serif text-xs leading-5">
                {segments?.map((segment, index) => {
                  if (segment.op === "equal") {
                    return (
                      <span key={index} className="text-muted">
                        {segment.text}
                      </span>
                    );
                  }
                  if (segment.op === "delete") {
                    return (
                      <span key={index} className="diff-del">
                        {segment.text}
                      </span>
                    );
                  }
                  return (
                    <span key={index} className="diff-ins">
                      {segment.text}
                    </span>
                  );
                })}
              </p>
            ) : (
              <p className="font-serif text-xs italic text-faint">
                The page reads exactly like this snapshot.
              </p>
            )}
          </div>
          <p className="mt-1 text-[10px] text-faint">
            struck out = in the snapshot but gone now · underlined = written
            since
          </p>
        </section>
      ) : storeDocId && items.length > 0 ? (
        <p className="font-serif text-xs italic text-faint">
          Pick a version to see what changed since.
        </p>
      ) : null}
    </div>
  );
}