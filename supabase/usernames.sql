-- Usernames for the Community tab. Run once in the Supabase SQL editor.
-- The app already uses this column when it exists; until then it shows "Reader xxxx".

alter table public.profiles add column if not exists username text;

-- 3 to 20 letters, numbers or underscores.
alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format
  check (username is null or username ~ '^[A-Za-z0-9_]{3,20}$');

-- One person per name, ignoring upper and lower case.
create unique index if not exists profiles_username_unique on public.profiles (lower(username));
