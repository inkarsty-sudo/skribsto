import { useEffect, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import {
  CalendarDays,
  FileDiff,
  FileText,
  History,
  MessagesSquare,
  Waves, SpellCheck2 } from "lucide-react";
import { useProject } from "../../stores/projectStore";
import { useCodex } from "../../stores/codexStore";
import { useUI, type InspectorTab } from "../../stores/uiStore";
import { useI18n } from "../../lib/i18n";
import { usePace } from "../../stores/paceStore";
import { rollingWpm, sparklinePath } from "../../lib/pace";
import { ProsePanel } from "./ProsePanel";
import { HistoryPanel } from "./HistoryPanel";
import { ChatPanel } from "../ai/ChatPanel";
import type { DocStatus } from "../../types";
import { SpellTab } from "./SpellTab";
import { TrackTab } from "./TrackTab";

const STATUSES: { value: DocStatus; labelKey: string }[] = [
  { value: "idea", labelKey: "status.idea" },
  { value: "outline", labelKey: "status.outline" },
  { value: "draft", labelKey: "status.draft" },
  { value: "revised", labelKey: "status.revised" },
  { value: "final", labelKey: "status.final" },
];

const TAB_DEFS = [
  { value: "page", icon: FileText, labelKey: "inspector.page" },
  { value: "spelling", icon: SpellCheck2, labelKey: "inspector.spelling" },
  { value: "changes", icon: FileDiff, labelKey: "inspector.changes" },
  { value: "session", icon: CalendarDays, labelKey: "inspector.session" },
  { value: "prose", icon: Waves, labelKey: "inspector.prose" },
  { value: "history", icon: History, labelKey: "inspector.history" },
  { value: "chat", icon: MessagesSquare, labelKey: "inspector.chat" },
] as const;

const TABS =
  "flex flex-1 items-center justify-center px-1 py-2 text-faint transition-colors data-[state=active]:border-b data-[state=active]:border-accent data-[state=active]:text-ink";
const PANEL = "p-4";

function isoDate(date: Date): string {
  // en-CA renders YYYY-MM-DD in local time.
  return date.toLocaleDateString("en-CA");
}

/** Right pane: the paper trail (Page) and the writing record (Session). */
export function InspectorPane() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const patchMeta = useProject((s) => s.patchMeta);
  const stats = useProject((s) => s.stats);
  const goal = useProject((s) => s.goal);
  const setGoal = useProject((s) => s.setGoal);
  const deadline = useProject((s) => s.deadline);
  const setDeadline = useProject((s) => s.setDeadline);
  const inspectorTab = useUI((s) => s.inspectorTab);
  const setInspectorTab = useUI((s) => s.setInspectorTab);

  const node = useMemo(
    () => current.nodes.find((n) => n.id === selectedId) ?? null,
    [current.nodes, selectedId],
  );

  // Characters from the Story Bible feed the POV selector.
  const codexEntries = useCodex((s) => s.entries);
  const characters = useMemo(
    () => (codexEntries ?? []).filter((entry) => entry.entryType === "character"),
    [codexEntries],
  );

  const [synopsisDraft, setSynopsisDraft] = useState("");
  const [targetDraft, setTargetDraft] = useState("");
  useEffect(() => {
    setSynopsisDraft(node?.synopsis ?? "");
    setTargetDraft(node?.targetWords?.toString() ?? "");
  }, [node?.id, node?.synopsis, node?.targetWords]);

  const today = isoDate(new Date());
  const todayStat = stats?.find((row) => row.date === today) ?? null;
  const todayWords = todayStat?.netWords ?? 0;

  const weeks = useMemo(() => buildHeatmap(stats ?? [], today), [stats, today]);
  const paceSamples = usePace((s) => s.samples);

  return (
    <aside className="flex min-w-0 flex-col border-l border-edge">
      <Tabs.Root
        value={inspectorTab}
        onValueChange={(value) => setInspectorTab(value as InspectorTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        {/* shrink-0 kept the strip from wrapping; overflow-x lets a narrow
              pane scroll to the hidden tabs instead of clipping them (#61). */}
          <Tabs.List className="flex shrink-0 overflow-x-auto border-b border-edge">
          {TAB_DEFS.map((tab) => {
            const Icon = tab.icon;
            return (
              <Tabs.Trigger
                key={tab.value}
                className={TABS + " shrink-0"}
                value={tab.value}
                title={t(tab.labelKey)}
                aria-label={t(tab.labelKey)}
              >
                <Icon className="h-4 w-4" aria-hidden />
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>

        <Tabs.Content
          value="spelling"
          className={PANEL + " min-h-0 flex-1 overflow-y-auto"}
        >
          <SpellTab />
        </Tabs.Content>

        <Tabs.Content
          value="changes"
          className={PANEL + " min-h-0 flex-1 overflow-y-auto"}
        >
          <TrackTab />
        </Tabs.Content>

        <Tabs.Content value="page" className={PANEL + " min-h-0 flex-1 overflow-y-auto"}>
          {node ? (
            <div className="space-y-5">
              <label className="block">
                <span className="label-caps">{t("inspector.status")}</span>
                <select
                  value={node.status}
                  onChange={(e) => void patchMeta(node.id, { status: e.target.value })}
                  className="mt-1 w-full input-underline py-1 text-sm text-ink"
                >
                  {STATUSES.map((status) => (
                    <option key={status.value} value={status.value}>
                      {t(status.labelKey)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="label-caps">{t("inspector.synopsis")}</span>
                <textarea
                  rows={4}
                  value={synopsisDraft}
                  placeholder={t("inspector.synopsisPlaceholder")}
                  onChange={(e) => setSynopsisDraft(e.target.value)}
                  onBlur={() => {
                    if (synopsisDraft !== node.synopsis) {
                      void patchMeta(node.id, { synopsis: synopsisDraft });
                    }
                  }}
                  className="mt-1 w-full resize-none input-underline py-1 text-sm text-muted placeholder:text-faint"
                />
              </label>

              <label className="block">
                <span className="label-caps">{t("inspector.pov")}</span>
                <select
                  value={node.povCharacterId ?? ""}
                  onChange={(e) =>
                    void patchMeta(node.id, {
                      pov: e.target.value === "" ? "" : e.target.value,
                    })
                  }
                  className="mt-1 w-full input-underline py-1 text-sm text-ink"
                >
                  <option value="">{t("inspector.noPov")}</option>
                  {characters.map((character) => (
                    <option key={character.id} value={character.id}>
                      {character.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="label-caps">{t("inspector.targetWords")}</span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={targetDraft}
                  placeholder={t("inspector.targetPlaceholder")}
                  onChange={(e) => setTargetDraft(e.target.value)}
                  onBlur={() => {
                    const parsed = targetDraft.trim() === "" ? null : Number(targetDraft);
                    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) return;
                    if (parsed !== (node.targetWords ?? null)) {
                      void patchMeta(node.id, { targetWords: parsed });
                    }
                  }}
                  className="mt-1 w-full input-underline py-1 text-sm text-muted"
                />
              </label>

              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-faint">{t("inspector.words")}</dt>
                  <dd className="font-mono text-muted">
                    {node.wordCount.toLocaleString("en-US")}
                    {node.targetWords
                      ? ` / ${node.targetWords.toLocaleString("en-US")}`
                      : ""}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-faint">{t("inspector.type")}</dt>
                  <dd className="text-muted">{t(`binder.type.${node.docType}`)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-faint">{t("inspector.updated")}</dt>
                  <dd className="font-mono text-muted">
                    {node.updatedAt.slice(0, 16).replace("T", " ")}
                  </dd>
                </div>
              </dl>

              <p className="font-mono text-[10px] leading-4 text-faint">
                {node.filePath}
              </p>
            </div>
          ) : (
            <p className="font-serif text-sm italic text-faint">
              {t("inspector.nothingSelected")}
            </p>
          )}
        </Tabs.Content>

        <Tabs.Content value="session" className={PANEL + " min-h-0 flex-1 overflow-y-auto"}>
          <div className="space-y-6">
            <div>
              <p className="label-caps">{t("inspector.today")}</p>
              <p className="mt-1 font-serif text-4xl tracking-tight">
                {todayWords.toLocaleString("en-US")}
                {goal ? (
                  <span className="ml-2 text-base text-faint">
                    / {goal.toLocaleString("en-US")}
                  </span>
                ) : null}
              </p>
              {goal ? (
                <div className="mt-2 h-0.5 w-full bg-layer-2">
                  <div
                    className="h-0.5 bg-accent transition-[width]"
                    style={{
                      width: `${Math.min(100, (todayWords / goal) * 100)}%`,
                    }}
                  />
                </div>
              ) : null}
              <label className="mt-3 flex items-baseline gap-2 text-xs text-faint">
                {t("inspector.dailyGoal")}
                <input
                  type="number"
                  min={0}
                  step={50}
                  defaultValue={goal ?? ""}
                  placeholder="—"
                  onBlur={(e) => {
                    const parsed = e.target.value.trim() === "" ? null : Number(e.target.value);
                    if (parsed !== null && (!Number.isFinite(parsed) || parsed <= 0)) return;
                    if (parsed !== goal) void setGoal(parsed);
                  }}
                  className="w-20 input-underline py-0.5 text-right text-sm text-muted"
                />
              </label>
              <label className="mt-2 flex items-baseline gap-2 text-xs text-faint">
                {t("inspector.deadline")}
                <input
                  type="date"
                  value={deadline ?? ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    if ((value || null) !== deadline) {
                      void setDeadline(value === "" ? null : value);
                    }
                  }}
                  className="input-underline py-0.5 text-sm text-muted"
                />
              </label>
            </div>

            <div>
              <p className="label-caps">{t("pace.title")}</p>
              {paceSamples.length < 2 ? (
                <p className="mt-1 text-xs text-faint">{t("pace.empty")}</p>
              ) : (
                <>
                  <p className="mt-1 font-serif text-2xl tracking-tight">
                    {Math.round(rollingWpm(paceSamples, Date.now()))}
                    <span className="ml-1.5 text-base text-faint">
                      {t("pace.wpm")}
                    </span>
                  </p>
                  <svg
                    viewBox="0 0 300 64"
                    preserveAspectRatio="none"
                    className="mt-2 h-16 w-full"
                    aria-hidden="true"
                  >
                    <path
                      d={sparklinePath(paceSamples, 300, 64)}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="1.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                </>
              )}
            </div>

            <div>
              <p className="label-caps">{t("inspector.ninetyDays")}</p>
              <div className="mt-2 flex gap-[3px] overflow-x-auto pb-1">
                {weeks.map((week, wi) => (
                  <div key={wi} className="flex flex-col gap-[3px]">
                    {week.map((cell, ci) =>
                      cell === null ? (
                        <span key={ci} className="h-2.5 w-2.5" />
                      ) : (
                        <span
                          key={ci}
                          title={`${cell.date} · ${cell.words.toLocaleString("en-US")} ${t("status.words")}`}
                          className="h-2.5 w-2.5 rounded-[2px]"
                          style={{ backgroundColor: heatColor(cell.words) }}
                        />
                      ),
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-1 text-[10px] text-faint">
                {t("inspector.heatHint")}
              </p>
            </div>
          </div>
        </Tabs.Content>

        <Tabs.Content value="prose" className={PANEL + " min-h-0 flex-1 overflow-y-auto"}>
          <ProsePanel />
        </Tabs.Content>

        <Tabs.Content value="history" className={PANEL + " min-h-0 flex-1 overflow-y-auto"}>
          <HistoryPanel />
        </Tabs.Content>

        <Tabs.Content value="chat" className="min-h-0 flex-1">
          <ChatPanel />
        </Tabs.Content>
      </Tabs.Root>
    </aside>
  );
}

function heatColor(words: number): string {
  if (words <= 0) return "var(--layer-2)";
  const percent = words < 200 ? 25 : words < 500 ? 55 : 90;
  return `color-mix(in srgb, var(--accent) ${percent}%, transparent)`;
}

interface HeatCell {
  date: string;
  words: number;
}

/** GitHub-style 13×7 grid, Monday-first, oldest on the left. */
function buildHeatmap(
  stats: { date: string; netWords: number }[],
  today: string,
): (HeatCell | null)[][] {
  const byDate = new Map(stats.map((row) => [row.date, row.netWords]));
  const cells: (HeatCell | null)[] = [];
  const start = new Date(`${today}T00:00:00`);
  start.setDate(start.getDate() - 89);
  for (let i = 0; i < 90; i += 1) {
    const date = isoDate(start);
    cells.push({ date, words: byDate.get(date) ?? 0 });
    start.setDate(start.getDate() + 1);
  }
  // Pad the front so the first column begins on a Monday.
  const first = new Date(`${cells[0]?.date ?? today}T00:00:00`);
  const mondayOffset = (first.getDay() + 6) % 7;
  const padded: (HeatCell | null)[] = [
    ...Array<null>(mondayOffset).fill(null),
    ...cells,
  ];
  const weeks: (HeatCell | null)[][] = [];
  for (let i = 0; i < padded.length; i += 7) {
    weeks.push(padded.slice(i, i + 7));
  }
  return weeks;
}