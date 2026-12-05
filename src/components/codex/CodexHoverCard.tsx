import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { fetchEntryImage } from "../../lib/entryImages";
import { useProject } from "../../stores/projectStore";
import type { CodexEntry } from "../../types";

interface Props {
  entry: CodexEntry;
  x: number;
  y: number;
  onOpen: (id: string) => void;
}

/** The quick-look card that appears when a mention is hovered. */
export function CodexHoverCard({ entry, x, y, onOpen }: Props) {
  const { t } = useI18n();
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    const root = useProject.getState().current?.root;
    if (!entry.imagePath || !root) {
      setImageUrl(null);
      return;
    }
    let cancelled = false;
    void fetchEntryImage(root, entry.id).then(
      (url) => {
        if (!cancelled) setImageUrl(url);
      },
      () => {
        if (!cancelled) setImageUrl(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [entry.id, entry.imagePath]);

  let aliases: string[] = [];
  try {
    const parsed: unknown = JSON.parse(entry.aliasesJson);
    if (Array.isArray(parsed)) aliases = parsed.filter((a): a is string => typeof a === "string");
  } catch {
    /* malformed aliases never break the card */
  }

  return (
    <div
      className="panel pointer-events-auto fixed z-40 w-72 p-3"
      style={{ left: Math.min(x, window.innerWidth - 300), top: Math.min(y, window.innerHeight - 200) }}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          className="mb-2 h-28 w-full rounded object-cover"
        />
      ) : null}
      <button
        type="button"
        className="group block w-full text-left"
        onClick={() => onOpen(entry.id)}
      >
        <p className="flex items-baseline gap-2">
          <span className="flex-1 truncate font-serif text-base group-hover:text-accent">
            {entry.name}
          </span>
          <span className="shrink-0 text-[10px] uppercase tracking-wider text-faint">
            {t(`codex.kind.${entry.entryType}`)}
          </span>
        </p>
        {aliases.length > 0 && (
          <p className="mt-0.5 truncate text-[11px] text-faint">
            {t("codex.also")} {aliases.join(", ")}
          </p>
        )}
        {entry.summary && (
          <p className="mt-1.5 line-clamp-4 text-xs leading-5 text-muted">
            {entry.summary}
          </p>
        )}
        <p className="mt-2 text-[10px] text-faint group-hover:text-muted">
          {t("codex.openEntry")}
        </p>
      </button>
    </div>
  );
}
