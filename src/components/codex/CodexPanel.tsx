import { useEffect, useMemo, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ChevronDown,
  ChevronUp,
  Highlighter,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { useBible } from "../../stores/bibleStore";
import { useCodex } from "../../stores/codexStore";
import { useUI } from "../../stores/uiStore";
import { useI18n } from "../../lib/i18n";
import type { CodexEntryType } from "../../types";

const MENU =
  "z-50 min-w-40 rounded-lg border border-edge bg-layer p-1 shadow-panel";
const ITEM =
  "cursor-pointer rounded px-2.5 py-1.5 text-sm text-muted outline-none focus:bg-layer-2 focus:text-ink";

const TYPE_ORDER: { type: CodexEntryType; labelKey: string }[] = [
  { type: "character", labelKey: "codex.type.character" },
  { type: "location", labelKey: "codex.type.location" },
  { type: "item", labelKey: "codex.type.item" },
  { type: "faction", labelKey: "codex.type.faction" },
  { type: "subplot", labelKey: "codex.type.subplot" },
  { type: "rule", labelKey: "codex.type.rule" },
  { type: "promise", labelKey: "codex.type.promise" },
  { type: "custom", labelKey: "codex.type.custom" },
];

const NEW_NAME_KEYS: Record<CodexEntryType, string> = {
  character: "codex.newCharacter",
  location: "codex.newLocation",
  item: "codex.newItem",
  faction: "codex.newFaction",
  subplot: "codex.newSubplot",
  rule: "codex.newRule",
  promise: "codex.newPromise",
  custom: "codex.addEntry",
};

/** Left-pane tab: the Story Bible at a glance. */
export function CodexPanel() {
  const { t } = useI18n();
  const entries = useCodex((s) => s.entries);
  const selectedId = useCodex((s) => s.selectedId);
  const select = useCodex((s) => s.select);
  const create = useCodex((s) => s.create);
  const highlight = useCodex((s) => s.highlight);
  const setHighlight = useCodex((s) => s.setHighlight);
  const setViewMode = useUI((s) => s.setViewMode);

  const suggestions = useBible((s) => s.suggestions) ?? [];
  const bibleLoading = useBible((s) => s.loading);
  const loadSuggestions = useBible((s) => s.load);
  const acceptSuggestion = useBible((s) => s.accept);
  const dismissSuggestion = useBible((s) => s.dismiss);
  const restoreSuggestions = useBible((s) => s.restore);
  // Auto-expand when candidates appear; an explicit click wins afterwards.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const open = openOverride ?? suggestions.length > 0;

  // Living Story Bible: rescan the manuscript whenever the tab opens and
  // whenever the codex changes — coverage depends on its entries.
  useEffect(() => {
    void loadSuggestions();
  }, [loadSuggestions, entries]);

  const grouped = useMemo(() => {
    const map = new Map<CodexEntryType, typeof entries>();
    for (const { type } of TYPE_ORDER) map.set(type, []);
    for (const entry of entries ?? []) map.get(entry.entryType)?.push(entry);
    return map;
  }, [entries]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between px-3 pb-2 pt-3">
        <span className="label-caps">{t("codex.heading")}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`btn-icon !h-6 !w-6 ${highlight ? "text-accent" : "text-faint"}`}
            aria-pressed={highlight}
            title={highlight ? t("codex.mentionsOn") : t("codex.mentionsOff")}
            aria-label={t("codex.mentionsOn")}
            onClick={() => setHighlight(!highlight)}
          >
            <Highlighter className="h-3.5 w-3.5" aria-hidden />
          </button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="btn-icon !h-6 !w-6"
                title={t("codex.addEntryTip")}
                aria-label={t("codex.addEntryTip")}
                aria-haspopup="menu"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className={MENU}>
              {TYPE_ORDER.map(({ type, labelKey }) => (
                <DropdownMenu.Item
                  key={type}
                  className={ITEM}
                  onSelect={() => void create(type, t(NEW_NAME_KEYS[type]))}
                >
                  {t(labelKey)}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      </div>

      {suggestions.length > 0 && (
        <div className="shrink-0 border-b border-edge">
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-layer"
            aria-expanded={open}
            onClick={() => setOpenOverride(!open)}
          >
            <Sparkles
              className="h-3.5 w-3.5 shrink-0 text-accent"
              aria-hidden
            />
            <span className="label-caps min-w-0 flex-1 truncate">
              {t("codex.suggestions.title")}
            </span>
            <span className="shrink-0 rounded-full bg-layer-2 px-1.5 text-[10px] tabular-nums text-muted">
              {suggestions.length}
            </span>
            {open ? (
              <ChevronUp
                className="h-3.5 w-3.5 shrink-0 text-faint"
                aria-hidden
              />
            ) : (
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0 text-faint"
                aria-hidden
              />
            )}
          </button>
          {open && (
            <div>
              <ul className="max-h-64 overflow-y-auto pb-1">
                {suggestions.map((s) => (
                  <li
                    key={s.key}
                    className="px-3 py-1 hover:bg-layer"
                  >
                    <div className="flex items-center gap-1">
                      <span
                        className="min-w-0 flex-1 truncate text-sm"
                        title={s.name}
                      >
                        {s.name}
                      </span>
                      <span
                        className="shrink-0 text-[10px] tabular-nums text-faint"
                        title={t("codex.suggestions.mentionsTip")
                          .replace("{mentions}", String(s.mentions))
                          .replace("{docs}", String(s.docs))}
                      >
                        {s.mentions}× · {s.docs}
                      </span>
                      <button
                        type="button"
                        className="btn-icon !h-5 !w-5"
                        title={t("codex.suggestions.acceptTip")}
                        aria-label={`${t("codex.suggestions.acceptTip")} — ${s.name}`}
                        onClick={() => void acceptSuggestion(s.name)}
                      >
                        <Plus className="h-3 w-3" aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="btn-icon !h-5 !w-5"
                        title={t("codex.suggestions.dismissTip")}
                        aria-label={`${t("codex.suggestions.dismissTip")} — ${s.name}`}
                        onClick={() => void dismissSuggestion(s.key)}
                      >
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </div>
                    {(s.sample || s.firstDoc) && (
                      <p
                        className="truncate text-[11px] text-faint"
                        title={s.sample || undefined}
                      >
                        {s.sample || s.firstDoc}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-2 px-3 pb-2">
                <button
                  type="button"
                  className="truncate text-[11px] text-faint underline-offset-2 hover:text-muted hover:underline"
                  onClick={() => void restoreSuggestions()}
                >
                  {t("codex.suggestions.restore")}
                </button>
                <button
                  type="button"
                  className="btn-icon !h-5 !w-5 shrink-0"
                  title={t("codex.suggestions.refresh")}
                  aria-label={t("codex.suggestions.refresh")}
                  onClick={() => void loadSuggestions()}
                >
                  <RefreshCw
                    className={`h-3 w-3 ${bibleLoading ? "animate-spin" : ""}`}
                    aria-hidden
                  />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {(entries ?? []).length === 0 && (
          <p className="px-4 py-6 font-serif text-sm italic text-faint">
            {t("codex.emptyLong")}
          </p>
        )}
        {TYPE_ORDER.map(({ type, labelKey }) => {
          const list = grouped.get(type) ?? [];
          if (list.length === 0) return null;
          return (
            <div key={type} className="mt-3 first:mt-1">
              <p className="label-caps px-3 pb-1">
                {t(labelKey)} · {list.length}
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
