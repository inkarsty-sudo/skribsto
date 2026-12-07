/**
 * Export: the binder tree out of the studio as Markdown, plain text, or a
 * styled HTML page. The backend renders; the author picks the destination
 * with the native save dialog; nothing is written until then.
 */
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, Image as ImageIcon, Loader, Plus, X } from "lucide-react";
import { isMobilePlatform } from "../../lib/folderPick";
import { pickImagePath } from "../../lib/imagePick";
import {
  clearPublishingCover,
  defaultExportPath,
  exportManuscript,
  exportProjectBundle,
  formatTauriError,
  getPublishing,
  isTauri,
  saveExport,
  saveExportBinary,
  savePublishing,
  setPublishingCover,
} from "../../lib/tauri";
import { runExportHooks } from "../../lib/pluginHost";
import type { PublishingInfo } from "../../types";
import { blobToBase64, buildEpubBlob, type EpubFile } from "../../lib/epub";
import { useI18n } from "../../lib/i18n";
import {
  TRIM_ORDER,
  buildPrintExtras,
  loadPrintOptions,
  savePrintOptions,
  type PrintOptions,
  type TrimKey,
} from "../../lib/printOptions";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { ExportFormat, ExportScope } from "../../types";

const FORMATS: {
  value: ExportFormat;
  labelKey: string;
  hintKey: string;
}[] = [
  { value: "md", labelKey: "export.markdown", hintKey: "export.hintMd" },
  { value: "txt", labelKey: "export.text", hintKey: "export.hintTxt" },
  { value: "html", labelKey: "export.html", hintKey: "export.hintHtml" },
  { value: "epub", labelKey: "export.epub", hintKey: "export.hintEpub" },
  { value: "docx", labelKey: "export.docx", hintKey: "export.hintDocx" },
  { value: "pdf", labelKey: "export.pdf", hintKey: "export.hintPdf" },
  { value: "archive", labelKey: "export.archive", hintKey: "export.hintArchive" },
  { value: "serialize", labelKey: "export.serialize", hintKey: "export.hintSerialize" },
];

/**
 * Open the rendered HTML in a hidden iframe and hand it to the system
 * print dialog — "Save as PDF" lives there. Print CSS forces chapter
 * page breaks; the file name comes from the document title.
 */
/** The print-ready page: title, print CSS (chapter breaks + trim size),
 *  and the running-heads extras. Shared by the print-dialog path and the
 *  mobile save-to-file path — Android WebView has no print dialog. */
function printReadyHtml(
  html: string,
  fileName: string,
  extraCss = "",
  extraBody = "",
): string {
  const title = fileName.replace(/[\\/:*?"<>|]/g, "-");
  const withPrintCss = html
    .replace(
      /<title>.*?<\/title>/,
      `<title>${title}</title>`,
    )
    .replace(
      "</head>",
      "<style>@media print{body{margin:2cm;color:#111;background:#fff}" +
        "h1{break-before:page}h1:first-of-type{break-before:avoid}" +
        "a{color:inherit;text-decoration:none}}" +
        "@page{margin:2cm}</style>" +
        // Trim size + running heads (item 15) — declared last so its
        // @page rule wins over the generic margin above.
        (extraCss ? `<style>${extraCss}</style>` : "") +
        "</head>",
    );
  return extraBody && withPrintCss.includes("</body>")
    ? withPrintCss.replace("</body>", `${extraBody}</body>`)
    : withPrintCss;
}

function printAsPdf(
  html: string,
  fileName: string,
  extraCss = "",
  extraBody = "",
): void {
  const withExtras = printReadyHtml(html, fileName, extraCss, extraBody);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    throw new Error("print is unavailable in this window");
  }
  doc.open();
  doc.write(withExtras);
  doc.close();
  const trigger = () => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    // print() blocks until the dialog closes in most engines; sweep later
    // in case it returned immediately.
    window.setTimeout(() => iframe.remove(), 120_000);
  };
  if (doc.readyState === "complete") {
    window.setTimeout(trigger, 300);
  } else {
    iframe.onload = () => window.setTimeout(trigger, 300);
  }
}

/** Formats that arrive as a JSON manifest and are zipped client-side. */
function isZipFormat(format: ExportFormat): boolean {
  return (
    format === "epub" ||
    format === "docx" ||
    format === "archive" ||
    format === "serialize"
  );
}

/** Extension the saved archive gets (everything zipped lands in .zip). */
function zipExtFor(format: ExportFormat): string {
  return format === "archive" || format === "serialize" ? ".zip" : `.${format}`;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ExportDialog({ open, onOpenChange }: Props) {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const selectedId = useProject((s) => s.selectedId);
  const nodes = useProject((s) => s.current?.nodes ?? []);
  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;

  const [format, setFormat] = useState<ExportFormat>("md");
  const [printOpts, setPrintOpts] = useState<PrintOptions>(() => loadPrintOptions());
  const updatePrint = (patch: Partial<PrintOptions>) => {
    setPrintOpts((prev) => {
      const next = { ...prev, ...patch };
      savePrintOptions(next);
      return next;
    });
  };
  const [scope, setScope] = useState<ExportScope>("book");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Publishing: imprint fields + cover, loaded when the dialog opens.
  const [publishing, setPublishing] = useState<PublishingInfo | null>(null);
  const [draft, setDraft] = useState({
    publisher: "",
    copyright: "",
    description: "",
    isbn: "",
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void getPublishing(current.root).then(
      (info) => {
        if (cancelled) return;
        setPublishing(info);
        setDraft({
          publisher: info.publisher,
          copyright: info.copyright,
          description: info.description,
          isbn: info.isbn,
        });
      },
      () => {
        /* unreachable project: the section stays blank, export still works */
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, current.root]);

  const persistImprint = async () => {
    // Never write blanks over a real imprint: if the load failed, the
    // draft is empty and there is nothing to save.
    if (!publishing) return;
    try {
      const next = await savePublishing({ root: current.root, ...draft });
      setPublishing(next);
      setError(null);
    } catch (err) {
      setError(formatTauriError(err));
    }
  };

  /** Native save dialog on desktop; the app's Exports folder on mobile
   *  (scoped storage's content:// URIs are unwritable from Rust — the
   *  success toast shows the full path). */
  const resolveSavePath = async (
    defaultPath: string,
    title: string,
  ): Promise<string | null> => {
    if (isTauri() && isMobilePlatform()) {
      return defaultExportPath(defaultPath);
    }
    const path = await saveDialog({ defaultPath, title });
    return typeof path === "string" && path ? path : null;
  };

  const pickCover = async () => {
    const picked = await pickImagePath();
    if (!picked) return;
    try {
      setPublishing(await setPublishingCover(current.root, picked));
      setError(null);
    } catch (err) {
      setError(formatTauriError(err));
    }
  };

  const dropCover = async () => {
    try {
      setPublishing(await clearPublishingCover(current.root));
      setError(null);
    } catch (err) {
      setError(formatTauriError(err));
    }
  };

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // A field the author just left may still be saving; wait for it
      // so the export reads the imprint the screen shows.
      await persistImprint();
      if (format === "pdf") {
        // Render the HTML, then print it — the system dialog owns the
        // actual "Save as PDF" step (no file is written by the app).
        const html = await exportManuscript({
          root: current.root,
          scope,
          docId: selectedId,
          format: "html",
        });
        const extras = buildPrintExtras(
          printOpts,
          current.meta.title.trim() ||
            current.root.split(/[\\/]/).filter(Boolean).pop() ||
            "Manuscript",
        );
        if (isTauri() && isMobilePlatform()) {
          // Android WebView has no print dialog: save the same
          // print-ready page into the app's Exports folder so the
          // author can open it in a browser and print to PDF there.
          const path = await resolveSavePath(
            html.fileName,
            t("export.dialogTitle"),
          );
          if (!path) {
            setBusy(false);
            return;
          }
          await saveExport(
            path,
            printReadyHtml(html.content, html.fileName, extras.css, extras.body),
          );
          useUI
            .getState()
            .toast("success", t("export.pdfSaved").replace("{path}", path));
          onOpenChange(false);
          return;
        }
        printAsPdf(
          html.content,
          html.fileName.replace(/\.html$/, ".pdf"),
          extras.css,
          extras.body,
        );
        useUI
          .getState()
          .toast("success", t("export.pdfHint"));
        onOpenChange(false);
        return;
      }
      if (format === "archive") {
        // Whole project (every bundle file), not just the manuscript.
        const manifest = await exportProjectBundle(current.root);
        const path = await resolveSavePath(
          manifest.fileName.replace(/\.json$/, ".zip"),
          t("export.dialogTitle"),
        );
        if (!path) {
          setBusy(false);
          return;
        }
        const blob = buildEpubBlob(
          JSON.parse(manifest.content) as EpubFile[],
        );
        await saveExportBinary(path, await blobToBase64(blob));
        useUI
          .getState()
          .toast("success", t("export.saved").replace("{path}", path));
        onOpenChange(false);
        return;
      }
      const bundle = await exportManuscript({
        root: current.root,
        scope,
        docId: selectedId,
        format,
      });
      // EPUB & DOCX: the backend returned a JSON contents manifest; zip
      // it here with the same STORE-only writer.
      const isBinary = isZipFormat(format);
      const fileName = isBinary
        ? bundle.fileName.replace(/\.json$/, zipExtFor(format))
        : bundle.fileName;
      const path = await resolveSavePath(fileName, t("export.dialogTitle"));
      if (!path) {
        setBusy(false);
        return; // The author closed the save dialog: nothing was written.
      }
      if (isBinary) {
        const blob = buildEpubBlob(JSON.parse(bundle.content) as EpubFile[]);
        await saveExportBinary(path, await blobToBase64(blob));
      } else {
        // Plugin export hooks (item 112): text formats only, chained.
        const processed = runExportHooks({
          format,
          fileName,
          content: bundle.content,
        });
        await saveExport(path, processed);
      }
      useUI
        .getState()
        .toast("success", t("export.saved").replace("{path}", path));
      onOpenChange(false);
    } catch (err) {
      setError(formatTauriError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-serif text-lg">
              {t("export.dialogTitle")}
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
            {t("export.description")}
          </Dialog.Description>

          <div className="mt-4 space-y-4">
            <div>
              <p className="label-caps">{t("export.format")}</p>
              <div className="mt-1.5 space-y-1">
                {FORMATS.map((option) => (
                  <label
                    key={option.value}
                    className={
                      "flex cursor-pointer items-baseline gap-2 rounded border px-2.5 py-1.5 transition-colors " +
                      (format === option.value
                        ? "border-accent bg-layer-2"
                        : "border-edge hover:border-muted")
                    }
                  >
                    <input
                      type="radio"
                      name="export-format"
                      className="accent-[var(--accent)]"
                      checked={format === option.value}
                      onChange={() => setFormat(option.value)}
                    />
                    <span className="text-sm text-ink">
                      {t(option.labelKey)}
                    </span>
                    <span className="ml-auto text-[10px] text-faint">
                      {t(option.hintKey)}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* PDF options (item 15): trim size + running heads. */}
            {format === "pdf" ? (
              <div className="rounded border border-edge bg-layer-2 px-2.5 py-2">
                <p className="label-caps text-faint">{t("print.trim")}</p>
                <select
                  value={printOpts.trim}
                  onChange={(e) => updatePrint({ trim: e.target.value as TrimKey })}
                  aria-label={t("print.trim")}
                  className="mt-1.5 w-full input px-2 py-1.5 text-xs text-ink"
                >
                  {TRIM_ORDER.map((key) => (
                    <option key={key} value={key}>
                      {t(`print.trim.${key}`)}
                    </option>
                  ))}
                </select>
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={printOpts.runningHeads}
                    onChange={(e) => updatePrint({ runningHeads: e.target.checked })}
                    className="accent-[var(--accent)]"
                  />
                  {t("print.heads")}
                </label>
                <p className="mt-1 text-[10px] leading-4 text-faint">
                  {t("print.headsHint")}
                </p>
              </div>
            ) : null}

            <div>
              <p className="label-caps">{t("export.scopeLabel")}</p>
              <div className="mt-1.5 flex gap-1">
                {(
                  [
                    { value: "book", label: t("export.wholeBook") },
                    { value: "scene", label: t("export.thisScene") },
                  ] as { value: ExportScope; label: string }[]
                ).map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    disabled={
                      format === "archive" ||
                      format === "serialize" ||
                      (option.value === "scene" && !selectedNode)
                    }
                    className={
                      "flex-1 rounded border px-2 py-1.5 text-xs transition-colors disabled:opacity-40 " +
                      (scope === option.value
                        ? "border-accent bg-layer-2 text-ink"
                        : "border-edge text-muted hover:border-muted")
                    }
                    onClick={() => setScope(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {scope === "scene" && selectedNode ? (
                <p className="mt-1 truncate text-[10px] text-faint">
                  {selectedNode.title}
                </p>
              ) : null}
            </div>

            <div>
              <p className="label-caps">{t("publish.heading")}</p>
              <div className="mt-1.5 flex items-start gap-2.5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded border border-edge bg-layer-2">
                  {publishing?.coverUrl ? (
                    <img
                      src={publishing.coverUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="h-4 w-4 text-faint" aria-hidden />
                  )}
                </div>
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="btn-ghost !px-2 !py-1 !text-xs"
                      onClick={() => void pickCover()}
                    >
                      <Plus className="h-3 w-3" aria-hidden />
                      {t("publish.chooseCover")}
                    </button>
                    {publishing?.hasCover ? (
                      <button
                        type="button"
                        className="btn-text !text-xs"
                        onClick={() => void dropCover()}
                      >
                        {t("publish.removeCover")}
                      </button>
                    ) : null}
                  </div>
                  <p className="text-[10px] leading-4 text-faint">
                    {t("publish.coverHint")}
                  </p>
                </div>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] uppercase tracking-wide text-faint">
                    {t("publish.publisher")}
                  </span>
                  <input
                    className="input mt-0.5 w-full px-2 py-1 text-xs"
                    value={draft.publisher}
                    onChange={(e) => setDraft({ ...draft, publisher: e.target.value })}
                    onBlur={() => void persistImprint()}
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase tracking-wide text-faint">
                    {t("publish.isbn")}
                  </span>
                  <input
                    className="input mt-0.5 w-full px-2 py-1 text-xs"
                    value={draft.isbn}
                    onChange={(e) => setDraft({ ...draft, isbn: e.target.value })}
                    onBlur={() => void persistImprint()}
                  />
                </label>
              </div>
              <label className="mt-2 block">
                <span className="text-[10px] uppercase tracking-wide text-faint">
                  {t("publish.copyright")}
                </span>
                <input
                  className="input mt-0.5 w-full px-2 py-1 text-xs"
                  value={draft.copyright}
                  onChange={(e) => setDraft({ ...draft, copyright: e.target.value })}
                  onBlur={() => void persistImprint()}
                />
              </label>
              <label className="mt-2 block">
                <span className="text-[10px] uppercase tracking-wide text-faint">
                  {t("publish.description")}
                </span>
                <textarea
                  rows={2}
                  className="input mt-0.5 w-full resize-none px-2 py-1 text-xs"
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  onBlur={() => void persistImprint()}
                />
              </label>
            </div>

            {error ? <p className="text-xs text-danger">{error}</p> : null}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="btn-icon"
                  title={t("common.cancel")}
                  aria-label={t("common.cancel")}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="btn-primary !px-3 !py-1.5"
                disabled={busy}
                onClick={() => void run()}
                title={busy ? t("export.rendering") : t("export.run")}
                aria-label={t("export.run")}
              >
                {busy ? (
                  <Loader className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="h-4 w-4" aria-hidden />
                )}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}