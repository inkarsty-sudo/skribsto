/**
 * Gallery: the Story Bible as a wall — every entry as a card, its
 * image when it has one (portraits, location maps, diagrams), type
 * color-coding when it doesn't. Click a card to open the full editor.
 *
 * This is the visual-worldbuilding surface: locations with maps and
 * characters with portraits read at a glance; the filters keep a large
 * universe browsable.
 */
import { useEffect, useMemo, useState } from "react";
import { Image as ImageIcon, Search } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useCodex } from "../../stores/codexStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { fetchEntryImage } from "../../lib/entryImages";
import type { CodexEntry, CodexEntryType } from "../../types";

const TYPES: CodexEntryType[] = [
  "character",
  "location",
  "item",
  "faction",
  "subplot",
  "rule",
  "promise",
  "custom",
];

/** Quiet type tints for image-less cards (theme-aware via color-mix). */
const TYPE_TINT: Record<CodexEntryType, string> = {
  character: "color-mix(in srgb, var(--codex-character) 16%, transparent)",
  location: "color-mix(in srgb, var(--codex-location) 16%, transparent)",
  item: "color-mix(in srgb, var(--codex-item) 16%, transparent)",
  faction: "color-mix(in srgb, var(--codex-faction) 16%, transparent)",
  subplot: "color-mix(in srgb, var(--codex-subplot) 16%, transparent)",
  rule: "color-mix(in srgb, var(--codex-rule) 16%, transparent)",
  promise: "color-mix(in srgb, var(--codex-promise) 16%, transparent)",
  custom: "color-mix(in srgb, var(--codex-custom) 16%, transparent)",
};

function GalleryCard({
  entry,
  onOpen,
}: {
  entry: CodexEntry;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const root = useProject((s) => s.current!.root);
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!entry.imagePath) {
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
  }, [root, entry.id, entry.imagePath]);

  return (
    <button
      type="button"
      className="panel group flex min-w-0 flex-col overflow-hidden p-0 text-left transition-colors hover:border-accent"
      onClick={() => onOpen(entry.id)}
    >
      <div
        className="flex h-28 w-full items-center justify-center overflow-hidden"
        style={imageUrl ? undefined : { backgroundColor: TYPE_TINT[entry.entryType] }}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt=""
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <ImageIcon className="h-6 w-6 text-faint" aria-hidden />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 p-2.5">
        <span className="truncate text-xs font-medium text-ink group-hover:text-accent">
          {entry.name}
        </span>
        <span className="font-mono text-[9px] uppercase tracking-wide text-faint">
          {t(`codex.kind.${entry.entryType}`)}
        </span>
      </div>
    </button>
  );
}

export function GalleryView() {
  const { t } = useI18n();
  const entries = useCodex((s) => s.entries);
  const load = useCodex((s) => s.load);
  const select = useCodex((s) => s.select);
  const setViewMode = useUI((s) => s.setViewMode);

  useEffect(() => {
    void load();
  }, [load]);

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<CodexEntryType | "all">("all");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter((entry) => {
      if (typeFilter !== "all" && entry.entryType !== typeFilter) return false;
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.aliasesJson.toLowerCase().includes(q)
      );
    });
  }, [entries, query, typeFilter]);

  const withImages = (entries ?? []).filter((entry) => entry.imagePath).length;

  const open = (id: string) => {
    select(id);
    setViewMode("codex");
  };

  const chip =
    "rounded-full border border-edge px-2 py-0.5 font-mono text-[10px] text-muted";

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`${chip} border-accent/50 text-accent`}>
            <ImageIcon size={11} strokeWidth={1.75} aria-hidden />
            {t("gallery.withImages").replace("{n}", String(withImages))}
          </span>
          <span className={chip}>
            {t("universe.chipEntries").replace("{n}", String(entries?.length ?? 0))}
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="flex items-center gap-1.5 rounded border border-edge px-2 py-1">
              <Search size={12} strokeWidth={1.75} className="text-faint" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("gallery.searchPh")}
                aria-label={t("gallery.searchPh")}
                className="w-44 bg-transparent text-[11px] text-ink placeholder:text-faint focus:outline-none"
              />
            </span>
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          <button
            type="button"
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
              typeFilter === "all"
                ? "border-accent text-accent"
                : "border-edge text-muted hover:text-ink"
            }`}
            onClick={() => setTypeFilter("all")}
          >
            {t("universe.allTypes")}
          </button>
          {TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                typeFilter === type
                  ? "border-accent text-accent"
                  : "border-edge text-muted hover:text-ink"
              }`}
              onClick={() => setTypeFilter(type)}
            >
              {t(`codex.kind.${type}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {(entries ?? []).length === 0 ? (
          <p className="mx-auto max-w-lg pt-8 text-center font-serif text-sm italic leading-6 text-faint">
            {t("gallery.empty")}
          </p>
        ) : shown.length === 0 ? (
          <p className="mx-auto max-w-lg pt-8 text-center font-serif text-sm italic leading-6 text-faint">
            {t("gallery.noMatches")}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((entry) => (
              <GalleryCard key={entry.id} entry={entry} onOpen={open} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
