/**
 * The timeline: the whole book as one vertical spine — acts as section
 * labels, chapters as stations, scenes as the beats between them.
 *
 * Read-only by design (the corkboard owns rearranging). Its job is
 * shape-at-a-glance: status, POV, progress against target, and the gaps
 * worth fixing — scenes without a POV, scenes far below target. Every
 * number here comes from the binder index; nothing leaves the machine.
 */
import { useMemo, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useCodex } from "../../stores/codexStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { DocStatus, DocumentNode } from "../../types";

const STATUS_DOT: Record<DocStatus, string> = {
  idea: "var(--ink-faint)",
  outline: "var(--ink-muted)",
  draft: "var(--accent)",
  revised: "var(--success)",
  final: "var(--ink)",
};

const STATUS_ORDER: DocStatus[] = ["idea", "outline", "draft", "revised", "final"];

/** Scenes below 80% of their target count as "below target". */
function belowTarget(node: DocumentNode): boolean {
  return (
    node.targetWords !== null &&
    node.targetWords > 0 &&
    node.wordCount < node.targetWords * 0.8
  );
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const secs = Math.max(0, (Date.now() - then) / 1000);
  // Under a minute renders as the localized "just now" at the call site.
  if (secs < 60) return "";
  const mins = secs / 60;
  if (mins < 60) return `${Math.round(mins)}m`;
  const hours = mins / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)}d`;
  const months = days / 30;
  if (months < 12) return `${Math.round(months)}mo`;
  return `${Math.round(months / 12)}y`;
}

type Row =
  | { kind: "act"; node: DocumentNode }
  | { kind: "chapter"; node: DocumentNode; sceneCount: number; words: number }
  | { kind: "scene"; node: DocumentNode };

export function TimelineView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const select = useProject((s) => s.select);
  const setViewMode = useUI((s) => s.setViewMode);
  const entries = useCodex((s) => s.entries);

  const [statusFilter, setStatusFilter] = useState<DocStatus | "all">("all");
  const [noPovOnly, setNoPovOnly] = useState(false);
  const [belowOnly, setBelowOnly] = useState(false);

  const nodes = useMemo(
    () =>
      current.nodes.filter(
        (n) => !n.deletedAt && n.docType !== "research",
      ),
    [current.nodes],
  );

  /** Children by effective parent; orphans (missing parent) float to top. */
  const byParent = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id));
    const map = new Map<string | null, DocumentNode[]>();
    for (const node of nodes) {
      const parent =
        node.parentId !== null && ids.has(node.parentId) ? node.parentId : null;
      const list = map.get(parent) ?? [];
      list.push(node);
      map.set(parent, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
    return map;
  }, [nodes]);

  const scenePasses = (node: DocumentNode): boolean => {
    if (statusFilter !== "all" && node.status !== statusFilter) return false;
    if (noPovOnly && node.povCharacterId !== null) return false;
    if (belowOnly && !belowTarget(node)) return false;
    return true;
  };

  const filtering = statusFilter !== "all" || noPovOnly || belowOnly;

  /** Depth-first walk emitting act/chapter/scene rows; filtered-out scenes
   *  prune their chapter/act when a filter is active. */
  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (node: DocumentNode): number => {
      // Returns the number of visible scenes under this node.
      const children = byParent.get(node.id) ?? [];
      if (node.docType === "scene") {
        if (filtering && !scenePasses(node)) return 0;
        out.push({ kind: "scene", node });
        return 1;
      }
      let scenes = 0;
      for (const child of children) scenes += walk(child);
      if (filtering && scenes === 0) return 0;
      if (node.docType === "part") {
        out.push({ kind: "act", node });
      } else if (node.docType === "chapter") {
        const words = children
          .filter((c) => c.docType === "scene")
          .reduce((sum, c) => sum + c.wordCount, 0);
        out.push({ kind: "chapter", node, sceneCount: scenes, words });
      }
      return scenes;
    };
    for (const root of byParent.get(null) ?? []) walk(root);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byParent, filtering, statusFilter, noPovOnly, belowOnly]);

  const summary = useMemo(() => {
    const scenes = nodes.filter((n) => n.docType === "scene");
    const drafted = scenes.filter((s) => s.status !== "idea" && s.status !== "outline").length;
    const noPov = scenes.filter((s) => s.povCharacterId === null).length;
    const words = scenes.reduce((sum, s) => sum + s.wordCount, 0);
    const target = scenes.reduce((sum, s) => sum + (s.targetWords ?? 0), 0);
    return { total: scenes.length, drafted, noPov, words, target };
  }, [nodes]);

  const povName = (id: string | null): string | null => {
    if (!id || !entries) return null;
    return entries.find((entry) => entry.id === id)?.name ?? null;
  };

  const open = (id: string) => {
    setViewMode("editor");
    void select(id);
  };

  const chip = "rounded-full border border-edge px-2 py-0.5 font-mono text-[10px] text-muted";
  const toggle = (active: boolean) =>
    `rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
      active
        ? "border-accent text-ink"
        : "border-edge text-muted hover:text-ink"
    }`;

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      {/* Summary + filters */}
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={chip}>
            {t("timeline.chipScenes").replace("{n}", String(summary.total))}
          </span>
          <span className={chip}>
            {t("timeline.chipDrafted").replace(
              "{p}",
              String(
                summary.total > 0
                  ? Math.round((summary.drafted / summary.total) * 100)
                  : 0,
              ),
            )}
          </span>
          <span className={chip}>
            {t("timeline.chipNoPov").replace("{n}", String(summary.noPov))}
          </span>
          {summary.target > 0 ? (
            <span className={chip}>
              {t("timeline.chipWords")
                .replace("{a}", summary.words.toLocaleString("en-US"))
                .replace("{b}", summary.target.toLocaleString("en-US"))}
            </span>
          ) : null}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as DocStatus | "all")}
            className="rounded border border-edge bg-transparent px-1.5 py-0.5 text-[10px] text-muted focus:border-accent focus:outline-none"
            aria-label={t("timeline.filterStatus")}
          >
            <option value="all">{t("timeline.filterAll")}</option>
            {STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {t(`status.${status}`)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={toggle(noPovOnly)}
            aria-pressed={noPovOnly}
            onClick={() => setNoPovOnly((v) => !v)}
          >
            {t("timeline.filterNoPov")}
          </button>
          <button
            type="button"
            className={toggle(belowOnly)}
            aria-pressed={belowOnly}
            onClick={() => setBelowOnly((v) => !v)}
          >
            {t("timeline.filterBelow")}
          </button>
        </div>
      </div>

      {/* The spine */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {rows.length === 0 ? (
          <p className="font-serif text-sm italic leading-6 text-faint">
            {t("timeline.noScenes")}
          </p>
        ) : (
          <ol className="relative ml-2 border-l border-edge">
            {rows.map((row) => {
              if (row.kind === "act") {
                return (
                  <li key={row.node.id} className="relative py-2 pl-5">
                    <span className="label-caps text-faint">{row.node.title}</span>
                  </li>
                );
              }
              if (row.kind === "chapter") {
                return (
                  <li key={row.node.id} className="relative py-1.5 pl-5">
                    <span
                      className="absolute -left-[5px] top-3 h-2.5 w-2.5 rounded-full border-2 border-[var(--editor-bg)]"
                      style={{ backgroundColor: STATUS_DOT[row.node.status] }}
                      title={t(`status.${row.node.status}`)}
                    />
                    <button
                      type="button"
                      className="flex w-full min-w-0 items-baseline gap-2 text-left"
                      onClick={() => open(row.node.id)}
                    >
                      <span className="min-w-0 flex-1 truncate font-serif text-sm font-semibold text-ink">
                        {row.node.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-faint">
                        {t("timeline.chapterMeta")
                          .replace("{scenes}", String(row.sceneCount))
                          .replace("{words}", row.words.toLocaleString("en-US"))}
                      </span>
                    </button>
                  </li>
                );
              }
              const { node } = row;
              const pov = povName(node.povCharacterId);
              const low = belowTarget(node);
              const progress =
                node.targetWords && node.targetWords > 0
                  ? Math.min(100, (node.wordCount / node.targetWords) * 100)
                  : null;
              return (
                <li key={node.id} className="relative py-1.5 pl-5">
                  <span
                    className="absolute -left-[4px] top-[13px] h-2 w-2 rounded-full border-2 border-[var(--editor-bg)]"
                    style={{ backgroundColor: STATUS_DOT[node.status] }}
                    title={t(`status.${node.status}`)}
                  />
                  <button
                    type="button"
                    className="flex w-full min-w-0 flex-col gap-0.5 rounded px-1.5 py-1 text-left transition-colors hover:bg-layer-2"
                    onClick={() => open(node.id)}
                  >
                    <span className="flex w-full min-w-0 items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">
                        {node.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-faint">
                        {timeAgo(node.updatedAt) || t("timeline.justNow")}
                      </span>
                    </span>
                    <span className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      {pov !== null ? (
                        <span className="truncate text-[10px] text-faint">
                          {t("timeline.povLabel")} · {pov}
                        </span>
                      ) : (
                        <span className="flex shrink-0 items-center gap-1 text-[10px] text-[var(--warning)]">
                          <TriangleAlert size={10} strokeWidth={2} aria-hidden />
                          {t("timeline.noPovTag")}
                        </span>
                      )}
                      <span
                        className={`shrink-0 font-mono text-[10px] ${
                          low ? "text-[var(--warning)]" : "text-faint"
                        }`}
                        title={
                          node.targetWords
                            ? t("timeline.progressTitle")
                            : undefined
                        }
                      >
                        {node.wordCount.toLocaleString("en-US")}
                        {node.targetWords
                          ? ` / ${node.targetWords.toLocaleString("en-US")}`
                          : ""}
                      </span>
                      {progress !== null ? (
                        <span className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-layer-2">
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${progress}%`,
                              backgroundColor: low
                                ? "var(--warning)"
                                : "var(--accent)",
                            }}
                          />
                        </span>
                      ) : null}
                    </span>
                    {node.synopsis.trim() ? (
                      <span className="truncate font-serif text-[11px] italic text-faint">
                        {node.synopsis}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}