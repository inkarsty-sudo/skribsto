/**
 * The rewrite review card.
 *
 * A bubble-menu transform streams its result here; when the stream ends the
 * card shows a word-level diff of old vs new, and the author decides: accept
 * (the rewrite replaces the selection) or reject (the prose stays as it was).
 * Nothing touches the document until Accept is pressed.
 */
import { useMemo } from "react";
import { Check, X } from "lucide-react";
import { diffWords } from "../../lib/diff";
import type { TransformAction } from "../../types";

export interface TransformUi {
  action: TransformAction;
  phase: "streaming" | "review" | "error";
  /** The selected text at the moment the rewrite started. */
  original: string;
  /** PM range the selection occupied; re-verified before accepting. */
  from: number;
  to: number;
  /** Partial (streaming) or final text. */
  streamed: string;
  /** Final text once the stream resolved. */
  result: string | null;
  error: string | null;
  requestId: string;
}

const ACTION_LABEL: Record<TransformAction, string> = {
  rephrase: "Rephrase",
  shorten: "Shorten",
  expand: "Expand",
  grammar: "Fix grammar",
  formal: "Make formal",
  plain: "Make plain",
  summarize: "Summarize",
};

interface Props {
  transform: TransformUi;
  onAccept: () => void;
  onReject: () => void;
  onCancel: () => void;
}

export function TransformCard({ transform, onAccept, onReject, onCancel }: Props) {
  const segments = useMemo(
    () =>
      transform.result !== null
        ? diffWords(transform.original, transform.result)
        : [],
    [transform.original, transform.result],
  );

  return (
    <div className="ai-card" role="dialog" aria-label="Rewrite review">
      <div className="flex items-center justify-between gap-3 border-b border-edge px-3 py-2">
        <p className="text-[11px] tracking-wide text-muted">
          {ACTION_LABEL[transform.action]}
          <span className="ml-2 text-faint">
            {transform.phase === "streaming"
              ? "— rewriting…"
              : transform.phase === "review"
                ? "— review the change"
                : "— failed"}
          </span>
        </p>
        <div className="flex items-center gap-1">
          {transform.phase === "streaming" ? (
            <button
              type="button"
              className="btn-text !px-1.5 text-[11px] text-faint hover:text-danger"
              onClick={onCancel}
              title="Stop the rewrite"
            >
              <X size={13} strokeWidth={1.75} />
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn-text !px-1.5 text-[11px] text-faint hover:text-ink"
                onClick={onReject}
                title={
                  transform.phase === "error" ? "Dismiss" : "Keep the original"
                }
              >
                <X size={13} strokeWidth={1.75} />
              </button>
              {transform.phase === "review" && transform.result ? (
                <button
                  type="button"
                  className="btn-text !px-1.5 text-[11px] text-accent hover:opacity-80"
                  onClick={onAccept}
                  title="Replace the selection with the rewrite"
                >
                  <Check size={14} strokeWidth={2} />
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="max-h-44 overflow-y-auto px-3 py-2.5">
        {transform.phase === "streaming" ? (
          <p className="whitespace-pre-wrap font-serif text-sm leading-6 text-muted">
            {transform.streamed}
            <span className="ai-caret">▍</span>
          </p>
        ) : transform.phase === "error" ? (
          <p className="text-xs leading-5 text-danger">
            {transform.error ?? "The rewrite failed."}
          </p>
        ) : (
          <p className="whitespace-pre-wrap font-serif text-sm leading-6">
            {segments.map((segment, index) => {
              if (segment.op === "equal") {
                return (
                  <span key={index} className="text-muted">
                    {segment.text}
                  </span>
                );
              }
              if (segment.op === "delete") {
                return (
                  <span key={index} className="diff-del">
                    {segment.text}
                  </span>
                );
              }
              return (
                <span key={index} className="diff-ins">
                  {segment.text}
                </span>
              );
            })}
          </p>
        )}
      </div>

      {transform.phase === "review" && transform.result ? (
        <div className="flex items-center justify-end gap-2 border-t border-edge px-3 py-1.5">
          <span className="mr-auto text-[10px] text-faint">
            the page changes only when you accept
          </span>
          <button
            type="button"
            className="btn-text !py-0.5 text-[11px] text-faint hover:text-ink"
            onClick={onReject}
          >
            Reject
          </button>
          <button
            type="button"
            className="btn-primary !px-2.5 !py-0.5 text-[11px]"
            onClick={onAccept}
          >
            <Check size={12} strokeWidth={2} className="mr-1 inline-block align-[-1px]" />
            Accept
          </button>
        </div>
      ) : null}

      {transform.phase === "streaming" ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
          <div className="ai-progress" />
        </div>
      ) : null}
    </div>
  );
}