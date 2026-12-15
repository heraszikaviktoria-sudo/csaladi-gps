-- Családi GPS – Supabase adatbázis
-- Másold be a Supabase "SQL Editor"-ába és futtasd le egyszer.

create extension if not exists pgcrypto;

-- Családok
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  created_at timestamptz not null default now()
);

-- Családtagok (egy eszköz = egy tag)
create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  role text not null check (role in ('parent', 'child')),
  created_at timestamptz not null default now()
);
create index if not exists members_family_idx on public.members(family_id);

-- Csak az utolsó ismert helyzet tárolódik (nincs útvonal-előzmény)
create table if not exists public.locations (
  user_id uuid primary key references public.members(user_id) on delete cascade,
  latitude double precision not null,
  longitude double precision not null,
  accuracy double precision,
  sharing boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Segédfüggvény: a bejelentkezett felhasználó családja
create or replace function public.my_family_id()
returns uuid language sql stable security definer set search_path = public as $$
  select family_id from public.members where user_id = auth.uid()
$$;

create or replace function public.i_am_parent()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and role = 'parent')
$$;

alter table public.families enable row level security;
alter table public.members enable row level security;
alter table public.locations enable row level security;

-- Mindenki csak a saját családját látja
drop policy if exists "family read" on public.families;
create policy "family read" on public.families
  for select using (id = public.my_family_id());

drop policy if exists "members read" on public.members;
create policy "members read" on public.members
  for select using (family_id = public.my_family_id());

-- Saját magát bárki törölheti (kilépés); szülő a családból bárkit
drop policy if exists "members delete" on public.members;
create policy "members delete" on public.members
  for delete using (
    user_id = auth.uid()
    or (family_id = public.my_family_id() and public.i_am_parent())
  );

drop policy if exists "locations read" on public.locations;
create policy "locations read" on public.locations
  for select using (
    user_id in (select user_id from public.members where family_id = public.my_family_id())
  );

-- Helyzetet mindenki csak a sajátját írhatja
drop policy if exists "locations insert" on public.locations;
create policy "locations insert" on public.locations
  for insert with check (user_id = auth.uid());
drop policy if exists "locations update" on public.locations;
create policy "locations update" on public.locations
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Család létrehozása: visszaadja a 6 jegyű meghívókódot
create or replace function public.create_family(family_name text, my_name text)
returns text language plpgsql security definer set search_path = public as $$
declare
  new_code text;
  fid uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from members where user_id = auth.uid()) then
    raise exception 'already_in_family';
  end if;
  loop
    new_code := upper(substr(translate(encode(gen_random_bytes(8), 'base64'), '+/=0O1Il', ''), 1, 6));
    exit when char_length(new_code) = 6
      and not exists (select 1 from families where code = new_code);
  end loop;
  insert into families(name, code) values (family_name, new_code) returning id into fid;
  insert into members(user_id, family_id, name, role) values (auth.uid(), fid, my_name, 'parent');
  return new_code;
end $$;

-- Csatlakozás kóddal
create or replace function public.join_family(invite_code text, my_name text, my_role text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if my_role not in ('parent', 'child') then raise exception 'bad_role'; end if;
  select id into fid from families where code = upper(trim(invite_code));
  if fid is null then raise exception 'invalid_code'; end if;
  insert into members(user_id, family_id, name, role)
    values (auth.uid(), fid, my_name, my_role)
    on conflict (user_id) do update
      set family_id = excluded.family_id, name = excluded.name, role = excluded.role;
  return fid;
end $$;

-- Új kód generálása (ha a régi kiszivárgott)
create or replace function public.rotate_family_code()
returns text language plpgsql security definer set search_path = public as $$
declare new_code text;
begin
  if not exists (select 1 from members where user_id = auth.uid() and role = 'parent') then
    raise exception 'not_parent';
  end if;
  loop
    new_code := upper(substr(translate(encode(gen_random_bytes(8), 'base64'), '+/=0O1Il', ''), 1, 6));
    exit when char_length(new_code) = 6
      and not exists (select 1 from families where code = new_code);
  end loop;
  update families set code = new_code where id = public.my_family_id();
  return new_code;
end $$;

revoke all on function public.create_family(text, text) from public, anon;
revoke all on function public.join_family(text, text, text) from public, anon;
revoke all on function public.rotate_family_code() from public, anon;
grant execute on function public.create_family(text, text) to authenticated;
grant execute on function public.join_family(text, text, text) to authenticated;
grant execute on function public.rotate_family_code() to authenticated;

-- Élő frissítés a térképhez
do $$ begin
  alter publication supabase_realtime add table public.locations;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null; end $$;
