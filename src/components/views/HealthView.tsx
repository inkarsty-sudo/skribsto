/**
 * Story health: the manuscript's shape at a glance, assembled from what
 * the app already knows — binder statuses, gaps (POV, synopsis, empty
 * pages), codex and knowledge coverage, the plot blueprint, and this
 * session's AI findings. Nothing here runs a model or leaves the
 * machine; it is a mirror, not a verdict.
 *
 * Every gap row jumps to the scene; every number links back to the
 * surface that owns it.
 */
import { useEffect, useMemo } from "react";
import { HeartPulse, Sparkles } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useCodex } from "../../stores/codexStore";
import { useKnowledge } from "../../stores/knowledgeStore";
import { usePlotStore } from "../../stores/plotStore";
import { useAuditStore } from "../../stores/auditStore";
import { useBoardStore } from "../../stores/boardStore";
import { useContinuityStore } from "../../stores/continuityStore";
import { useDetectorStore } from "../../stores/detectorStore";
import { useUI } from "../../stores/uiStore";
import type { DocStatus, DocumentNode } from "../../types";

const STATUS_ORDER: DocStatus[] = ["idea", "outline", "draft", "revised", "final"];

const STATUS_COLOR: Record<DocStatus, string> = {
  idea: "var(--ink-faint)",
  outline: "var(--ink-muted)",
  draft: "var(--accent)",
  revised: "var(--success)",
  final: "var(--ink)",
};

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel flex min-w-0 flex-col p-3.5">
      <h3 className="label-caps mb-2.5">{title}</h3>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

function Meter({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-layer-2">
      <div
        className="h-full rounded-full bg-accent transition-all"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function GapList({
  scenes,
  onOpen,
  label,
}: {
  scenes: DocumentNode[];
  onOpen: (id: string) => void;
  label: string;
}) {
  if (scenes.length === 0) {
    return (
      <li className="flex items-baseline gap-2 text-[11px]">
        <span className="text-muted">{label}</span>
        <span className="font-mono text-[10px] text-success">0</span>
      </li>
    );
  }
  return (
    <li className="text-[11px]">
      <div className="flex items-baseline gap-2">
        <span className="text-muted">{label}</span>
        <span className="font-mono text-[10px] text-warning">{scenes.length}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {scenes.slice(0, 6).map((scene) => (
          <button
            key={scene.id}
            type="button"
            className="max-w-36 truncate rounded border border-edge px-1.5 py-0.5 text-[10px] text-faint transition-colors hover:border-accent hover:text-ink"
            onClick={() => onOpen(scene.id)}
          >
            {scene.title}
          </button>
        ))}
        {scenes.length > 6 ? (
          <span className="px-1 py-0.5 font-mono text-[10px] text-faint">
            +{scenes.length - 6}
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function HealthView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const select = useProject((s) => s.select);
  const setViewMode = useUI((s) => s.setViewMode);

  const entries = useCodex((s) => s.entries);
  const matrix = useKnowledge((s) => s.matrix);
  const beats = usePlotStore((s) => s.beats);
  const loadPlot = usePlotStore((s) => s.load);
  const auditHits = useAuditStore((s) => s.hits);
  const boardHits = useBoardStore((s) => s.hits);
  const continuityHits = useContinuityStore((s) => s.hits);
  const detectorFindings = useDetectorStore((s) => s.findings);

  useEffect(() => {
    void loadPlot(current.root);
  }, [current.root, loadPlot]);

  const scenes = useMemo(
    () => current.nodes.filter((n) => !n.deletedAt && n.docType === "scene"),
    [current.nodes],
  );

  const stats = useMemo(() => {
    const byStatus = new Map<DocStatus, number>();
    for (const scene of scenes) {
      byStatus.set(scene.status, (byStatus.get(scene.status) ?? 0) + 1);
    }
    const noPov = scenes.filter((s) => !s.povCharacterId);
    const noSynopsis = scenes.filter((s) => !s.synopsis?.trim());
    const empty = scenes.filter((s) => s.wordCount === 0);
    const ready = scenes.filter(
      (s) => !!s.synopsis?.trim() && !!s.povCharacterId && s.wordCount > 0,
    );
    const words = scenes.reduce((sum, s) => sum + s.wordCount, 0);
    const target = scenes.reduce((sum, s) => sum + (s.targetWords ?? 0), 0);
    return {
      byStatus,
      noPov,
      noSynopsis,
      empty,
      ready,
      words,
      target,
      readiness: scenes.length > 0 ? Math.round((ready.length / scenes.length) * 100) : 0,
    };
  }, [scenes]);

  const byCodexType = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries ?? []) {
      map.set(entry.entryType, (map.get(entry.entryType) ?? 0) + 1);
    }
    return map;
  }, [entries]);

  const coveredBeats = beats.filter((beat) => beat.documents.length > 0).length;
  const placedScenes = beats.reduce((sum, beat) => sum + beat.documents.length, 0);

  const open = (id: string) => {
    setViewMode("editor");
    void select(id);
  };

  const chip = "chip";

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`${chip} border-accent/50 text-accent`}>
            <HeartPulse size={11} strokeWidth={1.75} aria-hidden />
            {t("health.ready").replace("{p}", String(stats.readiness))}
          </span>
          <span className={chip}>
            {stats.target > 0
              ? t("health.words")
                  .replace("{n}", stats.words.toLocaleString("en-US"))
                  .replace("{m}", stats.target.toLocaleString("en-US"))
              : t("health.wordsOnly").replace(
                  "{n}",
                  stats.words.toLocaleString("en-US"),
                )}
          </span>
          <span className={chip}>
            {t(scenes.length === 1 ? "health.scene" : "health.scenes").replace(
              "{n}",
              String(scenes.length),
            )}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {scenes.length === 0 ? (
          <p className="mx-auto max-w-lg pt-8 text-center font-serif text-sm italic leading-6 text-faint">
            {t("health.empty")}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {/* Draft progress */}
            <Card title={t("health.draftTitle")}>
              <div className="space-y-2.5">
                <div>
                  <div className="mb-1 flex items-baseline justify-between text-[11px]">
                    <span className="text-muted">{t("health.targetLabel")}</span>
                    <span className="font-mono text-[10px] text-faint">
                      {stats.target > 0
                        ? `${Math.min(100, Math.round((stats.words / stats.target) * 100))}%`
                        : "—"}
                    </span>
                  </div>
                  <Meter value={stats.words} total={Math.max(stats.words, stats.target)} />
                </div>
                <ul className="space-y-1.5">
                  {STATUS_ORDER.map((status) => {
                    const count = stats.byStatus.get(status) ?? 0;
                    return (
                      <li key={status} className="flex items-center gap-2 text-[11px]">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: STATUS_COLOR[status] }}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1 truncate text-muted">
                          {t(`status.${status}`)}
                        </span>
                        <span className="font-mono text-[10px] text-faint">{count}</span>
                        <span className="w-16 shrink-0">
                          <Meter value={count} total={scenes.length} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </Card>

            {/* Gaps */}
            <Card title={t("health.gapsTitle")}>
              <ul className="space-y-2.5">
                <GapList
                  scenes={stats.noPov}
                  onOpen={open}
                  label={t("health.noPov")}
                />
                <GapList
                  scenes={stats.noSynopsis}
                  onOpen={open}
                  label={t("health.noSynopsis")}
                />
                <GapList scenes={stats.empty} onOpen={open} label={t("health.emptyScene")} />
              </ul>
            </Card>

            {/* Story assets */}
            <Card title={t("health.assetsTitle")}>
              <ul className="space-y-1.5 text-[11px]">
                <li className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">{t("health.codexEntries")}</span>
                  <span className="font-mono text-[10px] text-faint">
                    {entries?.length ?? 0}
                  </span>
                </li>
                {byCodexType.size > 0 ? (
                  <li className="flex flex-wrap gap-1 pl-1">
                    {[...byCodexType.entries()].map(([type, count]) => (
                      <span key={type} className={chip}>
                        {t(`codex.type.${type}`)} {count}
                      </span>
                    ))}
                  </li>
                ) : null}
                <li className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">{t("health.knowledgeItems")}</span>
                  <span className="font-mono text-[10px] text-faint">
                    {matrix?.items.length ?? 0}
                  </span>
                </li>
                <li className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">{t("health.plotBeats")}</span>
                  <span className="font-mono text-[10px] text-faint">
                    {beats.length === 0
                      ? t("health.plotNone")
                      : t("health.plotCovered")
                          .replace("{covered}", String(coveredBeats))
                          .replace("{total}", String(beats.length))
                          .replace("{placed}", String(placedScenes))}
                  </span>
                </li>
              </ul>
            </Card>

            {/* Session AI findings */}
            <Card title={t("health.findingsTitle")}>
              <p className="mb-2 font-serif text-[11px] italic text-faint">
                {t("health.findingsNote")}
              </p>
              <ul className="space-y-1.5 text-[11px]">
                {[
                  { label: t("health.detector"), count: detectorFindings.length },
                  { label: t("health.audit"), count: auditHits.length },
                  { label: t("health.board"), count: boardHits.length },
                  { label: t("health.continuity"), count: continuityHits.length },
                ].map((row) => (
                  <li key={row.label} className="flex items-baseline justify-between gap-2">
                    <span className="text-muted">{row.label}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        row.count > 0 ? "text-warning" : "text-success"
                      }`}
                    >
                      {row.count}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2.5 flex items-center gap-1.5 border-t border-edge pt-2 text-[10px] text-faint">
                <Sparkles size={11} strokeWidth={1.75} aria-hidden />
                {t("health.findingsHint")}
              </p>
            </Card>
          </div>
        )}
      </div>
    </section>
  );
}
