/**
 * Draft branches: named draft lines for the open scene.
 *
 * Every document starts with Main (materialised on first read); "branch off"
 * copies the page into a new line and starts writing there. Switching flushes
 * the line you're on, writes the target through the save pipeline and
 * remounts the editor — the file always holds the live draft, so both sides
 * of every switch survive. Clicking a branch diffs it against the page as it
 * stands, exactly like the snapshot list below.
 */
import { useEffect, useState } from "react";
import { ArrowLeftRight, GitBranch, GitBranchPlus, Pencil, Save, Trash2 } from "lucide-react";
import { diffWords } from "../../lib/diff";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useBranchStore } from "../../stores/branchStore";

function stamp(iso: string): string {
  return iso.slice(0, 16).replace("T", " ");
}

export function BranchSection({ docId }: { docId: string }) {
  const { t } = useI18n();
  const root = useProject((s) => s.current!.root);
  const body = useProject((s) => s.body);

  const items = useBranchStore((s) => s.items);
  const storeDocId = useBranchStore((s) => s.docId);
  const loading = useBranchStore((s) => s.loading);
  const error = useBranchStore((s) => s.error);
  const selectedId = useBranchStore((s) => s.selectedId);
  const detail = useBranchStore((s) => s.detail);
  const switching = useBranchStore((s) => s.switching);

  const load = useBranchStore((s) => s.load);
  const select = useBranchStore((s) => s.select);
  const create = useBranchStore((s) => s.create);
  const switchTo = useBranchStore((s) => s.switchTo);
  const overwrite = useBranchStore((s) => s.overwrite);
  const rename = useBranchStore((s) => s.rename);
  const remove = useBranchStore((s) => s.remove);

  // Inline creation and renaming: one row at a time, Escape cancels.
  const [creating, setCreating] = useState(false);
  const [createValue, setCreateValue] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Follow the open page: load its branches, drop any stale selection.
  useEffect(() => {
    void select(root, null);
    void load(root, docId);
  }, [docId, root, load, select]);

  // The live line always matches the page; only other lines diff against it.
  const segments =
    detail && !detail.isActive && body !== null ? diffWords(detail.content, body) : null;
  const changed = segments !== null && segments.some((s) => s.op !== "equal");

  return (
    <section className="space-y-2 border-b border-edge pb-3">
      <div className="flex items-center justify-between">
        <p className="label-caps">{t("branch.title")}</p>
        <button
          type="button"
          className="btn-icon !h-6 !w-6"
          title={t("branch.createTip")}
          aria-label={t("branch.createTip")}
          onClick={() => setCreating(true)}
        >
          <GitBranchPlus size={13} strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      {creating ? (
        <input
          autoFocus
          value={createValue}
          onChange={(e) => setCreateValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const next = createValue.trim();
              if (next) {
                void create(root, docId, next).then((ok) => {
                  if (ok) {
                    setCreating(false);
                    setCreateValue("");
                  }
                });
              }
            } else if (e.key === "Escape") {
              setCreating(false);
              setCreateValue("");
            }
          }}
          onBlur={() => {
            setCreating(false);
            setCreateValue("");
          }}
          placeholder={t("branch.createPlaceholder")}
          aria-label={t("branch.createPlaceholder")}
          className="w-full rounded border border-accent bg-transparent px-2 py-1 text-xs text-ink focus:outline-none"
        />
      ) : null}

      {error ? <p className="text-xs text-danger">{error}</p> : null}

      {storeDocId !== docId ? null : items.length === 0 && !loading ? null : (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="group flex items-center gap-1">
              <button
                type="button"
                className={
                  "flex min-w-0 flex-1 items-baseline gap-2 rounded border px-2 py-1.5 text-left transition-colors " +
                  (selectedId === item.id
                    ? "border-accent bg-layer"
                    : "border-transparent hover:border-edge")
                }
                onClick={() => void select(root, item.id)}
              >
                <GitBranch
                  size={11}
                  strokeWidth={1.75}
                  aria-hidden
                  className={
                    "shrink-0 translate-y-0.5 " +
                    (item.isMain ? "text-accent" : "text-faint")
                  }
                />
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted">
                  {item.isMain ? t("branch.main") : item.name}
                </span>
                {item.isActive ? (
                  <span className="shrink-0 rounded border border-accent px-1 text-[9px] uppercase tracking-wide text-accent">
                    {t("branch.active")}
                  </span>
                ) : null}
                <span className="shrink-0 font-mono text-[10px] text-faint">
                  {item.wordCount.toLocaleString("en-US")} w
                </span>
                <span className="hidden shrink-0 font-mono text-[10px] text-faint sm:inline">
                  {stamp(item.updatedAt)}
                </span>
              </button>

              {renamingId === item.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const next = renameValue.trim();
                      if (next && !item.isMain) void rename(root, item.id, next);
                      setRenamingId(null);
                    } else if (e.key === "Escape") {
                      setRenamingId(null);
                    }
                  }}
                  onBlur={() => {
                    const next = renameValue.trim();
                    if (next && !item.isMain) void rename(root, item.id, next);
                    setRenamingId(null);
                  }}
                  placeholder={t("branch.renamePlaceholder")}
                  aria-label={t("branch.renameTip")}
                  className="w-24 shrink-0 rounded border border-accent bg-transparent px-1 py-0.5 text-[11px] text-ink focus:outline-none"
                />
              ) : !item.isMain ? (
                <button
                  type="button"
                  className="btn-icon !h-6 !w-6 shrink-0 text-faint opacity-0 transition-opacity hover:!text-ink group-hover:opacity-100"
                  title={t("branch.renameTip")}
                  aria-label={t("branch.renameTip")}
                  onClick={() => {
                    setRenamingId(item.id);
                    setRenameValue(item.name);
                  }}
                >
                  <Pencil size={13} strokeWidth={1.75} aria-hidden />
                </button>
              ) : null}

              {!item.isActive ? (
                <>
                  <button
                    type="button"
                    className="btn-icon !h-6 !w-6 shrink-0 text-faint opacity-0 transition-opacity hover:!text-accent group-hover:opacity-100"
                    title={t("branch.switchTip")}
                    aria-label={t("branch.switchTip")}
                    disabled={switching}
                    onClick={() => void switchTo(root, docId, item.id)}
                  >
                    <ArrowLeftRight size={13} strokeWidth={1.75} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="btn-icon !h-6 !w-6 shrink-0 text-faint opacity-0 transition-opacity hover:!text-ink group-hover:opacity-100"
                    title={t("branch.overwriteTip")}
                    aria-label={t("branch.overwriteTip")}
                    onClick={() => void overwrite(root, docId, item.id)}
                  >
                    <Save size={13} strokeWidth={1.75} aria-hidden />
                  </button>
                  {!item.isMain ? (
                    <button
                      type="button"
                      className="btn-icon !h-6 !w-6 shrink-0 text-faint opacity-0 transition-opacity hover:!text-danger group-hover:opacity-100"
                      title={t("branch.deleteTip")}
                      aria-label={t("branch.deleteTip")}
                      onClick={() => void remove(root, item.id)}
                    >
                      <Trash2 size={13} strokeWidth={1.75} aria-hidden />
                    </button>
                  ) : null}
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {detail ? (
        detail.isActive ? (
          <p className="font-serif text-xs italic leading-5 text-faint">
            {t("branch.onDraftHint")}
          </p>
        ) : body === null ? null : (
          <section className="border-t border-edge pt-3">
            <p className="label-caps">{detail.name}</p>
            <div className="mt-2 max-h-56 overflow-y-auto rounded-panel border border-edge bg-layer px-2.5 py-2">
              {changed && segments ? (
                <p className="whitespace-pre-wrap font-serif text-xs leading-5">
                  {segments.map((segment, index) => {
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
                  {t("branch.identical")}
                </p>
              )}
            </div>
            <p className="mt-1 text-[10px] text-faint">{t("branch.legend")}</p>
          </section>
        )
      ) : storeDocId === docId && items.length > 0 ? (
        <p className="font-serif text-xs italic text-faint">{t("branch.pick")}</p>
      ) : null}
    </section>
  );
}
