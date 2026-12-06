/**
 * The selection bubble menu: line-editing moves and craft-level passes that
 * appear over any selected prose. Each one streams a rewrite into the review
 * card (see TransformCard) — nothing is applied until the author accepts the
 * diff.
 *
 * Buttons are icon-only (tooltips carry the meaning) so the menu stays
 * compact over the selected text and reads the same in every language. The
 * row wraps instead of overflowing, however many tools exist.
 */
import { BubbleMenu } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import {
  AlignLeft,
  Briefcase,
  EyeOff,
  FileText,
  Flame,
  Gauge,
  HeartPulse,
  ListChecks,
  ListTree,
  Maximize2,
  MessageSquareQuote,
  Minimize2,
  Shuffle,
  Sparkles,
  SpellCheck,
  Wand2,
  Wind,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { loadThesaurus, synonymsFor } from "../../lib/thesaurus";
import type { TransformAction } from "../../types";

const ACTIONS: {
  action: TransformAction;
  icon: typeof Shuffle;
  labelKey: string;
  tipKey: string;
}[] = [
  { action: "rephrase", icon: Shuffle, labelKey: "bubble.rephrase", tipKey: "bubble.rephraseTip" },
  { action: "shorten", icon: Minimize2, labelKey: "bubble.tighten", tipKey: "bubble.tightenTip" },
  { action: "expand", icon: Maximize2, labelKey: "bubble.expand", tipKey: "bubble.expandTip" },
  { action: "grammar", icon: SpellCheck, labelKey: "bubble.grammar", tipKey: "bubble.grammarTip" },
  { action: "formal", icon: Briefcase, labelKey: "bubble.formal", tipKey: "bubble.formalTip" },
  { action: "plain", icon: AlignLeft, labelKey: "bubble.plain", tipKey: "bubble.plainTip" },
  { action: "summarize", icon: FileText, labelKey: "bubble.summarize", tipKey: "bubble.summarizeTip" },
  // Writing toolkit: craft-level passes over the selection.
  { action: "dialogue", icon: MessageSquareQuote, labelKey: "bubble.dialogue", tipKey: "bubble.dialogueTip" },
  { action: "description", icon: Sparkles, labelKey: "bubble.description", tipKey: "bubble.descriptionTip" },
  { action: "tension", icon: Flame, labelKey: "bubble.tension", tipKey: "bubble.tensionTip" },
  { action: "emotion", icon: HeartPulse, labelKey: "bubble.emotion", tipKey: "bubble.emotionTip" },
  { action: "showtelling", icon: EyeOff, labelKey: "bubble.showtelling", tipKey: "bubble.showtellingTip" },
  { action: "filters", icon: ListChecks, labelKey: "bubble.filters", tipKey: "bubble.filtersTip" },
  { action: "active", icon: Wind, labelKey: "bubble.active", tipKey: "bubble.activeTip" },
  { action: "pacing", icon: Gauge, labelKey: "bubble.pacing", tipKey: "bubble.pacingTip" },
];

interface Props {
  editor: Editor;
  busy: boolean;
  onAction: (action: TransformAction) => void;
}

export function AiBubbleMenu({ editor, busy, onAction }: Props) {
  const { t } = useI18n();
  const [synState, setSynState] = useState<
    { phase: "idle" } | { phase: "loading" } | { phase: "list"; words: string[] }
  >({ phase: "idle" });

  const openSynonyms = async () => {
    const { from, to } = editor.state.selection;
    const phrase = editor.state.doc.textBetween(from, to, " ");
    setSynState({ phase: "loading" });
    try {
      const dict = await loadThesaurus();
      const words = synonymsFor(dict, phrase);
      setSynState({ phase: "list", words });
    } catch {
      setSynState({ phase: "list", words: [] });
    }
  };

  const replaceSelection = (word: string) => {
    const { from, to } = editor.state.selection;
    editor.chain().focus().insertContentAt({ from, to }, word).run();
    setSynState({ phase: "idle" });
  };

  if (synState.phase !== "idle") {
    return (
      <BubbleMenu
        editor={editor}
        shouldShow={({ state }) => {
          if (busy) return false;
          return !state.selection.empty;
        }}
        tippyOptions={{ placement: "top", duration: 120, theme: "skribsto" }}
        className="ai-bubble"
      >
        <div className="flex max-w-[300px] flex-col gap-0.5">
          <div className="flex items-center gap-1 px-1">
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-muted">
              {editor.state.doc.textBetween(
                editor.state.selection.from,
                editor.state.selection.to,
                " ",
              )}
            </span>
            <button
              type="button"
              className="ai-bubble-btn !px-1"
              title={t("spell.close")}
              aria-label={t("spell.close")}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setSynState({ phase: "idle" })}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {synState.phase === "loading" ? (
            <p className="px-1 text-[11px] text-faint">
              {t("bubble.synonymsLoading")}
            </p>
          ) : synState.words.length === 0 ? (
            <p className="px-1 text-[11px] text-faint">
              {t("bubble.synonymsNone")}
            </p>
          ) : (
            <ul className="max-h-40 overflow-y-auto">
              {synState.words.map((word) => (
                <li key={word}>
                  <button
                    type="button"
                    className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] text-ink hover:bg-layer-2"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => replaceSelection(word)}
                  >
                    {word}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </BubbleMenu>
    );
  }

  return (
    <BubbleMenu
      editor={editor}
      shouldShow={({ state }) => {
        if (busy) return false;
        return !state.selection.empty;
      }}
      tippyOptions={{ placement: "top", duration: 120, theme: "skribsto" }}
      className="ai-bubble"
    >
      <div className="flex max-w-[368px] flex-wrap items-center gap-0.5">
        <button
          type="button"
          className="ai-bubble-btn !px-1.5"
          title={t("bubble.synonyms")}
          aria-label={t("bubble.synonyms")}
          disabled={busy}
          // Mousedown would collapse the selection before we read it.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void openSynonyms()}
        >
          <ListTree size={13} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <Wand2
          size={13}
          strokeWidth={1.75}
          className="mx-1 shrink-0 text-faint"
          aria-hidden="true"
        />
        {ACTIONS.map(({ action, icon: Icon, labelKey, tipKey }) => (
          <span key={action} className="flex items-center">
            <span className="ai-bubble-sep" aria-hidden="true" />
            <button
              type="button"
              className="ai-bubble-btn !px-1.5"
              title={t(tipKey)}
              aria-label={t(labelKey)}
              disabled={busy}
              onClick={() => onAction(action)}
              // Mousedown would collapse the selection before we read it.
              onMouseDown={(event) => event.preventDefault()}
            >
              <Icon size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
    </BubbleMenu>
  );
}
