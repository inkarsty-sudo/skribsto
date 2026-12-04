/**
 * The What-if simulator (Batch 11).
 *
 * The author poses a hypothetical change; the simulator maps the ripples
 * across the Story Bible, the knowledge matrix and the book outline. The
 * result is a proposal, never an edit: nothing here writes to the project —
 * acting on an idea is the author's job, in the editor.
 */
import { GitBranch, Lightbulb, Play, RefreshCw, Square } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useWhatIfStore } from "../../stores/whatifStore";

const SEVERITY_COLOR: Record<string, string> = {
  major: "var(--danger)",
  moderate: "var(--warning)",
  minor: "var(--ink-muted)",
};

const SEVERITY_RANK: Record<string, number> = {
  major: 0,
  moderate: 1,
  minor: 2,
};

const KIND_KEY: Record<string, string> = {
  character: "whatif.kind.character",
  faction: "whatif.kind.faction",
  plot: "whatif.kind.plot",
  timeline: "whatif.kind.timeline",
  knowledge: "whatif.kind.knowledge",
  rule: "whatif.kind.rule",
};

/** Example hypotheses: the chip shows a short label, the click fills the full sentence. */
const EXAMPLES: { fullKey: string; shortKey: string }[] = [
  { fullKey: "whatif.example1", shortKey: "whatif.example1Short" },
  { fullKey: "whatif.example2", shortKey: "whatif.example2Short" },
  { fullKey: "whatif.example3", shortKey: "whatif.example3Short" },
];

const TEXTAREA =
  "w-full resize-y rounded-md border border-edge bg-transparent p-2 text-sm leading-6 text-ink placeholder:text-faint focus:border-accent focus:outline-none";

export function WhatIfView() {
  const { t } = useI18n();
  const root = useProject((s) => s.current?.root ?? null);
  const hypothesis = useWhatIfStore((s) => s.hypothesis);
  const running = useWhatIfStore((s) => s.running);
  const effects = useWhatIfStore((s) => s.effects);
  const error = useWhatIfStore((s) => s.error);
  const ranFor = useWhatIfStore((s) => s.ranFor);
  const setHypothesis = useWhatIfStore((s) => s.setHypothesis);
  const run = useWhatIfStore((s) => s.run);
  const cancel = useWhatIfStore((s) => s.cancel);

  const sorted = [...(effects ?? [])].sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 1) - (SEVERITY_RANK[b.severity] ?? 1),
  );
  const stale = ranFor !== null && ranFor !== hypothesis.trim();

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-4 py-3">
        <GitBranch className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        <span className="label-caps min-w-0 flex-1 truncate">
          {t("whatif.heading")}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-4">
          {/* The hypothesis card */}
          <section className="rounded-lg border border-edge bg-layer p-3">
            <label htmlFor="whatif-hypothesis" className="label-caps mb-2 block">
              {t("whatif.hypothesisLabel")}
            </label>
            <textarea
              id="whatif-hypothesis"
              rows={3}
              className={TEXTAREA}
              placeholder={t("whatif.placeholder")}
              value={hypothesis}
              disabled={running}
              onChange={(e) => setHypothesis(e.target.value)}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {EXAMPLES.map(({ fullKey, shortKey }) => (
                <button
                  key={shortKey}
                  type="button"
                  className="max-w-52 truncate rounded-full border border-edge px-2.5 py-1 text-[11px] text-faint transition-colors hover:border-accent hover:text-muted disabled:opacity-40"
                  disabled={running}
                  title={t(fullKey)}
                  onClick={() => setHypothesis(t(fullKey))}
                >
                  {t(shortKey)}
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-3">
              {running ? (
                <button
                  type="button"
                  className="btn-ghost !px-3 !py-1.5"
                  onClick={cancel}
                >
                  <Square className="h-3.5 w-3.5" aria-hidden />
                  {t("whatif.cancel")}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary !px-3 !py-1.5"
                  disabled={!hypothesis.trim() || !root}
                  onClick={() => root && void run(root)}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden />
                  {t("whatif.run")}
                </button>
              )}
              {running && (
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-faint">
                  <RefreshCw
                    className="h-3 w-3 shrink-0 animate-spin"
                    aria-hidden
                  />
                  <span className="truncate">{t("whatif.running")}</span>
                </span>
              )}
            </div>
            {stale && !running && (
              <p
                className="mt-2 text-[11px]"
                style={{ color: "var(--warning)" }}
              >
                {t("whatif.stale")}
              </p>
            )}
            <p className="mt-2 text-[11px] leading-4 text-faint">
              {t("whatif.hint")}
            </p>
          </section>

          {error && (
            <p className="break-words rounded-md border border-edge px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          {/* The ripples */}
          {effects === null && !running && (
            <p className="px-1 py-6 text-center font-serif text-sm italic text-faint">
              {t("whatif.empty")}
            </p>
          )}
          {effects !== null && effects.length === 0 && (
            <p className="px-1 py-6 text-center font-serif text-sm italic text-faint">
              {t("whatif.noRipples")}
            </p>
          )}
          {sorted.length > 0 && (
            <div className="flex flex-col gap-2 pb-4">
              {sorted.map((effect, index) => (
                <article
                  key={`${effect.subject}-${index}`}
                  className="rounded-lg border border-edge bg-layer p-3"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        background:
                          SEVERITY_COLOR[effect.severity] ??
                          "var(--ink-muted)",
                      }}
                      aria-hidden
                    />
                    <span
                      className="label-caps shrink-0"
                      style={{
                        color:
                          SEVERITY_COLOR[effect.severity] ??
                          "var(--ink-muted)",
                      }}
                    >
                      {t(`whatif.severity.${effect.severity}`)}
                    </span>
                    <span className="label-caps min-w-0 flex-1 truncate text-right">
                      {t(KIND_KEY[effect.kind] ?? "whatif.kind.plot")}
                    </span>
                  </div>
                  {effect.subject && (
                    <p className="mt-1.5 truncate text-sm font-medium text-ink">
                      {effect.subject}
                    </p>
                  )}
                  <p className="mt-1 break-words text-sm leading-6 text-muted">
                    {effect.effect}
                  </p>
                  {effect.action && (
                    <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-5 text-faint">
                      <Lightbulb
                        className="mt-0.5 h-3 w-3 shrink-0"
                        aria-hidden
                      />
                      <span className="min-w-0 break-words">
                        <span className="text-faint">
                          {t("whatif.actionLabel")}{" "}
                        </span>
                        {effect.action}
                      </span>
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}