-- 006: Knowledge & Secrets Engine — the who-knows-what matrix.
--
-- knowledge_items holds the tracked facts and secrets themselves;
-- knowledge_states records each character's stance on each item. A missing
-- state row means "unknown", so the common case (nobody knows yet) costs
-- nothing and the CHECK constraint can stay honest: a row always carries a
-- real stance. Cycles back to unknown by deleting the row.
--
-- Append-only file: never edit a shipped migration.

CREATE TABLE IF NOT EXISTS knowledge_items (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'secret'
               CHECK (kind IN ('secret', 'fact', 'foreshadow')),
    summary    TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS knowledge_states (
    item_id      TEXT NOT NULL REFERENCES knowledge_items(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES codex_entries(id) ON DELETE CASCADE,
    status       TEXT NOT NULL
                 CHECK (status IN ('suspects', 'knows')),
    revealed_in  TEXT NOT NULL DEFAULT '',
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (item_id, character_id)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_states_char
    ON knowledge_states(character_id);