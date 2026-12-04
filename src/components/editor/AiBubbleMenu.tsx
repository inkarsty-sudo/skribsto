/**
 * The selection bubble menu: seven line-editing moves that appear over any
 * selected prose. Each one streams a rewrite into the review card (see
 * TransformCard) — nothing is applied until the author accepts the diff.
 *
 * Buttons are icon-only (tooltips carry the meaning) so the menu stays
 * compact over the selected text and reads the same in every language.
 */
import { BubbleMenu } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import {
  AlignLeft,
  Briefcase,
  FileText,
  Maximize2,
  Minimize2,
  Shuffle,
  SpellCheck,
  Wand2,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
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
];

interface Props {
  editor: Editor;
  busy: boolean;
  onAction: (action: TransformAction) => void;
}

export function AiBubbleMenu({ editor, busy, onAction }: Props) {
  const { t } = useI18n();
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
      <div className="flex items-center gap-0.5">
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
