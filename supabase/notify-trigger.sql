-- Calls the notify Edge Function for arrivals/departures, status messages and SOS.
create extension if not exists pg_net with schema extensions;

create or replace function public.send_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://__PROJECT_REF__.supabase.co/functions/v1/notify',
    body := jsonb_build_object('table', TG_TABLE_NAME, 'record', jsonb_build_object('id', new.id)),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
end $$;

drop function if exists public.send_place_push() cascade;
drop trigger if exists place_events_push on public.place_events;
create trigger place_events_push after insert on public.place_events
  for each row execute function public.send_push();
drop trigger if exists family_alerts_push on public.family_alerts;
create trigger family_alerts_push after insert on public.family_alerts
  for each row execute function public.send_push();
