-- Draft branching: named draft lines per document.
--
-- A branch row holds the Markdown body of that draft line; the .md file on
-- disk always holds the *live* draft (whatever the editor is writing). The
-- active-branch pointer says which line the file currently belongs to; the
-- departing line's content is flushed into its row before every switch, so
-- nothing is ever lost by moving between drafts.
--
-- `branches` also materialises a `main` row per document (is_main = 1) the
-- first time the branch list is read: that row mirrors the page as the
-- author left it when they last moved away from Main.
--
-- Both the app DB and every project DB run this migration, so everything is
-- CREATE IF NOT EXISTS and there are no SELECTs (migrations must be pure
-- DDL/DML — `extra_check` rejects row-returning statements).

CREATE TABLE IF NOT EXISTS branches (
    id          TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    name        TEXT NOT NULL,
    content     TEXT NOT NULL,
    word_count  INTEGER NOT NULL DEFAULT 0,
    is_main     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Branch names are unique per document, case-insensitively ("Draft" and
-- "draft" are the same name to an author).
CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_document_name
    ON branches (document_id, name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_branches_document
    ON branches (document_id);

-- Which branch line the on-disk draft belongs to. One row per document;
-- absent = the document has never been branched (main is implicit).
CREATE TABLE IF NOT EXISTS document_active_branch (
    document_id TEXT PRIMARY KEY,
    branch_id   TEXT NOT NULL
);
