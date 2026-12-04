import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import {
  CloudOff,
  Download,
  Loader,
  RefreshCw,
  UploadCloud,
  X,
} from "lucide-react";
import { useUI } from "../../stores/uiStore";
import { useSyncStore } from "../../stores/syncStore";
import { useProject } from "../../stores/projectStore";
import { useI18n } from "../../lib/i18n";
import { isTauri } from "../../lib/tauri";

function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/**
 * Cloud sync (Supabase): connection settings, per-project sync, and
 * "download from cloud". Mounted from both the workspace (status bar) and
 * the launcher (header), so everything here must cope with no open project.
 */
export function SyncDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const current = useProject((s) => s.current);
  const toast = useUI((s) => s.toast);

  const state = useSyncStore((s) => s.state);
  const projectInfo = useSyncStore((s) => s.projectInfo);
  const loading = useSyncStore((s) => s.loading);
  const saving = useSyncStore((s) => s.saving);
  const syncing = useSyncStore((s) => s.syncing);
  const error = useSyncStore((s) => s.error);
  const cloudProjects = useSyncStore((s) => s.cloudProjects);
  const cloudLoading = useSyncStore((s) => s.cloudLoading);
  const downloading = useSyncStore((s) => s.downloading);
  const load = useSyncStore((s) => s.load);
  const saveCredentials = useSyncStore((s) => s.saveCredentials);
  const disconnect = useSyncStore((s) => s.disconnect);
  const syncNow = useSyncStore((s) => s.syncNow);
  const refreshCloud = useSyncStore((s) => s.refreshCloud);
  const download = useSyncStore((s) => s.download);

  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDisconnect(false);
    void load(current?.root ?? null);
  }, [open, current?.root, load]);

  const configured = state?.configured ?? false;

  const save = async () => {
    const ok = await saveCredentials(url.trim(), key);
    if (ok) {
      setUrl("");
      setKey("");
    }
  };

  const pullFromCloud = async (cloudId: string) => {
    try {
      const picked = await openFolderDialog({
        directory: true,
        multiple: false,
        title: t("sync.folderDialogTitle"),
      });
      if (typeof picked !== "string" || !picked) return;
      const root = await download(cloudId, picked);
      if (root) onOpenChange(false);
    } catch (err) {
      toast("error", String(err));
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-serif text-lg">
              {t("sync.title")}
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
            {t("sync.description")}
          </Dialog.Description>

          {!isTauri() ? (
            <p className="mt-4 rounded border border-edge bg-layer-2 px-3 py-2 text-xs text-muted">
              {t("sync.desktopOnly")}
            </p>
          ) : loading && !state ? (
            <p className="mt-4 flex items-center gap-2 text-xs text-faint">
              <Loader className="h-3.5 w-3.5 animate-spin" aria-hidden />
              {t("sync.loading")}
            </p>
          ) : !configured ? (
            /* ---- connect ---- */
            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="label-caps">{t("sync.urlLabel")}</span>
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={t("sync.urlPlaceholder")}
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-1 w-full rounded border border-edge bg-transparent px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="label-caps">{t("sync.keyLabel")}</span>
                <input
                  type="password"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={t("sync.keyPlaceholder")}
                  autoComplete="off"
                  className="mt-1 w-full rounded border border-edge bg-transparent px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
              {error ? (
                <p className="break-words text-xs text-danger">{error}</p>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 flex-1 text-[10px] leading-4 text-faint">
                  {t("sync.setupHint")}
                </p>
                <button
                  type="button"
                  className="btn-primary shrink-0 !px-3 !py-1.5 disabled:opacity-50"
                  disabled={saving || !url.trim() || !key.trim()}
                  onClick={() => void save()}
                >
                  {saving ? (
                    <Loader className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <UploadCloud className="h-4 w-4" aria-hidden />
                  )}
                  <span className="ml-1.5">{t("sync.saveTest")}</span>
                </button>
              </div>
            </div>
          ) : (
            /* ---- connected ---- */
            <div className="mt-4 space-y-4">
              <div className="flex items-center justify-between gap-2 rounded border border-edge bg-layer-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs text-ink">
                    {state?.url}
                  </p>
                  <p className="text-[10px] text-faint">
                    {t("sync.storedIn").replace("{where}", state?.backend ?? "")}
                  </p>
                </div>
                <button
                  type="button"
                  className={
                    "btn-icon shrink-0 " +
                    (confirmDisconnect ? "!text-danger" : "text-faint hover:text-ink")
                  }
                  title={
                    confirmDisconnect
                      ? t("sync.disconnectConfirm")
                      : t("sync.disconnect")
                  }
                  aria-label={t("sync.disconnect")}
                  onClick={() => {
                    if (!confirmDisconnect) {
                      setConfirmDisconnect(true);
                      return;
                    }
                    setConfirmDisconnect(false);
                    void disconnect();
                  }}
                  onBlur={() => setConfirmDisconnect(false)}
                >
                  <CloudOff className="h-4 w-4" aria-hidden />
                </button>
              </div>

              {/* ---- this book ---- */}
              {current ? (
                <div className="space-y-2">
                  <p className="label-caps text-faint">{t("sync.thisBook")}</p>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 text-xs text-muted">
                      {projectInfo?.lastSyncAt ? (
                        <p className="truncate">
                          {t("sync.lastSynced")}:{" "}
                          {formatWhen(projectInfo.lastSyncAt)}
                        </p>
                      ) : (
                        <p className="italic text-faint">
                          {t("sync.neverSynced")}
                        </p>
                      )}
                      {projectInfo?.syncId ? (
                        <p className="truncate font-mono text-[10px] text-faint">
                          {t("sync.syncIdLabel")} {projectInfo.syncId}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn-primary shrink-0 !px-3 !py-1.5 disabled:opacity-50"
                      disabled={syncing}
                      onClick={() => void syncNow(current.root)}
                      title={t("sync.now")}
                    >
                      {syncing ? (
                        <Loader className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <RefreshCw className="h-4 w-4" aria-hidden />
                      )}
                      <span className="ml-1.5">
                        {syncing ? t("sync.syncing") : t("sync.now")}
                      </span>
                    </button>
                  </div>
                  <p className="text-[10px] leading-4 text-faint">
                    {t("sync.pushPullHint")}
                  </p>
                </div>
              ) : null}

              {/* ---- from the cloud ---- */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="label-caps text-faint">{t("sync.fromCloud")}</p>
                  <button
                    type="button"
                    className="btn-icon !h-6 !w-6 text-faint hover:text-ink"
                    onClick={() => void refreshCloud()}
                    title={t("sync.refresh")}
                    aria-label={t("sync.refresh")}
                  >
                    <RefreshCw
                      className={"h-3.5 w-3.5" + (cloudLoading ? " animate-spin" : "")}
                      aria-hidden
                    />
                  </button>
                </div>
                {cloudProjects === null ? (
                  <p className="text-xs italic text-faint">
                    {t("sync.cloudHint")}
                  </p>
                ) : cloudProjects.length === 0 ? (
                  <p className="text-xs italic text-faint">
                    {t("sync.noCloudProjects")}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {cloudProjects.map((project) => (
                      <li
                        key={project.id}
                        className="flex items-center justify-between gap-2 rounded border border-edge px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm text-ink">
                            {project.title || t("sync.untitledCloud")}
                          </p>
                          <p className="font-mono text-[10px] text-faint">
                            {formatWhen(project.updatedAt)}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="btn-icon shrink-0 text-faint hover:text-accent disabled:opacity-50"
                          disabled={downloading}
                          onClick={() => void pullFromCloud(project.id)}
                          title={t("sync.download")}
                          aria-label={t("sync.download")}
                        >
                          {downloading ? (
                            <Loader className="h-4 w-4 animate-spin" aria-hidden />
                          ) : (
                            <Download className="h-4 w-4" aria-hidden />
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}