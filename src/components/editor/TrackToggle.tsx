/**
 * The editor header's track-changes toggle: pen icon, accent while
 * recording. Persists `trackEnabled` per project (existing settings
 * command — no new IPC).
 */
import { PenLine } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useTrackStore } from "../../stores/trackStore";

export function TrackToggle() {
  const { t } = useI18n();
  const root = useProject((s) => s.current?.root ?? null);
  const enabled = useTrackStore((s) => s.enabled);
  const setEnabled = useTrackStore((s) => s.setEnabled);

  return (
    <button
      type="button"
      className={`btn-icon !h-6 !w-6 ${enabled ? "text-accent" : "text-faint"}`}
      title={t("track.toggle")}
      aria-label={t("track.toggle")}
      aria-pressed={enabled}
      onClick={() => {
        if (root) void setEnabled(root, !enabled);
      }}
    >
      <PenLine className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}
