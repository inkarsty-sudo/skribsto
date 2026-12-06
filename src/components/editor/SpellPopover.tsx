/**
 * The spellcheck suggestions popover: opens when a wavy-underlined word is
 * left- OR right-clicked, offers the dictionary's corrections plus two
 * escape hatches — "ignore only here" (this document, local) and "add to
 * dictionary" (the project's personal dictionary). Fixed-position so it
 * can sit over any pane; closes on outside click and Escape.
 */
import { useEffect, useRef } from "react";
import type { Editor } from "@tiptap/core";
import { X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useSpellStore } from "../../stores/spellStore";

const WIDTH = 224;

export function SpellPopover({ editor }: { editor: Editor | null }) {
  const { t } = useI18n();
  const popover = useSpellStore((s) => s.popover);
  const closePopover = useSpellStore((s) => s.closePopover);
  const ignore = useSpellStore((s) => s.ignore);
  const ignoreHere = useSpellStore((s) => s.ignoreHere);
  const ignoreOnce = useSpellStore((s) => s.ignoreOnce);
  const docId = useProject((s) => s.selectedId);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) closePopover();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePopover();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [popover, closePopover]);

  if (!popover || !editor) return null;

  const replace = (suggestion: string) => {
    editor
      .chain()
      .focus()
      .insertContentAt({ from: popover.from, to: popover.to }, suggestion)
      .run();
    closePopover();
  };

  const left = Math.max(
    8,
    Math.min(popover.x, window.innerWidth - WIDTH - 8),
  );
  const top = Math.max(8, Math.min(popover.y, window.innerHeight - 280));

  return (
    <div
      ref={rootRef}
      className="fixed z-50 rounded-lg border border-edge bg-layer p-2 shadow-panel"
      style={{ left, top, width: WIDTH }}
      role="dialog"
      aria-label={t("spell.dialog")}
    >
      <div className="flex items-center gap-2 px-1 pb-1">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-danger">
          {popover.word}
        </span>
        <button
          type="button"
          className="btn-icon !h-5 !w-5"
          aria-label={t("spell.close")}
          onClick={closePopover}
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      </div>
      {popover.suggestions.length === 0 ? (
        <p className="px-1 pb-1 text-[11px] text-faint">
          {t("spell.noSuggestions")}
        </p>
      ) : (
        <ul className="max-h-40 overflow-y-auto">
          {popover.suggestions.map((suggestion) => (
            <li key={suggestion}>
              <button
                type="button"
                className="block w-full truncate rounded px-1.5 py-1 text-left text-sm text-ink hover:bg-layer-2"
                onClick={() => replace(suggestion)}
              >
                {suggestion}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1 flex flex-col gap-0.5 border-t border-edge pt-1">
        <button
          type="button"
          className="block w-full truncate rounded px-1.5 py-1 text-left text-[11px] text-muted hover:bg-layer-2 hover:text-ink"
          onClick={() => {
            if (docId) ignoreOnce(docId, popover.from);
            closePopover();
          }}
        >
          {t("spell.ignoreOnce")}
        </button>
        <button
          type="button"
          className="block w-full truncate rounded px-1.5 py-1 text-left text-[11px] text-muted hover:bg-layer-2 hover:text-ink"
          onClick={() => {
            if (docId) ignoreHere(docId, popover.word);
            closePopover();
          }}
        >
          {t("spell.ignoreHere")}
        </button>
        <button
          type="button"
          className="block w-full truncate rounded px-1.5 py-1 text-left text-[11px] text-muted hover:bg-layer-2 hover:text-ink"
          onClick={() => {
            const root = useProject.getState().current?.root;
            if (root) void ignore(root, popover.word);
            closePopover();
          }}
        >
          {t("spell.addToDictionary")}
        </button>
      </div>
    </div>
  );
}