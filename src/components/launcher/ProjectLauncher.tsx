import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { dbSelfTest, formatTauriError, isTauri } from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { ThemeDots } from "../ui/ThemeDots";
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
  const recents = useProject((s) => s.recents);
  const loadRecents = useProject((s) => s.loadRecents);
  const open = useProject((s) => s.open);
  const forget = useProject((s) => s.forget);
  const busy = useProject((s) => s.busy);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void loadRecents();
  }, [loadRecents]);

  useEffect(() => {
    if (!isTauri()) return;
    dbSelfTest()
      .then((db) =>
        setStatus(
          `index healthy · sqlite ${db.sqliteVersion} · schema v${db.userVersion}`,
        ),
      )
      .catch((err) =>
        setStatus(`storage unreachable — ${formatTauriError(err)}`),
      );
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-6 pt-8">
        <span className="flex items-baseline gap-2">
          <span className="label-caps">Skribsto</span>
          <span
            className="rounded-full border border-edge px-1.5 py-px font-mono text-[9px] uppercase tracking-widest text-faint"
            title="Beta software — the data is safe; the edges are not yet polished."
          >
            beta
          </span>
        </span>
        <ThemeDots />
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-6">
        <div className="mb-12 mt-20">
          <h1 className="font-serif text-5xl tracking-tight">Skribsto</h1>
          <p className="mt-3 font-serif text-lg italic text-muted">
            A quiet room for long books.
          </p>
        </div>

        <div className="border-t border-edge" />

        {recents === null ? (
          <p className="py-10 text-sm text-faint">Reading the shelf…</p>
        ) : recents.length === 0 ? (
          <p className="py-10 font-serif italic text-muted">
            The shelf is empty. No novels yet — begin one below.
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
                        `${recent.documents} docs · ${formatWords(recent.words)} words`}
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
                      folder missing
                    </span>
                    <button
                      type="button"
                      aria-label="Remove from shelf"
                      title="Remove from shelf"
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
            onClick={() => setDialogOpen(true)}
          >
            Begin a new novel
          </button>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-2xl px-6 pb-6 pt-12">
        <div className="flex items-baseline justify-between border-t border-edge pt-3 text-[11px] text-faint">
          <span>{status ?? "local-first · your words, your disk"}</span>
          <span className="font-mono">v0.2.0</span>
        </div>
      </footer>

      <NewProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
