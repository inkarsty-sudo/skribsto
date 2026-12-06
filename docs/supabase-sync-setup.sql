-- Skribsto cloud sync schema (Supabase / Postgres).
--
-- Run this ONCE per Supabase project (SQL Editor, or via the agent's
-- create_migration tool). Skribsto then talks to it through PostgREST
-- with the project's publishable API key.
--
-- Design notes:
-- * Timestamps are TEXT, not timestamptz: Skribsto writes SQLite-style
--   RFC3339 UTC strings ('%Y-%m-%dT%H:%M:%fZ'), and in that fixed format
--   lexicographic order == chronological order. Keeping the exact strings
--   avoids any timezone/format drift between SQLite and Postgres.
-- * `pushed_at` carries the id of the last push that included the row.
--   A push upserts every local row with a fresh stamp, then deletes rows
--   of the project whose stamp differs — the cloud therefore mirrors the
--   device that pushed last. Pulls never delete local data.
-- * `sync_files.encoding` is 'utf8' (Markdown, the source of truth) or
--   'base64' (binary assets such as codex images).
-- * `sync_records.kind` is one of: 'trash' (document soft-delete flag),
--   'snapshot', 'conversation', 'message'. Payloads are JSON strings.
--
-- Access model (v1): the publishable key IS the secret. Row Level
-- Security is on, with permissive policies for `anon` — anyone holding
-- the project URL + publishable key can read and write these tables.
-- Do not put anything in a synced project you wouldn't put behind a
-- password. Supabase Auth (per-user RLS) is a later phase.

create table if not exists public.sync_projects (
    id         text primary key,          -- Skribsto project sync id (ULID)
    title      text not null default '',
    meta_json  text not null default '{}',-- full project.json, Style DNA included
    updated_at text not null default '',
    pushed_at  text not null default ''
);

create table if not exists public.sync_files (
    project_id text not null,
    path       text not null,             -- relative to project root, e.g. manuscript/….md
    encoding   text not null default 'utf8',
    content    text not null default '',
    updated_at text not null default '',  -- file mtime, RFC3339 UTC
    pushed_at  text not null default '',
    primary key (project_id, path)
);

create table if not exists public.sync_records (
    project_id text not null,
    kind       text not null,
    row_id     text not null,
    payload    text not null default '{}',
    updated_at text not null default '',
    pushed_at  text not null default '',
    primary key (project_id, kind, row_id)
);

create index if not exists idx_sync_files_project   on public.sync_files(project_id);
create index if not exists idx_sync_records_project on public.sync_records(project_id, kind);

-- Row Level Security -------------------------------------------------------

alter table public.sync_projects enable row level security;
alter table public.sync_files    enable row level security;
alter table public.sync_records  enable row level security;

-- SECURITY NOTE (raised by the repository's code scanning, PR #14):
-- these policies grant anon/authenticated full read/write, i.e. row level
-- security enforces nothing here. That is deliberate for this app's
-- key-based sync model — the publishable key is public by design and the
-- sync_id stored in each project.json acts as the shared secret — but it
-- means anyone holding the key can read and write every synced row.
-- Mitigations, in order of preference:
--   1. one Supabase project per novel, so a leaked key exposes one book;
--   2. rotate the publishable key the moment a leak is suspected;
--   3. treat sync_id as a secret — it is the only thing scoping rows;
--   4. for true per-user isolation, switch to Supabase Auth and rewrite
--      these policies against auth.uid(); that is an architectural change
--      this setup file deliberately does not attempt.

drop policy if exists skribsto_sync_all on public.sync_projects;
drop policy if exists skribsto_sync_all on public.sync_files;
drop policy if exists skribsto_sync_all on public.sync_records;

create policy skribsto_sync_all on public.sync_projects
    for all to anon, authenticated using (true) with check (true);
create policy skribsto_sync_all on public.sync_files
    for all to anon, authenticated using (true) with check (true);
create policy skribsto_sync_all on public.sync_records
    for all to anon, authenticated using (true) with check (true);