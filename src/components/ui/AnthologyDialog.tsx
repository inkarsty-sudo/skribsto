/**
 * Anthology / comp builder (item 17): gather chapters from the linked
 * books in the Universe and assemble them into one new document of the
 * current project — then export it like any other manuscript.
 */
import { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { LibraryBig, Loader, Plus, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  createDocument,
  formatTauriError,
  getDocument,
  listDocuments,
  updateDocumentContent,
} from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { DocumentNode, UniverseBook } from "../../types";
import { useUniverseStore } from "../../stores/universeStore";

type Selection = ReadonlySet<string>; // `${bookRoot}:${docId}`

interface DocPick {
  id: string;
  title: string;
  wordCount: number;
}

/** Outline order: parents before children, siblings by sortOrder. */
function orderedDocs(docs: DocumentNode[]): DocPick[] {
  const byParent = new Map<string | null, DocumentNode[]>();
  for (const doc of docs) {
    const list = byParent.get(doc.parentId) ?? [];
    list.push(doc);
    byParent.set(doc.parentId, list);
  }
  const out: DocPick[] = [];
  const walk = (parent: string | null) => {
    const children = [...(byParent.get(parent) ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    for (const child of children) {
      out.push({ id: child.id, title: child.title, wordCount: child.wordCount });
      walk(child.id);
    }
  };
  walk(null);
  return out;
}

export function AnthologyDialog() {
  const { t } = useI18n();
  const open = useUI((s) => s.anthologyOpen);
  const setOpen = useUI((s) => s.setAnthologyOpen);
  const root = useProject((s) => s.current)?.root ?? null;
  const books = useUniverseStore((s) => s.books);
  const [title, setTitle] = useState("");
  const [docsByBook, setDocsByBook] = useState<Record<string, DocPick[]>>({});
  const [selected, setSelected] = useState<Selection>(new Set());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const reachable = useMemo(
    () => books.filter((book: UniverseBook) => book.reachable),
    [books],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setSelected(new Set());
    setTitle((prev) => prev || t("anthology.defaultTitle"));
    void (async () => {
      const entries = await Promise.all(
        reachable.map(async (book) => {
          try {
            const docs = await listDocuments(book.root);
            return [book.root, orderedDocs(docs)] as const;
          } catch {
            return [book.root, []] as const;
          }
        }),
      );
      if (cancelled) return;
      setDocsByBook(Object.fromEntries(entries));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // `t` is stable for the session; rerun only on open/book changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reachable]);

  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  };

  const selectedCount = selected.size;

  const build = async () => {
    if (!root || selectedCount === 0 || busy) return;
    setBusy(true);
    try {
      const sections: string[] = [];
      for (const book of reachable) {
        const docs = docsByBook[book.root] ?? [];
        for (const doc of docs) {
          if (!selected.has(`${book.root}:${doc.id}`)) continue;
          const content = await getDocument(book.root, doc.id);
          sections.push(`## ${book.title}\n\n### ${doc.title}\n\n${content.body}`);
        }
      }
      if (sections.length === 0) throw new Error("nothing selected");
      const heading = `# ${title.trim() || t("anthology.defaultTitle")}`;
      const body = `${heading}\n\n${sections.join("\n\n---\n\n")}\n`;
      const created = await createDocument(root, null, "chapter", heading.slice(2));
      await updateDocumentContent(root, created.id, body);
      useUI
        .getState()
        .toast("success", t("anthology.built").replace("{n}", String(sections.length)));
      setOpen(false);
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 font-serif text-lg">
              <LibraryBig className="h-4 w-4 text-accent" aria-hidden />
              {t("anthology.title")}
            </Dialog.Title>
            <Dialog.Close
              className="btn-icon !h-7 !w-7 text-faint hover:text-ink"
              aria-label={t("common.close")}
              title={t("common.close")}
            >
              <X size={16} strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-1 text-xs leading-5 text-muted">
            {t("anthology.hint")}
          </Dialog.Description>

          <label className="mt-3 block">
            <span className="label-caps text-faint">{t("anthology.name")}</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("anthology.defaultTitle")}
              className="mt-0.5 w-full input px-2.5 py-1.5 text-sm text-ink"
            />
          </label>

          <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto">
            {loading ? (
              <p className="flex items-center gap-2 py-4 text-center text-xs text-muted">
                <Loader className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {t("anthology.loading")}
              </p>
            ) : reachable.length === 0 ? (
              <p className="py-4 text-center font-serif text-sm italic text-faint">
                {t("anthology.noBooks")}
              </p>
            ) : (
              reachable.map((book) => {
                const docs = docsByBook[book.root] ?? [];
                return (
                  <div key={book.root} className="rounded border border-edge bg-layer-2 px-2.5 py-2">
                    <p className="truncate text-xs font-medium text-ink">{book.title}</p>
                    {docs.length === 0 ? (
                      <p className="mt-1 text-[11px] text-faint">{t("anthology.noDocs")}</p>
                    ) : (
                      <div className="mt-1.5 space-y-1">
                        {docs.map((doc) => {
                          const key = `${book.root}:${doc.id}`;
                          return (
                            <label
                              key={key}
                              className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-[11px] hover:bg-layer"
                            >
                              <input
                                type="checkbox"
                                checked={selected.has(key)}
                                onChange={() => toggle(key)}
                                className="accent-[var(--accent)]"
                              />
                              <span className="min-w-0 flex-1 truncate text-muted">
                                {doc.title}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-faint">
                                {doc.wordCount.toLocaleString()}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-3 flex items-center gap-3">
            <span className="text-[11px] text-muted">
              {t("anthology.selected").replace("{n}", String(selectedCount))}
            </span>
            <button
              type="button"
              className="btn-primary ml-auto !px-4 !py-2 text-xs disabled:opacity-50"
              disabled={!root || selectedCount === 0 || busy}
              onClick={() => void build()}
            >
              {busy ? (
                <Loader className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden />
              )}
              <span className="ml-1">{t("anthology.build")}</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
