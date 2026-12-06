/**
 * The spellcheck control in the editor header: enable toggle, the current
 * document's misspellings with click-to-fix suggestions (or ignore here /
 * add to dictionary), dictionary language picker (every pair ships inside
 * the app — see src/assets/dictionaries), dictionary status and the
 * personal-dictionary escape hatch.
 */
import { useEffect, useRef, useState } from "react";
import { Check, SpellCheck } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  SPELL_LANGS,
  matchCase,
  spellContext,
  wordsIn,
} from "../../lib/spellcheck";
import { useProject } from "../../stores/projectStore";
import { useSpellStore } from "../../stores/spellStore";
import { getView } from "./viewRegistry";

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
  const ignoreHere = useSpellStore((s) => s.ignoreHere);
  const ignore = useSpellStore((s) => s.ignore);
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

  /** Top corrections for a flagged word, straight from the dictionary. */
  const suggestionsFor = (word: string): string[] => {
    const typo = spellContext.current.typo;
    if (!typo) return [];
    return typo.suggest(word, 6).filter((s) => s.toLowerCase() !== word).slice(0, 3);
  };

  /** Replace every occurrence of the word in the open document. */
  const replaceAll = (word: string, suggestion: string) => {
    if (!selectedId) return;
    const view = getView(selectedId);
    if (!view) return;
    const spans: Array<{ from: number; to: number; word: string }> = [];
    view.state.doc.descendants((node, pos) => {
      if (!node.isText) return true;
      for (const span of wordsIn(node.text ?? "", pos, () => false)) {
        if (span.word.toLowerCase() === word) spans.push(span);
      }
      return true;
    });
    if (spans.length === 0) return;
    let tr = view.state.tr;
    for (const span of spans.reverse()) {
      tr = tr.insertText(matchCase(span.word, suggestion), span.from, span.to);
    }
    view.dispatch(tr);
  };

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
              {(issues?.length ?? 0) === 0 ? (
                <p className="px-1.5 text-[11px] text-faint">
                  {t("spell.noIssues")}
                </p>
              ) : (
                <ul className="max-h-36 overflow-y-auto">
                  {(issues ?? []).map((issue) => (
                    <li
                      key={issue.word}
                      className="rounded px-1.5 py-1 hover:bg-layer-2"
                    >
                      <div className="flex items-baseline gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-sm text-danger">
                          {issue.word}
                        </span>
                        <span className="shrink-0 text-[10px] text-faint">
                          ×{issue.count}
                        </span>
                      </div>
                      {suggestionsFor(issue.word).length > 0 && (
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {suggestionsFor(issue.word).map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              className="chip !px-1.5 !py-0.5 text-[11px]"
                              onClick={() =>
                                replaceAll(issue.word, suggestion)
                              }
                            >
                              {suggestion}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
                        <button
                          type="button"
                          className="text-[11px] text-muted hover:text-ink"
                          onClick={() => {
                            if (selectedId) ignoreHere(selectedId, issue.word);
                          }}
                        >
                          {t("spell.ignoreHere")}
                        </button>
                        <button
                          type="button"
                          className="text-[11px] text-muted hover:text-ink"
                          onClick={() => {
                            if (root) void ignore(root, issue.word);
                          }}
                        >
                          {t("spell.addToDictionary")}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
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