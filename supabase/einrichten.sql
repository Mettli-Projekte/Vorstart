-- Vorstart: einmal im SQL Editor des eigenen Supabase-Projekts ausführen. Mehrfaches Ausführen schadet nicht.
-- Gespeichert wird nur Chiffrat. Der Schlüssel dazu verlässt deine Geräte nicht.
-- Die Tabellen liegen in einem Schema, das über die Web-Schnittstelle nicht erreichbar ist.
-- Zugang gibt es nur über die Funktionen vs_*. Jedes Gerät hat ein eigenes Geheimnis und bekommt es durch Anmeldung mit dem Tresor-Passwort.
-- Das Passwort selbst kommt hier nie an, nur ein daraus abgeleiteter Nachweis, und davon liegt nur der SHA-256 in der Tabelle.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create schema if not exists vorstart;
revoke all on schema vorstart from public, anon, authenticated;

create table if not exists vorstart.dateien (
  pfad text primary key check (length(pfad) < 200),
  sha text not null check (sha ~ '^[0-9a-f]{40}$'),
  inhalt bytea not null,
  geaendert timestamptz not null default now());
alter table vorstart.dateien alter column inhalt set storage external;
create index if not exists dateien_sha on vorstart.dateien (sha);
create table if not exists vorstart.intern (
  eins boolean primary key default true check (eins),
  version bigint not null default 1,
  geraet bytea,                      -- SHA-256 des Gerätegeheimnisses, wird beim ersten Verbinden gesetzt
  dienst text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  url text,
  lauf timestamptz,                  -- Abruf läuft seit
  anstoss timestamptz,
  stand_at timestamptz, voll boolean not null default false, code text);
insert into vorstart.intern default values on conflict do nothing;
alter table vorstart.intern add column if not exists login bytea, add column if not exists notfall bytea,  -- SHA-256 der Nachweise aus Passwort und Wiederherstellungscode
  add column if not exists fehl int not null default 0, add column if not exists fehl_ab timestamptz, add column if not exists frei_bis timestamptz;
create table if not exists vorstart.geraete (h bytea primary key, seit timestamptz not null default now());
-- In welchem Stand eine Datei zuletzt geändert wurde. So muss die App nur Änderungen abfragen und nicht jedes Mal die ganze Liste.
alter table vorstart.dateien add column if not exists stand bigint not null default 0;
create index if not exists dateien_stand on vorstart.dateien (stand);
alter table vorstart.intern add column if not exists ab bigint;
update vorstart.intern set ab = version where ab is null;
alter table vorstart.geraete enable row level security;
alter table vorstart.dateien enable row level security;
alter table vorstart.intern enable row level security;

create or replace function vorstart.pruefen(g text) returns void language plpgsql stable set search_path = '' as $$
begin
  if g is null or length(g) < 43 or not exists (select 1 from vorstart.intern i where i.geraet = sha256(convert_to(g, 'UTF8'))) and not exists (select 1 from vorstart.geraete d where d.h = sha256(convert_to(g, 'UTF8'))) then
    raise exception 'zugang' using errcode = '28000';
  end if;
end $$;
create or replace function vorstart.rein(p text, c text) returns bytea language sql immutable set search_path = '' as $$
  select case when p like '%.json' then convert_to(c, 'UTF8') else decode(c, 'base64') end $$;
create or replace function vorstart.raus(p text, b bytea) returns text language sql immutable set search_path = '' as $$
  select case when p like '%.json' then convert_from(b, 'UTF8') else replace(encode(b, 'base64'), E'\n', '') end $$;

-- Einträge: {p, s, c} schreiben, {p, s} vorhandenen Inhalt unter neuem Namen ablegen, {p} löschen
create or replace function vorstart.eintragen(e jsonb) returns bigint language plpgsql set search_path = '' as $$
declare x jsonb; v bigint;
begin
  update vorstart.intern set version = version + 1 where eins returning version into v;
  for x in select * from jsonb_array_elements(e) loop
    if x->>'p' !~ '^(tresor\.json|d/[0-9a-f]{64}|garmin/(tresor-pub|stand)\.json|garmin/(in|archiv)/[0-9a-f]{40}\.bin)$' then raise exception 'pfad'; end if;
    if x ? 'c' then
      insert into vorstart.dateien (pfad, sha, inhalt, stand) values (x->>'p', x->>'s', vorstart.rein(x->>'p', x->>'c'), v)
      on conflict (pfad) do update set sha = excluded.sha, inhalt = excluded.inhalt, stand = v, geaendert = now();
    elsif x->>'s' is not null then
      -- Archivieren heißt umbenennen: schnell auch bei großen Dateien, der Inhalt wird nicht kopiert
      if x->>'p' like 'garmin/archiv/%' and exists (select 1 from vorstart.dateien d where d.pfad = replace(x->>'p', 'garmin/archiv/', 'garmin/in/') and d.sha = x->>'s') then
        delete from vorstart.dateien where pfad = x->>'p';
        update vorstart.dateien set pfad = x->>'p', stand = v, geaendert = now() where pfad = replace(x->>'p', 'garmin/archiv/', 'garmin/in/'); continue;
      end if;
      insert into vorstart.dateien (pfad, sha, inhalt, stand) select x->>'p', d.sha, d.inhalt, v from vorstart.dateien d where d.sha = x->>'s' limit 1
      on conflict (pfad) do update set sha = excluded.sha, inhalt = excluded.inhalt, stand = v, geaendert = now();
      if not found then raise exception 'original fehlt'; end if;
    else delete from vorstart.dateien where pfad = x->>'p'; end if;
  end loop;
  return v;
end $$;

-- ---------- Für die App ----------
-- Das erste Gerät legt das Geheimnis fest, danach kommt niemand ohne dieses Geheimnis hinein.
create or replace function public.vs_koppeln(g text, url text) returns text language plpgsql security definer set search_path = '' as $$
begin
  if g is null or length(g) < 43 then raise exception 'zugang' using errcode = '28000'; end if;
  update vorstart.intern i set geraet = sha256(convert_to(g, 'UTF8')), url = vs_koppeln.url where i.geraet is null and i.login is null and not exists (select 1 from vorstart.geraete) and vs_koppeln.url ~ '^https://[a-z0-9]+\.supabase\.co$';
  if found then return 'neu'; end if;
  perform vorstart.pruefen(g); return 'ok';
end $$;
-- Anmeldung auf einem neuen Gerät: g ist das neue Gerätegeheimnis, beweis wird aus Passwort oder Wiederherstellungscode abgeleitet.
-- Nach 10 Fehlversuchen ist die Anmeldung 15 Minuten gesperrt. Schon angemeldete Geräte merken davon nichts.
create or replace function public.vs_anmelden(g text, art text, beweis text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare i vorstart.intern; b bytea; t text;
begin
  if g is null or length(g) < 43 or beweis is null or length(beweis) < 43 or art not in ('pass', 'code') then raise exception 'zugang' using errcode = '28000'; end if;
  select * into i from vorstart.intern for update; b := sha256(convert_to(beweis, 'UTF8'));
  select convert_from(inhalt, 'UTF8') into t from vorstart.dateien where pfad = 'tresor.json';
  if i.fehl >= 10 and i.fehl_ab > now() - interval '15 minutes' then return jsonb_build_object('warte', ceil(extract(epoch from i.fehl_ab + interval '15 minutes' - now()) / 60)); end if;
  if t is null then return jsonb_build_object('leer', true); end if;
  if b = (case art when 'pass' then i.login else i.notfall end) then
    insert into vorstart.geraete (h) values (sha256(convert_to(g, 'UTF8'))) on conflict do nothing;
    update vorstart.intern set fehl = 0, fehl_ab = null where eins; return jsonb_build_object('tresor', t);
  end if;
  if i.frei_bis > now() then return jsonb_build_object('frei', t); end if;
  if (case art when 'pass' then i.login else i.notfall end) is null then return jsonb_build_object('fehlt', true); end if;
  update vorstart.intern set fehl = case when fehl_ab > now() - interval '15 minutes' then fehl + 1 else 1 end, fehl_ab = now() where eins returning fehl into i.fehl;
  return jsonb_build_object('falsch', true, 'rest', greatest(0, 10 - i.fehl));
end $$;
-- Nur während einer Freigabe: Das Gerät hat den Tresor mit dem Passwort geöffnet und legt die Anmeldung neu fest
create or replace function public.vs_freigabe(g text, login text, notfall text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if g is null or length(g) < 43 or vs_freigabe.login is null or length(vs_freigabe.login) < 43 or length(vs_freigabe.notfall) < 43 then raise exception 'zugang' using errcode = '28000'; end if;
  update vorstart.intern i set login = sha256(convert_to(vs_freigabe.login, 'UTF8')), notfall = coalesce(sha256(convert_to(vs_freigabe.notfall, 'UTF8')), i.notfall), frei_bis = null, fehl = 0, fehl_ab = null where i.frei_bis > now();
  if not found then return false; end if;
  insert into vorstart.geraete (h) values (sha256(convert_to(g, 'UTF8'))) on conflict do nothing; return true;
end $$;
-- Ein angemeldetes Gerät hinterlegt den Nachweis, zum Beispiel nach einem Passwortwechsel
create or replace function public.vs_login(g text, login text, notfall text) returns boolean language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g);
  if vs_login.login is null or length(vs_login.login) < 43 or length(vs_login.notfall) < 43 then raise exception 'nachweis'; end if;
  update vorstart.intern i set login = sha256(convert_to(vs_login.login, 'UTF8')), notfall = coalesce(sha256(convert_to(vs_login.notfall, 'UTF8')), i.notfall), frei_bis = null where eins; return true;
end $$;
-- Alle anderen Geräte abmelden, zum Beispiel nach einem Verlust
create or replace function public.vs_abmelden(g text) returns int language plpgsql security definer set search_path = '' as $$
declare n int; m bytea := sha256(convert_to(g, 'UTF8'));
begin perform vorstart.pruefen(g);
  delete from vorstart.geraete where h <> m; get diagnostics n = row_count;
  insert into vorstart.geraete (h) values (m) on conflict do nothing;
  update vorstart.intern i set geraet = m where i.geraet is distinct from m; if found then n := n + 1; end if; return n;
end $$;
-- Notausgang für den Besitzer des Projekts, nur im SQL Editor: select vorstart.freigeben();
-- Danach reicht eine Stunde lang das Tresor-Passwort (oder der Wiederherstellungscode), um ein Gerät neu anzumelden.
create or replace function vorstart.freigeben(minuten int default 60) returns text language plpgsql set search_path = '' as $$
begin
  update vorstart.intern set frei_bis = now() + make_interval(mins => least(greatest(minuten, 1), 2880)), fehl = 0, fehl_ab = null where eins;
  return 'Freigegeben bis ' || to_char((select frei_bis from vorstart.intern) at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') || ' Uhr';
end $$;
create or replace function public.vs_stand(g text) returns bigint language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g); return (select version from vorstart.intern); end $$;
create or replace function public.vs_liste(g text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g);
  return jsonb_build_object('v', (select version from vorstart.intern), 'd', coalesce((select jsonb_agg(jsonb_build_array(pfad, sha)) from vorstart.dateien), '[]'::jsonb),
    'mb', round(pg_database_size(current_database()) / 1048576.0), 'login', (select jsonb_build_array(login is not null, notfall is not null) from vorstart.intern));
end $$;
-- Nur Änderungen seit einem bekannten Stand, dazu Tresorkopf, Garmin-Stand und Eingang. Ohne bekannten Stand alles außer dem Archiv.
create or replace function public.vs_neu(g text, seit bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare i vorstart.intern; alles boolean;
begin perform vorstart.pruefen(g);
  select * into i from vorstart.intern; alles := seit is null or seit < coalesce(i.ab, i.version) or seit > i.version;
  return jsonb_build_object('v', i.version, 'voll', alles, 'mb', round(pg_database_size(current_database()) / 1048576.0), 'login', jsonb_build_array(i.login is not null, i.notfall is not null),
    'd', coalesce((select jsonb_agg(jsonb_build_array(d.pfad, d.sha)) from vorstart.dateien d where d.pfad not like 'garmin/archiv/%' and (alles or d.stand > seit or d.pfad in ('tresor.json', 'garmin/stand.json') or d.pfad like 'garmin/in/%')), '[]'::jsonb));
end $$;
create or replace function public.vs_lesen(g text, s text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g);
  if cardinality(s) > 60 then raise exception 'zu viele'; end if;
  return coalesce((select jsonb_object_agg(q.sha, vorstart.raus(q.pfad, q.inhalt)) from (select distinct on (d.sha) d.* from vorstart.dateien d where d.sha = any (s)) q), '{}'::jsonb);
end $$;
-- Schreibt nur, wenn seit dem Lesen niemand anders geschrieben hat, sonst null
create or replace function public.vs_schreiben(g text, v bigint, e jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g);
  perform 1 from vorstart.intern i where i.version = v for update; if not found then return null; end if;
  return vorstart.eintragen(e);
end $$;

-- ---------- Garmin-Abruf ----------
create or replace function vorstart.anstossen(sofort boolean) returns boolean language plpgsql set search_path = '' as $$
declare i vorstart.intern;
begin
  select * into i from vorstart.intern for update;
  if i.url is null or not exists (select 1 from vorstart.dateien where pfad = 'garmin/tresor-pub.json') then return false; end if;
  if i.lauf > now() - interval '170 seconds' or i.anstoss > now() - interval '60 seconds' then return false; end if;
  if not sofort and i.stand_at is not null and i.stand_at > now() - (case when i.code like 'garmin-%' or i.code in ('netz', 'fehler') then interval '3 minutes' when i.code is not null then interval '30 minutes' when i.voll then interval '2 hours' else interval '0' end) then return false; end if;
  update vorstart.intern set anstoss = now() where eins;
  perform net.http_post(url := i.url || '/functions/v1/garmin', headers := jsonb_build_object('Content-Type', 'application/json', 'x-vorstart', i.dienst), body := '{}'::jsonb);
  return true;
end $$;
create or replace function public.vs_jetzt(g text) returns boolean language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g); return vorstart.anstossen(true); end $$;
-- Beginn eines Abrufs: prüft das Dienstgeheimnis und sperrt doppelte Läufe
create or replace function public.vs_d_start(k text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update vorstart.intern i set lauf = now() where i.dienst = k and (i.lauf is null or i.lauf < now() - interval '170 seconds'); if not found then return null; end if;
  return jsonb_build_object('pub', (select convert_from(inhalt, 'UTF8') from vorstart.dateien where pfad = 'garmin/tresor-pub.json'), 'stand', (select convert_from(inhalt, 'UTF8') from vorstart.dateien where pfad = 'garmin/stand.json'));
end $$;
create or replace function public.vs_d_ablegen(k text, e jsonb, ende jsonb) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from vorstart.intern i where i.dienst = k for update; if not found then return false; end if;
  perform vorstart.eintragen(e);
  if ende is not null then update vorstart.intern set lauf = null, stand_at = now(), voll = coalesce((ende->>'voll')::boolean, false), code = ende->>'code' where eins; end if;
  return true;
end $$;

-- Funktionen sind in Postgres sonst für alle offen
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'vorstart' or n.nspname = 'public' and p.proname like 'vs\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    if f like '%vs_d\_%' then execute format('grant execute on function %s to service_role', f);
    elsif f like '%vs\_%' then execute format('grant execute on function %s to anon', f); end if;
  end loop;
end $$;
select cron.schedule('vorstart-garmin', '*/2 * * * *', 'select vorstart.anstossen(false)');
-- Das Protokoll des Zeitplans wächst sonst ohne Ende und füllt die Datenbank
select cron.schedule('vorstart-aufraeumen', '17 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);
notify pgrst, 'reload schema';
