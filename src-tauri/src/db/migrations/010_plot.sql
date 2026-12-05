-- Plot architect: a per-project blueprint of plot beats and the scenes
-- assigned to each.
--
-- Beats are an ordered list the author shapes (from a template or by
-- hand); an assignment points one document at one beat. Both tables run
-- in the app DB and every project DB (same migration set), so everything
-- is CREATE IF NOT EXISTS with no FKs — the commands enforce references.

CREATE TABLE IF NOT EXISTS plot_beats (
    id         TEXT PRIMARY KEY,
    position   INTEGER NOT NULL,
    name       TEXT NOT NULL,
    intent     TEXT NOT NULL DEFAULT '',
    summary    TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_plot_beats_position
    ON plot_beats (position);

-- One document sits on at most one beat (reassigning moves it).
CREATE TABLE IF NOT EXISTS plot_assignments (
    document_id TEXT PRIMARY KEY,
    beat_id     TEXT NOT NULL,
    assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_plot_assignments_beat
    ON plot_assignments (beat_id);
