/**
 * In-app folder picker — the mobile face of `pickFolder`.
 *
 * Android scoped storage has no usable system directory dialog for our
 * paths, so this modal walks `list_storage_roots` → `list_directory`
 * (Rust, confined to the app's own storage). Desktop never shows it —
 * the native dialog takes over — but the component is platform-agnostic
 * so the flow is identical wherever it appears.
 */
import { useCallback, useEffect, useState } from "react";
import {
  pickFolderOnDevice,
  resolveFolderPick,
  useFolderPick,
} from "../../lib/folderPick";
import { useI18n } from "../../lib/i18n";
import {
  formatTauriError,
  listDirectory,
  listStorageRoots,
} from "../../lib/tauri";
import type { FolderEntry } from "../../types";

export function FolderPicker() {
  const open = useFolderPick((s) => s.open);
  const title = useFolderPick((s) => s.title);
  const { t } = useI18n();
  const [entries, setEntries] = useState<FolderEntry[]>([]);
  const [path, setPath] = useState<string | null>(null);
  const [backstack, setBackstack] = useState<Array<string | null>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);

  const load = useCallback(async (target: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const list = target ? await listDirectory(target) : await listStorageRoots();
      setEntries(list);
      setPath(target);
    } catch (err) {
      setEntries([]);
      setError(formatTauriError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBackstack([]);
    setPath(null);
    setEntries([]);
    setError(null);
    void load(null);
  }, [open, load]);

  // Escape cancels the pick — captured so the dialog underneath (Radix,
  // LanguagePicker, …) does NOT also close on the same keypress.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        resolveFolderPick(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;

  const enter = (entry: FolderEntry) => {
    setBackstack((h) => [...h, path]);
    void load(entry.path);
  };
  const up = () => {
    const previous = backstack[backstack.length - 1] ?? null;
    setBackstack((h) => h.slice(0, -1));
    void load(previous);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col rounded-panel border border-edge bg-layer p-4 shadow-panel">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="label-caps truncate">{title}</h2>
          <button
            type="button"
            className="btn-icon !h-7 !w-7 text-faint hover:text-ink"
            aria-label={t("common.close")}
            onClick={() => resolveFolderPick(null)}
          >
            ✕
          </button>
        </div>

        <div className="mb-2 truncate text-[11px] text-faint" dir="ltr">
          {path ?? t("picker.roots")}
        </div>

        {/* The way out of app-scoped storage: Android's own file
            manager, via the webview directory chooser (issue #87). The
            picked folder is staged as a copy inside the app. */}
        <button
          type="button"
          className="btn-ghost mb-2 w-full !px-2.5 !py-1.5 text-xs disabled:opacity-50"
          disabled={loading || browsing}
          onClick={() => {
            setBrowsing(true);
            setError(null);
            pickFolderOnDevice()
              .then((staged) => {
                if (staged) resolveFolderPick(staged.path);
              })
              .catch((err: unknown) => {
                setError(
                  typeof err === "string" ? err : (err as Error).message,
                );
              })
              .finally(() => setBrowsing(false));
          }}
        >
          {browsing ? t("picker.staging") : t("picker.browse")}
        </button>
        <p className="mb-2 text-[10px] leading-4 text-faint">
          {t("picker.browseHint")}
        </p>

        {error && (
          <div className="mb-2 rounded border border-danger px-2 py-1.5 text-xs text-danger">
            {error}
          </div>
        )}

        <div className="min-h-[180px] flex-1 overflow-y-auto rounded border border-edge/60">
          {loading ? (
            <div className="p-4 text-sm text-faint">{t("picker.loading")}</div>
          ) : entries.length === 0 ? (
            <div className="p-4 text-sm text-faint">{t("picker.empty")}</div>
          ) : (
            entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-layer focus-visible:bg-layer"
                onClick={() => enter(entry)}
              >
                <span aria-hidden="true">📁</span>
                <span className="truncate">{entry.name}</span>
              </button>
            ))
          )}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            className="btn-ghost !px-2.5 !py-1.5 !text-xs disabled:opacity-40"
            disabled={backstack.length === 0 || loading}
            onClick={up}
          >
            {t("picker.up")}
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-ghost !px-2.5 !py-1.5 !text-xs"
              onClick={() => resolveFolderPick(null)}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-50"
              disabled={!path || loading}
              onClick={() => resolveFolderPick(path)}
            >
              {t("picker.select")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
