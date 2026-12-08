/**
 * Citation manager (item 14): keep the bibliography here, drop `[@key]`
 * markers into the prose, and every export renders a References section.
 * Import a `.bib` file (Zotero/Mendeley export) or add entries by hand.
 */
import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BookMarked, Download, Plus, Quote, Trash2, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { isTauri } from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { useCitationsStore, type CitationEntry } from "../../stores/citationsStore";

const EMPTY_FORM = { key: "", author: "", title: "", year: "" };

export function CitationsDialog() {
  const { t } = useI18n();
  const open = useUI((s) => s.citationsOpen);
  const setOpen = useUI((s) => s.setCitationsOpen);
  const root = useProject((s) => s.current)?.root ?? null;
  const entries = useCitationsStore((s) => s.entries);
  const load = useCitationsStore((s) => s.load);
  const add = useCitationsStore((s) => s.add);
  const remove = useCitationsStore((s) => s.remove);
  const importBibtex = useCitationsStore((s) => s.importBibtex);
  const insertMarker = useCitationsStore((s) => s.insertMarker);
  const [form, setForm] = useState(EMPTY_FORM);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && root) void load(root);
  }, [open, root, load]);

  const submit = () => {
    if (!root || !form.key.trim()) return;
    const entry: CitationEntry = {
      key: form.key.trim(),
      author: form.author.trim(),
      title: form.title.trim(),
      year: form.year.trim(),
      publisher: "",
      url: "",
    };
    void add(root, entry);
    setForm(EMPTY_FORM);
  };

  const onImportFile = async (file: File) => {
    if (!root) return;
    const text = await file.text();
    const count = await importBibtex(root, text);
    if (count > 0) {
      useUI.getState().toast("success", t("citations.imported").replace("{n}", String(count)));
    }
  };

  const insert = (key: string) => {
    if (insertMarker(key)) {
      useUI.getState().toast("success", t("citations.inserted").replace("{key}", key));
    } else {
      useUI.getState().toast("error", t("citations.noEditor"));
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 font-serif text-lg">
              <BookMarked className="h-4 w-4 text-accent" aria-hidden />
              {t("citations.title")}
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
            {t("citations.hint")}
          </Dialog.Description>

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              className="btn-ghost !px-2.5 !py-1.5 !text-xs"
              disabled={!isTauri() || !root}
              onClick={() => fileRef.current?.click()}
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              <span className="ml-1">{t("citations.import")}</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".bib,application/x-bibtex,text/plain"
              className="hidden"
              aria-label={t("citations.import")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onImportFile(file);
                e.target.value = "";
              }}
            />
            <span className="ml-auto font-mono text-[10px] text-faint">
              {t("citations.count").replace("{n}", String(entries.length))}
            </span>
          </div>

          {/* Manual add */}
          <div className="mt-3 rounded border border-edge bg-layer-2 px-2.5 py-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="label-caps text-faint">{t("citations.key")}</span>
                <input
                  value={form.key}
                  onChange={(e) => setForm({ ...form, key: e.target.value })}
                  placeholder="smith2020"
                  spellCheck={false}
                  className="mt-0.5 w-full input px-2 py-1 font-mono text-xs text-ink"
                />
              </label>
              <label className="block">
                <span className="label-caps text-faint">{t("citations.year")}</span>
                <input
                  value={form.year}
                  onChange={(e) => setForm({ ...form, year: e.target.value })}
                  placeholder="2020"
                  inputMode="numeric"
                  className="mt-0.5 w-full input px-2 py-1 text-xs text-ink"
                />
              </label>
              <label className="block col-span-2">
                <span className="label-caps text-faint">{t("citations.author")}</span>
                <input
                  value={form.author}
                  onChange={(e) => setForm({ ...form, author: e.target.value })}
                  placeholder="Smith, Jane"
                  className="mt-0.5 w-full input px-2 py-1 text-xs text-ink"
                />
              </label>
              <label className="block col-span-2">
                <span className="label-caps text-faint">{t("citations.work")}</span>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="On Writing"
                  className="mt-0.5 w-full input px-2 py-1 text-xs text-ink"
                />
              </label>
            </div>
            <button
              type="button"
              className="btn-primary mt-2 w-full !py-1.5 text-xs disabled:opacity-50"
              disabled={!root || !form.key.trim()}
              onClick={submit}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              <span className="ml-1">{t("citations.add")}</span>
            </button>
          </div>

          {/* Entries */}
          <div className="mt-3 min-h-0 flex-1 space-y-1.5 overflow-y-auto">
            {entries.length === 0 ? (
              <p className="py-4 text-center font-serif text-sm italic text-faint">
                {t("citations.empty")}
              </p>
            ) : (
              entries.map((entry) => (
                <div
                  key={entry.key}
                  className="flex items-start gap-2 rounded border border-edge bg-layer-2 px-2.5 py-2"
                >
                  <Quote size={12} strokeWidth={1.75} className="mt-1 shrink-0 text-accent" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[10px] text-faint">
                      [@{entry.key}]
                    </p>
                    <p className="truncate text-xs text-ink">
                      {entry.author || "—"}
                      {entry.year ? ` (${entry.year})` : ""}
                    </p>
                    {entry.title ? (
                      <p className="truncate text-[11px] text-muted">{entry.title}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="btn-ghost shrink-0 !px-2 !py-1 !text-[10px]"
                    onClick={() => insert(entry.key)}
                  >
                    {t("citations.insert")}
                  </button>
                  <button
                    type="button"
                    className="btn-icon !h-5 !w-5 shrink-0 text-faint hover:!text-danger"
                    aria-label={t("common.delete")}
                    title={t("common.delete")}
                    onClick={() => root && void remove(root, entry.key)}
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
