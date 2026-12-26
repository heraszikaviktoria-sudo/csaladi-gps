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
    new_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 6));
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
    new_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 6));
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

-- ============ Profilkép, állapot, SOS ============

alter table public.members add column if not exists avatar_url text;
alter table public.members add column if not exists status_text text check (char_length(status_text) <= 60);
alter table public.members add column if not exists status_at timestamptz;

-- Állapot (pl. „Úton vagyok haza”): a tag maga választja ki, ki láthatja.
-- share_with = null → a család szülői; különben csak a felsoroltak.
drop function if exists public.set_my_profile(text, text, boolean);
create or replace function public.set_my_profile(
  new_status text default null, new_avatar_url text default null,
  clear_status boolean default false, share_with uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid; rcpt uuid[];
begin
  select family_id into fid from members where user_id = auth.uid();
  if fid is null then raise exception 'not_in_family'; end if;
  if new_avatar_url is not null then
    update members set avatar_url = new_avatar_url where user_id = auth.uid();
  end if;
  if clear_status then
    delete from member_status where user_id = auth.uid();
  elsif new_status is not null and length(trim(new_status)) > 0 then
    if share_with is null then
      select array_agg(user_id) into rcpt from members
        where family_id = fid and role = 'parent' and user_id <> auth.uid();
    else
      select array_agg(user_id) into rcpt from members
        where family_id = fid and user_id = any(share_with) and user_id <> auth.uid();
    end if;
    rcpt := coalesce(rcpt, '{}');
    insert into member_status(user_id, family_id, text, visible_to, updated_at)
      values (auth.uid(), fid, left(trim(new_status), 60), rcpt, now())
      on conflict (user_id) do update
        set text = excluded.text, visible_to = excluded.visible_to, updated_at = now(), family_id = excluded.family_id;
    if cardinality(rcpt) > 0 then
      insert into family_alerts(family_id, user_id, kind, message, recipients)
        values (fid, auth.uid(), 'status', left(trim(new_status), 60), rcpt);
    end if;
  end if;
end $$;

create table if not exists public.family_alerts (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  kind text not null check (kind in ('sos', 'status')),
  message text,
  latitude double precision,
  longitude double precision,
  created_at timestamptz not null default now()
);
alter table public.family_alerts add column if not exists recipients uuid[];  -- null = szokásos címzettek
alter table public.family_alerts enable row level security;
drop policy if exists "alerts read" on public.family_alerts;
create policy "alerts read" on public.family_alerts for select using (
  family_id = public.my_family_id()
  and (recipients is null or user_id = auth.uid() or auth.uid() = any(recipients))
);

create table if not exists public.member_status (
  user_id uuid primary key references public.members(user_id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  text text not null check (char_length(text) <= 60),
  visible_to uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.member_status enable row level security;
drop policy if exists "status read" on public.member_status;
create policy "status read" on public.member_status for select using (
  family_id = public.my_family_id()
  and (user_id = auth.uid() or auth.uid() = any(visible_to))
);
-- régi, mindenkinek látható állapotok áthelyezése (a szülők láthatják)
insert into public.member_status(user_id, family_id, text, visible_to, updated_at)
  select m.user_id, m.family_id, m.status_text,
         coalesce((select array_agg(p.user_id) from public.members p
                   where p.family_id = m.family_id and p.role = 'parent' and p.user_id <> m.user_id), '{}'),
         coalesce(m.status_at, now())
  from public.members m where m.status_text is not null
  on conflict (user_id) do nothing;
update public.members set status_text = null where status_text is not null;
do $$ begin
  alter publication supabase_realtime add table public.member_status;
exception when duplicate_object then null; end $$;

create or replace function public.send_sos()
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid; l record;
begin
  select family_id into fid from members where user_id = auth.uid();
  if fid is null then raise exception 'not_in_family'; end if;
  select latitude, longitude into l from locations where user_id = auth.uid();
  insert into family_alerts(family_id, user_id, kind, message, latitude, longitude)
    values (fid, auth.uid(), 'sos', 'SOS', l.latitude, l.longitude);
end $$;

revoke all on function public.set_my_profile(text, text, boolean, uuid[]) from public, anon;
revoke all on function public.send_sos() from public, anon;
grant execute on function public.set_my_profile(text, text, boolean, uuid[]) to authenticated;
grant execute on function public.send_sos() to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.family_alerts;
exception when duplicate_object then null; end $$;

-- Profilképek tárolója (nyilvános olvasás, mindenki csak a saját képét írhatja)
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true) on conflict (id) do nothing;
    drop policy if exists "avatar upload" on storage.objects;
    create policy "avatar upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'avatars' and name = auth.uid()::text || '.jpg');
    drop policy if exists "avatar update" on storage.objects;
    create policy "avatar update" on storage.objects for update to authenticated
      using (bucket_id = 'avatars' and name = auth.uid()::text || '.jpg');
    drop policy if exists "avatar delete" on storage.objects;
    create policy "avatar delete" on storage.objects for delete to authenticated
      using (bucket_id = 'avatars' and name = auth.uid()::text || '.jpg');
    -- A felülíró feltöltéshez olvasási jog is kell, enélkül minden feltöltés hibát ad
    drop policy if exists "avatar read own" on storage.objects;
    create policy "avatar read own" on storage.objects for select to authenticated
      using (bucket_id = 'avatars' and name = auth.uid()::text || '.jpg');
  end if;
end $$;

-- ============ Tag részletek: akkumulátor, telefonszám, üzenetek, késés-figyelés ============

alter table public.locations add column if not exists battery smallint check (battery between 0 and 100);
alter table public.members add column if not exists phone text check (char_length(phone) <= 30);
alter table public.members add column if not exists notify_places boolean not null default true;

alter table public.family_alerts drop constraint if exists family_alerts_kind_check;
alter table public.family_alerts add constraint family_alerts_kind_check check (kind in ('sos', 'status', 'noshow'));

create or replace function public.set_my_phone(new_phone text)
returns void language sql security definer set search_path = public as $$
  update members set phone = nullif(left(trim(new_phone), 30), '') where user_id = auth.uid()
$$;

-- Szülő: egy családtag hely-értesítéseinek ki/be kapcsolása
create or replace function public.set_member_notify(target uuid, enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.i_am_parent() then raise exception 'not_parent'; end if;
  update members set notify_places = enabled where user_id = target and family_id = public.my_family_id();
end $$;

-- Gyors üzenetek a családon belül (pl. „Szeretlek”, „Lassíts”)
create table if not exists public.family_messages (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  from_user uuid not null references public.members(user_id) on delete cascade,
  to_user uuid not null references public.members(user_id) on delete cascade,
  body text not null check (char_length(body) between 1 and 120),
  created_at timestamptz not null default now()
);
create index if not exists family_messages_to_idx on public.family_messages(to_user, created_at);
alter table public.family_messages enable row level security;
drop policy if exists "messages read" on public.family_messages;
create policy "messages read" on public.family_messages for select
  using (family_id = public.my_family_id() and (to_user = auth.uid() or from_user = auth.uid()));

create or replace function public.send_message(to_member uuid, msg text)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  fid := public.my_family_id();
  if fid is null or not exists (select 1 from members where user_id = to_member and family_id = fid) then
    raise exception 'bad_target';
  end if;
  insert into family_messages(family_id, from_user, to_user, body) values (fid, auth.uid(), to_member, left(msg, 120));
  delete from family_messages where family_id = fid and created_at < now() - interval '30 days';
end $$;

-- „Ha nem ér oda időre” figyelés
create table if not exists public.arrival_watches (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family_id() references public.families(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  due_at timestamptz not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.arrival_watches enable row level security;
drop policy if exists "watches read" on public.arrival_watches;
create policy "watches read" on public.arrival_watches for select using (family_id = public.my_family_id());
drop policy if exists "watches write" on public.arrival_watches;
create policy "watches write" on public.arrival_watches for all
  using (family_id = public.my_family_id() and public.i_am_parent())
  with check (family_id = public.my_family_id() and public.i_am_parent());

create or replace function public.check_arrival_watches()
returns void language plpgsql security definer set search_path = public as $$
declare w record;
begin
  for w in select a.*, p.name as place_name from arrival_watches a join places p on p.id = a.place_id
           where not a.done and a.due_at <= now() loop
    update arrival_watches set done = true where id = w.id;
    if not exists (select 1 from place_presence where user_id = w.user_id and place_id = w.place_id and inside) then
      insert into family_alerts(family_id, user_id, kind, message) values (w.family_id, w.user_id, 'noshow', w.place_name);
    end if;
  end loop;
  -- an arrival before the deadline closes the watch
  update arrival_watches a set done = true from place_presence pp
    where not a.done and pp.user_id = a.user_id and pp.place_id = a.place_id and pp.inside;
  delete from arrival_watches where done and created_at < now() - interval '7 days';
end $$;
revoke all on function public.check_arrival_watches() from public, anon, authenticated;

revoke all on function public.set_my_phone(text) from public, anon;
revoke all on function public.set_member_notify(uuid, boolean) from public, anon;
revoke all on function public.send_message(uuid, text) from public, anon;
grant execute on function public.set_my_phone(text) to authenticated;
grant execute on function public.set_member_notify(uuid, boolean) to authenticated;
grant execute on function public.send_message(uuid, text) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.family_messages;
exception when duplicate_object then null; end $$;

-- Percenkénti ellenőrzés (Supabase-en a pg_cron bővítménnyel)
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'arrival-watches';
  perform cron.schedule('arrival-watches', '* * * * *', 'select public.check_arrival_watches()');
exception when others then raise notice 'pg_cron not available: %', sqlerrm;
end $$;

-- ============ Családi kapcsolat címkéje (Anya, Apa, Testvér, Nagymama…) ============
alter table public.members add column if not exists relation text check (char_length(relation) <= 20);

create or replace function public.set_relation(target uuid, rel text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if target <> auth.uid() and not public.i_am_parent() then raise exception 'not_parent'; end if;
  update members set relation = nullif(left(trim(rel), 20), '')
    where user_id = target and family_id = public.my_family_id();
end $$;
revoke all on function public.set_relation(uuid, text) from public, anon;
grant execute on function public.set_relation(uuid, text) to authenticated;

-- ============ Ki látja a helyzetemet ============
-- location_visible_to = null → az egész család; különben csak a felsoroltak.
-- Gyereknél a szülők mindig látják (a szülői felügyelet nem kapcsolható ki).
alter table public.members add column if not exists location_visible_to uuid[];

create or replace function public.can_see_location(owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select owner = auth.uid() or exists (
    select 1 from members o join members v on v.family_id = o.family_id
    where o.user_id = owner and v.user_id = auth.uid()
      and (o.location_visible_to is null or v.user_id = any(o.location_visible_to)
           or (o.role = 'child' and v.role = 'parent'))
  )
$$;

create or replace function public.set_location_visibility(visible_to uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from members where user_id = auth.uid();
  if fid is null then raise exception 'not_in_family'; end if;
  update members set location_visible_to = case
      when visible_to is null then null
      else coalesce((select array_agg(user_id) from members
                     where family_id = fid and user_id = any(visible_to) and user_id <> auth.uid()), '{}')
    end
  where user_id = auth.uid();
end $$;
revoke all on function public.set_location_visibility(uuid[]) from public, anon;
grant execute on function public.set_location_visibility(uuid[]) to authenticated;
revoke all on function public.can_see_location(uuid) from public, anon;
grant execute on function public.can_see_location(uuid) to authenticated;

drop policy if exists "locations read" on public.locations;
create policy "locations read" on public.locations for select using (public.can_see_location(user_id));
drop policy if exists "history read" on public.location_history;
create policy "history read" on public.location_history for select using (public.can_see_location(user_id));
drop policy if exists "presence read" on public.place_presence;
create policy "presence read" on public.place_presence for select
  using (place_id in (select id from public.places where family_id = public.my_family_id()) and public.can_see_location(user_id));
drop policy if exists "events read" on public.place_events;
create policy "events read" on public.place_events for select
  using (family_id = public.my_family_id() and public.can_see_location(user_id));

-- ============ Név és családnév módosítása ============
create or replace function public.set_my_name(new_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(new_name, ''))) = 0 then raise exception 'empty_name'; end if;
  update members set name = left(trim(new_name), 40) where user_id = auth.uid();
end $$;

create or replace function public.set_family_name(new_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.i_am_parent() then raise exception 'parents_only'; end if;
  if length(trim(coalesce(new_name, ''))) = 0 then raise exception 'empty_name'; end if;
  update families set name = left(trim(new_name), 60) where id = public.my_family_id();
end $$;
revoke all on function public.set_my_name(text) from public, anon;
revoke all on function public.set_family_name(text) from public, anon;
grant execute on function public.set_my_name(text) to authenticated;
grant execute on function public.set_family_name(text) to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.families;
exception when duplicate_object then null; end $$;

-- ============ Családtag eltávolítása ============
-- Szülő bárkit eltávolíthat a családból, saját magát nem (arra a kilépés való).
-- A tag helyzete, útvonala, üzenetei és értesítés-feliratkozása vele együtt törlődik,
-- és új meghívókód készül, hogy a régivel ne tudjon visszalépni.
create or replace function public.remove_member(target uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.i_am_parent() then raise exception 'not_parent'; end if;
  if target = auth.uid() then raise exception 'use_leave'; end if;
  delete from members where user_id = target and family_id = public.my_family_id();
  if not found then raise exception 'bad_target'; end if;
  return public.rotate_family_code();
end $$;

-- Az app ezzel ellenőrzi, hogy a telefon még tagja-e egy családnak.
-- Csak bejelentkezve hívható, így egy lejárt belépés nem tűnik eltávolításnak.
create or replace function public.still_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where user_id = auth.uid())
$$;
revoke all on function public.remove_member(uuid) from public, anon;
revoke all on function public.still_member() from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;
grant execute on function public.still_member() to authenticated;

-- ============ Visszalépés újratelepítés után ============
-- Az újratelepített app új fiókot kap. Ha a családban már van ilyen nevű tag, az app megkérdezi,
-- hogy ugyanaz a személy-e; csak igen válasz után veszi át a régi tagságot, magától soha.
create or replace function public.same_name_members(invite_code text, my_name text)
returns table (user_id uuid, name text, relation text, role text, joined_at timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, m.name, m.relation, m.role, m.created_at, l.updated_at
  from members m join families f on f.id = m.family_id left join locations l on l.user_id = m.user_id
  where auth.uid() is not null and f.code = upper(trim(invite_code))
    and lower(trim(m.name)) = lower(trim(my_name)) and m.user_id <> auth.uid()
  order by m.created_at desc
$$;

create or replace function public.rejoin_family(invite_code text, old_member uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid; me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from members where user_id = me) then raise exception 'already_in_family'; end if;
  select id into fid from families where code = upper(trim(invite_code));
  if fid is null then raise exception 'invalid_code'; end if;

  insert into members(user_id, family_id, name, role, relation, avatar_url, phone, notify_places, location_visible_to, created_at)
    select me, family_id, name, role, relation, avatar_url, phone, notify_places, location_visible_to, created_at
    from members where user_id = old_member and family_id = fid for update;
  if not found then raise exception 'bad_target'; end if;

  -- az útvonal, a jelenlét, az üzenetek és a figyelések átkerülnek; az utolsó helyzetet az új telefon küldi
  update location_history set user_id = me where user_id = old_member;
  update place_presence set user_id = me where user_id = old_member;
  update place_events set user_id = me where user_id = old_member;
  update arrival_watches set user_id = me where user_id = old_member;
  update family_alerts set user_id = me where user_id = old_member;
  update member_status set user_id = me where user_id = old_member;
  update family_messages set from_user = me where from_user = old_member;
  update family_messages set to_user = me where to_user = old_member;
  -- aki eddig láthatott valamit, az új telefonon is lássa
  update members set location_visible_to = array_replace(location_visible_to, old_member, me)
    where family_id = fid and old_member = any(location_visible_to);
  update member_status set visible_to = array_replace(visible_to, old_member, me)
    where family_id = fid and old_member = any(visible_to);
  update family_alerts set recipients = array_replace(recipients, old_member, me)
    where family_id = fid and old_member = any(recipients);
  delete from members where user_id = old_member;
  return fid;
end $$;
revoke all on function public.same_name_members(text, text) from public, anon;
revoke all on function public.rejoin_family(text, uuid) from public, anon;
grant execute on function public.same_name_members(text, text) to authenticated;
grant execute on function public.rejoin_family(text, uuid) to authenticated;

-- ============ Hozzáférés az apphoz ============
-- Az új Supabase-projektek alapból nem adnak hozzáférést az új táblákhoz.
-- Minden tábla RLS-sel védett, így mindenki csak a saját családja sorait éri el.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
