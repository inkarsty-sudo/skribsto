/**
 * The Knowledge & Secrets Engine: a who-knows-what matrix.
 *
 * Rows are tracked secrets, facts and foreshadows; columns are the
 * characters of the Story Bible; a cell is one character's stance on one
 * item. Clicking a cell cycles it — unknown → suspects → knows → unknown —
 * and the detail strip below records *where* a reveal happened.
 *
 * "Unknown" is the absence of a row, not a value: the matrix stays honest
 * and the common case (nobody knows yet) costs nothing. Read-only against
 * the prose: nothing here reads the manuscript; the Continuity Guardian
 * will consult this table in a later batch.
 */
import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useCodex } from "../../stores/codexStore";
import { useKnowledge } from "../../stores/knowledgeStore";
import type { KnowledgeCell, KnowledgeItem, KnowledgeKind } from "../../types";

const FIELD =
  "w-full border-b border-edge bg-transparent py-1.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none";

const KIND_ORDER: KnowledgeKind[] = ["secret", "fact", "foreshadow"];

// Local on purpose: kind labels stay with the view that renders them.
const KIND_COLOR: Record<KnowledgeKind, string> = {
  secret: "var(--danger)",
  fact: "var(--ink-muted)",
  foreshadow: "var(--warning)",
};

const STATUS_COLOR: Record<string, string> = {
  suspects: "var(--warning)",
  knows: "var(--success)",
};

export function KnowledgeView() {
  const { t } = useI18n();
  const entries = useCodex((s) => s.entries);
  const matrix = useKnowledge((s) => s.matrix);
  const busy = useKnowledge((s) => s.busy);
  const load = useKnowledge((s) => s.load);
  const createItem = useKnowledge((s) => s.createItem);
  const updateItem = useKnowledge((s) => s.updateItem);
  const removeItem = useKnowledge((s) => s.removeItem);
  const setStatus = useKnowledge((s) => s.setStatus);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<KnowledgeKind>("secret");
  const [summary, setSummary] = useState("");

  // The matrix lives in the project DB; pull it once when the view opens.
  useEffect(() => {
    if (matrix === null) void load();
  }, [matrix, load]);

  const characters = useMemo(
    () =>
      (entries ?? [])
        .filter((e) => e.entryType === "character")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [entries],
  );

  const items = matrix?.items ?? [];
  const states = matrix?.states ?? {};
  const selectedItem =
    items.find((i) => i.id === selectedId) ?? null;

  const knownCount = useMemo(() => {
    let n = 0;
    for (const byItem of Object.values(states)) {
      for (const cell of Object.values(byItem)) {
        if (cell.status === "knows") n += 1;
      }
    }
    return n;
  }, [states]);

  const suspectCount = useMemo(() => {
    let n = 0;
    for (const byItem of Object.values(states)) {
      for (const cell of Object.values(byItem)) {
        if (cell.status === "suspects") n += 1;
      }
    }
    return n;
  }, [states]);

  const chip =
    "rounded-full border border-edge px-2 py-0.5 font-mono text-[10px] text-muted";

  const openCreate = () => {
    setEditingId(null);
    setTitle("");
    setKind("secret");
    setSummary("");
    setFormOpen(true);
  };

  const openEdit = (item: KnowledgeItem) => {
    setEditingId(item.id);
    setTitle(item.title);
    setKind(item.kind);
    setSummary(item.summary);
    setFormOpen(true);
  };

  const submitForm = async () => {
    if (title.trim().length === 0) return;
    if (editingId !== null) {
      const ok = await updateItem(editingId, title, kind, summary);
      if (ok) setFormOpen(false);
      return;
    }
    const created = await createItem(title, kind, summary);
    if (created !== null) {
      setSelectedId(created.id);
      setFormOpen(false);
    }
  };

  const cycle = (itemId: string, characterId: string, cell: KnowledgeCell | undefined) => {
    if (cell === undefined) {
      void setStatus(itemId, characterId, "suspects", "");
    } else if (cell.status === "suspects") {
      void setStatus(itemId, characterId, "knows", cell.revealedIn);
    } else {
      void setStatus(itemId, characterId, null);
    }
  };

  const remove = async (item: KnowledgeItem) => {
    if (!window.confirm(t("knowledge.confirmDelete"))) return;
    await removeItem(item.id);
    if (selectedId === item.id) setSelectedId(null);
  };

  if (entries !== null && characters.length === 0) {
    return (
      <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
        <div className="flex min-h-0 flex-1 items-center justify-center px-6">
          <p className="max-w-sm text-center font-serif text-sm italic text-faint">
            {t("knowledge.noCharacters")}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      {/* Summary chips + add control */}
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={chip}>
            {t("knowledge.chipItems").replace("{n}", String(items.length))}
          </span>
          <span className={chip}>
            {t("knowledge.chipKnown").replace("{n}", String(knownCount))}
          </span>
          <span className={chip}>
            {t("knowledge.chipSuspects").replace("{n}", String(suspectCount))}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            className="btn-ghost flex items-center gap-1.5 px-2 py-1 text-[11px]"
            onClick={openCreate}
          >
            <Plus size={12} strokeWidth={2} aria-hidden />
            {t("knowledge.add")}
          </button>
        </div>

        {formOpen ? (
          <div className="mt-2 flex flex-wrap items-end gap-3 border-t border-edge pt-2">
            <label className="flex min-w-48 flex-1 flex-col gap-0.5">
              <span className="label-caps text-faint">
                {t("knowledge.titleLabel")}
              </span>
              <input
                className={FIELD}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("knowledge.titlePh")}
                autoFocus
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="label-caps text-faint">
                {t(`knowledge.kind.${kind}`)}
              </span>
              <select
                className={FIELD}
                value={kind}
                onChange={(e) => setKind(e.target.value as KnowledgeKind)}
              >
                {KIND_ORDER.map((k) => (
                  <option key={k} value={k}>
                    {t(`knowledge.kind.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-48 flex-[2] flex-col gap-0.5">
              <span className="label-caps text-faint">
                {t("knowledge.summaryLabel")}
              </span>
              <input
                className={FIELD}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder={t("knowledge.summaryPh")}
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-primary px-3 py-1 text-[11px]"
                disabled={busy || title.trim().length === 0}
                onClick={() => void submitForm()}
              >
                {t("knowledge.save")}
              </button>
              <button
                type="button"
                className="btn-ghost px-2 py-1 text-[11px]"
                onClick={() => setFormOpen(false)}
              >
                {t("knowledge.cancel")}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* The matrix */}
      {items.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6">
          <p className="max-w-sm text-center font-serif text-sm italic text-faint">
            {t("knowledge.noItems")}
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="label-caps sticky left-0 z-10 border-b border-edge bg-[var(--editor-bg)] px-3 py-2 text-left font-normal text-faint">
                  {t("knowledge.itemLabel")}
                </th>
                {characters.map((ch) => (
                  <th
                    key={ch.id}
                    className="border-b border-edge px-2 py-2 text-center font-normal"
                    title={ch.name}
                  >
                    <span className="block max-w-24 truncate text-[11px] text-muted">
                      {ch.name}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const selected = item.id === selectedId;
                return (
                  <tr key={item.id} className={selected ? "bg-layer" : undefined}>
                    <td className="sticky left-0 z-10 max-w-64 border-b border-edge bg-[var(--editor-bg)] px-3 py-2">
                      <button
                        type="button"
                        className="block w-full text-left"
                        onClick={() =>
                          setSelectedId(selected ? null : item.id)
                        }
                      >
                        <span className="flex items-baseline gap-1.5">
                          <span
                            className="shrink-0 rounded-full border px-1.5 py-px font-mono text-[9px] uppercase tracking-wider"
                            style={{
                              color: KIND_COLOR[item.kind],
                              borderColor: KIND_COLOR[item.kind],
                            }}
                          >
                            {t(`knowledge.kind.${item.kind}`)}
                          </span>
                          <span className="min-w-0 truncate text-[13px] text-ink">
                            {item.title}
                          </span>
                        </span>
                        {item.summary.trim() ? (
                          <span className="mt-0.5 block truncate font-serif text-[11px] italic text-faint">
                            {item.summary}
                          </span>
                        ) : null}
                      </button>
                    </td>
                    {characters.map((ch) => {
                      const cell = states[ch.id]?.[item.id];
                      const label =
                        cell === undefined
                          ? t("knowledge.status.unknown")
                          : t(`knowledge.status.${cell.status}`);
                      const where =
                        cell !== undefined && cell.revealedIn.trim()
                          ? ` · ${cell.revealedIn}`
                          : "";
                      return (
                        <td
                          key={ch.id}
                          className="border-b border-edge px-2 py-1 text-center"
                        >
                          <button
                            type="button"
                            className="mx-auto flex h-8 w-8 items-center justify-center rounded transition-colors hover:bg-layer-2"
                            title={`${ch.name} — ${label}${where}`}
                            aria-label={`${ch.name} — ${label}${where}`}
                            onClick={() => cycle(item.id, ch.id, cell)}
                          >
                            {cell === undefined ? (
                              <span className="font-mono text-[11px] text-faint">
                                ·
                              </span>
                            ) : cell.status === "suspects" ? (
                              <span
                                className="h-3 w-3 rounded-full border-2"
                                style={{ borderColor: STATUS_COLOR.suspects }}
                              />
                            ) : (
                              <span
                                className="h-3 w-3 rounded-full"
                                style={{ backgroundColor: STATUS_COLOR.knows }}
                              />
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Detail strip for the selected item */}
      {selectedItem !== null ? (
        <div className="shrink-0 border-t border-edge px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span
              className="shrink-0 rounded-full border px-1.5 py-px font-mono text-[9px] uppercase tracking-wider"
              style={{
                color: KIND_COLOR[selectedItem.kind],
                borderColor: KIND_COLOR[selectedItem.kind],
              }}
            >
              {t(`knowledge.kind.${selectedItem.kind}`)}
            </span>
            <span className="text-sm text-ink">{selectedItem.title}</span>
            {selectedItem.summary.trim() ? (
              <span className="min-w-0 flex-1 truncate font-serif text-[11px] italic text-faint">
                {selectedItem.summary}
              </span>
            ) : (
              <span className="flex-1" />
            )}
            <button
              type="button"
              className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px]"
              onClick={() => openEdit(selectedItem)}
            >
              <Pencil size={11} strokeWidth={2} aria-hidden />
              {t("knowledge.edit")}
            </button>
            <button
              type="button"
              className="btn-ghost flex items-center gap-1 px-2 py-0.5 text-[11px]"
              onClick={() => void remove(selectedItem)}
            >
              <X size={11} strokeWidth={2} aria-hidden />
              {t("knowledge.delete")}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {characters
              .filter((ch) => states[ch.id]?.[selectedItem.id] !== undefined)
              .map((ch) => {
                const cell = states[ch.id][selectedItem.id];
                return (
                  <span
                    key={ch.id}
                    className="flex items-center gap-1.5 rounded-full border border-edge px-2 py-1"
                  >
                    <span className="max-w-28 truncate text-[11px] text-muted">
                      {ch.name}
                    </span>
                    <span
                      className="shrink-0 rounded-full px-1.5 py-px font-mono text-[9px] uppercase tracking-wider"
                      style={{
                        color: STATUS_COLOR[cell.status],
                        border: `1px solid ${STATUS_COLOR[cell.status]}`,
                      }}
                    >
                      {t(`knowledge.status.${cell.status}`)}
                    </span>
                    <input
                      className="w-28 border-b border-edge bg-transparent text-[11px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                      defaultValue={cell.revealedIn}
                      placeholder={t("knowledge.revealedIn")}
                      aria-label={`${t("knowledge.revealedIn")} — ${ch.name}`}
                      onBlur={(e) => {
                        const next = e.target.value.trim();
                        if (next !== cell.revealedIn) {
                          void setStatus(
                            selectedItem.id,
                            ch.id,
                            cell.status,
                            next,
                          );
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="text-faint transition-colors hover:text-ink"
                      title={t("knowledge.status.unknown")}
                      aria-label={`${t("knowledge.status.unknown")} — ${ch.name}`}
                      onClick={() =>
                        void setStatus(selectedItem.id, ch.id, null)
                      }
                    >
                      <X size={11} strokeWidth={2} aria-hidden />
                    </button>
                  </span>
                );
              })}
          </div>
        </div>
      ) : null}
    </section>
  );
}