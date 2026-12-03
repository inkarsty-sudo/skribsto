import { useMemo } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useCodex } from "../../stores/codexStore";
import { useUI } from "../../stores/uiStore";
import type { CodexEntryType } from "../../types";

const MENU =
  "z-50 min-w-40 rounded-lg border border-edge bg-layer p-1 shadow-panel";
const ITEM =
  "cursor-pointer rounded px-2.5 py-1.5 text-sm text-muted outline-none focus:bg-layer-2 focus:text-ink";

const TYPE_ORDER: { type: CodexEntryType; label: string }[] = [
  { type: "character", label: "Characters" },
  { type: "location", label: "Locations" },
  { type: "item", label: "Items & artifacts" },
  { type: "faction", label: "Factions & lore" },
  { type: "subplot", label: "Subplots" },
  { type: "custom", label: "Custom" },
];

const NEW_NAMES: Record<CodexEntryType, string> = {
  character: "New character",
  location: "New location",
  item: "New item",
  faction: "New faction",
  subplot: "New subplot",
  custom: "New entry",
};

/** Left-pane tab: the Story Bible at a glance. */
export function CodexPanel() {
  const entries = useCodex((s) => s.entries);
  const selectedId = useCodex((s) => s.selectedId);
  const select = useCodex((s) => s.select);
  const create = useCodex((s) => s.create);
  const highlight = useCodex((s) => s.highlight);
  const setHighlight = useCodex((s) => s.setHighlight);
  const setViewMode = useUI((s) => s.setViewMode);

  const grouped = useMemo(() => {
    const map = new Map<CodexEntryType, typeof entries>();
    for (const { type } of TYPE_ORDER) map.set(type, []);
    for (const entry of entries ?? []) map.get(entry.entryType)?.push(entry);
    return map;
  }, [entries]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between px-3 pb-2 pt-3">
        <span className="label-caps">Story Bible</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-text !px-1 !py-0 text-[11px]"
            aria-pressed={highlight}
            title="Underline names and aliases in the editor"
            onClick={() => setHighlight(!highlight)}
          >
            mentions {highlight ? "on" : "off"}
          </button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="btn-text !px-1 !py-0 text-xs">
                New
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className={MENU}>
              {TYPE_ORDER.map(({ type, label }) => (
                <DropdownMenu.Item
                  key={type}
                  className={ITEM}
                  onSelect={() => void create(type, NEW_NAMES[type])}
                >
                  {label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {(entries ?? []).length === 0 && (
          <p className="px-4 py-6 font-serif text-sm italic text-faint">
            No entries yet. Characters first — everything else grows around
            them.
          </p>
        )}
        {TYPE_ORDER.map(({ type, label }) => {
          const list = grouped.get(type) ?? [];
          if (list.length === 0) return null;
          return (
            <div key={type} className="mt-3 first:mt-1">
              <p className="label-caps px-3 pb-1">
                {label} · {list.length}
              </p>
              <ul>
                {list.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => {
                        select(entry.id);
                        setViewMode("codex");
                      }}
                      className={`block w-full border-l-2 py-1 pr-2 text-left text-sm transition-colors ${
                        selectedId === entry.id && entry.id
                          ? "border-accent bg-layer-2"
                          : "border-transparent hover:bg-layer"
                      }`}
                      style={{ paddingLeft: 12 }}
                    >
                      <span className="block truncate">{entry.name}</span>
                      {entry.summary && (
                        <span className="block truncate text-[11px] text-faint">
                          {entry.summary}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
