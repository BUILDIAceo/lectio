-- Profile pages: description, faith tradition and banner colour. Run once in the Supabase SQL editor.

alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists faith text;
alter table public.profiles add column if not exists banner text;

alter table public.profiles drop constraint if exists profiles_bio_length;
alter table public.profiles add constraint profiles_bio_length
  check (bio is null or char_length(bio) <= 300);

alter table public.profiles drop constraint if exists profiles_banner_hex;
alter table public.profiles add constraint profiles_banner_hex
  check (banner is null or banner ~ '^#[0-9A-Fa-f]{6}$');

-- Signed-in people can read any profile (for profile pages); each person can only change their own.
alter table public.profiles enable row level security;

grant select, insert, update on public.profiles to authenticated;

drop policy if exists "profiles readable by signed-in users" on public.profiles;
create policy "profiles readable by signed-in users" on public.profiles
  for select to authenticated using (true);

drop policy if exists "people edit their own profile" on public.profiles;
create policy "people edit their own profile" on public.profiles
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Banners can also be a picture (a link to the image in storage), not only a colour.
alter table public.profiles drop constraint if exists profiles_banner_hex;
alter table public.profiles drop constraint if exists profiles_banner_value;
alter table public.profiles add constraint profiles_banner_value
  check (banner is null or banner ~ '^#[0-9A-Fa-f]{6}$' or banner ~ '^https://');
