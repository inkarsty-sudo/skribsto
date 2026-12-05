/**
 * The plot blueprint: ordered beats with the scenes that serve them.
 *
 * Bootstrap from a structure (Three-Act, Freytag) or add beats by hand;
 * place scenes with the per-beat picker; ask the model to propose
 * placements from titles and synopses and apply them one by one. The
 * blueprint is metadata beside the binder — moving a beat never touches
 * a file, and placing a scene never rewrites one.
 */
import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { usePlotStore } from "../../stores/plotStore";
import { useUI } from "../../stores/uiStore";
import type { PlotBeatInput } from "../../types";

interface TemplateDef {
  id: string;
  /** i18n keys for the beat names, in order. */
  nameKeys: string[];
  intentKeys: string[];
}

const TEMPLATES: TemplateDef[] = [
  {
    id: "threeAct",
    nameKeys: [
      "plot.tm.ta.0", "plot.tm.ta.1", "plot.tm.ta.2", "plot.tm.ta.3",
      "plot.tm.ta.4", "plot.tm.ta.5", "plot.tm.ta.6", "plot.tm.ta.7",
      "plot.tm.ta.8",
    ],
    intentKeys: [
      "plot.ti.ta.0", "plot.ti.ta.1", "plot.ti.ta.2", "plot.ti.ta.3",
      "plot.ti.ta.4", "plot.ti.ta.5", "plot.ti.ta.6", "plot.ti.ta.7",
      "plot.ti.ta.8",
    ],
  },
  {
    id: "freytag",
    nameKeys: [
      "plot.tm.fr.0", "plot.tm.fr.1", "plot.tm.fr.2", "plot.tm.fr.3",
      "plot.tm.fr.4",
    ],
    intentKeys: [
      "plot.ti.fr.0", "plot.ti.fr.1", "plot.ti.fr.2", "plot.ti.fr.3",
      "plot.ti.fr.4",
    ],
  },
];

export function PlotView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const nodes = useProject((s) => s.current?.nodes ?? []);
  const select = useProject((s) => s.select);
  const setViewMode = useUI((s) => s.setViewMode);

  const beats = usePlotStore((s) => s.beats);
  const loading = usePlotStore((s) => s.loading);
  const error = usePlotStore((s) => s.error);
  const suggestions = usePlotStore((s) => s.suggestions);
  const suggesting = usePlotStore((s) => s.suggesting);
  const load = usePlotStore((s) => s.load);
  const bootstrap = usePlotStore((s) => s.bootstrap);
  const clear = usePlotStore((s) => s.clear);
  const suggest = usePlotStore((s) => s.suggest);
  const [confirmClear, setConfirmClear] = useState(false);
  const applySuggestion = usePlotStore((s) => s.applySuggestion);
  const applyAll = usePlotStore((s) => s.applyAll);
  const clearSuggestions = usePlotStore((s) => s.clearSuggestions);

  const root = current.root;
  useEffect(() => {
    void load(root);
  }, [root, load]);

  // The template picker only lives on the empty board — "start over"
  // is the way back (two-step, since it replaces every beat).
  useEffect(() => {
    if (beats.length === 0) setConfirmClear(false);
  }, [beats.length]);

  /** Candidates for placement: scenes and chapters, in binder order. */
  const placeable = useMemo(
    () =>
      nodes.filter(
        (node) => node.docType === "scene" || node.docType === "chapter",
      ),
    [nodes],
  );
  const assignedIds = useMemo(
    () => new Set(beats.flatMap((beat) => beat.documents.map((doc) => doc.id))),
    [beats],
  );
  const covered = beats.filter((beat) => beat.documents.length > 0).length;
  const placed = beats.reduce((sum, beat) => sum + beat.documents.length, 0);

  const openDoc = (id: string) => {
    setViewMode("editor");
    void select(id);
  };

  const startFrom = (template: TemplateDef) => {
    const payload: PlotBeatInput[] = template.nameKeys.map((nameKey, index) => ({
      name: t(nameKey),
      intent: t(template.intentKeys[index]),
      summary: "",
    }));
    void bootstrap(root, payload);
  };

  const chip = "chip";

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      {/* Coverage + actions */}
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={chip}>
            {t("plot.chipBeats").replace("{n}", String(beats.length))}
          </span>
          <span className={chip}>
            {t("plot.chipCovered")
              .replace("{covered}", String(covered))
              .replace("{total}", String(beats.length))}
          </span>
          <span className={chip}>
            {t(placed === 1 ? "plot.chipPlacedOne" : "plot.chipPlaced").replace(
              "{n}",
              String(placed),
            )}
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            {beats.length > 0 ? (
              <button
                type="button"
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] transition-colors ${
                  confirmClear
                    ? "border-danger text-danger"
                    : "border-edge text-muted hover:border-accent hover:text-ink"
                }`}
                onClick={() => {
                  if (!confirmClear) {
                    setConfirmClear(true);
                    return;
                  }
                  setConfirmClear(false);
                  void clear(root);
                }}
                onBlur={() => setConfirmClear(false)}
              >
                {t(confirmClear ? "plot.startOverConfirm" : "plot.startOver")}
              </button>
            ) : null}
            {suggesting ? (
              <span className="flex items-center gap-1.5 font-serif text-[11px] italic text-faint">
                <Sparkles size={12} strokeWidth={1.75} className="animate-pulse" aria-hidden />
                {t("plot.suggesting")}
              </span>
            ) : (
              <button
                type="button"
                disabled={beats.length === 0 || placeable.length === 0}
                title={t("plot.suggest")}
                className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-[11px] text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-50"
                onClick={() => void suggest(root)}
              >
                <Sparkles size={12} strokeWidth={1.75} aria-hidden />
                {t("plot.suggest")}
              </button>
            )}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {error ? <p className="mb-2 text-xs text-danger">{error}</p> : null}

        {beats.length === 0 && !loading ? (
          <div className="mx-auto max-w-lg space-y-4 pt-8 text-center">
            <p className="font-serif text-sm italic leading-6 text-faint">
              {t("plot.empty")}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className="rounded-panel border border-edge px-3 py-2 text-xs text-muted transition-colors hover:border-accent hover:text-ink"
                  onClick={() => startFrom(template)}
                >
                  {t(`plot.tm.${template.id}`)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="space-y-2">
            {beats.map((beat, index) => (
              <BeatRow
                key={beat.id}
                beat={beat}
                index={index}
                total={beats.length}
                placeable={placeable}
                assignedIds={assignedIds}
                onOpen={openDoc}
              />
            ))}
            <li>
              <AddBeatButton root={root} />
            </li>
          </ol>
        )}

        {suggestions.length > 0 ? (
          <section className="mt-4 rounded-panel border border-accent/40 bg-layer px-3 py-2.5">
            <div className="flex items-center justify-between">
              <p className="label-caps">
                {t("plot.suggestions")}
                <span className="ml-2 font-mono text-[10px] normal-case text-faint">
                  {suggestions.length}
                </span>
              </p>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="rounded border border-edge px-2 py-0.5 text-[10px] text-muted transition-colors hover:border-accent hover:text-ink"
                  onClick={() => void applyAll(root)}
                >
                  {t("plot.applyAll")}
                </button>
                <button
                  type="button"
                  className="btn-icon !h-5 !w-5 text-faint hover:!text-ink"
                  title={t("plot.dismiss")}
                  aria-label={t("plot.dismiss")}
                  onClick={clearSuggestions}
                >
                  <X size={12} strokeWidth={1.75} aria-hidden />
                </button>
              </div>
            </div>
            <ul className="mt-2 space-y-1.5">
              {suggestions.map((suggestion, index) => {
                const scene = nodes.find((node) => node.id === suggestion.documentId);
                const beat = beats.find((entry) => entry.id === suggestion.beatId);
                return (
                  <li
                    key={`${suggestion.documentId}-${index}`}
                    className="flex items-baseline gap-2 text-[11px]"
                  >
                    <span className="min-w-0 flex-1 truncate text-muted">
                      <span className="text-ink">{scene?.title ?? "…"}</span>
                      <span className="mx-1.5 text-faint">→</span>
                      <span className="text-accent">{beat?.name ?? "…"}</span>
                    </span>
                    <span className="hidden min-w-0 max-w-60 flex-1 truncate font-serif text-[10px] italic text-faint sm:block">
                      {suggestion.reason}
                    </span>
                    <button
                      type="button"
                      className="btn-icon !h-5 !w-5 shrink-0 text-faint hover:!text-accent"
                      title={t("plot.apply")}
                      aria-label={t("plot.apply")}
                      onClick={() => void applySuggestion(root, suggestion)}
                    >
                      <Check size={12} strokeWidth={2} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </section>
  );
}

/** One beat: identity, the plan, and its placed scenes. */
function BeatRow({
  beat,
  index,
  total,
  placeable,
  assignedIds,
  onOpen,
}: {
  beat: { id: string; name: string; intent: string; summary: string; documents: { id: string; title: string }[] };
  index: number;
  total: number;
  placeable: { id: string; title: string; docType: string }[];
  assignedIds: Set<string>;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const root = useProject((s) => s.current!.root);
  const move = usePlotStore((s) => s.move);
  const remove = usePlotStore((s) => s.remove);
  const assign = usePlotStore((s) => s.assign);

  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(beat.name);
  const [draftIntent, setDraftIntent] = useState(beat.intent);
  const [draftSummary, setDraftSummary] = useState(beat.summary);

  const startEditing = () => {
    setDraftName(beat.name);
    setDraftIntent(beat.intent);
    setDraftSummary(beat.summary);
    setEditing(true);
  };

  const save = () => {
    setEditing(false);
    const name = draftName.trim();
    if (!name) return;
    if (name === beat.name && draftIntent === beat.intent && draftSummary === beat.summary) {
      return;
    }
    void usePlotStore.getState().update(root, beat.id, name, draftIntent, draftSummary);
  };

  return (
    <li className="rounded-panel border border-edge bg-layer px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="w-5 shrink-0 text-right font-mono text-[10px] text-faint">
          {index + 1}
        </span>
        {editing ? (
          <input
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setEditing(false);
            }}
            className="min-w-0 flex-1 rounded border border-accent bg-transparent px-1.5 py-0.5 text-xs text-ink focus:outline-none"
            aria-label={t("plot.rename")}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
            {beat.name}
          </span>
        )}
        <span className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            className="btn-icon !h-5 !w-5 text-faint hover:!text-ink disabled:opacity-30"
            title={t("plot.up")}
            aria-label={t("plot.up")}
            disabled={index === 0}
            onClick={() => void move(root, beat.id, -1)}
          >
            <ChevronUp size={12} strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            className="btn-icon !h-5 !w-5 text-faint hover:!text-ink disabled:opacity-30"
            title={t("plot.down")}
            aria-label={t("plot.down")}
            disabled={index === total - 1}
            onClick={() => void move(root, beat.id, 1)}
          >
            <ChevronDown size={12} strokeWidth={1.75} aria-hidden />
          </button>
          {editing ? (
            <button
              type="button"
              className="btn-icon !h-5 !w-5 text-accent"
              title={t("common.save")}
              aria-label={t("common.save")}
              onClick={save}
            >
              <Check size={12} strokeWidth={2} aria-hidden />
            </button>
          ) : (
            <button
              type="button"
              className="btn-icon !h-5 !w-5 text-faint hover:!text-ink"
              title={t("plot.rename")}
              aria-label={t("plot.rename")}
              onClick={startEditing}
            >
              <Pencil size={12} strokeWidth={1.75} aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="btn-icon !h-5 !w-5 text-faint hover:!text-danger"
            title={t("common.delete")}
            aria-label={t("common.delete")}
            onClick={() => void remove(root, beat.id)}
          >
            <Trash2 size={12} strokeWidth={1.75} aria-hidden />
          </button>
        </span>
      </div>

      {editing ? (
        <div className="mt-2 space-y-1.5 pl-7">
          <input
            value={draftIntent}
            onChange={(e) => setDraftIntent(e.target.value)}
            placeholder={t("plot.intentPh")}
            aria-label={t("plot.intentLabel")}
            className="w-full input px-1.5 py-1 font-serif text-[11px] italic text-muted"
          />
          <textarea
            rows={2}
            value={draftSummary}
            onChange={(e) => setDraftSummary(e.target.value)}
            placeholder={t("plot.planPh")}
            aria-label={t("plot.planLabel")}
            className="w-full resize-none input px-1.5 py-1 text-[11px] text-muted"
          />
        </div>
      ) : (
        <div className="mt-1 space-y-0.5 pl-7">
          {beat.intent ? (
            <p className="font-serif text-[11px] italic leading-5 text-faint">
              {beat.intent}
            </p>
          ) : null}
          {beat.summary ? (
            <p className="text-[11px] leading-5 text-muted">
              <span className="font-mono text-[9px] uppercase tracking-wide text-faint">
                {t("plot.planLabel")}
              </span>{" "}
              {beat.summary}
            </p>
          ) : null}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1 pl-7">
        {beat.documents.map((doc) => (
          <span
            key={doc.id}
            className="chip group bg-layer-2"
          >
            <button
              type="button"
              className="max-w-40 truncate hover:text-ink"
              title={t("plot.openDoc")}
              onClick={() => onOpen(doc.id)}
            >
              {doc.title}
            </button>
            <button
              type="button"
              className="text-faint opacity-0 transition-opacity hover:!text-danger group-hover:opacity-100"
              title={t("plot.unassign")}
              aria-label={t("plot.unassign")}
              onClick={() => void assign(root, doc.id, null)}
            >
              <X size={10} strokeWidth={2} aria-hidden />
            </button>
          </span>
        ))}
        <PlacePicker
          options={placeable.filter((node) => !assignedIds.has(node.id))}
          onPick={(documentId) => void assign(root, documentId, beat.id)}
        />
      </div>
    </li>
  );
}

/** Minimal native select: place an unplaced scene on this beat. */
function PlacePicker({
  options,
  onPick,
}: {
  options: { id: string; title: string }[];
  onPick: (id: string) => void;
}) {
  const { t } = useI18n();
  if (options.length === 0) return null;
  return (
    <select
      className="max-w-44 cursor-pointer truncate rounded-full border border-dashed border-edge bg-transparent px-2 py-0.5 text-[10px] text-faint transition-colors hover:border-accent hover:text-muted focus:border-accent focus:outline-none"
      value=""
      aria-label={t("plot.assign")}
      onChange={(e) => {
        if (e.target.value) onPick(e.target.value);
      }}
    >
      <option value="" disabled>
        {t("plot.assign")}
      </option>
      {options.map((node) => (
        <option key={node.id} value={node.id}>
          {node.title}
        </option>
      ))}
    </select>
  );
}

/** Append an empty beat and jump straight into naming it. */
function AddBeatButton({ root }: { root: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="flex w-full items-center justify-center gap-1.5 rounded-panel border border-dashed border-edge px-3 py-2 text-[11px] text-faint transition-colors hover:border-accent hover:text-muted"
      onClick={() =>
        void usePlotStore.getState().add(root, t("plot.newBeat"))
      }
    >
      <Plus size={13} strokeWidth={1.75} aria-hidden />
      {t("plot.add")}
    </button>
  );
}
