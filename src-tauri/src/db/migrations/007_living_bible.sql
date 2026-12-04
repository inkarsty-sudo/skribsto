-- 007: Living Story Bible — dismissed orphan-mention candidates.
--
-- Suggestions themselves are recomputed from the manuscript every time the
-- panel loads (the book is the truth, the codex the mirror); only the
-- author's "not interested" decisions persist. Keyed by the lowercased,
-- trimmed candidate name so a dismissal survives re-scans.
--
-- Append-only file: never edit a shipped migration.

CREATE TABLE IF NOT EXISTS bible_dismissals (
    key          TEXT PRIMARY KEY,
    dismissed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);