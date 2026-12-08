/**
 * Inspector → Changes tab: every pending redline in the current document
 * with accept / reject (and accept-all / reject-all). Clicking a row
 * selects the change in the editor. The list re-reads on every keystroke
 * via the track store's revision counter.
 */
import { Check, X } from "lucide-react";
import { TextSelection } from "@tiptap/pm/state";
import { useI18n } from "../../lib/i18n";
import {
  collectChanges,
  resolveAllTrackChanges,
  resolveTrackChange,
  type TrackChange,
} from "../../lib/track";
import { useProject } from "../../stores/projectStore";
import { useTrackStore } from "../../stores/trackStore";
import { getView } from "../editor/viewRegistry";

function snippet(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function TrackTab() {
  const { t } = useI18n();
  const selectedId = useProject((s) => s.selectedId);
  const revision = useTrackStore((s) => s.revision);
  const enabled = useTrackStore((s) => s.enabled);

  const view = selectedId ? getView(selectedId) : undefined;
  const changes =
    view && revision >= 0 ? collectChanges(view.state.doc) : ([] as TrackChange[]);

  const run = (fn: (v: NonNullable<typeof view>) => void) => {
    if (!view) return;
    fn(view);
    useTrackStore.getState().bump();
  };

  const select = (change: TrackChange) =>
    run((v) => {
      v.dispatch(
        v.state.tr
          .setSelection(TextSelection.create(v.state.doc, change.from, change.to))
          .scrollIntoView(),
      );
      v.focus();
    });

  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer items-center gap-2 rounded border border-edge bg-layer-2 px-2.5 py-2 text-sm text-ink hover:bg-layer">
        <input
          type="checkbox"
          className="h-3.5 w-3.5"
          checked={enabled}
          onChange={(e) => {
            const root = useProject.getState().current?.root;
            if (root)
              void useTrackStore.getState().setEnabled(root, e.target.checked);
          }}
        />
        <span className="min-w-0 flex-1 truncate">{t("track.toggle")}</span>
      </label>

      {changes.length === 0 ? (
        <p className="text-[11px] text-faint">{t("track.empty")}</p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="label-caps truncate">
              {t("track.count").replace("{n}", String(changes.length))}
            </p>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                className="btn-ghost !px-2 !py-1 !text-[11px]"
                onClick={() => run((v) => resolveAllTrackChanges(v, "accept"))}
              >
                {t("track.acceptAll")}
              </button>
              <button
                type="button"
                className="btn-ghost !px-2 !py-1 !text-[11px]"
                onClick={() => run((v) => resolveAllTrackChanges(v, "reject"))}
              >
                {t("track.rejectAll")}
              </button>
            </div>
          </div>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {changes.map((change, index) => (
              <li
                key={`${change.type}-${change.from}-${index}`}
                className="rounded border border-edge bg-layer-2 px-2 py-1.5"
              >
                <button
                  type="button"
                  className="block w-full text-left"
                  onClick={() => select(change)}
                >
                  <span
                    className={`label-caps ${change.type === "insert" ? "text-accent" : "text-danger"}`}
                  >
                    {change.type === "insert"
                      ? t("track.inserted")
                      : t("track.deleted")}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted">
                    {snippet(change.text) || "—"}
                  </span>
                </button>
                <div className="mt-1 flex gap-1">
                  <button
                    type="button"
                    className="btn-ghost !px-2 !py-0.5 !text-[11px]"
                    title={t("track.accept")}
                    onClick={() =>
                      run((v) => resolveTrackChange(v, change, "accept"))
                    }
                  >
                    <Check className="h-3 w-3" aria-hidden />
                    {t("track.accept")}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost !px-2 !py-0.5 !text-[11px]"
                    title={t("track.reject")}
                    onClick={() =>
                      run((v) => resolveTrackChange(v, change, "reject"))
                    }
                  >
                    <X className="h-3 w-3" aria-hidden />
                    {t("track.reject")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[10px] leading-4 text-faint">{t("track.hint")}</p>
        </>
      )}
    </div>
  );
}
