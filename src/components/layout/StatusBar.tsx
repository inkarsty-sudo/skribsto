import {
  Cloud,
  Command,
  Crosshair,
  Feather,
  Hourglass,
  Keyboard,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatRemaining, sprintWords } from "../../lib/sprint";
import { useEditorStore } from "../../stores/editorStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { useSprint } from "../../stores/sprintStore";
import { useI18n } from "../../lib/i18n";

const MODE = (active: boolean) =>
  "btn-icon !h-6 !w-6 " + (active ? "text-accent" : "text-faint");

/** Bottom hairline: writing modes, save state, live counts. */
export function StatusBar() {
  const { t } = useI18n();
  const zen = useUI((s) => s.zen);
  const setZen = useUI((s) => s.setZen);
  const typewriter = useUI((s) => s.typewriter);
  const setTypewriter = useUI((s) => s.setTypewriter);
  const focus = useUI((s) => s.focus);
  const setFocus = useUI((s) => s.setFocus);
  const setPaletteOpen = useUI((s) => s.setPaletteOpen);
  const setSyncOpen = useUI((s) => s.setSyncOpen);

  const saveState = useEditorStore((s) => s.saveState);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const liveWords = useEditorStore((s) => s.liveWords);
  const liveChars = useEditorStore((s) => s.liveChars);

  const sprintRunning = useSprint((s) => s.running);
  const sprintRemaining = useSprint((s) => s.remainingMs);
  const sprintBanked = useSprint((s) => s.banked);
  const sprintDocStart = useSprint((s) => s.docStart);
  const sprintCount = sprintWords(sprintBanked, sprintDocStart, liveWords);

  const stats = useProject((s) => s.stats);
  const today = new Date().toLocaleDateString("en-CA");
  const todayWords = stats?.find((row) => row.date === today)?.netWords ?? 0;

  // Deadline countdown (item 26): re-render every minute so the day
  // boundary flips without another state change.
  const deadline = useProject((s) => s.deadline);
  const [deadlineTick, setDeadlineTick] = useState(0);
  useEffect(() => {
    if (!deadline) return;
    const id = window.setInterval(
      () => setDeadlineTick((value) => value + 1),
      60_000,
    );
    return () => window.clearInterval(id);
  }, [deadline]);
  const deadlineDays = useMemo(() => {
    if (!deadline) return null;
    void deadlineTick;
    const end = new Date(`${deadline}T23:59:59`).getTime();
    if (Number.isNaN(end)) return null;
    return Math.ceil((end - Date.now()) / 86_400_000);
  }, [deadline, deadlineTick]);

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 overflow-hidden border-t border-edge px-4 text-[11px] text-faint">
      <button
        type="button"
        className={MODE(zen) + " shrink-0"}
        aria-pressed={zen}
        aria-label={t("status.zen")}
        title={t("status.zen")}
        onClick={() => setZen(!zen)}
      >
        <Feather size={13} strokeWidth={1.75} aria-hidden />
      </button>
      <button
        type="button"
        className={MODE(typewriter) + " shrink-0"}
        aria-pressed={typewriter}
        aria-label={t("status.typewriter")}
        title={t("status.typewriter")}
        onClick={() => setTypewriter(!typewriter)}
      >
        <Keyboard size={13} strokeWidth={1.75} aria-hidden />
      </button>
      <button
        type="button"
        className={MODE(focus) + " shrink-0"}
        aria-pressed={focus}
        aria-label={t("status.focus")}
        title={t("status.focus")}
        onClick={() => setFocus(!focus)}
      >
        <Crosshair size={13} strokeWidth={1.75} aria-hidden />
      </button>

      <button
        type="button"
        className="btn-icon !h-6 !w-6 shrink-0 text-faint hover:text-muted"
        aria-label={t("status.palette")}
        title={t("status.palette")}
        onClick={() => setPaletteOpen(true)}
      >
        <Command size={12} strokeWidth={1.75} aria-hidden />
      </button>

      <button
        type="button"
        className="btn-icon !h-6 !w-6 shrink-0 text-faint hover:text-muted"
        aria-label={t("sync.title")}
        title={t("sync.title")}
        onClick={() => setSyncOpen(true)}
      >
        <Cloud size={12} strokeWidth={1.75} aria-hidden />
      </button>

      <span className="ml-auto min-w-0" />
      {sprintRunning ? (
        <button
          type="button"
          className="shrink-0 rounded border border-accent bg-accent-soft px-1.5 py-0.5 font-mono text-accent"
          title={t("sprint.finish")}
          onClick={() => useSprint.getState().finish()}
        >
          {formatRemaining(sprintRemaining)} · +{sprintCount}
        </button>
      ) : (
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded border border-edge px-1.5 py-0.5 hover:text-muted"
          title={t("sprint.start")}
          onClick={() => useSprint.getState().start()}
        >
          <Hourglass size={10} strokeWidth={1.75} aria-hidden />
          {t("sprint.start")}
        </button>
      )}
      {deadline && deadlineDays !== null ? (
        <span
          className={
            "shrink-0 rounded border border-edge px-1.5 py-0.5 font-mono text-[11px] " +
            (deadlineDays <= 3 ? "text-danger" : "text-muted")
          }
          title={t("inspector.deadline")}
        >
          <Hourglass
            size={10}
            strokeWidth={1.75}
            className="mr-1 inline-block align-[-1px]"
            aria-hidden
          />
          {deadlineDays > 0
            ? t("deadline.days").replace("{n}", String(deadlineDays))
            : deadlineDays === 0
              ? t("deadline.today")
              : t("deadline.overdue")}
        </span>
      ) : null}
      {saveState === "dirty" && <span className="shrink-0">{t("status.unsaved")}</span>}
      {saveState === "saving" && <span className="shrink-0">{t("status.saving")}</span>}
      {saveState === "saved" && (
        <span className="min-w-0 truncate">
          {t("status.saved")} {lastSavedAt}
        </span>
      )}
      <span className="shrink-0 font-mono">
        {liveChars.toLocaleString("en-US")} {t("status.chars")}
      </span>
      <span className="shrink-0 font-mono">
        {liveWords.toLocaleString("en-US")} {t("status.words")}
      </span>
      <span className="shrink-0 font-mono">
        {t("status.today")} {todayWords >= 0 ? "+" : ""}
        {todayWords.toLocaleString("en-US")}
      </span>
    </footer>
  );
}
