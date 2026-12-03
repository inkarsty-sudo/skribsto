/**
 * The selection bubble menu: seven line-editing moves that appear over any
 * selected prose. Each one streams a rewrite into the review card (see
 * TransformCard) — nothing is applied until the author accepts the diff.
 */
import { BubbleMenu } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { Wand2 } from "lucide-react";
import type { TransformAction } from "../../types";

const ACTIONS: { action: TransformAction; label: string; title: string }[] = [
  { action: "rephrase", label: "Rephrase", title: "Say it differently, same meaning" },
  { action: "shorten", label: "Tighten", title: "Cut the fat, keep the teeth" },
  { action: "expand", label: "Expand", title: "Add texture and detail" },
  { action: "grammar", label: "Grammar", title: "Correct grammar and punctuation only" },
  { action: "formal", label: "Formal", title: "Raise the register" },
  { action: "plain", label: "Plain", title: "Colder, plainer prose" },
  { action: "summarize", label: "Summarize", title: "Condense to two to four sentences" },
];

interface Props {
  editor: Editor;
  busy: boolean;
  onAction: (action: TransformAction) => void;
}

export function AiBubbleMenu({ editor, busy, onAction }: Props) {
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
        {ACTIONS.map(({ action, label, title }) => (
          <span key={action} className="flex items-center">
            <span className="ai-bubble-sep" aria-hidden="true" />
            <button
              type="button"
              className="ai-bubble-btn"
              title={title}
              disabled={busy}
              onClick={() => onAction(action)}
              // Mousedown would collapse the selection before we read it.
              onMouseDown={(event) => event.preventDefault()}
            >
              {label}
            </button>
          </span>
        ))}
      </div>
    </BubbleMenu>
  );
}