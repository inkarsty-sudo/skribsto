/**
 * Paragraph bookmark jump list (ROADMAP §7 item 102): every bookmark in
 * the project, newest first. Click a row to jump to the block; × removes
 * the bookmark without leaving the dialog.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { Bookmark as BookmarkIcon, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { Bookmark } from "../../types";

export function BookmarksDialog() {
  const { t } = useI18n();
  const open = useUI((s) => s.bookmarksOpen);
  const setOpen = useUI((s) => s.setBookmarksOpen);
  const bookmarks = useProject((s) => s.bookmarks);
  const nodes = useProject((s) => s.current?.nodes ?? null);
  const select = useProject((s) => s.select);
  const toggle = useProject((s) => s.toggleBookmark);

  const titleOf = (docId: string): string =>
    nodes?.find((node) => node.id === docId)?.title ?? docId;

  const jump = (bookmark: Bookmark) => {
    setOpen(false);
    // Set the jump marker first: whichever editor instance ends up
    // owning this document resolves it once its content is in.
    useUI.getState().setBookmarkJump({
      docId: bookmark.docId,
      paraIndex: bookmark.paraIndex,
      preview: bookmark.preview,
    });
    void select(bookmark.docId);
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 font-serif text-lg">
              <BookmarkIcon className="h-4 w-4 text-accent" aria-hidden />
              {t("bookmarks.title")}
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
            {t("bookmarks.hint")}
          </Dialog.Description>

          <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            {bookmarks.length === 0 ? (
              <p className="px-1 py-6 font-serif text-sm italic text-faint">
                {t("bookmarks.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {bookmarks.map((bookmark) => (
                  <li
                    key={`${bookmark.docId}:${bookmark.paraIndex}:${bookmark.preview}`}
                    className="virt-row flex items-stretch gap-1"
                  >
                    <button
                      type="button"
                      onClick={() => jump(bookmark)}
                      className="min-w-0 flex-1 rounded px-2.5 py-2 text-left hover:bg-layer-2"
                    >
                      <span className="block truncate text-sm text-ink">
                        {bookmark.preview || "…"}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] uppercase tracking-wider text-faint">
                        {titleOf(bookmark.docId)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn-icon !h-8 !w-8 shrink-0 self-center text-faint hover:text-danger"
                      aria-label={t("bookmarks.remove")}
                      title={t("bookmarks.remove")}
                      onClick={() =>
                        void toggle(
                          bookmark.docId,
                          bookmark.paraIndex,
                          bookmark.preview,
                        )
                      }
                    >
                      <X size={14} strokeWidth={1.75} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="mt-3 font-mono text-[10px] text-faint">
            {t("bookmarks.count").replace("{n}", String(bookmarks.length))}
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
