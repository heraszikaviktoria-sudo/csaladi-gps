-- Calls the notify Edge Function when someone arrives at / leaves a place.
create extension if not exists pg_net with schema extensions;

create or replace function public.send_place_push()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://__PROJECT_REF__.supabase.co/functions/v1/notify',
    body := jsonb_build_object('record', jsonb_build_object('id', new.id)),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
end $$;

drop trigger if exists place_events_push on public.place_events;
create trigger place_events_push after insert on public.place_events
  for each row execute function public.send_place_push();
