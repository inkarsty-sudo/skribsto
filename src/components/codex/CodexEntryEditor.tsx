import { useEffect, useMemo, useState } from "react";
import { Check, Image as ImageIcon, Link2, Plus, Trash2, X } from "lucide-react";
import { useCodex } from "../../stores/codexStore";
import { open as openImageDialog } from "@tauri-apps/plugin-dialog";
import { clearCodexImage, setCodexImage } from "../../lib/tauri";
import {
  fetchEntryImage,
  invalidateEntryImage,
} from "../../lib/entryImages";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { useI18n } from "../../lib/i18n";
import { entryMentions, formatTauriError } from "../../lib/tauri";
import type { CodexEntryType, EntryAppearance, InjectMode } from "../../types";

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
  "rule",
  "promise",
  "custom",
];
const INJECTS: { value: InjectMode; labelKey: string }[] = [
  { value: "always", labelKey: "codex.inject.always" },
  { value: "onMention", labelKey: "codex.inject.onMention" },
  { value: "never", labelKey: "codex.inject.never" },
];

const FIELD =
  "w-full input-underline py-1.5 text-sm text-ink placeholder:text-faint";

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
  const { t } = useI18n();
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
  const [appearances, setAppearances] = useState<EntryAppearance[] | null>(null);
  const [appearancesError, setAppearancesError] = useState<string | null>(null);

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

  // The appearance map: where this entry shows up across the whole book.
  // Scanned locally from the .md files; refreshed whenever the entry opens.
  useEffect(() => {
    if (!entry) {
      setAppearances(null);
      setAppearancesError(null);
      return;
    }
    const root = useProject.getState().current?.root;
    if (!root) return;
    let cancelled = false;
    setAppearances(null);
    setAppearancesError(null);
    void entryMentions(root, entry.id).then(
      (report) => {
        if (!cancelled) setAppearances(report);
      },
      (err) => {
        if (!cancelled) setAppearancesError(formatTauriError(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [entry?.id]);

  // The attached image (portrait/map) as a data URL, refetched when the
  // entry or its image changes.
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  useEffect(() => {
    const root = useProject.getState().current?.root;
    if (!entry?.imagePath || !root) {
      setImageUrl(null);
      return;
    }
    let cancelled = false;
    void fetchEntryImage(root, entry.id).then(
      (url) => {
        if (!cancelled) setImageUrl(url);
      },
      () => {
        if (!cancelled) setImageUrl(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [entry?.id, entry?.imagePath]);

  if (!entry || !draft) {
    return (
      <section className="flex min-w-0 flex-1 items-center justify-center bg-[var(--editor-bg)]">
        <div className="max-w-sm text-center">
          <p className="font-serif text-lg italic text-muted">
            {t("codex.emptyEditor")}
          </p>
          <button
            type="button"
            className="btn-text mt-4"
            onClick={() => void create("character", t("codex.newCharacter"))}
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t("codex.newCharacter")}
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
    entries?.find((e) => e.id === id)?.name ?? t("codex.unknown");
  const totalMentions = (appearances ?? []).reduce(
    (sum, appearance) => sum + appearance.count,
    0,
  );

  const onSave = async () => {
    const ok = await save(entry.id, current);
    if (ok)
      toast("success", t("codex.savedToast").replace("{name}", current.name));
  };

  const onPickImage = async () => {
    const root = useProject.getState().current?.root;
    if (!root) return;
    const picked = await openImageDialog({
      multiple: false,
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] },
      ],
    });
    if (!picked || Array.isArray(picked)) return;
    try {
      const updated = await setCodexImage(root, entry.id, picked);
      invalidateEntryImage(root, entry.id);
      setImageUrl(await fetchEntryImage(root, entry.id));
      await useCodex.getState().load();
      // The list refresh replaces `entry`; keep the draft's other fields.
      if (updated.imagePath) {
        toast("success", t("codex.imageToast"));
      }
    } catch (err) {
      toast("error", formatTauriError(err));
    }
  };

  const onClearImage = async () => {
    const root = useProject.getState().current?.root;
    if (!root) return;
    try {
      await clearCodexImage(root, entry.id);
      invalidateEntryImage(root, entry.id);
      setImageUrl(null);
      await useCodex.getState().load();
      toast("success", t("codex.imageRemovedToast"));
    } catch (err) {
      toast("error", formatTauriError(err));
    }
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
            aria-label={t("codex.ariaEntryName")}
          />

          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            <label className="flex items-baseline gap-2 text-xs text-faint">
              {t("codex.typeWord")}
              <select
                value={draft.entryType}
                onChange={(e) =>
                  setDraft({ ...draft, entryType: e.target.value as CodexEntryType })
                }
                className="input-underline py-0.5 text-xs text-muted"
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
                className="input-underline py-0.5 text-xs text-muted"
              >
                {INJECTS.map((inject) => (
                  <option key={inject.value} value={inject.value}>
                    {t(inject.labelKey)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-6">
            <span className="label-caps">{t("codex.image")}</span>
            <div className="mt-2 flex items-start gap-3">
              <div
                className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded border border-edge bg-layer-2"
                aria-hidden={!imageUrl}
              >
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <ImageIcon className="h-5 w-5 text-faint" aria-hidden />
                )}
              </div>
              <div className="flex min-w-0 flex-col items-start gap-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="btn-ghost !px-2.5 !py-1.5 !text-xs"
                    onClick={() => void onPickImage()}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    {t("codex.chooseImage")}
                  </button>
                  {entry.imagePath ? (
                    <button
                      type="button"
                      className="btn-text !text-xs"
                      onClick={() => void onClearImage()}
                    >
                      {t("codex.removeImage")}
                    </button>
                  ) : null}
                </div>
                <p className="text-[10px] leading-4 text-faint">
                  {t("codex.imageHint")}
                </p>
              </div>
            </div>
          </div>

          <label className="mt-6 block">
            <span className="label-caps">{t("codex.aliases")}</span>
            <input
              className={FIELD}
              value={aliasText}
              placeholder={t("codex.aliasesPh")}
              onChange={(e) => setAliasText(e.target.value)}
            />
          </label>

          <label className="mt-4 block">
            <span className="label-caps">{t("codex.summary")}</span>
            <textarea
              rows={3}
              className={`${FIELD} resize-none`}
              value={draft.summary}
              placeholder={t("codex.summaryPh")}
              onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
            />
          </label>

          <div className="mt-6">
            <span className="label-caps">{t("codex.traits")}</span>
            <div className="mt-2 space-y-2">
              {traitRows.map((row, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    className={`${FIELD} !w-40 flex-none`}
                    value={row.key}
                    placeholder={t("codex.keyPh")}
                    onChange={(e) => {
                      const next = [...traitRows];
                      next[index] = { ...row, key: e.target.value };
                      setTraitRows(next);
                    }}
                  />
                  <input
                    className={FIELD}
                    value={row.value}
                    placeholder={t("codex.valuePh")}
                    onChange={(e) => {
                      const next = [...traitRows];
                      next[index] = { ...row, value: e.target.value };
                      setTraitRows(next);
                    }}
                  />
                  <button
                    type="button"
                    aria-label={t("codex.removeTrait")}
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
                className="btn-icon !h-6 !w-6"
                title={t("codex.addTrait")}
                aria-label={t("codex.addTrait")}
                onClick={() => setTraitRows([...traitRows, { key: "", value: "" }])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          </div>

          <label className="mt-6 block">
            <span className="label-caps">{t("codex.notesMarkdown")}</span>
            <textarea
              rows={8}
              className={`${FIELD} resize-y font-mono text-xs leading-5`}
              value={draft.notes}
              placeholder={t("codex.notesPh")}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            />
          </label>

          <div className="mt-8">
            <span className="label-caps">{t("codex.relationships")}</span>
            <ul className="mt-2 space-y-1">
              {outgoing.map((l) => (
                <li key={`${l.targetId}-${l.relationLabel}`} className="flex items-baseline gap-2 text-sm">
                  <span className="text-faint">{l.relationLabel} →</span>
                  <span className="flex-1 truncate text-muted">{nameOf(l.targetId)}</span>
                  <button
                    type="button"
                    className="text-faint transition-colors hover:text-danger"
                    onClick={() => void unlink(entry.id, l.targetId, l.relationLabel)}
                    title={t("codex.removeLink")}
                    aria-label={t("codex.removeLink")}
                  >
                    <X size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                </li>
              ))}
              {incoming.map((l) => (
                <li key={`${l.sourceId}-${l.relationLabel}`} className="flex items-baseline gap-2 text-sm">
                  <span className="flex-1 truncate text-muted">{nameOf(l.sourceId)}</span>
                  <span className="text-faint">→ {l.relationLabel}</span>
                  <button
                    type="button"
                    className="text-faint transition-colors hover:text-danger"
                    onClick={() => void unlink(l.sourceId, entry.id, l.relationLabel)}
                    title={t("codex.removeLink")}
                    aria-label={t("codex.removeLink")}
                  >
                    <X size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                </li>
              ))}
              {outgoing.length === 0 && incoming.length === 0 && (
                <li className="text-sm italic text-faint">
                  {t("codex.noRelationships")}
                </li>
              )}
            </ul>
            <div className="mt-3 flex items-center gap-2">
              <select
                value={linkTarget}
                onChange={(e) => setLinkTarget(e.target.value)}
                className={`${FIELD} !w-auto`}
                aria-label={t("codex.ariaLinkTo")}
              >
                <option value="">{t("codex.linkTo")}</option>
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
                placeholder={t("codex.linkLabel")}
                onChange={(e) => setLinkLabel(e.target.value)}
                aria-label={t("codex.ariaRelLabel")}
              />
              <button
                type="button"
                className="btn-ghost shrink-0 !px-2.5 !py-1.5"
                disabled={!linkTarget || !linkLabel.trim()}
                title={t("codex.linkTip")}
                aria-label={t("codex.linkTip")}
                onClick={() => {
                  void link(entry.id, linkTarget, linkLabel.trim());
                  setLinkTarget("");
                }}
              >
                <Link2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>

          <div className="mt-8">
            <span className="label-caps flex items-baseline justify-between">
              {t("codex.mentions")}
              {appearances && appearances.length > 0 ? (
                <span className="font-mono text-[10px] normal-case text-faint">
                  {t("codex.mentionsSummary")
                    .replace("{count}", String(totalMentions))
                    .replace("{docs}", String(appearances.length))}
                </span>
              ) : null}
            </span>
            {appearancesError ? (
              <p className="mt-1.5 text-xs text-danger">{appearancesError}</p>
            ) : appearances === null ? (
              <p className="mt-1.5 font-serif text-sm italic text-faint">
                {t("codex.mentionsReading")}
              </p>
            ) : appearances.length === 0 ? (
              <p className="mt-1.5 font-serif text-sm italic leading-6 text-faint">
                {t("codex.mentionsEmpty")}
              </p>
            ) : (
              <ul className="mt-2 max-h-56 space-y-0.5 overflow-y-auto pr-1">
                {appearances.map((appearance) => (
                  <li key={appearance.docId}>
                    <button
                      type="button"
                      className="flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left text-sm transition-colors hover:bg-layer-2"
                      title={t("codex.jumpToDoc")}
                      onClick={() => {
                        useUI.getState().setViewMode("editor");
                        void useProject.getState().select(appearance.docId);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate text-muted">
                        {appearance.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-faint">
                        {appearance.count}×
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-10 flex items-center gap-3 border-t border-edge pt-4">
            <button
              type="button"
              className="btn-primary !px-3"
              disabled={!dirty}
              title={dirty ? t("codex.saveEntry") : t("codex.savedState")}
              aria-label={dirty ? t("codex.saveEntry") : t("codex.savedState")}
              onClick={() => void onSave()}
            >
              <Check className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              className={`btn-icon ${confirmDelete ? "!text-danger" : ""}`}
              title={
                confirmDelete ? t("binder.purgeSure") : t("codex.deleteEntry")
              }
              aria-label={t("codex.deleteEntry")}
              onClick={() => {
                if (confirmDelete) {
                  void remove(entry.id);
                } else {
                  setConfirmDelete(true);
                }
              }}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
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
