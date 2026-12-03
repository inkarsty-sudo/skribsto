-- Skribsto migration 001: core schema.
--
-- Design rules:
-- * `.md` files are the source of truth for prose; `documents` is metadata.
-- * `documents_fts` is a standalone FTS5 table (doc_id UNINDEXED) rebuilt by
--   the indexer (Phase 2) from file contents — not trigger-synced, because the
--   content column doesn't live here.
-- * All timestamps are RFC3339-ish UTC strings from SQLite's strftime.

-- ---------------------------------------------------------------------------
-- documents: Binder tree (part → chapter → scene, plus research notes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
    id                TEXT PRIMARY KEY,             -- ULID
    parent_id         TEXT REFERENCES documents(id) ON DELETE SET NULL,
    doc_type          TEXT NOT NULL DEFAULT 'scene'
                      CHECK (doc_type IN ('part', 'chapter', 'scene', 'research')),
    title             TEXT NOT NULL DEFAULT 'Untitled',
    sort_order        REAL NOT NULL DEFAULT 0,      -- fractional ordering
    status            TEXT NOT NULL DEFAULT 'idea'
                      CHECK (status IN ('idea', 'outline', 'draft', 'revised', 'final')),
    pov_character_id  TEXT,
    synopsis          TEXT NOT NULL DEFAULT '',
    word_count        INTEGER NOT NULL DEFAULT 0,
    target_words      INTEGER,
    file_path         TEXT NOT NULL DEFAULT '',     -- relative to project root
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at        TEXT                          -- soft-delete → Trash
);

CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents(parent_id);
CREATE INDEX IF NOT EXISTS idx_documents_type   ON documents(doc_type);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);

-- ---------------------------------------------------------------------------
-- documents_fts: full-text search across title + synopsis + scene content
-- ---------------------------------------------------------------------------
CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
    doc_id   UNINDEXED,
    title,
    synopsis,
    content,
    tokenize = 'porter unicode61'
);

-- ---------------------------------------------------------------------------
-- codex_entries: Story Bible (characters, locations, items, factions, ...)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS codex_entries (
    id           TEXT PRIMARY KEY,                  -- ULID
    entry_type   TEXT NOT NULL DEFAULT 'character'
                 CHECK (entry_type IN ('character', 'location', 'item',
                                       'faction', 'subplot', 'custom')),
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

CREATE INDEX IF NOT EXISTS idx_codex_name   ON codex_entries(name);
CREATE INDEX IF NOT EXISTS idx_codex_type   ON codex_entries(entry_type);

-- ---------------------------------------------------------------------------
-- codex_links: relationship graph between entries
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS codex_links (
    source_id      TEXT NOT NULL REFERENCES codex_entries(id) ON DELETE CASCADE,
    target_id      TEXT NOT NULL REFERENCES codex_entries(id) ON DELETE CASCADE,
    relation_label TEXT NOT NULL DEFAULT 'related',
    PRIMARY KEY (source_id, target_id, relation_label)
);

CREATE INDEX IF NOT EXISTS idx_codex_links_target ON codex_links(target_id);

-- ---------------------------------------------------------------------------
-- snapshots: version history per scene (manual / auto / pre-AI-edit)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS snapshots (
    id          TEXT PRIMARY KEY,                   -- ULID
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    label       TEXT NOT NULL DEFAULT '',
    content     TEXT NOT NULL,
    word_count  INTEGER NOT NULL DEFAULT 0,
    kind        TEXT NOT NULL DEFAULT 'manual'
                CHECK (kind IN ('manual', 'auto', 'preAi')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_snapshots_doc ON snapshots(document_id);

-- ---------------------------------------------------------------------------
-- daily_stats: writing-session aggregate feeding the activity heatmap
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS daily_stats (
    date            TEXT PRIMARY KEY,               -- local YYYY-MM-DD
    words_added     INTEGER NOT NULL DEFAULT 0,
    words_deleted   INTEGER NOT NULL DEFAULT 0,
    net_words       INTEGER NOT NULL DEFAULT 0,
    minutes_written REAL    NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- ignored_diagnostics: user-dismissed Tier-1/Tier-2 prose diagnostics
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ignored_diagnostics (
    id          TEXT PRIMARY KEY,                   -- ULID
    document_id TEXT NOT NULL,
    rule_id     TEXT NOT NULL,                      -- e.g. 'slop:tapestry'
    text_hash   TEXT NOT NULL,                      -- hash of flagged text
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (document_id, rule_id, text_hash)
);

CREATE INDEX IF NOT EXISTS idx_ignored_doc ON ignored_diagnostics(document_id);

-- ---------------------------------------------------------------------------
-- ai_chats / ai_messages: book-aware chat, character interviews, brainstorm
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_chats (
    id          TEXT PRIMARY KEY,                   -- ULID
    document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
    title       TEXT NOT NULL DEFAULT 'New chat',
    mode        TEXT NOT NULL DEFAULT 'book'
                CHECK (mode IN ('book', 'character', 'brainstorm')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_chats_doc ON ai_chats(document_id);

CREATE TABLE IF NOT EXISTS ai_messages (
    id          TEXT PRIMARY KEY,                   -- ULID
    chat_id     TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant')),
    content     TEXT NOT NULL DEFAULT '',
    model       TEXT,
    tokens_used INTEGER,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_chat ON ai_messages(chat_id);

-- ---------------------------------------------------------------------------
-- settings: project/app key-value store (JSON values). Never secrets —
-- API keys live in the Linux keyring (Phase 6).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
