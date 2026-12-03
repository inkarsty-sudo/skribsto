-- Phase 6: AI profiles + book-aware chat history.
--
-- The migration set is shared by the app database and every project
-- database. `ai_profiles` is only ever written in the app database
-- (~/.local/share/skribsto/app.db) — profiles are user-level, not
-- book-level — but the table exists here too, empty and harmless.
-- API keys are NOT stored here: they live in the Linux keyring with a
-- 0600 XDG file fallback (see src/ai/credentials.rs).

CREATE TABLE IF NOT EXISTS ai_profiles (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL
                CHECK (kind IN ('openai', 'anthropic', 'gemini', 'ollama', 'custom')),
    base_url    TEXT NOT NULL DEFAULT '',
    model       TEXT NOT NULL DEFAULT '',
    temperature REAL NOT NULL DEFAULT 0.8,
    max_tokens  INTEGER NOT NULL DEFAULT 1024,
    is_default  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_profiles_default ON ai_profiles(is_default);

-- Chat transcript for one book. Context sizes are recorded so the user can
-- see what every reply actually cost in (estimated) tokens.
CREATE TABLE IF NOT EXISTS ai_messages (
    id             TEXT PRIMARY KEY,
    role           TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content        TEXT NOT NULL DEFAULT '',
    context_tokens INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_created ON ai_messages(created_at);