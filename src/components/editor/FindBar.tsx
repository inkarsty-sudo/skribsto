/**
 * Find & replace bar (roadmap item 97) — the floating panel behind
 * mod+f. Counts and highlighting come from the editor's find extension;
 * this component is pure UI: inputs, match counter, navigation, and the
 * two replace actions (Replace-all confirms with its count up front).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import type { Editor } from "@tiptap/core";
import { currentMatch } from "../../lib/findReplace";
import { useI18n } from "../../lib/i18n";
import { useUI } from "../../stores/uiStore";
import { findPluginKey } from "./findExtension";

export function FindBar({ editor }: { editor: Editor | null }) {
  const open = useUI((s) => s.findOpen);
  const setOpen = useUI((s) => s.setFindOpen);
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [, setTick] = useState(0);

  // Match counts move with every transaction — re-render on each.
  useEffect(() => {
    if (!editor || !open) return;
    const bump = () => setTick((n) => n + 1);
    editor.on("transaction", bump);
    return () => {
      editor.off("transaction", bump);
    };
  }, [editor, open]);

  // Opening focuses and selects the query; closing clears the highlights.
  useEffect(() => {
    if (!editor) return;
    if (open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else {
      editor.commands.closeFind();
    }
  }, [open, editor]);

  // Push edits into the plugin (matches recompute there).
  useEffect(() => {
    if (!editor || !open) return;
    editor.commands.setFindQuery(query, caseSensitive);
  }, [editor, open, query, caseSensitive]);

  if (!editor || !open) return null;

  const findState = findPluginKey.getState(editor.state);
  const matches = findState?.matches ?? [];
  const sel = editor.state.selection;
  const active = currentMatch(matches, sel.from, sel.to);
  const index = active ? matches.indexOf(active) + 1 : 0;
  const hasQuery = query.length > 0;
  const counter = !hasQuery
    ? ""
    : matches.length > 0
      ? `${index}/${matches.length}`
      : t("find.noMatches");

  const close = () => {
    setOpen(false);
    void editor.commands.focus();
  };

  const onFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (event.shiftKey) {
      editor.commands.findPrev();
    } else if (event.currentTarget.dataset.role === "replace") {
      editor.commands.replaceCurrent(replacement);
    } else {
      editor.commands.findNext();
    }
  };

  const replaceAll = () => {
    if (!hasQuery || matches.length === 0) return;
    const ok = window.confirm(
      `${t("find.replaceAll")} — ${matches.length}`,
    );
    if (ok) editor.commands.replaceAllMatches(replacement);
  };

  return (
    <div
      className="fixed right-6 top-14 z-[55] w-[min(24rem,calc(100vw-3rem))] rounded-panel border border-edge bg-layer px-3 py-2 shadow-panel"
      role="search"
      aria-label={t("find.barLabel")}
      onKeyDown={(event) => {
        // The bar owns the editor's focus: keep global mod+f / alt+arrow
        // handling from firing mid-type, and close on Escape from anywhere
        // inside the bar (buttons included) without waking stacked overlays.
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onFieldKeyDown}
          placeholder={t("find.placeholder")}
          aria-label={t("find.placeholder")}
          autoComplete="off"
          spellCheck={false}
          className="input min-w-0 flex-1 px-2 py-1 text-xs text-ink"
        />
        <span
          className={
            "w-14 shrink-0 text-right font-mono text-[10px] " +
            (hasQuery && matches.length === 0 ? "text-danger" : "text-faint")
          }
          aria-live="polite"
        >
          {counter}
        </span>
        <button
          type="button"
          className={
            "btn-icon !h-6 !w-6 " +
            (caseSensitive ? "text-accent" : "text-faint hover:text-ink")
          }
          aria-pressed={caseSensitive}
          title={t("find.caseSensitive")}
          aria-label={t("find.caseSensitive")}
          onClick={() => setCaseSensitive((on) => !on)}
        >
          <span className="text-[11px] font-semibold">Aa</span>
        </button>
        <button
          type="button"
          className="btn-icon !h-6 !w-6 text-faint hover:text-ink disabled:opacity-40"
          title={t("find.prev")}
          aria-label={t("find.prev")}
          disabled={matches.length === 0}
          onClick={() => editor.commands.findPrev()}
        >
          <ChevronUp size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className="btn-icon !h-6 !w-6 text-faint hover:text-ink disabled:opacity-40"
          title={t("find.next")}
          aria-label={t("find.next")}
          disabled={matches.length === 0}
          onClick={() => editor.commands.findNext()}
        >
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className="btn-icon !h-6 !w-6 text-faint hover:text-ink"
          title={t("common.close")}
          aria-label={t("common.close")}
          onClick={close}
        >
          <X size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      <div className="mt-1.5 flex items-center gap-1.5">
        <button
          type="button"
          className="btn-ghost !px-2 !py-0.5 !text-[10px]"
          aria-expanded={showReplace}
          onClick={() => setShowReplace((visible) => !visible)}
        >
          {t("find.replaceToggle")}
        </button>
        {showReplace && (
          <>
            <input
              data-role="replace"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
              onKeyDown={onFieldKeyDown}
              placeholder={t("find.replacePlaceholder")}
              aria-label={t("find.replacePlaceholder")}
              autoComplete="off"
              spellCheck={false}
              className="input min-w-0 flex-1 px-2 py-1 text-xs text-ink"
            />
            <button
              type="button"
              className="btn-ghost !px-2 !py-1 !text-[10px] disabled:opacity-40"
              disabled={matches.length === 0}
              onClick={() => editor.commands.replaceCurrent(replacement)}
            >
              {t("find.replace")}
            </button>
            <button
              type="button"
              className="btn-ghost !px-2 !py-1 !text-[10px] disabled:opacity-40"
              disabled={matches.length === 0}
              onClick={replaceAll}
            >
              {t("find.replaceAll")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
