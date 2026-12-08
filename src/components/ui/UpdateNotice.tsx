/**
 * The app update machine's UI face.
 *
 * Once per launch (desktop and Android alike) it asks Rust for the latest
 * GitHub release; when that release is newer than this build and the user
 * has not dismissed THAT version before, a toast announces it and a dialog
 * shows the release notes straight from GitHub. Dismissal is remembered
 * per version, so the notice returns only when there is something new.
 */
import { Fragment, useEffect, useState } from "react";
import { translate, useI18n } from "../../lib/i18n";
import { parseReleaseNotes } from "../../lib/releaseNotes";
import {
  checkForUpdate,
  downloadUpdate,
  formatTauriError,
  isTauri,
} from "../../lib/tauri";
import { isMobilePlatform } from "../../lib/folderPick";
import { useUI } from "../../stores/uiStore";

const DISMISS_KEY = "skribsto:updateDismissed";

function dismissed(version: string): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === version;
  } catch {
    return false;
  }
}

function dismissVersion(version: string): void {
  try {
    localStorage.setItem(DISMISS_KEY, version);
  } catch {
    /* private mode — worst case the notice shows again next launch */
  }
}

/** Run one update check; shows the dialog + toast when something is new.
 *  `force` (manual "Check for updates") ignores a previous dismissal. */
export async function runUpdateCheck(force = false): Promise<void> {
  if (!isTauri()) return;
  try {
    const info = await checkForUpdate();
    if (!info.updateAvailable) {
      if (force) useUI.getState().toast("success", translate("update.uptodate"));
      return;
    }
    const ui = useUI.getState();
    if (!force && dismissed(info.version)) return;
    ui.toast("info", `${translate("update.available")} — ${info.version}`);
    ui.setUpdateInfo(info);
  } catch (err) {
    // An update check must never interrupt the app — but a MANUAL check
    // deserves an answer.
    if (force) useUI.getState().toast("error", formatTauriError(err));
  }
}

export function UpdateNotice() {
  const { t } = useI18n();
  const info = useUI((s) => s.updateInfo);
  const setUpdateInfo = useUI((s) => s.setUpdateInfo);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    void runUpdateCheck();
  }, []);

  // Escape = the close button; capture-phase so dialogs underneath stay put.
  useEffect(() => {
    if (!info) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        dismissVersion(info.version);
        useUI.getState().setUpdateInfo(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [info]);

  if (!info) return null;

  const notes = parseReleaseNotes(info.notes);

  const close = () => {
    dismissVersion(info.version);
    setUpdateInfo(null);
  };

  // Issue #90: fetch this platform's bundle instead of only linking to
  // it. Windows/macOS hand the installer to the OS; Linux and Android
  // park the file where a file manager can reach it.
  const download = async () => {
    setDownloading(true);
    try {
      const result = await downloadUpdate();
      const ui = useUI.getState();
      if (result.action === "launch") {
        ui.toast("success", t("update.launched"));
      } else {
        const hint = isMobilePlatform()
          ? t("update.tapApk")
          : t("update.runBundle");
        ui.toast(
          "success",
          `${t("update.downloaded").replace("{path}", result.path)} — ${hint}`,
        );
      }
      close();
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("update.available")}
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-panel border border-edge bg-layer p-5 shadow-panel">
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <h2 className="label-caps text-faint">{t("update.notes")}</h2>
          <span className="font-mono text-sm text-ink">{info.version}</span>
        </div>
        <p className="mb-3 text-xs text-muted">{t("update.available")}</p>

        <div className="min-h-0 flex-1 overflow-y-auto rounded border border-edge/60 bg-layer-2 px-3 py-2">
          {notes.length > 0 ? (
            notes.map((line, index) => (
              <p
                key={index}
                className={
                  line.kind === "heading"
                    ? "label-caps mb-1 mt-2 text-faint first:mt-0"
                    : line.kind === "bullet"
                      ? "flex gap-1.5 text-xs leading-5 text-ink"
                      : "mb-1 text-xs leading-5 text-ink"
                }
              >
                {line.kind === "bullet" ? (
                  <span aria-hidden="true" className="shrink-0 text-faint">
                    •
                  </span>
                ) : null}
                <span className="min-w-0 break-words">
                  {line.spans.map((span, i) =>
                    span.bold ? (
                      <strong key={i}>{span.text}</strong>
                    ) : (
                      <Fragment key={i}>{span.text}</Fragment>
                    ),
                  )}
                </span>
              </p>
            ))
          ) : (
            <p className="text-xs text-faint">{t("update.noNotes")}</p>
          )}
        </div>

        {info.publishedAt ? (
          <p className="mt-2 text-[10px] text-faint">
            {t("update.published")} {info.publishedAt.slice(0, 10)}
          </p>
        ) : null}
        {info.url ? (
          <p className="mt-1 break-all text-[10px] text-faint" dir="ltr">
            {info.url}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-50"
            onClick={close}
            disabled={downloading}
          >
            {t("common.close")}
          </button>
          <button
            type="button"
            className="btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-50"
            onClick={() => void download()}
            disabled={downloading}
          >
            {downloading ? (
              <span
                className="mr-1 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-2px]"
                aria-hidden
              />
            ) : null}
            {t("update.download")}
          </button>
        </div>
      </div>
    </div>
  );
}
