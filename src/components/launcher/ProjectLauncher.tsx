import { useEffect, useState } from "react";
import { Cloud, Plus, X } from "lucide-react";
import { dbSelfTest, formatTauriError, isTauri } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { APP_VERSION } from "../../lib/version";
import { useProject } from "../../stores/projectStore";
import { LanguagePicker } from "../ui/LanguagePicker";
import { ThemeDots } from "../ui/ThemeDots";
import { runUpdateCheck } from "../ui/UpdateNotice";
import { SyncDialog } from "../sync/SyncDialog";
import { NewProjectDialog } from "./NewProjectDialog";

function formatWords(words: number | null | undefined): string {
  if (words == null) return "";
  return words.toLocaleString("en-US");
}

function shelfDate(iso: string): string {
  // YYYY-MM-DD is plenty for a shelf.
  return iso.slice(0, 10);
}

/**
 * The front door: a title page, not a dashboard. Recent novels as a quiet
 * list; one action below the fold.
 */
export function ProjectLauncher() {
  const { t } = useI18n();
  const recents = useProject((s) => s.recents);
  const loadRecents = useProject((s) => s.loadRecents);
  const open = useProject((s) => s.open);
  const forget = useProject((s) => s.forget);
  const busy = useProject((s) => s.busy);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void loadRecents();
  }, [loadRecents]);

  useEffect(() => {
    if (!isTauri()) return;
    dbSelfTest()
      .then((db) =>
        setStatus(
          `${t("launcher.indexHealthy")} · sqlite ${db.sqliteVersion} · schema v${db.userVersion}`,
        ),
      )
      .catch((err) =>
        setStatus(`${t("launcher.storageUnreachable")} — ${formatTauriError(err)}`),
      );
  }, [t]);

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="mx-auto flex w-full max-w-2xl shrink-0 items-center justify-between px-6 pt-8">
        <span className="flex items-baseline gap-2">
          <span className="label-caps">Skribsto</span>
          <span
            className="chip px-1.5 py-px text-[9px] uppercase tracking-widest text-faint"
            title={t("launcher.beta")}
          >
            beta
          </span>
        </span>
        <span className="flex items-center gap-2">
          <button
            type="button"
            className="btn-icon !h-7 !w-7 text-faint hover:text-ink"
            aria-label={t("sync.title")}
            title={t("sync.title")}
            onClick={() => setSyncOpen(true)}
          >
            <Cloud className="h-4 w-4" aria-hidden />
          </button>
          <LanguagePicker />
          <ThemeDots />
        </span>
      </header>

      <main className="mx-auto flex w-full max-w-2xl min-h-0 flex-1 flex-col overflow-y-auto px-6">
        <div className="mb-12 mt-20">
          <h1 className="font-serif text-5xl tracking-tight">Skribsto</h1>
          <p className="mt-3 font-serif text-lg italic text-muted">
            {t("launcher.tagline")}
          </p>
        </div>

        <div className="border-t border-edge" />

        {recents === null ? (
          <p className="py-10 text-sm text-faint">{t("launcher.readingShelf")}</p>
        ) : recents.length === 0 ? (
          <p className="py-10 font-serif italic text-muted">
            {t("launcher.emptyShelf")}
          </p>
        ) : (
          <ul>
            {recents.map((recent) => (
              <li
                key={recent.path}
                className="flex items-baseline gap-3 border-b border-edge py-3 last:border-b-0"
              >
                {recent.exists ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void open(recent.path)}
                    className="group flex flex-1 items-baseline gap-3 text-left disabled:opacity-60"
                  >
                    <span className="flex-1 truncate font-serif text-lg transition-colors group-hover:text-accent">
                      {recent.title || recent.path}
                    </span>
                    <span className="shrink-0 text-xs text-faint">
                      {recent.documents != null &&
                        `${recent.documents} ${t("launcher.docs")} · ${formatWords(recent.words)} ${t("status.words")}`}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-faint">
                      {shelfDate(recent.lastOpenedAt)}
                    </span>
                  </button>
                ) : (
                  <>
                    <span className="flex-1 truncate font-serif text-lg text-faint line-through decoration-edge">
                      {recent.title || recent.path}
                    </span>
                    <span className="shrink-0 text-xs italic text-faint">
                      {t("launcher.folderMissing")}
                    </span>
                    <button
                      type="button"
                      aria-label={t("launcher.forgetTip")}
                      title={t("launcher.forgetTip")}
                      onClick={() => void forget(recent.path)}
                      className="shrink-0 text-faint transition-colors hover:text-danger"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-8">
          <button
            type="button"
            className="btn-text"
            title={t("launcher.newNovel")}
            aria-label={t("launcher.newNovel")}
            onClick={() => setDialogOpen(true)}
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t("launcher.newNovel")}
          </button>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-2xl shrink-0 px-6 pb-6 pt-12">
        <div className="flex items-baseline justify-between border-t border-edge pt-3 text-[11px] text-faint">
          <span>{status ?? t("launcher.localFirst")}</span>
          <span className="flex items-baseline gap-3">
            <span className="font-mono">v{APP_VERSION}</span>
            {isTauri() ? (
              <button
                type="button"
                className="hover:text-ink"
                onClick={() => void runUpdateCheck(true)}
              >
                {t("update.check")}
              </button>
            ) : null}
          </span>
        </div>
      </footer>

      <NewProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} />
      <SyncDialog open={syncOpen} onOpenChange={setSyncOpen} />
    </div>
  );
}
