/**
 * The History tab: version snapshots of the open scene.
 *
 * Picking a snapshot diffs it against the page as it stands now (word-level,
 * the same engine the rewrite card uses). Restore puts the snapshot back
 * through the normal save pipeline; the manuscript pane remounts so what you
 * see is what you get.
 */
import { useEffect, useState } from "react";
import { Camera, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { diffWords } from "../../lib/diff";
import { useProject } from "../../stores/projectStore";
import { useI18n } from "../../lib/i18n";
import { useSnapshotStore } from "../../stores/snapshotStore";
import { BranchSection } from "./BranchSection";

const KIND_LABEL_KEY: Record<string, string> = {
  manual: "history.kindManual",
  preAi: "history.kindPreAi",
  auto: "history.kindAuto",
};

function stamp(iso: string): string {
  return iso.slice(0, 16).replace("T", " ");
}

export function HistoryPanel() {
  const { t } = useI18n();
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
  const rename = useSnapshotStore((s) => s.rename);
  const restore = useSnapshotStore((s) => s.restore);

  // Inline renaming: one row at a time, Escape or empty cancels.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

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
      {selectedId ? <BranchSection docId={selectedId} /> : null}
      <div className="flex items-center justify-between">
        <p className="label-caps">{t("history.title")}</p>
        <button
          type="button"
          className="btn-icon !h-6 !w-6"
          disabled={!selectedId || loading}
          title={t("history.snapshotNowTip")}
          aria-label={t("history.snapshotNowTip")}
          onClick={() =>
            selectedId &&
            void snapshotNow(current.root, selectedId, "manual", "")
          }
        >
          <Camera size={13} strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}

      {!selectedId ? (
        <p className="font-serif text-sm italic leading-6 text-faint">
          {t("history.openPage")}
        </p>
      ) : items.length === 0 && !loading ? (
        <p className="font-serif text-sm italic leading-6 text-faint">
          {t("history.empty")}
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
                  {KIND_LABEL_KEY[item.kind] ? t(KIND_LABEL_KEY[item.kind]) : item.kind}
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
              {renamingId === item.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const next = renameValue.trim();
                      if (next) void rename(current.root, item.id, next);
                      setRenamingId(null);
                    } else if (e.key === "Escape") {
                      setRenamingId(null);
                    }
                  }}
                  onBlur={() => {
                    const next = renameValue.trim();
                    if (next) void rename(current.root, item.id, next);
                    setRenamingId(null);
                  }}
                  placeholder={t("history.renamePlaceholder")}
                  aria-label={t("history.renameTip")}
                  className="w-24 shrink-0 rounded border border-accent bg-transparent px-1 py-0.5 text-[11px] text-ink focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  className="btn-icon !h-6 !w-6 shrink-0 text-faint opacity-0 transition-opacity hover:!text-ink group-hover:opacity-100"
                  title={t("history.renameTip")}
                  aria-label={t("history.renameTip")}
                  onClick={() => {
                    setRenamingId(item.id);
                    setRenameValue(item.label);
                  }}
                >
                  <Pencil size={13} strokeWidth={1.75} aria-hidden />
                </button>
              )}
              <button
                type="button"
                className="btn-icon !h-6 !w-6 shrink-0 text-faint opacity-0 transition-opacity hover:!text-danger group-hover:opacity-100"
                title={t("history.deleteTip")}
                aria-label={t("history.deleteTip")}
                onClick={() => void remove(current.root, item.id)}
              >
                <Trash2 size={13} strokeWidth={1.75} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      {detail ? (
        body === null ? null : (
        <section className="border-t border-edge pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="label-caps">
              {stamp(detail.createdAt)} → now
            </p>
            <button
              type="button"
              className="btn-icon !h-6 !w-6 text-accent disabled:opacity-50"
              disabled={restoring}
              title={t("history.restoreTip")}
              aria-label={t("history.restoreTip")}
              onClick={() => void restore(current.root, detail.id)}
            >
              <RotateCcw size={13} strokeWidth={1.75} aria-hidden />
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
                {t("history.identical")}
              </p>
            )}
          </div>
          <p className="mt-1 text-[10px] text-faint">{t("history.legend")}</p>
        </section>
        )
      ) : storeDocId && items.length > 0 ? (
        <p className="font-serif text-xs italic text-faint">
          {t("history.pick")}
        </p>
      ) : null}
    </div>
  );
}