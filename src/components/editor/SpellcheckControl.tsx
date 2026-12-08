/**
 * The spellcheck control in the editor header: enable toggle, the current
 * document's misspellings (click a word → the suggestions popover with
 * ignore-once / add-to-dictionary), dictionary language picker (every
 * pair ships inside the app — see src/assets/dictionaries), dictionary
 * status and the personal-dictionary escape hatch.
 */
import { useEffect, useRef, useState } from "react";
import { Check, SpellCheck } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { SPELL_LANGS } from "../../lib/spellcheck";
import { useProject } from "../../stores/projectStore";
import { useSpellStore } from "../../stores/spellStore";
import { SpellIssuesList } from "./SpellIssuesList";

export function SpellcheckControl() {
  const { t } = useI18n();
  const root = useProject((s) => s.current?.root ?? null);
  const selectedId = useProject((s) => s.selectedId);
  const enabled = useSpellStore((s) => s.enabled);
  const lang = useSpellStore((s) => s.lang);
  const status = useSpellStore((s) => s.status);
  const ignores = useSpellStore((s) => s.ignores);
  const issues = useSpellStore((s) =>
    selectedId ? s.issuesByDoc[selectedId] : undefined,
  );
  const setEnabled = useSpellStore((s) => s.setEnabled);
  const setLanguage = useSpellStore((s) => s.setLanguage);
  const clearIgnores = useSpellStore((s) => s.clearIgnores);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className={`btn-icon !h-6 !w-6 ${enabled ? "text-accent" : "text-faint"}`}
        title={t("spell.label")}
        aria-label={t("spell.label")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <SpellCheck className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && root && (
        <div className="absolute right-0 top-7 z-50 w-60 rounded-lg border border-edge bg-layer p-2 shadow-panel">
          <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm text-ink hover:bg-layer-2">
            <input
              type="checkbox"
              className="h-3.5 w-3.5"
              checked={enabled}
              onChange={(e) => void setEnabled(root, e.target.checked)}
            />
            <span className="min-w-0 flex-1 truncate">{t("spell.enable")}</span>
          </label>

          {enabled && status === "ready" && (
            <>
              <p className="label-caps truncate px-1.5 pb-1 pt-2">
                {t("spell.issues").replace("{n}", String(issues?.length ?? 0))}
              </p>
              <SpellIssuesList issues={issues ?? []} docId={selectedId} />
            </>
          )}

          <p className="label-caps px-1.5 pb-1 pt-2">{t("spell.language")}</p>
          <ul className="max-h-48 overflow-y-auto">
            {SPELL_LANGS.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-layer-2 ${
                    l.id === lang ? "text-ink" : "text-muted"
                  }`}
                  onClick={() => void setLanguage(root, l.id)}
                >
                  <span className="min-w-0 flex-1 truncate">{l.label}</span>
                  {l.id === lang && (
                    <Check
                      className="h-3 w-3 shrink-0 text-accent"
                      aria-hidden
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>

          <p className="truncate px-1.5 pt-2 text-[11px] text-faint">
            {status === "downloading"
              ? t("spell.statusDownloading")
              : status === "error"
                ? t("spell.statusError")
                : t("spell.statusReady")}
          </p>
          {ignores.length > 0 && (
            <button
              type="button"
              className="mt-1 block w-full truncate rounded px-1.5 py-1 text-left text-[11px] text-faint hover:text-muted"
              title={t("spell.clearIgnores")}
              onClick={() => void clearIgnores(root)}
            >
              {t("spell.ignoresCount").replace("{n}", String(ignores.length))}
            </button>
          )}
        </div>
      )}
    </div>
  );
}