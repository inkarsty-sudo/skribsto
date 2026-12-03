import { useCallback, useEffect, useState } from "react";
import {
  BookOpenText,
  Check,
  CircleAlert,
  Database,
  MonitorSmartphone,
  Palette,
  X,
} from "lucide-react";
import { appInfo, dbSelfTest, formatTauriError, isTauri } from "./lib/tauri";
import type { AppInfo, DbStatus, ThemeName } from "./types";

const THEMES: { id: ThemeName; label: string; blurb: string }[] = [
  { id: "dark", label: "Obsidian", blurb: "Slate dark" },
  { id: "light", label: "Warm Paper", blurb: "Light" },
  { id: "sepia", label: "Sepia", blurb: "Warm reading" },
  { id: "nord", label: "Nord", blurb: "Arctic" },
  { id: "eink", label: "E-Ink", blurb: "High contrast" },
];

/** Every table migration 001 must create (mirror of 001_core_schema.sql). */
const CORE_TABLES = [
  "documents",
  "documents_fts",
  "codex_entries",
  "codex_links",
  "snapshots",
  "daily_stats",
  "ignored_diagnostics",
  "ai_chats",
  "ai_messages",
  "settings",
  "schema_migrations",
];

const PHASES: { n: number; title: string; state: "done" | "next" | "planned" }[] = [
  { n: 1, title: "Foundation, scaffolding & Linux setup", state: "done" },
  { n: 2, title: "Local-first storage & project management", state: "next" },
  { n: 3, title: "The literary editor & workspace UI", state: "planned" },
  { n: 4, title: "Planning views & Story Bible (Codex)", state: "planned" },
  { n: 5, title: "Unnatural Text & prose quality detector", state: "planned" },
  { n: 6, title: "Rust AI engine & smart context builder", state: "planned" },
  { n: 7, title: "Interactive AI features & Tier-2 auditor", state: "planned" },
  { n: 8, title: "Snapshots, export pipeline & Linux packaging", state: "planned" },
];

export default function App() {
  const inTauri = isTauri();
  const [theme, setTheme] = useState<ThemeName>(
    () => (document.documentElement.dataset.theme as ThemeName) || "dark",
  );
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [db, setDb] = useState<DbStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("skribsto.theme", theme);
    } catch {
      /* storage unavailable — theme just won't persist */
    }
  }, [theme]);

  const runSelfTest = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const [appInfoResult, dbStatus] = await Promise.all([appInfo(), dbSelfTest()]);
      setInfo(appInfoResult);
      setDb(dbStatus);
    } catch (err) {
      setError(formatTauriError(err));
    } finally {
      setRunning(false);
    }
  }, []);

  // Inside the desktop app, verify storage automatically on launch.
  useEffect(() => {
    if (inTauri) void runSelfTest();
  }, [inTauri, runSelfTest]);

  const presentTables = new Set((db?.tables ?? []).map((t) => t.name));
  const allTablesPresent = CORE_TABLES.every((t) => presentTables.has(t));

  return (
    <div className="min-h-screen bg-surface text-ink">
      <div className="mx-auto max-w-3xl px-6 py-12">
        {/* ---------------------------------------------------------------- */}
        <header className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-fg">
            <BookOpenText className="h-6 w-6" aria-hidden />
          </div>
          <div>
            <h1 className="font-serif text-3xl font-semibold tracking-tight">
              Skribsto
            </h1>
            <p className="mt-1 text-sm text-muted">
              Local-first, open-architecture novel-writing studio for Linux ·{" "}
              <span className="chip align-middle">v{info?.version ?? "0.1.0"}</span>
            </p>
            <p className="mt-2 text-sm text-faint">
              Tauri 2 · React 18 · TipTap 2 · SQLite + FTS5 · Markdown source of
              truth
            </p>
          </div>
        </header>

        {/* Browser-preview notice */}
        {!inTauri && (
          <div className="panel mt-8 flex items-start gap-3 border-warning/40 p-4 text-sm">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <p className="text-muted">
              <strong className="text-ink">Browser preview mode.</strong> Tauri IPC is
              unavailable here, so the storage self-test is disabled. On your Linux
              machine run <code className="rounded bg-layer-2 px-1 py-0.5 font-mono text-xs">npm run tauri dev</code>{" "}
              to launch the desktop app — themes still work below.
            </p>
          </div>
        )}

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="panel mt-6 flex items-start gap-3 border-danger/40 p-4 text-sm"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
            <p className="text-muted">{error}</p>
          </div>
        )}

        {/* ---------------------------------------------------------------- */}
        <section className="panel mt-8 p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted">
            <Palette className="h-4 w-4" aria-hidden /> Theme
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id)}
                aria-pressed={theme === t.id}
                className={
                  "rounded-lg border px-3 py-2 text-left text-sm transition-colors " +
                  (theme === t.id
                    ? "border-accent bg-accent-soft text-ink"
                    : "border-edge bg-layer-2 text-muted hover:text-ink")
                }
              >
                <span className="block font-medium">{t.label}</span>
                <span className="block text-xs text-faint">{t.blurb}</span>
              </button>
            ))}
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        <section className="panel mt-6 p-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted">
              <Database className="h-4 w-4" aria-hidden /> Storage self-test
            </h2>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void runSelfTest()}
              disabled={!inTauri || running}
            >
              <Database className="h-4 w-4" aria-hidden />
              {running ? "Running…" : db ? "Re-run" : "Run self-test"}
            </button>
          </div>

          {db && info && (
            <div className="mt-4 space-y-5">
              {/* Platform + XDG */}
              <div className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-faint">
                    <MonitorSmartphone className="h-3.5 w-3.5" aria-hidden /> Platform
                  </p>
                  <p className="mt-1 font-mono text-xs text-muted">
                    {info.platform.os} ({info.platform.osFamily}) · {info.platform.arch}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-faint">
                    SQLite / schema
                  </p>
                  <p className="mt-1 font-mono text-xs text-muted">
                    SQLite {db.sqliteVersion} · user_version {db.userVersion} ·{" "}
                    {db.migrations.map((m) => `v${m.version} ${m.name}`).join(", ")}
                  </p>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-faint">
                  XDG directories
                </p>
                <ul className="mt-1 space-y-0.5 font-mono text-xs text-muted">
                  <li>config → {info.xdg.configDir}</li>
                  <li>data&nbsp;&nbsp;&nbsp;→ {info.xdg.dataDir}</li>
                  <li>cache&nbsp;&nbsp;→ {info.xdg.cacheDir}</li>
                </ul>
                <p className="mt-2 font-mono text-xs text-faint">
                  app db → {db.path}
                </p>
              </div>

              {/* Core tables checklist */}
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-faint">
                  Core schema ({db.tables.length} tables/views)
                </p>
                <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {CORE_TABLES.map((name) => {
                    const present = presentTables.has(name);
                    return (
                      <li
                        key={name}
                        className={
                          "flex items-center gap-2 rounded-md border px-2.5 py-1.5 font-mono text-xs " +
                          (present
                            ? "border-success/40 text-muted"
                            : "border-danger/40 text-danger")
                        }
                      >
                        {present ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
                        ) : (
                          <X className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        )}
                        {name}
                        {present && (
                          <span className="ml-auto text-faint">
                            {db.tables.find((t) => t.name === name)?.rowCount ?? "?"} rows
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {allTablesPresent && (
                  <p className="mt-3 flex items-center gap-2 text-sm text-success">
                    <Check className="h-4 w-4" aria-hidden />
                    Foundation verified: SQLite, FTS5 and all migrations work on this
                    machine.
                  </p>
                )}
              </div>
            </div>
          )}

          {!db && !error && inTauri && (
            <p className="mt-3 text-sm text-faint">
              Creates/opens <span className="font-mono text-xs">app.db</span> under the
              XDG data directory, applies migrations, and verifies the FTS5
              full-text-search engine.
            </p>
          )}
        </section>

        {/* ---------------------------------------------------------------- */}
        <section className="panel mt-6 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Build roadmap
          </h2>
          <ol className="mt-3 space-y-1.5">
            {PHASES.map((p) => (
              <li key={p.n} className="flex items-center gap-3 text-sm">
                <span
                  aria-hidden
                  className={
                    "h-2.5 w-2.5 shrink-0 rounded-full " +
                    (p.state === "done"
                      ? "bg-success"
                      : p.state === "next"
                        ? "border-2 border-warning bg-transparent"
                        : "bg-edge")
                  }
                />
                <span
                  className={
                    p.state === "planned" ? "text-faint" : "text-muted"
                  }
                >
                  <span className="font-mono text-xs text-faint">
                    Phase {p.n}
                  </span>{" "}
                  — {p.title}
                  {p.state === "done" && (
                    <span className="ml-2 text-xs text-success">✓ shipped</span>
                  )}
                  {p.state === "next" && (
                    <span className="ml-2 text-xs text-warning">up next</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------------------------------------------------------------- */}
        <footer className="mt-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-faint">
            Verify on Linux
          </p>
          <pre className="panel mt-2 overflow-x-auto p-4 font-mono text-xs leading-6 text-muted">
{`npm install                 # frontend dependencies
npm run tauri dev           # launch the desktop app (hot reload)
cd src-tauri && cargo check # Rust type-check
npm run build               # frontend production build
npm run check:deps          # verify/install Linux build dependencies`}
          </pre>
          <p className="mt-3 text-xs text-faint">
            Manuscripts will live as plain Markdown + YAML frontmatter; the SQLite
            index is rebuildable. Your data stays yours.
          </p>
        </footer>
      </div>
    </div>
  );
}
