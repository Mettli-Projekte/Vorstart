-- Vorstart: einmal im SQL Editor des eigenen Supabase-Projekts ausführen. Mehrfaches Ausführen schadet nicht.
-- Gespeichert wird nur Chiffrat. Der Schlüssel dazu verlässt deine Geräte nicht.
-- Die Tabellen liegen in einem Schema, das über die Web-Schnittstelle nicht erreichbar ist.
-- Zugang gibt es nur über die Funktionen vs_*, jede verlangt das Gerätegeheimnis der App.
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
alter table vorstart.dateien enable row level security;
alter table vorstart.intern enable row level security;

create or replace function vorstart.pruefen(g text) returns void language plpgsql stable set search_path = '' as $$
begin
  if g is null or length(g) < 43 or not exists (select 1 from vorstart.intern i where i.geraet = sha256(convert_to(g, 'UTF8'))) then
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
  for x in select * from jsonb_array_elements(e) loop
    if x->>'p' !~ '^(tresor\.json|d/[0-9a-f]{64}|garmin/(tresor-pub|stand)\.json|garmin/(in|archiv)/[0-9a-f]{40}\.bin)$' then raise exception 'pfad'; end if;
    if x ? 'c' then
      insert into vorstart.dateien (pfad, sha, inhalt) values (x->>'p', x->>'s', vorstart.rein(x->>'p', x->>'c'))
      on conflict (pfad) do update set sha = excluded.sha, inhalt = excluded.inhalt, geaendert = now();
    elsif x->>'s' is not null then
      insert into vorstart.dateien (pfad, sha, inhalt) select x->>'p', d.sha, d.inhalt from vorstart.dateien d where d.sha = x->>'s' limit 1
      on conflict (pfad) do update set sha = excluded.sha, inhalt = excluded.inhalt, geaendert = now();
      if not found then raise exception 'original fehlt'; end if;
    else delete from vorstart.dateien where pfad = x->>'p'; end if;
  end loop;
  update vorstart.intern set version = version + 1 where eins returning version into v; return v;
end $$;

-- ---------- Für die App ----------
-- Das erste Gerät legt das Geheimnis fest, danach kommt niemand ohne dieses Geheimnis hinein.
create or replace function public.vs_koppeln(g text, url text) returns text language plpgsql security definer set search_path = '' as $$
begin
  if g is null or length(g) < 43 then raise exception 'zugang' using errcode = '28000'; end if;
  update vorstart.intern i set geraet = sha256(convert_to(g, 'UTF8')), url = vs_koppeln.url where i.geraet is null and vs_koppeln.url ~ '^https://[a-z0-9]+\.supabase\.co$';
  if found then return 'neu'; end if;
  perform vorstart.pruefen(g); return 'ok';
end $$;
create or replace function public.vs_stand(g text) returns bigint language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g); return (select version from vorstart.intern); end $$;
create or replace function public.vs_liste(g text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform vorstart.pruefen(g);
  return jsonb_build_object('v', (select version from vorstart.intern), 'd', coalesce((select jsonb_agg(jsonb_build_array(pfad, sha)) from vorstart.dateien), '[]'::jsonb),
    'mb', round(pg_database_size(current_database()) / 1048576.0));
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
notify pgrst, 'reload schema';
