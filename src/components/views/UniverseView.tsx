/**
 * The cross-book universe: sibling books linked from this one, and a
 * read-only merge of their Story Bibles.
 *
 * Links live in project.json — they sync with the book and hold no
 * secrets. Unreachable folders stay on the page (moved, unmounted) so
 * nothing silently disappears. The local codex joins the merged list
 * with "this book" provenance; the backend only ever *reads* siblings.
 */
import { useEffect, useMemo, useState } from "react";
import { BookMarked, Globe, LibraryBig, Plus, Search, Unlink } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useCodex } from "../../stores/codexStore";
import { useUniverseStore } from "../../stores/universeStore";
import { useUI } from "../../stores/uiStore";
import type { CodexEntryType, UniverseCodexEntry } from "../../types";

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

export function UniverseView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const recents = useProject((s) => s.recents);
  const codexEntries = useCodex((s) => s.entries);

  const books = useUniverseStore((s) => s.books);
  const entries = useUniverseStore((s) => s.entries);
  const loading = useUniverseStore((s) => s.loading);
  const busy = useUniverseStore((s) => s.busy);
  const error = useUniverseStore((s) => s.error);
  const load = useUniverseStore((s) => s.load);
  const add = useUniverseStore((s) => s.add);
  const remove = useUniverseStore((s) => s.remove);

  const root = current.root;
  useEffect(() => {
    void load(root);
  }, [root, load]);

  // Item 12 — series dashboard: totals across the universe + the book you
  // are writing right now (with its last edit).
  const totalWords = books.reduce((sum, book) => sum + book.words, 0);
  const totalDocuments = books.reduce((sum, book) => sum + book.documents, 0);
  const totalCodex = books.reduce((sum, book) => sum + book.codex, 0);
  const currentBook = books.find((book) => book.root === root);

  const [pathDraft, setPathDraft] = useState("");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<CodexEntryType | "all">("all");
  const [bookFilter, setBookFilter] = useState<string | "all">("all");

  /** Local entries wear this book's provenance; siblings come as read. */
  const merged = useMemo<UniverseCodexEntry[]>(() => {
    const local: UniverseCodexEntry[] = (codexEntries ?? []).map((entry) => ({
      id: entry.id,
      entryType: entry.entryType,
      name: entry.name,
      aliasesJson: entry.aliasesJson,
      summary: entry.summary,
      bookRoot: root,
      bookTitle: current.meta.title,
    }));
    return [...local, ...entries];
  }, [codexEntries, entries, root, current.meta.title]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return merged.filter((entry) => {
      if (typeFilter !== "all" && entry.entryType !== typeFilter) return false;
      if (bookFilter !== "all" && entry.bookRoot !== bookFilter) return false;
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.aliasesJson.toLowerCase().includes(q)
      );
    });
  }, [merged, query, typeFilter, bookFilter]);

  const linkedRoots = useMemo(() => new Set(books.map((book) => book.root)), [books]);
  const linkableRecents = (recents ?? []).filter(
    (recent) => recent.exists && recent.path !== root && !linkedRoots.has(recent.path),
  );

  const onLink = (path: string) => {
    if (!path.trim()) return;
    void add(root, path.trim()).then((ok) => {
      if (ok) setPathDraft("");
    });
  };

  const chip = "chip";

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="shrink-0 border-b border-edge px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`${chip} border-accent/50 text-accent`}>
            <Globe size={11} strokeWidth={1.75} aria-hidden />
            {t("universe.chipBooks").replace("{n}", String(books.length))}
          </span>
          <span className={chip}>
            {t("universe.chipEntries").replace("{n}", String(merged.length))}
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            {linkableRecents.length > 0 ? (
              <select
                className="input max-w-52 cursor-pointer truncate px-2 py-1 text-[11px] text-muted hover:border-accent"
                value=""
                aria-label={t("universe.pick")}
                disabled={busy}
                onChange={(e) => {
                  if (e.target.value) onLink(e.target.value);
                }}
              >
                <option value="" disabled>
                  {t("universe.pick")}
                </option>
                {linkableRecents.map((recent) => (
                  <option key={recent.path} value={recent.path}>
                    {recent.title}
                  </option>
                ))}
              </select>
            ) : null}
            <span className="flex items-center gap-1 rounded border border-edge px-1.5 py-0.5">
              <input
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onLink(pathDraft);
                }}
                placeholder="~/novels/other-book"
                aria-label={t("universe.add")}
                className="w-40 bg-transparent text-[11px] text-ink placeholder:text-faint focus:outline-none"
              />
              <button
                type="button"
                className="btn-icon !h-5 !w-5 text-faint hover:!text-accent"
                title={t("universe.link")}
                aria-label={t("universe.link")}
                disabled={busy || !pathDraft.trim()}
                onClick={() => onLink(pathDraft)}
              >
                <Plus size={12} strokeWidth={2} aria-hidden />
              </button>
            </span>
          </span>
        </div>
      </div>

      {/* Item 17 — anthology builder across the linked books. */}
      <div className="mt-2">
        <button
          type="button"
          className="btn-ghost !px-2.5 !py-1.5 !text-xs"
          onClick={() => useUI.getState().setAnthologyOpen(true)}
        >
          <LibraryBig size={13} strokeWidth={1.75} aria-hidden />
          <span className="ml-1">{t("anthology.title")}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {error ? <p className="mb-2 text-xs text-danger">{error}</p> : null}

        {/* Linked books */}
        <h3 className="label-caps mb-2">{t("universe.books")}</h3>

        {/* Series dashboard strip (item 12): totals + current book. */}
        {books.length > 0 ? (
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-edge bg-layer-2 px-3 py-2 text-[11px] text-secondary">
            <span className="font-medium text-ink">
              {t("series.summary")
                .replace("{books}", String(books.length))
                .replace("{words}", totalWords.toLocaleString())
                .replace("{documents}", String(totalDocuments))
                .replace("{codex}", String(totalCodex))}
            </span>
            {currentBook ? (
              <span className="min-w-0 text-accent">
                {t("series.currentBook")}:{" "}
                <span className="truncate">{currentBook.title}</span>
                {currentBook.updatedAt ? (
                  <span className="text-faint">
                    {" · "}
                    {t("series.updated")}{" "}
                    {new Date(currentBook.updatedAt).toLocaleDateString()}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        ) : null}

        {books.length === 0 && !loading ? (
          <p className="mb-4 font-serif text-sm italic leading-6 text-faint">
            {t("universe.empty")}
          </p>
        ) : (
          <ul className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {books.map((book) => (
              <li key={book.root} className="panel flex min-w-0 flex-col gap-1 p-3">
                <div className="flex items-center gap-2">
                  <BookMarked size={13} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
                    {book.title}
                  </span>
                  <button
                    type="button"
                    className="btn-icon !h-5 !w-5 text-faint hover:!text-danger"
                    title={t("universe.unlink")}
                    aria-label={t("universe.unlink")}
                    disabled={busy}
                    onClick={() => void remove(root, book.root)}
                  >
                    <Unlink size={12} strokeWidth={1.75} aria-hidden />
                  </button>
                </div>
                <p className="truncate font-mono text-[10px] text-faint">{book.root}</p>
                {book.reachable ? (
                  <p className="text-[11px] text-muted">
                    {t("universe.counts")
                      .replace("{d}", String(book.documents))
                      .replace("{w}", book.words.toLocaleString("en-US"))
                      .replace("{c}", String(book.codex))}
                  </p>
                ) : (
                  <p className="text-[11px] text-warning">{t("universe.unreachable")}</p>
                )}
                {/* Share of the series' words — the arc-at-a-glance bar. */}
                <div className="h-1 w-full overflow-hidden rounded bg-layer-2">
                  <div
                    className="h-1 rounded bg-accent/70"
                    style={{
                      width: `${
                        totalWords > 0
                          ? Math.max(3, Math.round((book.words / totalWords) * 100))
                          : 0
                      }%`,
                    }}
                  />
                </div>
                {book.updatedAt ? (
                  <p className="text-[10px] text-faint">
                    {t("series.updated")}{" "}
                    {new Date(book.updatedAt).toLocaleDateString()}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {/* Merged bible */}
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="label-caps mr-auto">{t("universe.bible")}</h3>
          <span className="flex items-center gap-1.5 rounded border border-edge px-2 py-1">
            <Search size={12} strokeWidth={1.75} className="text-faint" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("universe.searchPh")}
              aria-label={t("universe.searchPh")}
              className="w-44 bg-transparent text-[11px] text-ink placeholder:text-faint focus:outline-none"
            />
          </span>
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          <button
            type="button"
            className={`chip-btn ${
              bookFilter === "all"
                ? "border-accent text-accent"
                : "border-edge text-muted hover:text-ink"
            }`}
            onClick={() => setBookFilter("all")}
          >
            {t("universe.allBooks")}
          </button>
          <button
            type="button"
            className={`chip-btn ${
              bookFilter === root
                ? "border-accent text-accent"
                : "border-edge text-muted hover:text-ink"
            }`}
            onClick={() => setBookFilter(root)}
          >
            {t("universe.thisBook")}
          </button>
          {books
            .filter((book) => book.reachable)
            .map((book) => (
              <button
                key={book.root}
                type="button"
                className={`chip-btn max-w-40 truncate ${
                  bookFilter === book.root
                    ? "border-accent text-accent"
                    : "border-edge text-muted hover:text-ink"
                }`}
                onClick={() => setBookFilter(book.root)}
              >
                {book.title}
              </button>
            ))}
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          <button
            type="button"
            className={`chip-btn ${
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
              className={`chip-btn ${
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

        {shown.length === 0 ? (
          <p className="mt-4 font-serif text-sm italic text-faint">{t("universe.noMatches")}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {shown.slice(0, 400).map((entry) => (
              <li
                key={`${entry.bookRoot}-${entry.id}`}
                className="flex min-w-0 flex-col gap-0.5 border-b border-edge pb-2"
              >
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate text-xs font-medium text-ink">{entry.name}</span>
                  <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide text-faint">
                    {t(`codex.kind.${entry.entryType}`)}
                  </span>
                  <span
                    className="ml-auto shrink-0 rounded-full border border-edge px-1.5 py-px font-mono text-[9px] text-faint"
                    title={entry.bookRoot}
                  >
                    {entry.bookRoot === root ? t("universe.thisBook") : entry.bookTitle}
                  </span>
                </div>
                {entry.summary ? (
                  <p className="line-clamp-2 text-[11px] leading-5 text-muted">
                    {entry.summary}
                  </p>
                ) : null}
              </li>
            ))}
            {shown.length > 400 ? (
              <li className="font-mono text-[10px] text-faint">+{shown.length - 400}</li>
            ) : null}
          </ul>
        )}
      </div>
    </section>
  );
}
