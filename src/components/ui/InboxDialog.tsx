/**
 * Idea inbox (item 8): quick capture for thoughts that would otherwise
 * break the flow — open from the palette, the rebinding-friendly
 * mod+shift+i, or the OS-global Ctrl/Cmd+Alt+I hotkey.
 */
import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Lightbulb, Plus, Trash2, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { useInboxStore } from "../../stores/inboxStore";

export function InboxDialog() {
  const { t } = useI18n();
  const open = useUI((s) => s.inboxOpen);
  const setOpen = useUI((s) => s.setInboxOpen);
  const root = useProject((s) => s.current)?.root ?? null;
  const items = useInboxStore((s) => s.items);
  const load = useInboxStore((s) => s.load);
  const add = useInboxStore((s) => s.add);
  const toggle = useInboxStore((s) => s.toggle);
  const remove = useInboxStore((s) => s.remove);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (open && root) void load(root);
  }, [open, root, load]);

  // The OS-global hotkey (Ctrl/Cmd+Alt+I) arrives as an event from Rust.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void listen("idea-capture", () => useUI.getState().setInboxOpen(true)).then(
      (fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      },
    );
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // The global hotkey fires from any app — focus the input on open.
  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 50);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  const submit = () => {
    if (!root || !draft.trim()) return;
    void add(root, draft);
    setDraft("");
    inputRef.current?.focus();
  };

  const openCount = items.filter((item) => !item.done).length;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 font-serif text-lg">
              <Lightbulb className="h-4 w-4 text-accent" aria-hidden />
              {t("inbox.title")}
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
            {t("inbox.hint").replace("{n}", String(openCount))}
          </Dialog.Description>

          <div className="mt-3 flex items-end gap-2">
            <label className="block min-w-0 flex-1">
              <textarea
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                rows={2}
                placeholder={t("inbox.placeholder")}
                aria-label={t("inbox.placeholder")}
                className="w-full input resize-none px-2.5 py-1.5 text-sm text-ink"
              />
            </label>
            <button
              type="button"
              className="btn-primary shrink-0 !px-3 !py-2 text-xs disabled:opacity-50"
              disabled={!root || !draft.trim()}
              onClick={submit}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span className="ml-1">{t("inbox.add")}</span>
            </button>
          </div>

          <div className="mt-4 space-y-1.5">
            {items.length === 0 ? (
              <p className="py-4 text-center font-serif text-sm italic text-faint">
                {t("inbox.empty")}
              </p>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className="virt-row flex items-start gap-2 rounded border border-edge bg-layer-2 px-2.5 py-2"
                >
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => root && void toggle(root, item.id)}
                    aria-label={t("inbox.markDone")}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <p
                    className={
                      "min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-5 " +
                      (item.done ? "text-faint line-through" : "text-ink")
                    }
                  >
                    {item.text}
                  </p>
                  <button
                    type="button"
                    className="btn-icon !h-5 !w-5 text-faint hover:!text-danger"
                    aria-label={t("common.delete")}
                    title={t("common.delete")}
                    onClick={() => root && void remove(root, item.id)}
                  >
                    <Trash2 size={12} strokeWidth={1.75} />
                  </button>
                </div>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
