import { useEditorStore } from "../../stores/editorStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";

const MODE = (active: boolean) =>
  "btn-text !px-1 !py-0 text-[11px] " +
  (active ? "!text-accent !decoration-accent" : "");

/** Bottom hairline: writing modes, save state, live counts. */
export function StatusBar() {
  const zen = useUI((s) => s.zen);
  const setZen = useUI((s) => s.setZen);
  const typewriter = useUI((s) => s.typewriter);
  const setTypewriter = useUI((s) => s.setTypewriter);
  const focus = useUI((s) => s.focus);
  const setFocus = useUI((s) => s.setFocus);
  const setPaletteOpen = useUI((s) => s.setPaletteOpen);

  const saveState = useEditorStore((s) => s.saveState);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const liveWords = useEditorStore((s) => s.liveWords);

  const stats = useProject((s) => s.stats);
  const today = new Date().toLocaleDateString("en-CA");
  const todayWords = stats?.find((row) => row.date === today)?.netWords ?? 0;

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-edge px-4 text-[11px] text-faint">
      <button
        type="button"
        className={MODE(zen)}
        aria-pressed={zen}
        onClick={() => setZen(!zen)}
      >
        Zen
      </button>
      <button
        type="button"
        className={MODE(typewriter)}
        aria-pressed={typewriter}
        onClick={() => setTypewriter(!typewriter)}
      >
        Typewriter
      </button>
      <button
        type="button"
        className={MODE(focus)}
        aria-pressed={focus}
        onClick={() => setFocus(!focus)}
      >
        Focus
      </button>

      <button
        type="button"
        className="ml-2 font-mono text-[10px] transition-colors hover:text-muted"
        onClick={() => setPaletteOpen(true)}
      >
        ctrl+k
      </button>

      <span className="ml-auto" />
      {saveState === "dirty" && <span>unsaved</span>}
      {saveState === "saving" && <span>saving…</span>}
      {saveState === "saved" && <span>saved {lastSavedAt}</span>}
      <span className="font-mono">{liveWords.toLocaleString("en-US")} words</span>
      <span className="font-mono">
        today {todayWords >= 0 ? "+" : ""}
        {todayWords.toLocaleString("en-US")}
      </span>
    </footer>
  );
}
