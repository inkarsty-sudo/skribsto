-- Phase 6.1: several chat conversations per book, plus message editing.
--
-- Until this migration each project had exactly one flat transcript
-- (`ai_messages`). Existing rows are gathered into a synthesized
-- `legacy` conversation so no history is lost; its title comes from the
-- first user message, which keeps it language-neutral. Databases created
-- fresh after this migration simply start with no conversations.

CREATE TABLE IF NOT EXISTS ai_conversations (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_updated
    ON ai_conversations(updated_at DESC);

ALTER TABLE ai_messages ADD COLUMN conversation_id TEXT
    REFERENCES ai_conversations(id) ON DELETE CASCADE;

-- Backfill: every existing message belongs to one legacy conversation.
-- The WHERE keeps empty (freshly migrated) databases conversation-free.
INSERT INTO ai_conversations (id, title)
SELECT 'legacy',
       COALESCE(
           (SELECT substr(content, 1, 60)
              FROM ai_messages
             WHERE role = 'user'
             ORDER BY created_at, id
             LIMIT 1),
           ''
       )
 WHERE EXISTS (SELECT 1 FROM ai_messages);

UPDATE ai_messages
   SET conversation_id = 'legacy'
 WHERE conversation_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation
    ON ai_messages(conversation_id, created_at);