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

-- Utolsó ismert helyzet
create table if not exists public.locations (
  user_id uuid primary key references public.members(user_id) on delete cascade,
  latitude double precision not null,
  longitude double precision not null,
  accuracy double precision,
  sharing boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.locations add column if not exists speed double precision;   -- m/s
alter table public.locations add column if not exists heading double precision; -- fok

-- Útvonal-előzmény (7 napig őrizzük meg)
create table if not exists public.location_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.members(user_id) on delete cascade,
  latitude double precision not null,
  longitude double precision not null,
  accuracy double precision,
  speed double precision,
  recorded_at timestamptz not null default now()
);
create index if not exists location_history_user_time_idx on public.location_history(user_id, recorded_at);

-- Minden helyzetfrissítés automatikusan bekerül az előzménybe, a 7 napnál régebbi törlődik
create or replace function public.log_location()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sharing then
    insert into location_history(user_id, latitude, longitude, accuracy, speed, recorded_at)
      values (new.user_id, new.latitude, new.longitude, new.accuracy, new.speed, new.updated_at);
  end if;
  delete from location_history where user_id = new.user_id and recorded_at < now() - interval '7 days';
  return new;
end $$;
drop trigger if exists locations_log on public.locations;
create trigger locations_log after insert or update on public.locations
  for each row execute function public.log_location();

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
alter table public.location_history enable row level security;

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

drop policy if exists "history read" on public.location_history;
create policy "history read" on public.location_history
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
  alter publication supabase_realtime add table public.location_history;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null; end $$;

-- ============ Helyek és értesítések ============

create table if not exists public.places (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family_id() references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  latitude double precision not null,
  longitude double precision not null,
  radius integer not null default 150 check (radius between 50 and 1000),
  notify_arrive boolean not null default true,
  notify_leave boolean not null default true,
  created_at timestamptz not null default now()
);

-- Ki melyik helyen van éppen
create table if not exists public.place_presence (
  user_id uuid not null references public.members(user_id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  inside boolean not null,
  since timestamptz not null default now(),
  primary key (user_id, place_id)
);

create table if not exists public.place_events (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  kind text not null check (kind in ('arrive', 'leave')),
  created_at timestamptz not null default now()
);
create index if not exists place_events_family_idx on public.place_events(family_id, created_at);

-- iPhone/böngésző értesítési feliratkozások
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table public.places enable row level security;
alter table public.place_presence enable row level security;
alter table public.place_events enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "places read" on public.places;
create policy "places read" on public.places for select using (family_id = public.my_family_id());
drop policy if exists "places write" on public.places;
create policy "places write" on public.places for all
  using (family_id = public.my_family_id() and public.i_am_parent())
  with check (family_id = public.my_family_id() and public.i_am_parent());

drop policy if exists "presence read" on public.place_presence;
create policy "presence read" on public.place_presence for select
  using (place_id in (select id from public.places where family_id = public.my_family_id()));

drop policy if exists "events read" on public.place_events;
create policy "events read" on public.place_events for select using (family_id = public.my_family_id());

drop policy if exists "push own" on public.push_subscriptions;
create policy "push own" on public.push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Távolság méterben
create or replace function public.distance_m(lat1 double precision, lon1 double precision,
                                             lat2 double precision, lon2 double precision)
returns double precision language sql immutable as $$
  select 6371000 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2)))
$$;

-- Minden új helyzetnél megnézi, belépett-e vagy kilépett-e valaki egy helyről
create or replace function public.check_places()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
  d double precision;
  was_inside boolean;
  now_inside boolean;
  fid uuid;
begin
  if not new.sharing or coalesce(new.accuracy, 0) > 150 then return new; end if;
  select family_id into fid from members where user_id = new.user_id;
  for p in select * from places where family_id = fid loop
    d := distance_m(new.latitude, new.longitude, p.latitude, p.longitude);
    select inside into was_inside from place_presence where user_id = new.user_id and place_id = p.id;
    -- 40 m tartalék, hogy a hely szélén ne ugráljon be-ki
    if was_inside is null then
      now_inside := d <= p.radius;
    elsif was_inside then
      now_inside := d <= p.radius + 40;
    else
      now_inside := d <= p.radius;
    end if;
    if was_inside is null then
      insert into place_presence(user_id, place_id, inside, since) values (new.user_id, p.id, now_inside, new.updated_at);
    elsif was_inside <> now_inside then
      update place_presence set inside = now_inside, since = new.updated_at
        where user_id = new.user_id and place_id = p.id;
      insert into place_events(family_id, user_id, place_id, kind, created_at)
        values (fid, new.user_id, p.id, case when now_inside then 'arrive' else 'leave' end, new.updated_at);
    end if;
  end loop;
  delete from place_events where family_id = fid and created_at < now() - interval '30 days';
  return new;
end $$;
drop trigger if exists locations_places on public.locations;
create trigger locations_places after insert or update on public.locations
  for each row execute function public.check_places();

do $$ begin
  alter publication supabase_realtime add table public.place_events;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.places;
exception when duplicate_object then null; end $$;
