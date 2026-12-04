-- Batch 2 (AI Writing Toolkit follow-up): widen the Story Bible with
-- `rule` (world rules: magic systems, laws, customs) and `promise`
-- (planted setups the story owes the reader) entry types.
--
-- entry_type carries a CHECK constraint and SQLite cannot ALTER one, so
-- the table is rebuilt: create-new → copy → drop → rename.
--
-- codex_links holds FKs to codex_entries, and with foreign_keys=ON a
-- DROP TABLE of a parent fails while child rows exist — and the runner
-- cannot flip the pragma inside its transaction (it is a no-op there).
-- So the links are parked in a temp table first and recreated against
-- the final table afterwards. All statements stay pure DDL/DML.

CREATE TABLE codex_entries_new (
    id           TEXT PRIMARY KEY,                  -- ULID
    entry_type   TEXT NOT NULL DEFAULT 'character'
                 CHECK (entry_type IN ('character', 'location', 'item',
                                       'faction', 'subplot', 'rule',
                                       'promise', 'custom')),
    name         TEXT NOT NULL,
    aliases_json TEXT NOT NULL DEFAULT '[]',        -- JSON array of strings
    summary      TEXT NOT NULL DEFAULT '',
    traits_json  TEXT NOT NULL DEFAULT '{}',        -- JSON object
    notes        TEXT NOT NULL DEFAULT '',          -- rich notes (HTML)
    inject_mode  TEXT NOT NULL DEFAULT 'onMention'
                 CHECK (inject_mode IN ('always', 'onMention', 'never')),
    image_path   TEXT,                              -- under codex/assets/
    file_path    TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO codex_entries_new
    (id, entry_type, name, aliases_json, summary, traits_json, notes,
     inject_mode, image_path, file_path, created_at, updated_at)
SELECT id, entry_type, name, aliases_json, summary, traits_json, notes,
       inject_mode, image_path, file_path, created_at, updated_at
  FROM codex_entries;

-- Park the links, then drop child before parent so the DROPs cannot
-- trip the FK check.
CREATE TABLE codex_links_tmp (
    source_id      TEXT NOT NULL,
    target_id      TEXT NOT NULL,
    relation_label TEXT NOT NULL DEFAULT 'related',
    PRIMARY KEY (source_id, target_id, relation_label)
);

INSERT INTO codex_links_tmp (source_id, target_id, relation_label)
SELECT source_id, target_id, relation_label FROM codex_links;

DROP TABLE codex_links;
DROP TABLE codex_entries;

ALTER TABLE codex_entries_new RENAME TO codex_entries;

CREATE TABLE codex_links (
    source_id      TEXT NOT NULL REFERENCES codex_entries(id) ON DELETE CASCADE,
    target_id      TEXT NOT NULL REFERENCES codex_entries(id) ON DELETE CASCADE,
    relation_label TEXT NOT NULL DEFAULT 'related',
    PRIMARY KEY (source_id, target_id, relation_label)
);

INSERT INTO codex_links (source_id, target_id, relation_label)
SELECT source_id, target_id, relation_label FROM codex_links_tmp;

DROP TABLE codex_links_tmp;

CREATE INDEX IF NOT EXISTS idx_codex_name   ON codex_entries(name);
CREATE INDEX IF NOT EXISTS idx_codex_type   ON codex_entries(entry_type);
CREATE INDEX IF NOT EXISTS idx_codex_links_target ON codex_links(target_id);