-- Community build submissions and site feedback for the Wukong Loadout Presetter.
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

-- No delete policy: rejected rows stay for the record. The Admin tab moves them to its Archive
-- section 6 hours after rejection, where they can be restored (delete them in the dashboard if you like).

revoke all on public.pending_builds from anon, authenticated;
grant insert, select, update on public.pending_builds to anon, authenticated;

-- ---------- Bot detection ----------
-- Each submission records a short hash of the sender's IP address (never the address itself).
-- Someone who sends 5 or more separate submissions within 10 seconds is stopped:
--   * that burst is kept for review with flagged = true, so it shows up in the Admin tab with a
--     "flagged: rapid submissions" warning, and
--   * for the next 10 minutes anything else they send is dropped and only counted, in
--     blocked_attempts on their flagged row.
-- Sending lots of builds is fine: ticking 20 changes and sending them at once is one submission.
-- "Not a bot" in the Admin tab clears the flag and lifts the block.
alter table public.pending_builds
  add column if not exists source           text    not null default '',
  add column if not exists flagged          boolean not null default false,
  add column if not exists flag_reason      text    not null default '',
  add column if not exists blocked_attempts int     not null default 0;
create index if not exists pending_builds_source_idx on public.pending_builds (source, created_at desc);

create or replace function public.pending_builds_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hdrs json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  ip text;
  recent int;
  alert uuid;
begin
  -- Visitors can't choose these.
  new.created_at := now();
  new.flagged := false;
  new.flag_reason := '';
  new.blocked_attempts := 0;
  ip := coalesce(nullif(hdrs ->> 'cf-connecting-ip', ''),
                 nullif(trim(split_part(coalesce(hdrs ->> 'x-forwarded-for', ''), ',', 1)), ''),
                 nullif(hdrs ->> 'x-real-ip', ''));
  new.source := case when ip is null then '' else left(md5('wukong:' || ip), 12) end;
  -- Rows added in the dashboard, or a request with no address, aren't checked.
  if ip is null then return new; end if;

  -- Already stopped in the last 10 minutes: drop this one and count it.
  -- (created_at <> now() leaves out rows from this same request.)
  select id into alert from public.pending_builds
   where source = new.source and flagged and created_at > now() - interval '10 minutes' and created_at <> now()
   order by created_at desc limit 1;
  if alert is not null then
    update public.pending_builds set blocked_attempts = blocked_attempts + 1 where id = alert;
    return null;
  end if;

  -- Hourly cap, counting rows from this same request too: one request with many rows, or a slow steady
  -- flood, can no longer fill the table. Over the cap the row is dropped silently (like feedback_guard).
  select count(*) into recent from public.pending_builds
   where source = new.source and created_at > now() - interval '1 hour';
  if recent >= 60 then return null; end if;

  -- Separate submissions (requests) from this sender in the last 10 seconds.
  select count(distinct created_at) into recent from public.pending_builds
   where source = new.source and created_at > now() - interval '10 seconds' and created_at <> now();
  if recent >= 4 then
    new.flagged := true;
    new.flag_reason := format('%s submissions in under 10 seconds', recent + 1);
    update public.pending_builds set flagged = true, flag_reason = 'part of a rapid burst'
     where source = new.source and created_at > now() - interval '10 seconds' and created_at <> now() and not flagged;
  end if;
  return new;
end $$;
revoke all on function public.pending_builds_guard() from public, anon, authenticated;

drop trigger if exists pending_builds_guard on public.pending_builds;
create trigger pending_builds_guard before insert on public.pending_builds
  for each row execute function public.pending_builds_guard();

-- ---------- Duplicate builds ----------
-- A new build or edit whose gear is the same as one already waiting for review (or approved and
-- not merged yet) is refused, with a message naming that build. "Gear" = the items in the build's
-- final phase, order and "not relevant" tags ignored; js/community.js gearSig() does the same and
-- also checks the builds already on the site, which the database doesn't have.
create or replace function public.gear_sig(b jsonb) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(x, '|' order by x collate "C"), '')
  from (
    select e.key || ':' || lower(trim(case jsonb_typeof(v) when 'object' then coalesce(v ->> 'name', '') else v #>> '{}' end)) as x
    from jsonb_each(case
           when jsonb_typeof(b -> 'phases') = 'array' and jsonb_array_length(b -> 'phases') > 0
             then coalesce(b -> 'phases' -> -1 -> 'slots', '{}'::jsonb)
           else coalesce(b -> 'slots', '{}'::jsonb) end) e,
         jsonb_array_elements(case jsonb_typeof(e.value) when 'array' then e.value else jsonb_build_array(e.value) end) v
    where jsonb_typeof(v) in ('string', 'object')
  ) s
  where x !~ ':(none)?$'
$$;

create or replace function public.pending_builds_dupe() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  sig text;
  twin text;
begin
  if new.kind not in ('create', 'edit') then return new; end if;
  sig := public.gear_sig(new.build);
  if sig = '' then return new; end if;
  select name into twin from public.pending_builds
   where status in ('pending', 'approved') and kind in ('create', 'edit')
     and (new.kind = 'create' or target_id is distinct from new.target_id)
     and public.gear_sig(build) = sig
   order by created_at limit 1;
  if twin is not null then
    raise exception 'This build has the same items as "%", which is already waiting for review.', twin
      using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.pending_builds_dupe() from public, anon, authenticated;

drop trigger if exists pending_builds_dupe on public.pending_builds;
create trigger pending_builds_dupe before insert on public.pending_builds
  for each row execute function public.pending_builds_dupe();

-- ---------- Site feedback (the Feedback tab) ----------
-- Comments about the website itself, separate from build submissions. Same rules:
-- anyone can INSERT (only as status 'new'); reading and marking feedback done needs the admin token.
-- The same sender (hashed IP) can send at most 10 in an hour; anything past that is dropped.
create table if not exists public.feedback (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  type        text not null default 'general',
  message     text not null,
  contact     text not null default '',
  status      text not null default 'new',
  reviewed_at timestamptz,
  source      text not null default ''
);

alter table public.feedback drop constraint if exists feedback_limits;
alter table public.feedback add constraint feedback_limits check (
  type in ('bug', 'feature', 'general')
  and char_length(message) between 1 and 2000
  and char_length(contact) <= 80
  and status in ('new', 'done')
) not valid;
create index if not exists feedback_source_idx on public.feedback (source, created_at desc);

alter table public.feedback enable row level security;

do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'feedback' loop
    execute format('drop policy %I on public.feedback', p.policyname);
  end loop;
end $$;

create policy "anyone can send feedback" on public.feedback
  for insert to anon, authenticated
  with check (status = 'new' and reviewed_at is null);

create policy "admin reads feedback" on public.feedback
  for select to anon, authenticated using (public.is_admin());

create policy "admin updates feedback" on public.feedback
  for update to anon, authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.feedback from anon, authenticated;
grant insert, select, update on public.feedback to anon, authenticated;

create or replace function public.feedback_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hdrs json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  ip text;
  recent int;
begin
  new.created_at := now();
  ip := coalesce(nullif(hdrs ->> 'cf-connecting-ip', ''),
                 nullif(trim(split_part(coalesce(hdrs ->> 'x-forwarded-for', ''), ',', 1)), ''),
                 nullif(hdrs ->> 'x-real-ip', ''));
  new.source := case when ip is null then '' else left(md5('wukong:' || ip), 12) end;
  if ip is null then return new; end if;
  select count(*) into recent from public.feedback
   where source = new.source and created_at > now() - interval '1 hour';
  if recent >= 10 then return null; end if;
  return new;
end $$;
revoke all on function public.feedback_guard() from public, anon, authenticated;

drop trigger if exists feedback_guard on public.feedback;
create trigger feedback_guard before insert on public.feedback
  for each row execute function public.feedback_guard();

-- Finally, set your admin token (any long random string, at least 24 characters).
-- Replace the text below, run it, and use the same value for the GitHub secret SUPABASE_ADMIN_TOKEN:
--
--   insert into private.admin_token (id, token) values (1, 'PASTE-A-LONG-RANDOM-STRING-HERE')
--   on conflict (id) do update set token = excluded.token;
--
