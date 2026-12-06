-- Community build submissions for the Wukong Loadout Presetter.
-- Run in Supabase > SQL Editor. Safe to re-run, and it adapts a pending_builds table you
-- already made: missing columns are added and the table's old policies are replaced.
--
-- Rules:
--   * Anyone (the public anon key) can INSERT a suggestion (new build, edit or removal), and
--     only as status 'pending'. Nothing changes on the site until you approve it.
--   * Reading and updating rows needs the admin token, sent as the "x-admin-token" request
--     header. The token is stored in private.admin_token, which the anon key can't read.

create extension if not exists pgcrypto;

create table if not exists public.pending_builds (
  id uuid primary key default gen_random_uuid()
);

alter table public.pending_builds
  add column if not exists created_at  timestamptz not null default now(),
  add column if not exists name        text not null default '',
  add column if not exists tags        text[] not null default '{}',
  add column if not exists notes       text not null default '',
  add column if not exists submitter   text not null default '',
  add column if not exists build       jsonb not null default '{}'::jsonb,
  add column if not exists status      text not null default 'pending',
  add column if not exists reviewed_at timestamptz,
  add column if not exists merged_at   timestamptz,
  -- what the submission asks for: a new build, an edit to an existing one, or removing one
  add column if not exists kind        text not null default 'create',
  add column if not exists target_id   text,
  add column if not exists reason      text not null default '';

-- Columns left over from an older version of this table must not block inserts:
-- make any NOT NULL column this app doesn't fill optional (no data is changed).
do $$
declare col record;
begin
  for col in
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'pending_builds' and is_nullable = 'NO'
      and column_default is null
      and column_name not in ('id', 'created_at', 'name', 'tags', 'notes', 'submitter', 'build', 'status', 'kind', 'reason')
  loop
    execute format('alter table public.pending_builds alter column %I drop not null', col.column_name);
  end loop;
end $$;

-- Size and value limits (re-created so re-running stays clean).
alter table public.pending_builds drop constraint if exists pending_builds_limits;
alter table public.pending_builds add constraint pending_builds_limits check (
  char_length(name) between 1 and 80
  and cardinality(tags) <= 12
  and char_length(notes) <= 4000
  and char_length(submitter) <= 60
  and octet_length(build::text) <= 20000
  and status in ('pending', 'approved', 'rejected', 'merged')
  and kind in ('create', 'edit', 'delete')
  and (kind = 'create' or char_length(coalesce(target_id, '')) between 1 and 80)
  and char_length(reason) <= 1000
) not valid;

-- The admin token lives in a schema the API doesn't expose.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.admin_token (
  id    int primary key default 1 check (id = 1),
  token text not null check (char_length(token) >= 24)
);

-- Lets tools/set-admin-token.ps1 change the token. Only the service_role key can call it.
create or replace function public.set_admin_token(new_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if char_length(coalesce(new_token, '')) < 24 then
    raise exception 'admin token must be at least 24 characters';
  end if;
  insert into private.admin_token (id, token) values (1, new_token)
  on conflict (id) do update set token = excluded.token;
end $$;
revoke all on function public.set_admin_token(text) from public, anon, authenticated;
grant execute on function public.set_admin_token(text) to service_role;

-- true when the request carries the right x-admin-token header.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (current_setting('request.headers', true)::json ->> 'x-admin-token')
      = (select token from private.admin_token where id = 1),
    false)
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

alter table public.pending_builds enable row level security;

-- Replace whatever policies the table had, so nothing else lets the public read or edit it.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'pending_builds' loop
    execute format('drop policy %I on public.pending_builds', p.policyname);
  end loop;
end $$;

create policy "anyone can submit" on public.pending_builds
  for insert to anon, authenticated
  with check (status = 'pending' and reviewed_at is null and merged_at is null);

create policy "admin reads" on public.pending_builds
  for select to anon, authenticated using (public.is_admin());

create policy "admin updates" on public.pending_builds
  for update to anon, authenticated using (public.is_admin()) with check (public.is_admin());

-- No delete policy: rejected rows stay for the record (delete them in the dashboard if you like).

revoke all on public.pending_builds from anon, authenticated;
grant insert, select, update on public.pending_builds to anon, authenticated;

-- Finally, set your admin token (any long random string, at least 24 characters).
-- Replace the text below, run it, and use the same value for the GitHub secret SUPABASE_ADMIN_TOKEN:
--
--   insert into private.admin_token (id, token) values (1, 'PASTE-A-LONG-RANDOM-STRING-HERE')
--   on conflict (id) do update set token = excluded.token;
--
