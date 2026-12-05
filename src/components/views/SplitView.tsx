import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../../stores/projectStore";
import { SceneSection } from "../editor/SceneSection";
import { useI18n } from "../../lib/i18n";

function Pane({
  scenes,
  value,
  onChange,
  scrollRef,
}: {
  scenes: { id: string; title: string }[];
  value: string;
  onChange: (id: string) => void;
  scrollRef: React.RefObject<HTMLDivElement>;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t("split.chooseScene")}
        className="shrink-0 input-underline px-4 py-2 font-serif text-sm text-muted"
      >
        {scenes.length === 0 && <option value="">{t("split.noScenes")}</option>}
        {scenes.map((scene) => (
          <option key={scene.id} value={scene.id}>
            {scene.title}
          </option>
        ))}
      </select>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        {value ? (
          <SceneSection id={value} showHeader={false} scrollRef={scrollRef} />
        ) : (
          <p className="font-serif text-sm italic text-faint">{t("split.empty")}</p>
        )}
      </div>
    </div>
  );
}

/** Two scenes side by side, each a live autosaving editor. */
export function SplitView() {
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);

  const scenes = useMemo(
    () =>
      current.nodes
        .filter((n) => !n.deletedAt && n.docType === "scene")
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((n) => ({ id: n.id, title: n.title })),
    [current.nodes],
  );

  const [leftId, setLeftId] = useState("");
  const [rightId, setRightId] = useState("");
  const leftScroll = useRef<HTMLDivElement>(null);
  const rightScroll = useRef<HTMLDivElement>(null);

  // Keep the pair valid as scenes come and go.
  useEffect(() => {
    const ids = scenes.map((s) => s.id);
    if (!ids.includes(leftId)) setLeftId(ids.includes(selectedId ?? "") ? (selectedId as string) : (ids[0] ?? ""));
    if (!ids.includes(rightId)) {
      const leftIndex = ids.indexOf(leftId);
      setRightId(ids[leftIndex + 1] ?? ids[0] ?? "");
    }
  }, [scenes, leftId, rightId, selectedId]);

  return (
    <section className="flex min-w-0 flex-1 bg-[var(--editor-bg)]">
      <Pane
        scenes={scenes}
        value={leftId}
        onChange={setLeftId}
        scrollRef={leftScroll}
      />
      <div className="w-px shrink-0 bg-edge" />
      <Pane
        scenes={scenes}
        value={rightId}
        onChange={setRightId}
        scrollRef={rightScroll}
      />
    </section>
  );
}
