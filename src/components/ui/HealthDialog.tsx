/**
 * Per-project health check (ROADMAP §8 item 110): a read-only scan that
 * compares `manuscript/*.md` on disk with what `.codex/index.db`
 * believes and flags FTS drift. Every finding it can report is fixed by
 * one action — rebuild the index from disk — so the dialog's only verb
 * is exactly that.
 */
import { useCallback, useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Activity, RefreshCw, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  formatTauriError,
  projectHealthCheck,
  reindexProject,
} from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import type { HealthReport } from "../../types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const baseName = (file: string): string => file.split("/").pop() ?? file;

export function HealthDialog() {
  const { t } = useI18n();
  const open = useUI((s) => s.healthOpen);
  const setOpen = useUI((s) => s.setHealthOpen);
  const root = useProject((s) => s.current?.root ?? null);

  const [report, setReport] = useState<HealthReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const scan = useCallback(async () => {
    if (!root) return;
    setBusy(true);
    setError(null);
    try {
      setReport(await projectHealthCheck(root));
    } catch (err) {
      setError(formatTauriError(err));
      setReport(null);
    } finally {
      setBusy(false);
    }
  }, [root]);

  useEffect(() => {
    if (open) void scan();
  }, [open, scan]);

  const rebuild = async () => {
    if (!root) return;
    setBusy(true);
    try {
      const done = await reindexProject(root);
      useUI
        .getState()
        .toast("success", t("projectHealth.rebuilt").replace("{docs}", String(done.documents)));
      await scan();
    } catch (err) {
      setError(formatTauriError(err));
    } finally {
      setBusy(false);
    }
  };

  const clean =
    report &&
    report.orphanedFiles.length === 0 &&
    report.missingFiles.length === 0 &&
    !report.ftsDrift;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 font-serif text-lg">
              <Activity className="h-4 w-4 text-accent" aria-hidden />
              {t("projectHealth.title")}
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
            {t("projectHealth.hint")}
          </Dialog.Description>

          <div className="mt-3 min-h-0 flex-1 overflow-y-auto text-sm">
            {error && (
              <p className="rounded border border-danger/40 bg-danger/10 px-3 py-2 text-danger">
                {error}
              </p>
            )}
            {busy && !report && (
              <p className="px-1 py-6 text-center text-faint">{t("projectHealth.scanning")}</p>
            )}
            {report && (
              <div className="space-y-3">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <dt className="text-muted">{t("projectHealth.documents")}</dt>
                  <dd className="text-right tabular-nums">{report.documents}</dd>
                  <dt className="text-muted">{t("projectHealth.files")}</dt>
                  <dd className="text-right tabular-nums">{report.manuscriptFiles}</dd>
                  <dt className="text-muted">{t("projectHealth.indexSize")}</dt>
                  <dd className="text-right tabular-nums">
                    {formatBytes(report.indexBytes)}
                  </dd>
                  <dt className="text-muted">{t("projectHealth.fts")}</dt>
                  <dd
                    className={
                      report.ftsDrift
                        ? "text-right text-danger"
                        : "text-right text-success"
                    }
                  >
                    {report.ftsDrift ? t("projectHealth.ftsDrift") : t("projectHealth.ftsOk")}
                  </dd>
                </dl>

                {clean && (
                  <p className="rounded border border-success/40 bg-success/10 px-3 py-2 text-success">
                    {t("projectHealth.clean")}
                  </p>
                )}

                {report.orphanedFiles.length > 0 && (
                  <section>
                    <h4 className="text-xs font-medium uppercase tracking-wide text-muted">
                      {t("projectHealth.orphaned")} ({report.orphanedFiles.length})
                    </h4>
                    <ul className="mt-1 space-y-0.5">
                      {report.orphanedFiles.map((file) => (
                        <li
                          key={file}
                          className="truncate rounded px-2 py-1 bg-layer-2 text-ink"
                          title={file}
                        >
                          {baseName(file)}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-faint">{t("projectHealth.orphanedHint")}</p>
                  </section>
                )}

                {report.missingFiles.length > 0 && (
                  <section>
                    <h4 className="text-xs font-medium uppercase tracking-wide text-muted">
                      {t("projectHealth.missing")} ({report.missingFiles.length})
                    </h4>
                    <ul className="mt-1 space-y-0.5">
                      {report.missingFiles.map((file) => (
                        <li
                          key={file}
                          className="truncate rounded px-2 py-1 bg-layer-2 text-danger/90"
                          title={file}
                        >
                          {baseName(file)}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-faint">{t("projectHealth.missingHint")}</p>
                  </section>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-3">
            <button
              type="button"
              className="btn-ghost !px-3 !py-1.5 text-xs"
              onClick={() => void scan()}
              disabled={busy}
            >
              {t("projectHealth.rescan")}
            </button>
            <div className="flex items-center gap-2">
              <Dialog.Close className="btn-text !text-xs" disabled={busy}>
                {t("common.close")}
              </Dialog.Close>
              <button
                type="button"
                className="btn-primary !px-3 !py-1.5 text-xs disabled:opacity-50"
                onClick={() => void rebuild()}
                disabled={busy || !report}
              >
                <RefreshCw
                  size={13}
                  strokeWidth={1.75}
                  className={`mr-1 inline align-[-2px] ${busy ? "animate-spin" : ""}`}
                  aria-hidden
                />
                {t("projectHealth.rebuild")}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
