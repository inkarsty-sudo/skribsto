import { useEffect, useMemo, useState } from "react";
import { useCodex } from "../../stores/codexStore";
import { useUI } from "../../stores/uiStore";
import type { CodexEntryType, InjectMode } from "../../types";

interface Draft {
  name: string;
  entryType: CodexEntryType;
  summary: string;
  aliases: string[];
  inject: InjectMode;
  traits: Record<string, string>;
  notes: string;
}

const TYPES: CodexEntryType[] = [
  "character",
  "location",
  "item",
  "faction",
  "subplot",
  "custom",
];
const INJECTS: { value: InjectMode; label: string }[] = [
  { value: "always", label: "Always inject into AI" },
  { value: "onMention", label: "Inject when mentioned" },
  { value: "never", label: "Never inject" },
];

const FIELD =
  "w-full border-b border-edge bg-transparent py-1.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none";

function parseAliases(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((a): a is string => typeof a === "string");
    }
  } catch {
    /* ignore */
  }
  return [];
}

function parseTraits(json: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        out[key] = typeof value === "string" ? value : JSON.stringify(value);
      }
      return out;
    }
  } catch {
    /* ignore */
  }
  return {};
}

function draftOf(entry: {
  name: string;
  entryType: CodexEntryType;
  summary: string;
  aliasesJson: string;
  injectMode: InjectMode;
  traitsJson: string;
  notes: string;
}): Draft {
  return {
    name: entry.name,
    entryType: entry.entryType,
    summary: entry.summary,
    aliases: parseAliases(entry.aliasesJson),
    inject: entry.injectMode,
    traits: parseTraits(entry.traitsJson),
    notes: entry.notes,
  };
}

/** The Story Bible entry editor: the center pane in Codex view. */
export function CodexEntryEditor() {
  const entries = useCodex((s) => s.entries);
  const links = useCodex((s) => s.links);
  const selectedId = useCodex((s) => s.selectedId);
  const create = useCodex((s) => s.create);
  const save = useCodex((s) => s.save);
  const remove = useCodex((s) => s.remove);
  const link = useCodex((s) => s.link);
  const unlink = useCodex((s) => s.unlink);
  const toast = useUI((s) => s.toast);

  const entry = useMemo(
    () => entries?.find((e) => e.id === selectedId) ?? null,
    [entries, selectedId],
  );

  const [draft, setDraft] = useState<Draft | null>(null);
  const [aliasText, setAliasText] = useState("");
  const [traitRows, setTraitRows] = useState<{ key: string; value: string }[]>([]);
  const [linkTarget, setLinkTarget] = useState("");
  const [linkLabel, setLinkLabel] = useState("related");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!entry) {
      setDraft(null);
      setConfirmDelete(false);
      return;
    }
    const next = draftOf(entry);
    setDraft(next);
    setAliasText(next.aliases.join(", "));
    setTraitRows(
      Object.entries(next.traits).map(([key, value]) => ({ key, value })),
    );
    setConfirmDelete(false);
  }, [entry?.id]);

  if (!entry || !draft) {
    return (
      <section className="flex min-w-0 flex-1 items-center justify-center bg-[var(--editor-bg)]">
        <div className="max-w-sm text-center">
          <p className="font-serif text-lg italic text-muted">
            The Story Bible is open. Add a character to begin.
          </p>
          <button
            type="button"
            className="btn-text mt-4"
            onClick={() => void create("character", "New character")}
          >
            New character
          </button>
        </div>
      </section>
    );
  }

  const current = {
    ...draft,
    aliases: splitAliases(aliasText),
    traits: traitsFromRows(traitRows),
  };
  const dirty = JSON.stringify(current) !== JSON.stringify(draftOf(entry));

  const outgoing = (links ?? []).filter((l) => l.sourceId === entry.id);
  const incoming = (links ?? []).filter((l) => l.targetId === entry.id);
  const nameOf = (id: string) =>
    entries?.find((e) => e.id === id)?.name ?? "unknown";

  const onSave = async () => {
    const ok = await save(entry.id, current);
    if (ok) toast("success", `Saved “${current.name}”.`);
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 py-10">
          <p className="text-[11px] uppercase tracking-wider text-faint">
            {entry.entryType} · {entry.filePath}
          </p>

          <input
            className="mt-2 w-full border-b border-transparent bg-transparent font-serif text-2xl tracking-tight focus:border-edge focus:outline-none"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            aria-label="Entry name"
          />

          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            <label className="flex items-baseline gap-2 text-xs text-faint">
              type
              <select
                value={draft.entryType}
                onChange={(e) =>
                  setDraft({ ...draft, entryType: e.target.value as CodexEntryType })
                }
                className="border-b border-edge bg-transparent py-0.5 text-xs text-muted focus:border-accent focus:outline-none"
              >
                {TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-baseline gap-2 text-xs text-faint">
              AI
              <select
                value={draft.inject}
                onChange={(e) =>
                  setDraft({ ...draft, inject: e.target.value as InjectMode })
                }
                className="border-b border-edge bg-transparent py-0.5 text-xs text-muted focus:border-accent focus:outline-none"
              >
                {INJECTS.map((inject) => (
                  <option key={inject.value} value={inject.value}>
                    {inject.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="mt-6 block">
            <span className="label-caps">Aliases & nicknames</span>
            <input
              className={FIELD}
              value={aliasText}
              placeholder="comma-separated"
              onChange={(e) => setAliasText(e.target.value)}
            />
          </label>

          <label className="mt-4 block">
            <span className="label-caps">Summary</span>
            <textarea
              rows={3}
              className={`${FIELD} resize-none`}
              value={draft.summary}
              placeholder="One paragraph the AI (and you) should never forget."
              onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
            />
          </label>

          <div className="mt-6">
            <span className="label-caps">Traits</span>
            <div className="mt-2 space-y-2">
              {traitRows.map((row, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    className={`${FIELD} !w-40 flex-none`}
                    value={row.key}
                    placeholder="key"
                    onChange={(e) => {
                      const next = [...traitRows];
                      next[index] = { ...row, key: e.target.value };
                      setTraitRows(next);
                    }}
                  />
                  <input
                    className={FIELD}
                    value={row.value}
                    placeholder="value"
                    onChange={(e) => {
                      const next = [...traitRows];
                      next[index] = { ...row, value: e.target.value };
                      setTraitRows(next);
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Remove trait"
                    className="shrink-0 text-faint hover:text-danger"
                    onClick={() =>
                      setTraitRows(traitRows.filter((_, i) => i !== index))
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn-text text-xs"
                onClick={() => setTraitRows([...traitRows, { key: "", value: "" }])}
              >
                Add trait
              </button>
            </div>
          </div>

          <label className="mt-6 block">
            <span className="label-caps">Notes (markdown)</span>
            <textarea
              rows={8}
              className={`${FIELD} resize-y font-mono text-xs leading-5`}
              value={draft.notes}
              placeholder="History, wounds, secrets — whatever the page needs."
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            />
          </label>

          <div className="mt-8">
            <span className="label-caps">Relationships</span>
            <ul className="mt-2 space-y-1">
              {outgoing.map((l) => (
                <li key={`${l.targetId}-${l.relationLabel}`} className="flex items-baseline gap-2 text-sm">
                  <span className="text-faint">{l.relationLabel} →</span>
                  <span className="flex-1 truncate text-muted">{nameOf(l.targetId)}</span>
                  <button
                    type="button"
                    className="text-xs text-faint hover:text-danger"
                    onClick={() => void unlink(entry.id, l.targetId, l.relationLabel)}
                  >
                    remove
                  </button>
                </li>
              ))}
              {incoming.map((l) => (
                <li key={`${l.sourceId}-${l.relationLabel}`} className="flex items-baseline gap-2 text-sm">
                  <span className="flex-1 truncate text-muted">{nameOf(l.sourceId)}</span>
                  <span className="text-faint">→ {l.relationLabel}</span>
                  <button
                    type="button"
                    className="text-xs text-faint hover:text-danger"
                    onClick={() => void unlink(l.sourceId, entry.id, l.relationLabel)}
                  >
                    remove
                  </button>
                </li>
              ))}
              {outgoing.length === 0 && incoming.length === 0 && (
                <li className="text-sm italic text-faint">
                  No relationships yet — a character alone is a stranger.
                </li>
              )}
            </ul>
            <div className="mt-3 flex items-center gap-2">
              <select
                value={linkTarget}
                onChange={(e) => setLinkTarget(e.target.value)}
                className={`${FIELD} !w-auto`}
                aria-label="Link to entry"
              >
                <option value="">link to…</option>
                {(entries ?? [])
                  .filter((e) => e.id !== entry.id)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
              </select>
              <input
                className={`${FIELD} !w-32`}
                value={linkLabel}
                placeholder="label"
                onChange={(e) => setLinkLabel(e.target.value)}
                aria-label="Relationship label"
              />
              <button
                type="button"
                className="btn-ghost shrink-0 !px-2.5 !py-1 text-xs"
                disabled={!linkTarget || !linkLabel.trim()}
                onClick={() => {
                  void link(entry.id, linkTarget, linkLabel.trim());
                  setLinkTarget("");
                }}
              >
                Link
              </button>
            </div>
          </div>

          <div className="mt-10 flex items-center gap-3 border-t border-edge pt-4">
            <button type="button" className="btn-primary" disabled={!dirty} onClick={() => void onSave()}>
              {dirty ? "Save entry" : "Saved"}
            </button>
            <button
              type="button"
              className={`btn-text text-xs ${confirmDelete ? "!text-danger" : ""}`}
              onClick={() => {
                if (confirmDelete) {
                  void remove(entry.id);
                } else {
                  setConfirmDelete(true);
                }
              }}
            >
              {confirmDelete ? "Delete forever?" : "Delete entry"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function splitAliases(text: string): string[] {
  return text
    .split(",")
    .map((alias) => alias.trim())
    .filter((alias) => alias.length > 0);
}

function traitsFromRows(rows: { key: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (row.key.trim()) out[row.key.trim()] = row.value;
  }
  return out;
}
