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
import { useI18n } from "../../lib/i18n";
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

const ACTION_LABEL_KEY: Record<TransformAction, string> = {
  rephrase: "bubble.rephrase",
  shorten: "bubble.tighten",
  expand: "bubble.expand",
  grammar: "bubble.grammar",
  formal: "bubble.formal",
  plain: "bubble.plain",
  summarize: "bubble.summarize",
  dialogue: "bubble.dialogue",
  description: "bubble.description",
  tension: "bubble.tension",
  emotion: "bubble.emotion",
  showtelling: "bubble.showtelling",
  filters: "bubble.filters",
  active: "bubble.active",
  pacing: "bubble.pacing",
};

interface Props {
  transform: TransformUi;
  onAccept: () => void;
  onReject: () => void;
  onCancel: () => void;
}

export function TransformCard({ transform, onAccept, onReject, onCancel }: Props) {
  const { t } = useI18n();
  const segments = useMemo(
    () =>
      transform.result !== null
        ? diffWords(transform.original, transform.result)
        : [],
    [transform.original, transform.result],
  );

  return (
    <div className="ai-card" role="dialog" aria-label={t("transform.cardAria")}>
      <div className="flex items-center justify-between gap-3 border-b border-edge px-3 py-2">
        <p className="text-[11px] tracking-wide text-muted">
          {t(ACTION_LABEL_KEY[transform.action])}
          <span className="ml-2 text-faint">
            {transform.phase === "streaming"
              ? `— ${t("transform.rewrite")}`
              : transform.phase === "review"
                ? `— ${t("transform.review")}`
                : `— ${t("transform.failed")}`}
          </span>
        </p>
        <div className="flex items-center gap-1">
          {transform.phase === "streaming" ? (
            <button
              type="button"
              className="btn-text !px-1.5 text-[11px] text-faint hover:text-danger"
              onClick={onCancel}
              title={t("transform.stopRewrite")}
              aria-label={t("transform.stopRewrite")}
            >
              <X size={13} strokeWidth={1.75} aria-hidden />
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn-text !px-1.5 text-[11px] text-faint hover:text-ink"
                onClick={onReject}
                title={
                  transform.phase === "error"
                    ? t("transform.dismiss")
                    : t("transform.keepOriginal")
                }
                aria-label={
                  transform.phase === "error"
                    ? t("transform.dismiss")
                    : t("transform.keepOriginal")
                }
              >
                <X size={13} strokeWidth={1.75} aria-hidden />
              </button>
              {transform.phase === "review" && transform.result ? (
                <button
                  type="button"
                  className="btn-text !px-1.5 text-[11px] text-accent hover:opacity-80"
                  onClick={onAccept}
                  title={t("transform.acceptTip")}
                  aria-label={t("transform.acceptTip")}
                >
                  <Check size={14} strokeWidth={2} aria-hidden />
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
            {transform.error ?? t("transform.error")}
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
            {t("transform.note")}
          </span>
          <button
            type="button"
            className="btn-icon !h-6 !w-6 text-faint hover:text-ink"
            onClick={onReject}
            title={t("transform.reject")}
            aria-label={t("transform.reject")}
          >
            <X size={13} strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            className="btn-primary !px-2.5 !py-1"
            onClick={onAccept}
            title={t("transform.accept")}
            aria-label={t("transform.accept")}
          >
            <Check size={13} strokeWidth={2} aria-hidden />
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