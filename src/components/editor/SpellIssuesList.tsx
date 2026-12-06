/**
 * The flagged-word list shared by the editor header control and the
 * inspector's Spelling tab. Clicking a row opens the suggestions
 * popover (suggestions, ignore once, add to dictionary) anchored at the
 * click, scrolled to the first live occurrence of the word.
 */
import type { SpellIssue } from "../../lib/spellcheck";
import { useI18n } from "../../lib/i18n";
import { openSuggestionsForWord } from "./spellDecoration";
import { getView } from "./viewRegistry";

export function SpellIssuesList({
  issues,
  docId,
  maxRowsClass = "max-h-36",
}: {
  issues: SpellIssue[];
  docId: string | null;
  maxRowsClass?: string;
}) {
  const { t } = useI18n();

  if (issues.length === 0) {
    return (
      <p className="px-1.5 text-[11px] text-faint">{t("spell.noIssues")}</p>
    );
  }

  return (
    <ul className={`${maxRowsClass} overflow-y-auto`}>
      {issues.map((issue) => (
        <li key={issue.word}>
          <button
            type="button"
            className="flex w-full items-baseline gap-1.5 rounded px-1.5 py-1 text-left hover:bg-layer-2"
            onClick={(event) => {
              const view = docId ? getView(docId) : undefined;
              if (!view) return;
              openSuggestionsForWord(
                view,
                issue.word,
                event.clientX,
                event.clientY + 8,
              );
            }}
          >
            <span className="min-w-0 flex-1 truncate text-sm text-danger">
              {issue.word}
            </span>
            <span className="shrink-0 text-[10px] text-faint">
              ×{issue.count}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
