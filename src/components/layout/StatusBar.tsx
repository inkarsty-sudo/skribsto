import { Cloud, Command, Crosshair, Feather, Keyboard } from "lucide-react";
import { useEditorStore } from "../../stores/editorStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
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

  const stats = useProject((s) => s.stats);
  const today = new Date().toLocaleDateString("en-CA");
  const todayWords = stats?.find((row) => row.date === today)?.netWords ?? 0;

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
