-- Reporting, blocking and privacy for the Community. Run once in the Supabase SQL editor.

-- Privacy: whether others can see a person's description and faith.
alter table public.profiles add column if not exists show_details boolean not null default true;

-- Reports: anyone signed in can file one; only you (in the dashboard) read them.
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  post_id text not null,
  reason text not null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);
alter table public.reports enable row level security;
grant insert on public.reports to authenticated;
drop policy if exists "people file reports as themselves" on public.reports;
create policy "people file reports as themselves" on public.reports
  for insert to authenticated with check (reporter_id = auth.uid());

-- Blocks: you can block or unblock people; your blocks are private to you.
create table if not exists public.blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.blocks enable row level security;
grant select, insert, delete on public.blocks to authenticated;
drop policy if exists "people manage their own blocks" on public.blocks;
create policy "people manage their own blocks" on public.blocks
  for all to authenticated using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());
