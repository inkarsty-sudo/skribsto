-- 008: spellcheck personal dictionary (words the author chose to ignore).
--
-- The manuscript scan flags misspellings; an ignore is a promise to this
-- project that a word ("Skribsto", a made-up place name) is right on
-- purpose. Keyed by the lowercased word.
--
-- Append-only file: never edit a shipped migration.

CREATE TABLE IF NOT EXISTS spell_ignores (
    word       TEXT PRIMARY KEY,
    added_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);