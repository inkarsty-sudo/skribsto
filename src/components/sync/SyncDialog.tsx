import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Cloud,
  CloudOff,
  Download,
  Loader,
  PlugZap,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useUI } from "../../stores/uiStore";
import { useSyncStore } from "../../stores/syncStore";
import { useProject } from "../../stores/projectStore";
import { pickFolder } from "../../lib/folderPick";
import { useI18n } from "../../lib/i18n";
import {
  clearStorage,
  formatTauriError,
  getStorageState,
  getStorageStatus,
  isTauri,
  pullStorageBundle,
  pushStorageBundle,
  saveStorageS3,
  saveStorageWebdav,
  shareCancel,
  shareConfirmReceive,
  shareConnect,
  shareStart,
  shareStatus,
  shareStop,
} from "../../lib/tauri";
import type {
  ShareStatus,
  StorageProviderState,
  StorageStatus,
} from "../../types";

function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

  // ---- storage providers (bundle sync) ---------------------------------
  const [providers, setProviders] = useState<StorageProviderState[] | null>(
    null,
  );
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(
    null,
  );
  const [editing, setEditing] = useState<"webdav" | "s3" | null>(null);
  const [storageBusy, setStorageBusy] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState<"webdav" | "s3" | null>(
    null,
  );
  const [pullConfirm, setPullConfirm] = useState(false);
  const [wdUrl, setWdUrl] = useState("");
  const [wdUser, setWdUser] = useState("");
  const [wdPass, setWdPass] = useState("");
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Region, setS3Region] = useState("");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3Access, setS3Access] = useState("");
  const [s3Secret, setS3Secret] = useState("");
  const [s3Prefix, setS3Prefix] = useState("");

  const refreshStorage = async () => {
    try {
      const list = await getStorageState();
      setProviders(list);
      const anyConfigured = list.some((entry) => entry.configured);
      if (current?.root && anyConfigured) {
        setStorageStatus(await getStorageStatus(current.root));
      } else {
        setStorageStatus(null);
      }
    } catch (err) {
      toast("error", formatTauriError(err));
    }
  };

  const saveProvider = async (kind: "webdav" | "s3") => {
    setStorageBusy(kind);
    try {
      if (kind === "webdav") {
        await saveStorageWebdav(wdUrl.trim(), wdUser.trim(), wdPass);
        setWdUrl("");
        setWdUser("");
        setWdPass("");
      } else {
        await saveStorageS3(
          s3Endpoint.trim(),
          s3Region.trim(),
          s3Bucket.trim(),
          s3Access.trim(),
          s3Secret.trim(),
          s3Prefix.trim() || undefined,
        );
        setS3Endpoint("");
        setS3Region("");
        setS3Bucket("");
        setS3Access("");
        setS3Secret("");
        setS3Prefix("");
      }
      toast("success", t("storage.saved"));
      setEditing(null);
      await refreshStorage();
    } catch (err) {
      toast("error", formatTauriError(err));
    } finally {
      setStorageBusy(null);
    }
  };

  const clearProvider = async (kind: "webdav" | "s3") => {
    setStorageBusy(kind);
    try {
      await clearStorage(kind);
      toast("success", t("storage.cleared"));
      setConfirmClear(null);
      setEditing(null);
      await refreshStorage();
    } catch (err) {
      toast("error", formatTauriError(err));
    } finally {
      setStorageBusy(null);
    }
  };

  const runBundle = async (direction: "push" | "pull") => {
    if (!current) return;
    setStorageBusy(direction);
    try {
      const report =
        direction === "push"
          ? await pushStorageBundle(current.root)
          : await pullStorageBundle(current.root);
      const headline =
        direction === "push" ? t("storage.pushed") : t("storage.pulled");
      toast(
        "success",
        `${headline} — ${report.files} · ${formatBytes(report.bytes)}`,
      );
      setPullConfirm(false);
      await refreshStorage();
    } catch (err) {
      toast("error", formatTauriError(err));
    } finally {
      setStorageBusy(null);
    }
  };

  // ---- device sharing (encrypted Wi-Fi) --------------------------------
  const [share, setShare] = useState<ShareStatus | null>(null);
  const [shareBusy, setShareBusy] = useState<string | null>(null);
  const [shareAddr, setShareAddr] = useState("");
  const [shareCode, setShareCode] = useState("");

  const refreshShare = async () => {
    try {
      setShare(await shareStatus());
    } catch {
      /* status is best-effort while polling */
    }
  };

  // Poll while a session exists on either side.
  useEffect(() => {
    if (!open) return;
    if (!(share?.senderActive || share?.receiverActive)) return;
    const id = setInterval(() => void refreshShare(), 600);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, share?.senderActive, share?.receiverActive]);

  const startShare = async () => {
    if (!current) return;
    setShareBusy("start");
    try {
      setShare(await shareStart(current.root));
    } catch (err) {
      toast("error", formatTauriError(err));
    } finally {
      setShareBusy(null);
    }
  };

  const stopShare = async () => {
    setShareBusy("stop");
    try {
      setShare(await shareStop());
      toast("success", t("share.stopped"));
    } catch (err) {
      toast("error", formatTauriError(err));
    } finally {
      setShareBusy(null);
    }
  };

  const connectShare = async () => {
    setShareBusy("connect");
    try {
      const result = await shareConnect(shareAddr.trim());
      setShare({
        senderActive: false,
        receiverActive: true,
        phase: null,
        address: result.address,
        addresses: [result.address],
        sas: result.sas,
        error: null,
        files: 0,
        bytes: 0,
      });
    } catch (err) {
      toast(
        "error",
        `${formatTauriError(err)} — ${t("share.connectFailedHint")}`,
      );
    } finally {
      setShareBusy(null);
    }
  };

  const cancelShare = async () => {
    setShareBusy("cancel");
    try {
      setShare(await shareCancel());
    } catch (err) {
      toast("error", formatTauriError(err));
    } finally {
      setShareBusy(null);
    }
  };

  const confirmReceive = async () => {
    const code = shareCode.trim();
    if (!code) {
      toast("error", t("share.codeRequired"));
      return;
    }
    setShareBusy("confirm");
    try {
      const picked = await pickFolder(t("share.pickFolder"));
      if (!picked) {
        setShareBusy(null);
        return;
      }
      const report = await shareConfirmReceive(picked, code);
      setShareCode("");
      toast(
        "success",
        `${t("share.received")} — ${report.files} · ${formatBytes(report.bytes)}`,
      );
      setShare(await shareStatus());
      if (report.root) {
        onOpenChange(false);
        void useProject.getState().open(report.root);
      }
    } catch (err) {
      toast("error", formatTauriError(err));
      void refreshShare();
    } finally {
      setShareBusy(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    setConfirmDisconnect(false);
    setEditing(null);
    setConfirmClear(null);
    setPullConfirm(false);
    setShareAddr("");
    setShareCode("");
    void load(current?.root ?? null);
    void refreshStorage();
    void refreshShare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      const picked = await pickFolder(t("sync.folderDialogTitle"));
      if (!picked) return;
      const root = await download(cloudId, picked);
      if (root) onOpenChange(false);
    } catch (err) {
      toast("error", formatTauriError(err));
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

          <>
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
                  className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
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
                  className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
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
          {isTauri() ? (
            <div className="mt-4 space-y-3 border-t border-edge pt-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="label-caps text-faint">{t("storage.title")}</p>
                <button
                  type="button"
                  className="btn-icon !h-6 !w-6 text-faint hover:text-ink"
                  onClick={() => void refreshStorage()}
                  title={t("storage.refresh")}
                  aria-label={t("storage.refresh")}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
              <p className="text-[10px] leading-4 text-faint">
                {t("storage.hint")}
              </p>

              {(["webdav", "s3"] as const).map((kind) => {
                const entry = providers?.find((item) => item.kind === kind);
                const isConfigured = entry?.configured ?? false;
                return (
                  <div
                    key={kind}
                    className="rounded border border-edge bg-layer-2 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-ink">
                        <Cloud
                          size={13}
                          strokeWidth={1.75}
                          className="shrink-0 text-faint"
                          aria-hidden
                        />
                        {kind === "webdav"
                          ? t("storage.webdav")
                          : t("storage.s3")}
                      </p>
                      <div className="flex shrink-0 items-center gap-1">
                        <span
                          className={
                            "text-[10px] " +
                            (isConfigured ? "text-accent" : "text-faint")
                          }
                        >
                          {isConfigured
                            ? t("storage.connected")
                            : t("storage.notConnected")}
                        </span>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-[11px]"
                          onClick={() =>
                            setEditing(editing === kind ? null : kind)
                          }
                        >
                          {isConfigured
                            ? t("storage.edit")
                            : t("storage.configure")}
                        </button>
                        {isConfigured ? (
                          <button
                            type="button"
                            className={
                              "btn-icon !h-6 !w-6 " +
                              (confirmClear === kind
                                ? "!text-danger"
                                : "text-faint hover:text-ink")
                            }
                            title={
                              confirmClear === kind
                                ? t("storage.clearConfirm")
                                : t("storage.clear")
                            }
                            aria-label={t("storage.clear")}
                            onClick={() => {
                              if (confirmClear !== kind) {
                                setConfirmClear(kind);
                                return;
                              }
                              void clearProvider(kind);
                            }}
                            onBlur={() => setConfirmClear(null)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {editing === kind && kind === "webdav" ? (
                      <div className="mt-2 space-y-2">
                        <label className="block">
                          <span className="label-caps">
                            {t("storage.url")}
                          </span>
                          <input
                            value={wdUrl}
                            onChange={(e) => setWdUrl(e.target.value)}
                            placeholder="https://cloud.example/remote.php/dav/files/me/Books"
                            autoComplete="off"
                            spellCheck={false}
                            className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="block">
                            <span className="label-caps">
                              {t("storage.username")}
                            </span>
                            <input
                              value={wdUser}
                              onChange={(e) => setWdUser(e.target.value)}
                              autoComplete="off"
                              spellCheck={false}
                              className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                            />
                          </label>
                          <label className="block">
                            <span className="label-caps">
                              {t("storage.password")}
                            </span>
                            <input
                              type="password"
                              value={wdPass}
                              onChange={(e) => setWdPass(e.target.value)}
                              autoComplete="new-password"
                              className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                            />
                          </label>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            className="btn-ghost !px-2.5 !py-1 text-xs"
                            onClick={() => setEditing(null)}
                          >
                            {t("common.cancel")}
                          </button>
                          <button
                            type="button"
                            className="btn-primary !px-3 !py-1 text-xs disabled:opacity-50"
                            disabled={
                              storageBusy === "webdav" ||
                              !wdUrl.trim() ||
                              !wdUser.trim() ||
                              !wdPass
                            }
                            onClick={() => void saveProvider("webdav")}
                          >
                            {storageBusy === "webdav" ? (
                              <Loader
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden
                              />
                            ) : null}
                            <span className="ml-1">{t("sync.saveTest")}</span>
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {editing === kind && kind === "s3" ? (
                      <div className="mt-2 space-y-2">
                        <label className="block">
                          <span className="label-caps">
                            {t("storage.endpoint")}
                          </span>
                          <input
                            value={s3Endpoint}
                            onChange={(e) => setS3Endpoint(e.target.value)}
                            placeholder="https://s3.us-east-1.amazonaws.com"
                            autoComplete="off"
                            spellCheck={false}
                            className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="block">
                            <span className="label-caps">
                              {t("storage.region")}
                            </span>
                            <input
                              value={s3Region}
                              onChange={(e) => setS3Region(e.target.value)}
                              placeholder="us-east-1"
                              autoComplete="off"
                              spellCheck={false}
                              className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                            />
                          </label>
                          <label className="block">
                            <span className="label-caps">
                              {t("storage.bucket")}
                            </span>
                            <input
                              value={s3Bucket}
                              onChange={(e) => setS3Bucket(e.target.value)}
                              autoComplete="off"
                              spellCheck={false}
                              className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                            />
                          </label>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="block">
                            <span className="label-caps">
                              {t("storage.accessKey")}
                            </span>
                            <input
                              value={s3Access}
                              onChange={(e) => setS3Access(e.target.value)}
                              autoComplete="off"
                              spellCheck={false}
                              className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                            />
                          </label>
                          <label className="block">
                            <span className="label-caps">
                              {t("storage.secretKey")}
                            </span>
                            <input
                              type="password"
                              value={s3Secret}
                              onChange={(e) => setS3Secret(e.target.value)}
                              autoComplete="new-password"
                              className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                            />
                          </label>
                        </div>
                        <label className="block">
                          <span className="label-caps">
                            {t("storage.prefix")}
                          </span>
                          <input
                            value={s3Prefix}
                            onChange={(e) => setS3Prefix(e.target.value)}
                            placeholder="skribsto"
                            autoComplete="off"
                            spellCheck={false}
                            className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                          />
                        </label>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            className="btn-ghost !px-2.5 !py-1 text-xs"
                            onClick={() => setEditing(null)}
                          >
                            {t("common.cancel")}
                          </button>
                          <button
                            type="button"
                            className="btn-primary !px-3 !py-1 text-xs disabled:opacity-50"
                            disabled={
                              storageBusy === "s3" ||
                              !s3Endpoint.trim() ||
                              !s3Bucket.trim() ||
                              !s3Access.trim() ||
                              !s3Secret.trim()
                            }
                            onClick={() => void saveProvider("s3")}
                          >
                            {storageBusy === "s3" ? (
                              <Loader
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden
                              />
                            ) : null}
                            <span className="ml-1">{t("sync.saveTest")}</span>
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {/* ---- bundle push/pull for the open book ---- */}
              {providers?.some((entry) => entry.configured) ? (
                current ? (
                  <div className="space-y-2 rounded border border-edge px-3 py-2">
                    <p className="label-caps text-faint">
                      {t("storage.book")}
                    </p>
                    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[10px] text-faint">
                      <span className="min-w-0 truncate">
                        {t("storage.localAt")}:{" "}
                        {formatMs(storageStatus?.localAt ?? null)}
                      </span>
                      <span className="min-w-0 truncate">
                        {t("storage.cloudAt")}:{" "}
                        {formatMs(storageStatus?.cloudAt ?? null)}
                      </span>
                    </div>
                    {pullConfirm ? (
                      <p className="text-[10px] leading-4 text-danger">
                        {t("storage.pullConfirm")}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className="btn-ghost !px-3 !py-1.5 text-xs disabled:opacity-50"
                        disabled={storageBusy !== null}
                        onClick={() => {
                          const local = storageStatus?.localAt ?? null;
                          const cloud = storageStatus?.cloudAt ?? null;
                          if (
                            !pullConfirm &&
                            local !== null &&
                            cloud !== null &&
                            local > cloud
                          ) {
                            setPullConfirm(true);
                            return;
                          }
                          void runBundle("pull");
                        }}
                      >
                        {storageBusy === "pull" ? (
                          <Loader
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden
                          />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden />
                        )}
                        <span className="ml-1">{t("storage.pull")}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-primary !px-3 !py-1.5 text-xs disabled:opacity-50"
                        disabled={storageBusy !== null}
                        onClick={() => void runBundle("push")}
                      >
                        {storageBusy === "push" ? (
                          <Loader
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden
                          />
                        ) : (
                          <UploadCloud className="h-3.5 w-3.5" aria-hidden />
                        )}
                        <span className="ml-1">{t("storage.push")}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs italic text-faint">
                    {t("storage.noProject")}
                  </p>
                )
              ) : (
                <p className="text-xs italic text-faint">
                  {t("storage.noProvider")}
                </p>
              )}
            </div>
          ) : null}
          {isTauri() ? (
            <div className="mt-4 space-y-3 border-t border-edge pt-3">
              <p className="label-caps text-faint">{t("share.title")}</p>
              <p className="text-[10px] leading-4 text-faint">
                {t("share.hint")}
              </p>

              {/* ---- sender side ---- */}
              <div className="rounded border border-edge bg-layer-2 px-3 py-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-ink">
                    <UploadCloud
                      size={13}
                      strokeWidth={1.75}
                      className="shrink-0 text-faint"
                      aria-hidden
                    />
                    {t("share.send")}
                  </p>
                  {share?.senderActive ? (
                    <button
                      type="button"
                      className="btn-ghost !px-2 !py-1 text-[11px] disabled:opacity-50"
                      disabled={shareBusy !== null}
                      onClick={() => void stopShare()}
                    >
                      {t("share.stop")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary !px-2.5 !py-1 text-[11px] disabled:opacity-50"
                      disabled={shareBusy !== null || !current}
                      onClick={() => void startShare()}
                    >
                      {shareBusy === "start" ? (
                        <Loader
                          className="h-3 w-3 animate-spin"
                          aria-hidden
                        />
                      ) : null}
                      <span className="ml-1">{t("share.send")}</span>
                    </button>
                  )}
                </div>

                {share?.senderActive ? (
                  <div className="space-y-1.5">
                    <div className="rounded border border-edge bg-layer px-2.5 py-1.5">
                      <p className="label-caps text-faint">
                        {t("share.address")}
                      </p>
                      <p className="select-all break-all font-mono text-xs text-ink">
                        {share.address ?? "…"}
                      </p>
                    </div>
                    <p className="text-[10px] text-faint">
                      {t("share.addressHint")}
                    </p>
                    {(share.addresses?.length ?? 0) > 1 ? (
                      <div className="rounded border border-edge bg-layer px-2.5 py-1.5">
                        <p className="label-caps text-faint">
                          {t("share.otherAddresses")}
                        </p>
                        <ul className="mt-1 space-y-1">
                          {share.addresses
                            .filter((candidate) => candidate !== share.address)
                            .map((candidate) => (
                              <li
                                key={candidate}
                                className="select-all break-all font-mono text-[11px] text-muted"
                                dir="ltr"
                              >
                                {candidate}
                              </li>
                            ))}
                        </ul>
                        <p className="mt-1 text-[10px] text-faint">
                          {t("share.otherAddressesHint")}
                        </p>
                      </div>
                    ) : null}
                    {share.sas ? (
                      <div className="rounded border border-edge bg-layer px-2.5 py-1.5 text-center">
                        <p className="label-caps text-faint">
                          {t("share.sas")}
                        </p>
                        <p className="select-all font-mono text-base tracking-[0.3em] text-ink">
                          {share.sas}
                        </p>
                      </div>
                    ) : null}
                    <p className="text-[10px] leading-4 text-muted">
                      {share.phase === "listening"
                        ? t("share.waiting")
                        : share.phase === "waitingConfirm"
                          ? t("share.waitConfirm")
                          : share.phase === "sending"
                            ? t("share.sending")
                            : share.phase === "done"
                              ? `${t("share.done")} — ${share.files} · ${formatBytes(share.bytes)}`
                              : share.phase === "error"
                                ? `${t("share.failed")}: ${share.error ?? ""}`
                                : null}
                    </p>
                    {share.phase === "waitingConfirm" ? (
                      <p className="text-[10px] leading-4 text-faint">
                        {t("share.sasHint")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* ---- receiver side ---- */}
              <div className="rounded border border-edge bg-layer-2 px-3 py-2 space-y-2">
                <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-ink">
                  <PlugZap
                    size={13}
                    strokeWidth={1.75}
                    className="shrink-0 text-faint"
                    aria-hidden
                  />
                  {t("share.receive")}
                </p>
                {share?.receiverActive ? (
                  <div className="space-y-2">
                    {/* The receiver must TYPE the sender's security code —
                        proof that this connection ends at the right device. */}
                    <label className="block">
                      <span className="label-caps">{t("share.codeLabel")}</span>
                      <input
                        value={shareCode}
                        onChange={(e) => setShareCode(e.target.value)}
                        placeholder="AB12-C3"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={16}
                        className="mt-1 w-full input px-2.5 py-1.5 text-center font-mono text-sm tracking-[0.2em] text-ink"
                      />
                    </label>
                    <p className="text-[10px] leading-4 text-faint">
                      {t("share.codeHint")}
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className="btn-ghost !px-2.5 !py-1 text-xs disabled:opacity-50"
                        disabled={shareBusy !== null}
                        onClick={() => void cancelShare()}
                      >
                        {t("share.cancel")}
                      </button>
                      <button
                        type="button"
                        className="btn-primary !px-3 !py-1 text-xs disabled:opacity-50"
                        disabled={shareBusy !== null || !shareCode.trim()}
                        onClick={() => void confirmReceive()}
                      >
                        {shareBusy === "confirm" ? (
                          <Loader
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden
                          />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden />
                        )}
                        <span className="ml-1">{t("share.confirm")}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-end gap-2">
                    <label className="block min-w-0 flex-1">
                      <span className="label-caps">
                        {t("share.addrLabel")}
                      </span>
                      <input
                        value={shareAddr}
                        onChange={(e) => setShareAddr(e.target.value)}
                        placeholder="192.168.1.5:52123"
                        autoComplete="off"
                        spellCheck={false}
                        className="mt-1 w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                      />
                    </label>
                    <button
                      type="button"
                      className="btn-primary shrink-0 !px-3 !py-1.5 text-xs disabled:opacity-50"
                      disabled={shareBusy !== null || !shareAddr.trim()}
                      onClick={() => void connectShare()}
                    >
                      {shareBusy === "connect" ? (
                        <Loader
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden
                        />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5" aria-hidden />
                      )}
                      <span className="ml-1">{t("share.connect")}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : null}
          </>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}