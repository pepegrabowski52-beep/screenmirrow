-- =====================================================================
--  ScreenMirrow – Supabase Schema
--  Einfach komplett in Supabase -> SQL Editor einfügen und "Run" klicken.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- Räume. Niemand kann die Tabelle direkt lesen (RLS ohne Policies).
-- Zugriff nur über die Funktionen unten, die das Passwort prüfen.
create table if not exists public.rooms (
  code            text primary key,
  name            text,
  password_hash   text        not null,
  channel_secret  uuid        not null default gen_random_uuid(),
  host_token      uuid        not null default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '24 hours'
);

alter table public.rooms enable row level security;
revoke all on public.rooms from anon, authenticated;

-- ---------------------------------------------------------------------
-- Raum erstellen -> gibt geheimen Kanal + Host-Token zurück
-- ---------------------------------------------------------------------
create or replace function public.create_room(p_code text, p_password text, p_name text default null)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code    text := upper(trim(p_code));
  v_channel uuid;
  v_token   uuid;
begin
  -- abgelaufene Räume aufräumen
  delete from rooms where expires_at < now();

  if v_code !~ '^[A-Z0-9]{4,12}$' then
    raise exception 'Raumcode muss 4-12 Zeichen (A-Z, 0-9) haben';
  end if;
  if p_password is null or length(p_password) < 4 then
    raise exception 'Passwort muss mindestens 4 Zeichen haben';
  end if;

  insert into rooms (code, name, password_hash)
  values (v_code, left(nullif(trim(p_name), ''), 60), crypt(p_password, gen_salt('bf', 8)))
  returning channel_secret, host_token into v_channel, v_token;

  return json_build_object('code', v_code, 'channel', v_channel, 'host_token', v_token);
exception
  when unique_violation then
    raise exception 'Dieser Raumcode ist schon vergeben';
end;
$$;

-- ---------------------------------------------------------------------
-- Raum beitreten -> gibt geheimen Kanal zurück, wenn Passwort stimmt
-- ---------------------------------------------------------------------
create or replace function public.join_room(p_code text, p_password text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r rooms%rowtype;
begin
  select * into r from rooms
   where code = upper(trim(p_code)) and expires_at > now();

  if not found or r.password_hash <> crypt(p_password, r.password_hash) then
    perform pg_sleep(0.5); -- bremst Passwort-Raten
    raise exception 'Raumcode oder Passwort falsch';
  end if;

  return json_build_object('code', r.code, 'name', r.name, 'channel', r.channel_secret);
end;
$$;

-- ---------------------------------------------------------------------
-- Raum schließen (nur mit Host-Token)
-- ---------------------------------------------------------------------
create or replace function public.close_room(p_code text, p_host_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from rooms where code = upper(trim(p_code)) and host_token = p_host_token;
  return found;
end;
$$;

-- Raum verlängern (Host hält den Raum am Leben, solange er offen ist)
create or replace function public.touch_room(p_code text, p_host_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update rooms set expires_at = now() + interval '24 hours'
   where code = upper(trim(p_code)) and host_token = p_host_token;
  return found;
end;
$$;

grant execute on function public.create_room(text, text, text) to anon, authenticated;
grant execute on function public.join_room(text, text)          to anon, authenticated;
grant execute on function public.close_room(text, uuid)         to anon, authenticated;
grant execute on function public.touch_room(text, uuid)         to anon, authenticated;
