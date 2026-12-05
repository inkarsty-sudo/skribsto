/**
 * The story graph: the Story Bible as a constellation. Entries are stars
 * (coloured by type, sized by how many links they carry), codex links are
 * the lines between them, and a node's badge counts how often the book
 * mentions it — the appearance map from Batch 4, folded into the picture.
 *
 * The layout is a deterministic force simulation (spiral start, repulsion,
 * link springs, gentle gravity), so the same book always draws the same
 * picture. Nodes can be dragged, the canvas panned and zoomed. Read-only
 * by design: the codex editor owns editing, this view owns orientation —
 * double-click a star to open its entry.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Crosshair, ZoomIn, ZoomOut } from "lucide-react";
import { entryMentions } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { useCodex } from "../../stores/codexStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { CodexEntryType } from "../../types";

const TYPE_ORDER: CodexEntryType[] = [
  "character",
  "location",
  "item",
  "faction",
  "subplot",
  "rule",
  "promise",
  "custom",
];

// Kept local on purpose (Batch 2 lesson): a Record over CodexEntryType in
// another file would break the day the union widens.
const TYPE_COLOR: Record<CodexEntryType, string> = {
  character: "var(--codex-character)",
  location: "var(--codex-location)",
  item: "var(--codex-item)",
  faction: "var(--codex-faction)",
  subplot: "var(--codex-subplot)",
  rule: "var(--codex-rule)",
  promise: "var(--codex-promise)",
  custom: "var(--codex-custom)",
};

interface Pt {
  x: number;
  y: number;
}

/**
 * Deterministic force-directed layout. Every node starts on a golden-angle
 * spiral (well spread, no overlaps, no RNG), then a few hundred iterations
 * of pair repulsion, link springs and gravity settle it. O(n²·iterations):
 * instant at book scale, and identical input always yields identical output.
 */
function computeLayout(
  ids: string[],
  edges: { source: string; target: string }[],
): Map<string, Pt> {
  const pos = new Map<string, Pt>();
  const vel = new Map<string, Pt>();
  ids.forEach((id, i) => {
    const angle = i * 2.399963229728653; // golden angle
    const radius = 30 + 26 * Math.sqrt(i);
    pos.set(id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    vel.set(id, { x: 0, y: 0 });
  });

  const index = new Map(ids.map((id, i) => [id, i] as const));
  const springs = edges
    .map((e) => [index.get(e.source), index.get(e.target)] as const)
    .filter(
      ([a, b]) => a !== undefined && b !== undefined && a !== b,
    ) as [number, number][];

  const REST = 150;
  const SPRING = 0.015;
  const REPULSE = 30000;
  const GRAVITY = 0.012;
  const DAMPING = 0.82;
  const MAX_STEP = 14;
  const iterations = ids.length > 120 ? 200 : 320;

  for (let it = 0; it < iterations; it++) {
    // Repulsion between every pair (with a distance cutoff).
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pos.get(ids[i])!;
        const b = pos.get(ids[j])!;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          // Deterministic tie-break so coincident nodes still separate.
          dx = 0.5;
          dy = 0.5;
          d2 = 0.5;
        }
        if (d2 > 250000) continue; // 500px: far enough, stop pushing.
        const d = Math.sqrt(d2);
        const f = REPULSE / d2;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        const va = vel.get(ids[i])!;
        const vb = vel.get(ids[j])!;
        va.x += fx;
        va.y += fy;
        vb.x -= fx;
        vb.y -= fy;
      }
    }
    // Springs along links.
    for (const [ai, bi] of springs) {
      const a = pos.get(ids[ai])!;
      const b = pos.get(ids[bi])!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const f = (d - REST) * SPRING;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      const va = vel.get(ids[ai])!;
      const vb = vel.get(ids[bi])!;
      va.x += fx;
      va.y += fy;
      vb.x -= fx;
      vb.y -= fy;
    }
    // Gravity toward the centre, then integrate with a step cap.
    for (const id of ids) {
      const p = pos.get(id)!;
      const v = vel.get(id)!;
      v.x -= p.x * GRAVITY;
      v.y -= p.y * GRAVITY;
      v.x *= DAMPING;
      v.y *= DAMPING;
      const step = Math.hypot(v.x, v.y);
      const scale = step > MAX_STEP ? MAX_STEP / step : 1;
      p.x += v.x * scale;
      p.y += v.y * scale;
    }
  }
  return pos;
}

function truncate(name: string, max = 20): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

type Drag =
  | {
      kind: "pan";
      startX: number;
      startY: number;
      originX: number;
      originY: number;
      moved: boolean;
    }
  | { kind: "node"; id: string; moved: boolean };

export function GraphView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const entries = useCodex((s) => s.entries);
  const links = useCodex((s) => s.links);
  const selectedId = useCodex((s) => s.selectedId);
  const selectEntry = useCodex((s) => s.select);
  const setViewMode = useUI((s) => s.setViewMode);

  const [hiddenTypes, setHiddenTypes] = useState<Set<CodexEntryType>>(
    () => new Set(),
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Pt>>({});
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [mentionCounts, setMentionCounts] =
    useState<Record<string, number> | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const fittedRef = useRef(false);
  // Flips true once there is something to draw; the wheel effect below
  // re-runs on it so the listener attaches when the canvas first appears.
  const hasCanvas = entries !== null && entries.length > 0;

  const chip = "chip";

  // The layout runs over ALL entries so filtering never re-shuffles the
  // picture — hidden stars just fade out in place.
  const layout = useMemo(() => {
    const all = entries ?? [];
    return computeLayout(
      all.map((e) => e.id),
      (links ?? []).map((l) => ({ source: l.sourceId, target: l.targetId })),
    );
  }, [entries, links]);

  const visible = useMemo(
    () => (entries ?? []).filter((e) => !hiddenTypes.has(e.entryType)),
    [entries, hiddenTypes],
  );
  const visibleIds = useMemo(
    () => new Set(visible.map((e) => e.id)),
    [visible],
  );
  const visibleLinks = useMemo(
    () =>
      (links ?? []).filter(
        (l) => visibleIds.has(l.sourceId) && visibleIds.has(l.targetId),
      ),
    [links, visibleIds],
  );

  const degrees = useMemo(() => {
    const d: Record<string, number> = {};
    for (const l of links ?? []) {
      d[l.sourceId] = (d[l.sourceId] ?? 0) + 1;
      d[l.targetId] = (d[l.targetId] ?? 0) + 1;
    }
    return d;
  }, [links]);

  const neighbors = useMemo(() => {
    const m: Record<string, Set<string>> = {};
    for (const l of links ?? []) {
      (m[l.sourceId] ??= new Set()).add(l.targetId);
      (m[l.targetId] ??= new Set()).add(l.sourceId);
    }
    return m;
  }, [links]);

  // Mention badges: one entry_mentions call per entry, best-effort. In a
  // browser without the Tauri backend every call rejects and no badges show.
  useEffect(() => {
    if (!entries || entries.length === 0) return;
    let cancelled = false;
    const root = current.root;
    void (async () => {
      const results = await Promise.allSettled(
        entries.map(async (e) => entryMentions(root, e.id)),
      );
      if (cancelled) return;
      const counts: Record<string, number> = {};
      results.forEach((r, i) => {
        if (r.status === "fulfilled") {
          counts[entries[i].id] = r.value.reduce((sum, a) => sum + a.count, 0);
        }
      });
      setMentionCounts(counts);
    })();
    return () => {
      cancelled = true;
    };
  }, [entries, current.root]);

  const posOf = (id: string): Pt => overrides[id] ?? layout.get(id) ?? { x: 0, y: 0 };

  const fitView = (onlyVisible: boolean): boolean => {
    const svg = svgRef.current;
    if (!svg) return false;
    const ids = onlyVisible ? [...visibleIds] : [...layout.keys()];
    if (ids.length === 0) return false;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of ids) {
      const p = posOf(id);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const pad = 70; // room for labels and badges
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;
    const k = Math.min(
      4,
      Math.max(0.15, Math.min(rect.width / (maxX - minX), rect.height / (maxY - minY))),
    );
    setView({
      k,
      x: rect.width / 2 - ((minX + maxX) / 2) * k,
      y: rect.height / 2 - ((minY + maxY) / 2) * k,
    });
    return true;
  };

  // Fit once, when the first stars arrive. Only mark fitted when the fit
  // actually applied — a zero-size canvas on the first frame used to burn
  // the flag and leave the graph parked in a corner forever.
  useEffect(() => {
    if (fittedRef.current || layout.size === 0) return;
    const raf = requestAnimationFrame(() => {
      if (fitView(true)) fittedRef.current = true;
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // Non-passive wheel listener so zoom can preventDefault the page scroll.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const py = ev.clientY - rect.top;
      setView((v) => {
        const k = Math.min(4, Math.max(0.15, v.k * Math.exp(-ev.deltaY * 0.0016)));
        const wx = (px - v.x) / v.k;
        const wy = (py - v.y) / v.k;
        return { k, x: px - wx * k, y: py - wy * k };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [hasCanvas]);

  const zoomBy = (factor: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setView((v) => {
      const k = Math.min(4, Math.max(0.15, v.k * factor));
      const wx = (cx - v.x) / v.k;
      const wy = (cy - v.y) / v.k;
      return { k, x: cx - wx * k, y: cy - wy * k };
    });
  };

  const onPointerDown = (ev: ReactPointerEvent<SVGSVGElement>) => {
    if (ev.button !== 0) return;
    dragRef.current = {
      kind: "pan",
      startX: ev.clientX,
      startY: ev.clientY,
      originX: view.x,
      originY: view.y,
      moved: false,
    };
    svgRef.current?.setPointerCapture(ev.pointerId);
  };

  const onNodePointerDown = (ev: ReactPointerEvent, id: string) => {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    dragRef.current = { kind: "node", id, moved: false };
    svgRef.current?.setPointerCapture(ev.pointerId);
  };

  const onPointerMove = (ev: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === "pan") {
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      setView((v) => ({ ...v, x: drag.originX + dx, y: drag.originY + dy }));
      return;
    }
    drag.moved = true;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const wx = (ev.clientX - rect.left - view.x) / view.k;
    const wy = (ev.clientY - rect.top - view.y) / view.k;
    setOverrides((o) => ({ ...o, [drag.id]: { x: wx, y: wy } }));
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;
    if (drag.kind === "node") selectEntry(drag.id);
  };

  const toggleType = (type: CodexEntryType) => {
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  const focusId = hoveredId ?? selectedId;
  const focusSet =
    focusId !== null ? new Set([focusId, ...(neighbors[focusId] ?? [])]) : null;

  const typesPresent = useMemo(() => {
    const counts: Partial<Record<CodexEntryType, number>> = {};
    for (const e of entries ?? []) {
      counts[e.entryType] = (counts[e.entryType] ?? 0) + 1;
    }
    return TYPE_ORDER.filter((type) => (counts[type] ?? 0) > 0);
  }, [entries]);

  const totalMentions = useMemo(
    () =>
      mentionCounts === null
        ? 0
        : Object.values(mentionCounts).reduce((sum, n) => sum + n, 0),
    [mentionCounts],
  );

  const hasLinks = (links?.length ?? 0) > 0;
  const zoomButton =
    "flex h-7 w-7 items-center justify-center rounded border border-edge bg-layer text-muted transition-colors hover:bg-layer-2 hover:text-ink";

  if (entries !== null && entries.length === 0) {
    return (
      <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
        <div className="flex min-h-0 flex-1 items-center justify-center px-6">
          <p className="max-w-sm text-center font-serif text-sm italic text-faint">
            {t("graph.empty")}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      {/* Summary chips + per-type filters (the chips double as the legend) */}
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={chip}>
            {t("graph.chipEntries").replace("{n}", String(entries?.length ?? 0))}
          </span>
          <span className={chip}>
            {t("graph.chipLinks").replace("{n}", String(links?.length ?? 0))}
          </span>
          {totalMentions > 0 ? (
            <span className={chip}>
              {t("graph.chipMentions").replace("{n}", String(totalMentions))}
            </span>
          ) : null}
          {!hasLinks ? (
            <span className="font-serif text-[11px] italic text-faint">
              {t("graph.noLinks")}
            </span>
          ) : null}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {typesPresent.map((type) => {
            const hidden = hiddenTypes.has(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleType(type)}
                aria-pressed={!hidden}
                title={t(`codex.type.${type}`)}
                className={`chip gap-1.5 transition-opacity ${
                  hidden ? "text-faint opacity-40" : "text-muted"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: TYPE_COLOR[type] }}
                />
                {t(`codex.type.${type}`)}
              </button>
            );
          })}
          {hiddenTypes.size > 0 ? (
            <button
              type="button"
              onClick={() => setHiddenTypes(new Set())}
              className="chip text-faint transition-colors hover:text-ink"
            >
              {t("graph.clearFilters")}
            </button>
          ) : null}
        </div>
      </div>

      {/* Canvas */}
      <div className="relative min-h-0 flex-1">
        <svg
          ref={svgRef}
          className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
          role="img"
          aria-label={t("view.graph")}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {visibleLinks.map((l, i) => {
              const a = posOf(l.sourceId);
              const b = posOf(l.targetId);
              const focused =
                focusId !== null &&
                (l.sourceId === focusId || l.targetId === focusId);
              const dimmed = focusSet !== null && !focused;
              return (
                <g
                  key={`${l.sourceId}-${l.targetId}-${l.relationLabel}-${i}`}
                >
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={focused ? "var(--accent)" : "var(--ink-faint)"}
                    strokeWidth={focused ? 1.75 : 1}
                    opacity={dimmed ? 0.12 : focused ? 0.95 : 0.35}
                  />
                  {focused ? (
                    <text
                      x={(a.x + b.x) / 2}
                      y={(a.y + b.y) / 2 - 4}
                      textAnchor="middle"
                      fontSize={9}
                      className="font-mono"
                      fill="var(--ink-muted)"
                      stroke="var(--editor-bg)"
                      strokeWidth={3}
                      paintOrder="stroke"
                    >
                      {l.relationLabel}
                    </text>
                  ) : null}
                </g>
              );
            })}
            {visible.map((e) => {
              const p = posOf(e.id);
              const radius = 12 + Math.min(8, (degrees[e.id] ?? 0) * 1.5);
              const dimmed = focusSet !== null && !focusSet.has(e.id);
              const ring = e.id === selectedId || e.id === hoveredId;
              const mentions = mentionCounts?.[e.id] ?? 0;
              return (
                <g
                  key={e.id}
                  transform={`translate(${p.x} ${p.y})`}
                  opacity={dimmed ? 0.25 : 1}
                  className="cursor-pointer"
                  onPointerDown={(ev) => onNodePointerDown(ev, e.id)}
                  onDoubleClick={() => {
                    selectEntry(e.id);
                    setViewMode("codex");
                  }}
                  onPointerEnter={() => setHoveredId(e.id)}
                  onPointerLeave={() =>
                    setHoveredId((h) => (h === e.id ? null : h))
                  }
                >
                  <circle
                    r={radius}
                    fill={TYPE_COLOR[e.entryType]}
                    stroke={ring ? "var(--accent)" : "var(--edge)"}
                    strokeWidth={ring ? 2.5 : 1.5}
                  />
                  {mentions > 0 ? (
                    <text
                      x={radius * 0.8}
                      y={-radius * 0.8}
                      textAnchor="middle"
                      fontSize={9}
                      className="font-mono"
                      fill="var(--ink-muted)"
                      stroke="var(--editor-bg)"
                      strokeWidth={3}
                      paintOrder="stroke"
                    >
                      {mentions}
                    </text>
                  ) : null}
                  <text
                    y={radius + 13}
                    textAnchor="middle"
                    fontSize={11}
                    fill={ring ? "var(--ink)" : "var(--ink-muted)"}
                    stroke="var(--editor-bg)"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {truncate(e.name)}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Zoom controls */}
        <div className="absolute right-3 top-3 flex flex-col gap-1">
          <button
            type="button"
            className={zoomButton}
            title={t("graph.zoomIn")}
            aria-label={t("graph.zoomIn")}
            onClick={() => zoomBy(1.25)}
          >
            <ZoomIn size={14} strokeWidth={2} aria-hidden />
          </button>
          <button
            type="button"
            className={zoomButton}
            title={t("graph.zoomOut")}
            aria-label={t("graph.zoomOut")}
            onClick={() => zoomBy(0.8)}
          >
            <ZoomOut size={14} strokeWidth={2} aria-hidden />
          </button>
          <button
            type="button"
            className={zoomButton}
            title={t("graph.fit")}
            aria-label={t("graph.fit")}
            onClick={() => fitView(true)}
          >
            <Crosshair size={14} strokeWidth={2} aria-hidden />
          </button>
        </div>

        <p className="pointer-events-none absolute bottom-2 left-3 font-mono text-[10px] text-faint">
          {t("graph.openHint")}
        </p>
      </div>
    </section>
  );
}