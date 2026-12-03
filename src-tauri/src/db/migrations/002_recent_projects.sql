-- Skribsto migration 002: recent-projects registry (app database only).
-- Project databases stay per-novel under <project>/.codex/index.db; this
-- table only remembers where novels live so the shelf can list them.

CREATE TABLE IF NOT EXISTS recent_projects (
    path           TEXT PRIMARY KEY,
    title          TEXT NOT NULL DEFAULT '',
    author         TEXT NOT NULL DEFAULT '',
    last_opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
