import type { CodexEntry } from "../../types";

const TYPE_LABEL: Record<CodexEntry["entryType"], string> = {
  character: "Character",
  location: "Location",
  item: "Item",
  faction: "Faction",
  subplot: "Subplot",
  rule: "Rule",
  promise: "Promise",
  custom: "Custom",
};

interface Props {
  entry: CodexEntry;
  x: number;
  y: number;
  onOpen: (id: string) => void;
}

/** The quick-look card that appears when a mention is hovered. */
export function CodexHoverCard({ entry, x, y, onOpen }: Props) {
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
            {TYPE_LABEL[entry.entryType]}
          </span>
        </p>
        {aliases.length > 0 && (
          <p className="mt-0.5 truncate text-[11px] text-faint">
            also: {aliases.join(", ")}
          </p>
        )}
        {entry.summary && (
          <p className="mt-1.5 line-clamp-4 text-xs leading-5 text-muted">
            {entry.summary}
          </p>
        )}
        <p className="mt-2 text-[10px] text-faint group-hover:text-muted">
          open the entry →
        </p>
      </button>
    </div>
  );
}
