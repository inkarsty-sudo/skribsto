/**
 * The Prose tab: Tier 1 findings for the open page. Everything here is
 * computed locally in a Web Worker — no text ever leaves the machine.
 */
import { useEffect, useMemo, useState } from "react";
import type {
  Finding,
  ProseRule,
  ProseStats,
  Severity,
} from "../../lib/prose/analyze";
import { jumpToSpan, replacePlainSpan } from "../editor/proseDecoration";
import { useDetectorStore } from "../../stores/detectorStore";
import {
  useAuditStore,
  type AuditHit,
  type AuditSpan,
} from "../../stores/auditStore";
import {
  useContinuityStore,
  type ContinuityHit,
} from "../../stores/continuityStore";
import { useBoardStore } from "../../stores/boardStore";
import type { BoardHit } from "../../types";
import { RefreshCw, Check, Square, Users, X } from "lucide-react";
import { useUI } from "../../stores/uiStore";
import { useProject } from "../../stores/projectStore";
import { useI18n } from "../../lib/i18n";
import { snapshotBeforeAiEdit } from "../../stores/snapshotStore";

const RULES: { rule: ProseRule; labelKey: string }[] = [
  { rule: "slop", labelKey: "prose.rule.slop" },
  { rule: "custom", labelKey: "prose.rule.custom" },
  { rule: "glue", labelKey: "prose.rule.glue" },
  { rule: "adverb", labelKey: "prose.rule.adverb" },
  { rule: "filter", labelKey: "prose.rule.filter" },
  { rule: "passive", labelKey: "prose.rule.passive" },
  { rule: "echo-word", labelKey: "prose.rule.echo-word" },
  { rule: "echo-starter", labelKey: "prose.rule.echo-starter" },
];

const ROWS_PER_GROUP = 30;
const SEVERITY_COLOR: Record<Severity, string> = {
  high: "var(--danger)",
  medium: "var(--warning)",
  low: "var(--ink-faint)",
};

export function ProsePanel() {
  const { t } = useI18n();
  const stats = useDetectorStore((s) => s.stats);
  const findings = useDetectorStore((s) => s.findings);
  const running = useDetectorStore((s) => s.running);
  const error = useDetectorStore((s) => s.error);
  const docId = useDetectorStore((s) => s.docId);
  const decorationsOn = useDetectorStore((s) => s.decorationsOn);
  const toggleDecorations = useDetectorStore((s) => s.toggleDecorations);
  const customWords = useDetectorStore((s) => s.customWords);
  const customWordsLoaded = useDetectorStore((s) => s.customWordsLoaded);
  const loadCustomWords = useDetectorStore((s) => s.loadCustomWords);
  const saveCustomWords = useDetectorStore((s) => s.saveCustomWords);
  const rerun = useDetectorStore((s) => s.rerun);

  const auditHits = useAuditStore((s) => s.hits);
  const auditRunning = useAuditStore((s) => s.running);
  const auditError = useAuditStore((s) => s.error);
  const auditDocId = useAuditStore((s) => s.docId);

  const continuityHits = useContinuityStore((s) => s.hits);
  const continuityRunning = useContinuityStore((s) => s.running);
  const continuityError = useContinuityStore((s) => s.error);
  const continuityDocId = useContinuityStore((s) => s.docId);

  const boardMembers = useBoardStore((s) => s.members);
  const boardSelected = useBoardStore((s) => s.selected);
  const boardRunning = useBoardStore((s) => s.running);
  const boardError = useBoardStore((s) => s.error);
  const boardHits = useBoardStore((s) => s.hits);
  const boardDocId = useBoardStore((s) => s.docId);
  const loadBoardMembers = useBoardStore((s) => s.loadMembers);
  const loadBoardSelection = useBoardStore((s) => s.loadSelection);
  const toggleBoardSeat = useBoardStore((s) => s.toggleSeat);
  const stopBoard = useBoardStore((s) => s.stop);

  const projectRoot = useProject((s) => s.current?.root ?? null);
  // The detector's copy of the live page — what the panel convenes with.
  const detectorText = useDetectorStore((s) => s.lastText);
  useEffect(() => {
    void loadBoardMembers();
    if (projectRoot) void loadBoardSelection(projectRoot);
  }, [loadBoardMembers, loadBoardSelection, projectRoot]);

  useEffect(() => {
    void loadCustomWords();
  }, [loadCustomWords]);

  const [slopDraft, setSlopDraft] = useState("");
  useEffect(() => {
    setSlopDraft(customWords.join("\n"));
  }, [customWords, customWordsLoaded]);

  const groups = useMemo(() => groupByRule(findings), [findings]);
  const totalMarks = useMemo(
    () => findings.reduce((total, finding) => total + finding.spans.length, 0),
    [findings],
  );

  const jump = (start: number, end: number) => {
    jumpToSpan(docId, start, end);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="label-caps">{t("prose.panelTitle")}</p>
        <div className="flex items-center gap-2">
          {running ? (
            <span className="font-serif text-[11px] italic text-faint">
              {t("prose.readingNow")}
            </span>
          ) : (
            <button
              type="button"
              className="btn-icon !h-6 !w-6"
              title={t("prose.rerunTip")}
              aria-label={t("prose.rerunTip")}
              onClick={rerun}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : null}

      <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-muted">
        {t("prose.underline")}
        <input
          type="checkbox"
          checked={decorationsOn}
          onChange={toggleDecorations}
          className="accent-[var(--accent)]"
        />
      </label>

      {!stats ? (
        <p className="font-serif text-sm italic leading-6 text-faint">
          {running ? t("prose.readingPage") : t("prose.localHint")}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            <Stat label={t("prose.stat.words")} value={stats.words.toLocaleString("en-US")} />
            <Stat label={t("prose.stat.sentences")} value={stats.sentences.toLocaleString("en-US")} />
            <Stat
              label={t("prose.stat.avgSentence")}
              value={`${Math.round(stats.avgSentenceLength)} ${t("prose.wordsUnit")}`}
            />
            <Stat
              label={t("prose.stat.readingLevel")}
              value={stats.fleschKincaidGrade.toFixed(1)}
              title={t("prose.fkTitle")}
            />
            <Stat
              label={t("prose.stat.rhythm")}
              value={stats.uniformRhythm ? t("prose.rhythmFlat") : `${Math.round(stats.burstiness * 100)}%`}
              title={t("prose.rhythmTitle")}
            />
            <Stat label={t("prose.stat.marks")} value={totalMarks.toLocaleString("en-US")} />
          </dl>

          {stats.uniformRhythm ? (
            <p className="border-l-2 border-[var(--diag-echo)] pl-3 font-serif text-xs italic leading-5 text-muted">
              {t("prose.metronome")}
            </p>
          ) : null}

          <RhythmStrip
            sentences={stats.sentenceSpans}
            average={stats.avgSentenceLength}
            onJump={jump}
          />

          <StoryHealth stats={stats} />

          {RULES.map(({ rule, labelKey }) => {
            const ruleFindings = groups.get(rule) ?? [];
            if (ruleFindings.length === 0) return null;
            const count = stats.counts[rule];
            return (
              <section key={rule}>
                <p className="label-caps flex items-baseline justify-between">
                  {t(labelKey)}
                  <span className="font-mono text-[10px] normal-case text-faint">
                    {count}
                  </span>
                </p>
                <ul className="mt-1.5 space-y-1">
                  {ruleFindings.slice(0, ROWS_PER_GROUP).map((finding, index) => (
                    <FindingRow
                      key={`${rule}-${index}`}
                      finding={finding}
                      onJump={jump}
                    />
                  ))}
                </ul>
                {count > ROWS_PER_GROUP ? (
                  <p className="mt-1 text-[10px] text-faint">
                    {t("prose.moreInMargin").replace(
                      "{n}",
                      (count - ROWS_PER_GROUP).toLocaleString("en-US"),
                    )}
                  </p>
                ) : null}
              </section>
            );
          })}

          {groups.size === 0 ? (
            <p className="font-serif text-sm italic text-faint">
              {t("prose.clean")}
            </p>
          ) : null}
        </>
      )}

      <section className="border-t border-edge pt-4">
        <p className="label-caps flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate">{t("prose.auditor")}</span>
          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] normal-case text-faint">
            {t("prose.tier2")}
          </span>
        </p>
        {auditRunning ? (
          <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
            {t("prose.auditorReading")}
          </p>
        ) : auditError ? (
          <p className="mt-1.5 text-xs text-danger">{auditError}</p>
        ) : auditHits.length === 0 ? (
          <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
            {t("prose.auditEmpty")}
          </p>
        ) : (
          <ul className="mt-1.5 space-y-2.5">
            {auditHits.map((hit, index) => (
              <AuditHitRow
                key={`${index}-${hit.finding.quote.slice(0, 24)}`}
                hit={hit}
                docId={auditDocId}
                onJump={jump}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="border-t border-edge pt-4">
        <p className="label-caps flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate">{t("board.title")}</span>
          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] normal-case text-faint">
            {t("prose.tier2")}
          </span>
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {boardMembers.map((member) => {
            const on = boardSelected.includes(member.id);
            return (
              <button
                key={member.id}
                type="button"
                aria-pressed={on}
                disabled={boardRunning}
                title={t(`board.focus.${member.id}`)}
                className={
                  "rounded-full border px-2 py-0.5 text-[10px] transition-colors disabled:opacity-60 " +
                  (on
                    ? "border-accent text-accent"
                    : "border-edge text-faint hover:border-muted hover:text-muted")
                }
                onClick={() => {
                  if (projectRoot) toggleBoardSeat(projectRoot, member.id);
                }}
              >
                {t(`board.role.${member.id}`)}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-2">
          {boardRunning ? (
            <>
              <span className="flex items-center gap-1.5 font-serif text-[11px] italic text-faint">
                <Users size={12} strokeWidth={1.75} className="animate-pulse" aria-hidden />
                {t("board.running")}
              </span>
              <button
                type="button"
                className="btn-icon !h-6 !w-6 text-faint hover:!text-danger"
                title={t("board.stopTip")}
                aria-label={t("board.stopTip")}
                onClick={stopBoard}
              >
                <Square size={11} strokeWidth={2} aria-hidden />
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={
                !projectRoot ||
                boardSelected.length === 0 ||
                detectorText === null ||
                docId === null
              }
              title={boardSelected.length === 0 ? t("board.pickSeat") : undefined}
              className="rounded border border-edge px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-50"
              onClick={() => {
                // The editor's button convenes with the exact live text; the
                // panel uses the detector's copy of the same page.
                if (!projectRoot || detectorText === null || docId === null) return;
                void useBoardStore
                  .getState()
                  .run(projectRoot, docId, detectorText);
              }}
            >
              {t("board.convene")}
            </button>
          )}
        </div>
        {boardRunning ? null : boardError ? (
          <p className="mt-2 text-xs text-danger">{boardError}</p>
        ) : boardHits.length === 0 ? (
          <p className="mt-2 font-serif text-sm italic leading-6 text-faint">
            {t("board.empty")}
          </p>
        ) : (
          <ul className="mt-2 space-y-2.5">
            {boardHits.map((hit, index) => (
              <BoardHitRow
                key={`${index}-${hit.finding.finding.quote.slice(0, 24)}`}
                hit={hit}
                docId={boardDocId}
                onJump={jump}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="border-t border-edge pt-4">
        <p className="label-caps flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate">{t("prose.guardian")}</span>
          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] normal-case text-faint">
            {t("prose.tier2")}
          </span>
        </p>
        {continuityRunning ? (
          <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
            {t("prose.guardianReading")}
          </p>
        ) : continuityError ? (
          <p className="mt-1.5 text-xs text-danger">{continuityError}</p>
        ) : continuityHits.length === 0 ? (
          <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
            {t("prose.guardianEmpty")}
          </p>
        ) : (
          <ul className="mt-1.5 space-y-2.5">
            {continuityHits.map((hit, index) => (
              <ContinuityHitRow
                key={`${index}-${hit.finding.quote.slice(0, 24)}`}
                hit={hit}
                docId={continuityDocId}
                onJump={jump}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="border-t border-edge pt-4">
        <p className="label-caps">{t("prose.tiredWords")}</p>
        <textarea
          rows={3}
          value={slopDraft}
          placeholder={t("prose.tiredPlaceholder")}
          onChange={(e) => setSlopDraft(e.target.value)}
          className="mt-1.5 w-full resize-none input-underline py-1 text-xs text-muted placeholder:text-faint"
        />
        <div className="mt-1.5 flex items-center justify-between">
          <p className="font-mono text-[10px] text-faint">
            .codex/custom_slop_words.json
          </p>
          <button
            type="button"
            className="btn-icon !h-6 !w-6"
            disabled={slopDraft === customWords.join("\n")}
            title={t("prose.saveList")}
            aria-label={t("prose.saveList")}
            onClick={() =>
              void saveCustomWords(
                slopDraft
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean),
              )
            }
          >
            <Check className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </section>
    </div>
  );
}

function Stat({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2" title={title}>
      <dt className="text-faint">{label}</dt>
      <dd className="font-mono text-muted">{value}</dd>
    </div>
  );
}

/** Sentence-length bars: height is length, color tells rhythm apart. */
function RhythmStrip({
  sentences,
  average,
  onJump,
}: {
  sentences: { start: number; end: number; words: number }[];
  average: number;
  onJump: (start: number, end: number) => void;
}) {
  const { t } = useI18n();
  const bars = useMemo(() => {
    if (sentences.length <= 200) return sentences;
    const stride = sentences.length / 200;
    const sampled: typeof sentences = [];
    for (let i = 0; i < 200; i += 1) {
      sampled.push(sentences[Math.floor(i * stride)]);
    }
    return sampled;
  }, [sentences]);

  if (bars.length < 3) return null;
  const max = Math.max(...bars.map((bar) => bar.words), 1);

  return (
    <section>
      <p className="label-caps">{t("prose.sentenceRhythm")}</p>
      <div className="mt-1.5 flex h-14 items-end gap-px overflow-hidden">
        {bars.map((bar, index) => (
          <button
            key={index}
            type="button"
            title={`${bar.words} ${t("prose.wordsUnit")}`}
            onClick={() => onJump(bar.start, bar.end)}
            className="w-[3px] shrink-0 transition-opacity hover:opacity-100"
            style={{
              height: `${Math.max(6, (bar.words / max) * 100)}%`,
              backgroundColor:
                bar.words <= average
                  ? "color-mix(in srgb, var(--ink-faint) 45%, transparent)"
                  : "color-mix(in srgb, var(--accent) 70%, transparent)",
              opacity: 0.85,
            }}
          />
        ))}
      </div>
      <p className="mt-1 text-[10px] text-faint">{t("prose.rhythmHint")}</p>
    </section>
  );
}

/**
 * Batch 3 health block: how the page is built, not what to fix. Densities
 * per 1,000 words (comparable across pages), the dialogue share, and the
 * sentence-length mix — all computed locally from the same pass as the
 * findings above.
 */
function StoryHealth({ stats }: { stats: ProseStats }) {
  const { t } = useI18n();
  const per1k = (count: number) =>
    stats.words > 0
      ? Math.round(((count / stats.words) * 1000) * 10) / 10
      : 0;
  const filterPer1k = per1k(stats.counts.filter);
  const adverbPer1k = per1k(stats.counts.adverb);
  const passivePer1k = per1k(stats.counts.passive);
  const dialoguePct = Math.round(stats.dialogueRatio * 100);
  const { short, mid, long } = stats.lengthBuckets;
  const distTotal = Math.max(1, short + mid + long);
  const seg = (n: number) => `${(n / distTotal) * 100}%`;

  return (
    <section>
      <p className="label-caps">{t("prose.health")}</p>
      <div className="mt-1.5 space-y-1.5">
        <HealthMeter
          label={t("prose.filterDensity")}
          value={String(filterPer1k)}
          suffix={t("prose.perThousand")}
          pct={Math.min(100, (filterPer1k / 30) * 100)}
          title={t("prose.healthDensTitle")}
        />
        <HealthMeter
          label={t("prose.adverbDensity")}
          value={String(adverbPer1k)}
          suffix={t("prose.perThousand")}
          pct={Math.min(100, (adverbPer1k / 30) * 100)}
          title={t("prose.healthDensTitle")}
        />
        <HealthMeter
          label={t("prose.passiveDensity")}
          value={String(passivePer1k)}
          suffix={t("prose.perThousand")}
          pct={Math.min(100, (passivePer1k / 20) * 100)}
          title={t("prose.healthDensTitle")}
        />
        <HealthMeter
          label={t("prose.dialogueRatio")}
          value={String(dialoguePct)}
          suffix="%"
          pct={Math.min(100, (dialoguePct / 60) * 100)}
          title={t("prose.healthDialogTitle")}
        />
      </div>

      <p className="label-caps mt-3">{t("prose.sentMix")}</p>
      <div
        className="mt-1.5 flex h-2.5 w-full overflow-hidden rounded-full border border-edge"
        role="img"
        aria-label={t("prose.sentMixTitle")
          .replace("{short}", String(short))
          .replace("{mid}", String(mid))
          .replace("{long}", String(long))}
      >
        <div
          className="h-full"
          style={{
            width: seg(short),
            backgroundColor: "color-mix(in srgb, var(--ink-faint) 45%, transparent)",
          }}
          title={`${short} ${t("prose.sentShort")}`}
        />
        <div
          className="h-full"
          style={{
            width: seg(mid),
            backgroundColor: "color-mix(in srgb, var(--accent) 40%, transparent)",
          }}
          title={`${mid} ${t("prose.sentMid")}`}
        />
        <div
          className="h-full"
          style={{
            width: seg(long),
            backgroundColor: "color-mix(in srgb, var(--accent) 85%, transparent)",
          }}
          title={`${long} ${t("prose.sentLong")}`}
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-faint">
        <span>{short} {t("prose.sentShort")}</span>
        <span>{mid} {t("prose.sentMid")}</span>
        <span>{long} {t("prose.sentLong")}</span>
        <span className="ml-auto">
          {stats.paragraphs} {t("prose.paragraphs")} · {stats.avgParagraphWords}{" "}
          {t("prose.wordsPerParagraph")}
        </span>
      </div>
    </section>
  );
}

function HealthMeter({
  label,
  value,
  suffix,
  pct,
  title,
}: {
  label: string;
  value: string;
  suffix: string;
  pct: number;
  title: string;
}) {
  return (
    <div className="flex items-center gap-2" title={title}>
      <span className="w-24 shrink-0 truncate text-[11px] text-muted">{label}</span>
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-layer-2">
        <div
          className="h-full rounded-full"
          style={{
            width: `${pct}%`,
            backgroundColor: "color-mix(in srgb, var(--accent) 60%, transparent)",
          }}
        />
      </div>
      <span className="w-16 shrink-0 text-right font-mono text-[10px] text-faint">
        {value}
        <span> {suffix}</span>
      </span>
    </div>
  );
}

/** One Tier 2 finding: the quote, why it hurt, and drop-in rewrites. */
function AuditHitRow({
  hit,
  docId,
  onJump,
}: {
  hit: AuditHit;
  docId: string | null;
  onJump: (start: number, end: number) => void;
}) {
  const { t } = useI18n();
  const { finding } = hit;
  const span = hit.spans[0];

  const apply = (candidate: AuditSpan, suggestion: string) => {
    const root = useProject.getState().current?.root;
    if (root && docId) snapshotBeforeAiEdit(root, docId, "before audit suggestion");
    const ok = replacePlainSpan(
      docId,
      candidate.start,
      candidate.end,
      candidate.text,
      suggestion,
    );
    if (!ok) {
      useUI
        .getState()
        .toast("error", t("prose.staleError"));
      return;
    }
    useUI.getState().toast("success", t("prose.applied"));
    // The applied span (and anything past it) is now stale; drop just that.
    useAuditStore.setState((state) => ({
      hits: state.hits
        .map((entry) =>
          entry.finding === finding
            ? {
                ...entry,
                spans: entry.spans.filter((other) => other !== candidate),
              }
            : entry,
        )
        .filter((entry) => entry.spans.length > 0),
    }));
  };

  return (
    <li className="rounded-panel border border-edge bg-layer px-2.5 py-2">
      <div className="flex items-start gap-1.5">
        <span
          className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor:
              SEVERITY_COLOR[finding.severity as Severity] ??
              SEVERITY_COLOR.low,
          }}
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          title={t("prose.jumpPassage")}
          onClick={() => span && onJump(span.start, span.end)}
        >
          <span className="font-serif text-xs italic leading-5 text-muted">
            “{finding.quote.length > 90 ? `${finding.quote.slice(0, 90)}…` : finding.quote}”
          </span>
          <span className="ml-1.5 font-mono text-[10px] uppercase tracking-wide text-faint">
            {finding.category}
          </span>
        </button>
      </div>
      <p className="mt-1 text-[11px] leading-5 text-muted">{finding.explanation}</p>
      {finding.suggestions.length > 0 ? (
        <div className="mt-1.5 space-y-1">
          {finding.suggestions.map((suggestion, index) => (
            <button
              key={index}
              type="button"
              className="block w-full rounded border border-edge px-2 py-1 text-left font-serif text-[11px] italic leading-5 text-muted transition-colors hover:border-accent hover:text-ink"
              title={t("prose.replaceTip")}
              onClick={() => span && apply(span, suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** One board note: which editor raised it, the quote, and drop-in rewrites. */
function BoardHitRow({
  hit,
  docId,
  onJump,
}: {
  hit: BoardHit;
  docId: string | null;
  onJump: (start: number, end: number) => void;
}) {
  const { t } = useI18n();
  const { editor, finding } = hit.finding;
  const span = hit.spans[0];
  const seatLabel = t(`board.role.${editor}`);

  const apply = (candidate: { start: number; end: number; text: string }, suggestion: string) => {
    const root = useProject.getState().current?.root;
    if (root && docId) snapshotBeforeAiEdit(root, docId, "before board suggestion");
    const ok = replacePlainSpan(
      docId,
      candidate.start,
      candidate.end,
      candidate.text,
      suggestion,
    );
    if (!ok) {
      useUI.getState().toast("error", t("prose.staleError"));
      return;
    }
    useUI.getState().toast("success", t("prose.applied"));
    useBoardStore.getState().dropSpan(hit, candidate.start, candidate.end);
  };

  return (
    <li className="group rounded-panel border border-edge bg-layer px-2.5 py-2">
      <div className="flex items-start gap-1.5">
        <span
          className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor:
              SEVERITY_COLOR[finding.severity as Severity] ?? SEVERITY_COLOR.low,
          }}
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          title={t("prose.jumpPassage")}
          onClick={() => span && onJump(span.start, span.end)}
        >
          <span className="font-serif text-xs italic leading-5 text-muted">
            “{finding.quote.length > 90 ? `${finding.quote.slice(0, 90)}…` : finding.quote}”
          </span>
          <span className="ml-1.5 font-mono text-[10px] uppercase tracking-wide text-accent">
            {seatLabel}
          </span>
          <span className="ml-1.5 font-mono text-[10px] uppercase tracking-wide text-faint">
            {finding.category}
          </span>
        </button>
        <button
          type="button"
          className="btn-icon !h-5 !w-5 shrink-0 text-faint opacity-0 transition-opacity hover:!text-danger group-hover:opacity-100"
          title={t("board.dismiss")}
          aria-label={t("board.dismiss")}
          onClick={() => useBoardStore.getState().dismiss(hit)}
        >
          <X size={12} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <p className="mt-1 text-[11px] leading-5 text-muted">{finding.explanation}</p>
      {finding.suggestions.length > 0 ? (
        <div className="mt-1.5 space-y-1">
          {finding.suggestions.map((suggestion, index) => (
            <button
              key={index}
              type="button"
              className="block w-full rounded border border-edge px-2 py-1 text-left font-serif text-[11px] italic leading-5 text-muted transition-colors hover:border-accent hover:text-ink"
              title={t("prose.replaceTip")}
              onClick={() => span && apply(span, suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
    </li>
  );
}

function ContinuityHitRow({
  hit,
  docId,
  onJump,
}: {
  hit: ContinuityHit;
  docId: string | null;
  onJump: (start: number, end: number) => void;
}) {
  const { t } = useI18n();
  const { finding, span } = hit;

  return (
    <li className="rounded-panel border border-edge bg-layer px-2.5 py-2">
      <div className="flex items-start gap-1.5">
        <span
          className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor:
              SEVERITY_COLOR[finding.severity as Severity] ??
              SEVERITY_COLOR.low,
          }}
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          title={span ? t("prose.jumpPassage") : undefined}
          disabled={!span || !docId}
          onClick={() => span && onJump(span.start, span.end)}
        >
          <span className="font-serif text-xs italic leading-5 text-muted">
            “{finding.quote.length > 90 ? `${finding.quote.slice(0, 90)}…` : finding.quote}”
          </span>
          <span className="ml-1.5 font-mono text-[10px] uppercase tracking-wide text-faint">
            {t(`continuity.kind.${finding.kind}`)}
          </span>
        </button>
      </div>
      {finding.codexRef ? (
        <p className="mt-1 truncate text-[10px] text-faint">
          {t("continuity.refersTo")}{" "}
          <span className="text-muted">{finding.codexRef}</span>
        </p>
      ) : null}
      <p className="mt-1 text-[11px] leading-5 text-muted">{finding.explanation}</p>
      {finding.fix ? (
        <p className="mt-1 text-[11px] leading-5 text-muted">
          <span className="font-mono text-[10px] uppercase tracking-wide text-faint">
            {t("continuity.fix")}
          </span>{" "}
          {finding.fix}
        </p>
      ) : null}
    </li>
  );
}

function FindingRow({
  finding,
  onJump,
}: {
  finding: Finding;
  onJump: (start: number, end: number) => void;
}) {
  const { t } = useI18n();
  const span = finding.spans[0];
  if (!span) {
    // Document-level findings (rhythm) render as a plain note.
    return (
      <li className="text-xs leading-5 text-muted">{finding.message}</li>
    );
  }
  const [lead, hint] = splitMessage(finding.message);
  return (
    <li>
      <button
        type="button"
        className="group flex w-full items-baseline gap-1.5 text-left"
        onClick={() => onJump(span.start, span.end)}
        title={t("prose.jumpSpot")}
      >
        <span
          className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: SEVERITY_COLOR[finding.severity] }}
        />
        <span className="min-w-0">
          <span className="font-serif text-xs italic text-muted group-hover:text-ink">
            {lead}
          </span>
          {hint ? (
            <span className="ml-1 text-[10px] text-faint group-hover:text-muted">
              {hint}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Splits `“x” — hint` into its two halves; tolerates messages without one. */
function splitMessage(message: string): [string, string | null] {
  const cut = message.indexOf(" — ");
  if (cut === -1) return [message, null];
  return [message.slice(0, cut), message.slice(cut + 3)];
}

function groupByRule(findings: Finding[]): Map<ProseRule, Finding[]> {
  const groups = new Map<ProseRule, Finding[]>();
  for (const finding of findings) {
    const list = groups.get(finding.rule);
    if (list) list.push(finding);
    else groups.set(finding.rule, [finding]);
  }
  return groups;
}