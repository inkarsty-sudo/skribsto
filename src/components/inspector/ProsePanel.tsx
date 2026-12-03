/**
 * The Prose tab: Tier 1 findings for the open page. Everything here is
 * computed locally in a Web Worker — no text ever leaves the machine.
 */
import { useEffect, useMemo, useState } from "react";
import type { Finding, ProseRule, Severity } from "../../lib/prose/analyze";
import { jumpToSpan, replacePlainSpan } from "../editor/proseDecoration";
import { useDetectorStore } from "../../stores/detectorStore";
import {
  useAuditStore,
  type AuditHit,
  type AuditSpan,
} from "../../stores/auditStore";
import { useUI } from "../../stores/uiStore";
import { useProject } from "../../stores/projectStore";
import { snapshotBeforeAiEdit } from "../../stores/snapshotStore";

const RULES: { rule: ProseRule; label: string }[] = [
  { rule: "slop", label: "AI-isms" },
  { rule: "custom", label: "Your list" },
  { rule: "glue", label: "Essay glue" },
  { rule: "adverb", label: "Adverbs & intensifiers" },
  { rule: "filter", label: "Filter words" },
  { rule: "passive", label: "Passive voice" },
  { rule: "echo-word", label: "Repeats" },
  { rule: "echo-starter", label: "Same opening" },
];

const ROWS_PER_GROUP = 30;
const SEVERITY_COLOR: Record<Severity, string> = {
  high: "var(--danger)",
  medium: "var(--warning)",
  low: "var(--ink-faint)",
};

export function ProsePanel() {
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
        <p className="label-caps">Reading the page</p>
        <div className="flex items-center gap-2">
          {running ? (
            <span className="font-serif text-[11px] italic text-faint">
              reading…
            </span>
          ) : (
            <button
              type="button"
              className="btn-text !px-1 !py-0 text-[11px]"
              title="Run the analysis again"
              onClick={rerun}
            >
              re-read
            </button>
          )}
        </div>
      </div>

      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : null}

      <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-muted">
        Underline in the manuscript
        <input
          type="checkbox"
          checked={decorationsOn}
          onChange={toggleDecorations}
          className="accent-[var(--accent)]"
        />
      </label>

      {!stats ? (
        <p className="font-serif text-sm italic leading-6 text-faint">
          {running
            ? "Reading the page…"
            : "Open a scene and the detector reads along — locally, and never over the network."}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            <Stat label="Words" value={stats.words.toLocaleString("en-US")} />
            <Stat label="Sentences" value={stats.sentences.toLocaleString("en-US")} />
            <Stat
              label="Avg sentence"
              value={`${Math.round(stats.avgSentenceLength)} words`}
            />
            <Stat
              label="Reading level"
              value={stats.fleschKincaidGrade.toFixed(1)}
              title="Flesch–Kincaid grade, estimated"
            />
            <Stat
              label="Rhythm"
              value={stats.uniformRhythm ? "flat" : `${Math.round(stats.burstiness * 100)}%`}
              title="Variation across sentence lengths"
            />
            <Stat label="Marks" value={totalMarks.toLocaleString("en-US")} />
          </dl>

          {stats.uniformRhythm ? (
            <p className="border-l-2 border-[var(--diag-echo)] pl-3 font-serif text-xs italic leading-5 text-muted">
              The sentences run at a metronome. A short one, then a long one,
              then a short one — the ear forgives almost anything but a drum.
            </p>
          ) : null}

          <RhythmStrip
            sentences={stats.sentenceSpans}
            average={stats.avgSentenceLength}
            onJump={jump}
          />

          {RULES.map(({ rule, label }) => {
            const ruleFindings = groups.get(rule) ?? [];
            if (ruleFindings.length === 0) return null;
            const count = stats.counts[rule];
            return (
              <section key={rule}>
                <p className="label-caps flex items-baseline justify-between">
                  {label}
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
                    …and {(count - ROWS_PER_GROUP).toLocaleString("en-US")} more in the
                    margin
                  </p>
                ) : null}
              </section>
            );
          })}

          {groups.size === 0 ? (
            <p className="font-serif text-sm italic text-faint">
              Nothing to report. The page reads clean.
            </p>
          ) : null}
        </>
      )}

      <section className="border-t border-edge pt-4">
        <p className="label-caps flex items-baseline justify-between">
          The auditor
          <span className="font-mono text-[10px] normal-case text-faint">
            tier 2 · over the network
          </span>
        </p>
        {auditRunning ? (
          <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
            The auditor is reading the page…
          </p>
        ) : auditError ? (
          <p className="mt-1.5 text-xs text-danger">{auditError}</p>
        ) : auditHits.length === 0 ? (
          <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
            No audit yet. Run one from the manuscript toolbar — the page is
            sent to your AI provider, never anywhere else.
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
        <p className="label-caps">Your tired words</p>
        <textarea
          rows={3}
          value={slopDraft}
          placeholder={"one word or phrase per line\n(e.g. nestled, a testament to)"}
          onChange={(e) => setSlopDraft(e.target.value)}
          className="mt-1.5 w-full resize-none border-b border-edge bg-transparent py-1 text-xs text-muted placeholder:text-faint focus:border-accent focus:outline-none"
        />
        <div className="mt-1.5 flex items-center justify-between">
          <p className="font-mono text-[10px] text-faint">
            .codex/custom_slop_words.json
          </p>
          <button
            type="button"
            className="btn-text !px-1 !py-0 text-[11px]"
            disabled={slopDraft === customWords.join("\n")}
            onClick={() =>
              void saveCustomWords(
                slopDraft
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean),
              )
            }
          >
            Save list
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
      <p className="label-caps">Sentence rhythm</p>
      <div className="mt-1.5 flex h-14 items-end gap-px overflow-hidden">
        {bars.map((bar, index) => (
          <button
            key={index}
            type="button"
            title={`${bar.words} words`}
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
      <p className="mt-1 text-[10px] text-faint">
        one bar per sentence · gold runs long · click to jump
      </p>
    </section>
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
        .toast("error", "The page changed since the audit — run it again.");
      return;
    }
    useUI.getState().toast("success", "Rewrite applied.");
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
          title="Jump to this passage"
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
              title="Replace the passage with this rewrite"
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

function FindingRow({
  finding,
  onJump,
}: {
  finding: Finding;
  onJump: (start: number, end: number) => void;
}) {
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
        title="Jump to this spot"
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