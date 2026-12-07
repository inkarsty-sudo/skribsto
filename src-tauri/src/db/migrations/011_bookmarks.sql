-- Paragraph bookmarks (ROADMAP §7 item 102): one row per bookmarked
-- top-level block. `para_index` is the block's position at bookmark time
-- and may drift as the manuscript is edited; `preview` (the block's
-- opening text) is what the frontend resolves against first.
CREATE TABLE IF NOT EXISTS bookmarks (
    doc_id     TEXT NOT NULL,
    para_index INTEGER NOT NULL,
    preview    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (doc_id, para_index)
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_created ON bookmarks(created_at);
