-- ============================================================================
-- phase_calls.sql — call 1:1 e di gruppo, esiti e scheda studente.
--
--  (A) calls / call_participants / call_reports: le call di coach, mental coach
--      e admin, chi partecipa e com'è andata (un esito per ogni studente).
--  (B) student_cards: data di sblocco nell'area privata, obiettivi, sessioni
--      previste. La data di sblocco si registra da sola da ora in poi.
--  (C) Funzioni usate dall'app. Le tabelle NON sono accessibili dai client:
--      si passa solo da qui, dove il ruolo è verificato. Creare, spostare e
--      annullare call: solo coach, mental coach e admin.
--  (D) Le call «mental» tengono allineate le sessioni 1 e 2 del percorso
--      (mental_coach_sessions).
--  (E) Notifiche: nuova/spostata/annullata, promemoria (1 giorno, 1 ora,
--      10 minuti), richiesta esito un'ora dopo la fine, avviso importante alle
--      21:00 se manca ancora. Stesso schema di phase_bacheca_push.sql: il
--      database chiama send-push con un codice monouso.
--
-- ORDINE: prima il deploy della funzione send-push (gestisce `call_push`), poi
-- questo file, poi il frontend.
-- Richiede: my_roles, is_staff, is_admin, is_active_student, pg_net, pg_cron.
-- Ri-eseguibile.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- (A) Tabelle
-- ---------------------------------------------------------------------------
create table if not exists public.calls (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('coaching','mental','closing','team')),
  title            text,
  agenda           text,
  starts_at        timestamptz not null,
  duration_minutes int  not null default 60 check (duration_minutes between 10 and 480),
  meeting_url      text check (meeting_url is null or meeting_url ~* '^https?://'),
  -- Chi conduce la call: è la persona a cui viene chiesto l'esito.
  host_id          uuid references public.profiles(id) on delete set null,
  created_by       uuid references public.profiles(id) on delete set null,
  status           text not null default 'scheduled'
                   check (status in ('scheduled','completed','missed','postponed','cancelled')),
  series_id        uuid,
  rescheduled_from uuid references public.calls(id) on delete set null,
  notified_at      timestamptz not null default now(),
  outcome_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists calls_starts_idx on public.calls (starts_at);
create index if not exists calls_host_idx   on public.calls (host_id, status);
create index if not exists calls_series_idx on public.calls (series_id) where series_id is not null;

create table if not exists public.call_participants (
  call_id uuid not null references public.calls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  side    text not null check (side in ('student','staff')),
  primary key (call_id, user_id)
);
create index if not exists call_participants_user_idx on public.call_participants (user_id);

-- Esito della call: una riga per studente; student_id nullo = riunione di staff.
create table if not exists public.call_reports (
  id            uuid primary key default gen_random_uuid(),
  call_id       uuid not null references public.calls(id) on delete cascade,
  student_id    uuid references public.profiles(id) on delete cascade,
  outcome       text not null check (outcome in ('completed','missed','postponed')),
  difficulty    int  check (difficulty between 0 and 10),
  areas         text[] not null default '{}',
  notes         text,
  next_steps    text,
  recording_url text check (recording_url is null or recording_url ~* '^https?://'),
  author_id     uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);
create unique index if not exists call_reports_one_idx on public.call_reports
  (call_id, (coalesce(student_id, '00000000-0000-0000-0000-000000000000'::uuid)));
create index if not exists call_reports_student_idx on public.call_reports (student_id);

-- ---------------------------------------------------------------------------
-- (B) Scheda studente
-- ---------------------------------------------------------------------------
create table if not exists public.student_cards (
  student_id         uuid primary key references public.profiles(id) on delete cascade,
  unlocked_at        timestamptz,
  -- true = data ricavata dall'iscrizione (il passaggio non veniva registrato)
  unlocked_estimated boolean not null default false,
  program_days       int  not null default 90 check (program_days between 7 and 730),
  planned_coaching   int  not null default 12 check (planned_coaching between 0 and 200),
  planned_mental     int  not null default 2  check (planned_mental between 0 and 50),
  starting_point     text,
  goals              text,
  next_milestone     text,
  updated_by         uuid references public.profiles(id) on delete set null,
  updated_at         timestamptz not null default now()
);

-- Coda/registro delle notifiche.
create table if not exists public.call_pushes (
  id              uuid primary key default gen_random_uuid(),
  nonce           uuid not null default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  call_id         uuid references public.calls(id) on delete cascade,
  title           text not null,
  body            text not null,
  url             text not null,
  dedupe_key      text not null unique,
  attempts        int  not null default 0,
  last_attempt_at timestamptz,
  sent_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists call_pushes_pending_idx on public.call_pushes (created_at) where sent_at is null;

-- Nessun accesso diretto dai client a queste tabelle.
alter table public.calls             enable row level security;
alter table public.call_participants enable row level security;
alter table public.call_reports      enable row level security;
alter table public.student_cards     enable row level security;
alter table public.call_pushes       enable row level security;
revoke all on public.calls, public.call_participants, public.call_reports,
              public.student_cards, public.call_pushes from public, anon, authenticated;

-- Collegamento sessione del percorso ↔ call.
alter table public.mental_coach_sessions
  add column if not exists call_id uuid references public.calls(id) on delete set null;

-- Data di sblocco: studente attivo con piano completo → si registra da sola.
create or replace function public.track_student_unlock()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.role = 'student' and new.status = 'active' and new.tier = 'full'
     and (tg_op = 'INSERT' or old.tier is distinct from new.tier
          or old.status is distinct from new.status or old.role is distinct from new.role) then
    insert into public.student_cards (student_id, unlocked_at) values (new.id, now())
    on conflict (student_id) do update
      set unlocked_at        = case when tg_op = 'UPDATE' and old.tier = 'free' and student_cards.unlocked_estimated
                                    then now() else coalesce(student_cards.unlocked_at, now()) end,
          unlocked_estimated = case when tg_op = 'UPDATE' and old.tier = 'free'
                                    then false else student_cards.unlocked_estimated end;
  end if;
  return null;
exception when others then
  -- Attivare uno studente non deve mai fallire per colpa della scheda.
  raise warning 'track_student_unlock (%): %', new.id, sqlerrm;
  return null;
end;
$$;
drop trigger if exists trg_track_student_unlock on public.profiles;
create trigger trg_track_student_unlock
  after insert or update of tier, status, role on public.profiles
  for each row execute function public.track_student_unlock();

-- Studenti già dentro: la data vera non è mai stata salvata, si parte dalla
-- data di iscrizione, marcata come stimata (si corregge dalla scheda).
insert into public.student_cards (student_id, unlocked_at, unlocked_estimated)
select p.id, p.created_at, true from public.profiles p
where p.role = 'student' and p.tier = 'full'
on conflict (student_id) do nothing;

-- ---------------------------------------------------------------------------
-- Aiuti interni (non chiamabili dai client)
-- ---------------------------------------------------------------------------
create or replace function public.call_user_is_staff(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user
      and (p.role in ('admin','coach','mental_coach')
           or coalesce(p.roles::text[], '{}') && array['admin','coach','mental_coach']::text[]));
$$;

-- Il chiamante segue questo studente (o è admin)?
create or replace function public.call_follows_student(p_student uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select public.is_admin() or (public.is_staff() and exists (
    select 1 from public.profiles p
    where p.id = p_student
      and auth.uid() in (p.assigned_coach_id, p.assigned_mental_coach_id)));
$$;

create or replace function public.call_when_label(p_at timestamptz)
returns text language sql stable set search_path = public, pg_temp
as $$
  select (array['lun','mar','mer','gio','ven','sab','dom'])[extract(isodow from t)::int]
      || ' ' || extract(day from t)::int
      || ' ' || (array['gen','feb','mar','apr','mag','giu','lug','ago','set','ott','nov','dic'])[extract(month from t)::int]
      || ' alle ' || to_char(t, 'HH24:MI')
  from (select p_at at time zone 'Europe/Rome' as t) x;
$$;

-- «Coaching con Mario Rossi»: descritta dal punto di vista di chi la riceve.
create or replace function public.call_label(p_call uuid, p_viewer uuid)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  c       public.calls;
  v_label text;
  v_names text[];
begin
  select * into c from public.calls where id = p_call;
  v_label := coalesce(nullif(btrim(c.title), ''), case c.kind
    when 'coaching' then 'Coaching' when 'mental' then 'Sessione mental coach'
    when 'closing' then 'Call di fine percorso' else 'Riunione' end);
  if p_viewer is distinct from c.host_id and not public.call_user_is_staff(p_viewer) then
    select array_agg(p.name) into v_names from public.profiles p where p.id = c.host_id;
  else
    select array_agg(x.name) into v_names from (
      select p.name from public.call_participants cp join public.profiles p on p.id = cp.user_id
      where cp.call_id = p_call and cp.user_id <> p_viewer
        and (cp.side = 'student' or not exists (
          select 1 from public.call_participants s where s.call_id = p_call and s.side = 'student'))
      order by p.name) x;
  end if;
  if coalesce(array_length(v_names, 1), 0) = 0 then return v_label; end if;
  return v_label || ' con ' || array_to_string(v_names[1:2], ', ')
      || case when array_length(v_names, 1) > 2 then ' +' || (array_length(v_names, 1) - 2) else '' end;
end;
$$;

-- Tutto quello che serve all'app per mostrare una call.
create or replace function public.call_json(c public.calls)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'title', c.title, 'agenda', c.agenda,
    'starts_at', c.starts_at, 'duration_minutes', c.duration_minutes,
    'meeting_url', c.meeting_url, 'host_id', c.host_id,
    'host_name', (select p.name from public.profiles p where p.id = c.host_id),
    'status', c.status, 'series_id', c.series_id,
    'can_edit', public.is_admin() or (public.is_staff() and auth.uid() in (c.host_id, c.created_by)),
    'can_report', public.is_admin() or (public.is_staff() and auth.uid() = c.host_id),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'side', cp.side,
               'avatar_url', p.avatar_url, 'avatar_preset', p.avatar_preset) order by cp.side desc, p.name)
      from public.call_participants cp join public.profiles p on p.id = cp.user_id
      where cp.call_id = c.id), '[]'::jsonb));
$$;

-- Allinea le sessioni 1 e 2 del percorso alle call mental individuali.
-- Le sessioni segnate a mano (senza call) non vengono toccate.
create or replace function public.call_sync_mental(p_student uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r   record;
  v_n int;
begin
  update public.mental_coach_sessions
     set status = 'pending', scheduled_at = null, completed_at = null, call_id = null
   where student_id = p_student and call_id is not null;

  for r in
    select c.id, c.host_id, c.starts_at, (rep.outcome = 'completed') as done
    from public.calls c
    join public.call_participants cp on cp.call_id = c.id and cp.user_id = p_student and cp.side = 'student'
    left join public.call_reports rep on rep.call_id = c.id and rep.student_id = p_student
    where c.kind = 'mental' and c.host_id is not null
      and (c.status = 'scheduled' or rep.outcome = 'completed')
      and (select count(*) from public.call_participants x where x.call_id = c.id and x.side = 'student') = 1
    order by (rep.outcome = 'completed') desc nulls last, c.starts_at
  loop
    select n into v_n from generate_series(1, 2) n
    where not exists (select 1 from public.mental_coach_sessions s
                      where s.student_id = p_student and s.session_number = n
                        and s.status in ('completed','scheduled'))
    order by n limit 1;
    exit when v_n is null;
    insert into public.mental_coach_sessions
      (student_id, mental_coach_id, session_number, status, scheduled_at, completed_at, call_id)
    values (p_student, r.host_id, v_n, case when r.done then 'completed' else 'scheduled' end,
            r.starts_at, case when r.done then r.starts_at end, r.id)
    on conflict (student_id, session_number) do update
      set mental_coach_id = excluded.mental_coach_id, status = excluded.status,
          scheduled_at = excluded.scheduled_at, completed_at = excluded.completed_at,
          call_id = excluded.call_id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- (E) Notifiche
-- ---------------------------------------------------------------------------
create or replace function public.call_push_request(p_id uuid, p_nonce uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  update public.call_pushes set attempts = attempts + 1, last_attempt_at = now() where id = p_id;
  perform net.http_post(
    url                  := 'https://taoogdrhpcufacveikqw.supabase.co/functions/v1/send-push',
    body                 := jsonb_build_object('call_push', jsonb_build_object('id', p_id, 'nonce', p_nonce)),
    params               := '{}'::jsonb,
    headers              := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 30000
  );
end;
$$;

create or replace function public.call_push(p_user uuid, p_call uuid, p_title text, p_body text, p_url text, p_key text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid; v_nonce uuid;
begin
  if p_user is null then return; end if;
  insert into public.call_pushes (user_id, call_id, title, body, url, dedupe_key)
  values (p_user, p_call, p_title, p_body, p_url, p_key)
  on conflict (dedupe_key) do nothing
  returning id, nonce into v_id, v_nonce;
  if v_id is null then return; end if;
  begin
    perform public.call_push_request(v_id, v_nonce);
  exception when others then
    raise warning 'call push non accodata (%): %', v_id, sqlerrm;  -- riprova calls_tick
  end;
end;
$$;

-- Avvisa chi partecipa (e chi conduce), tranne chi ha fatto la modifica.
create or replace function public.call_notify(p_call uuid, p_what text, p_users uuid[] default null, p_extra text default '')
returns void language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  c public.calls;
  u uuid;
begin
  select * into c from public.calls where id = p_call;
  if c.starts_at < now() then return; end if;  -- call già passata: niente avvisi
  for u in
    select x.id from (
      select cp.user_id as id from public.call_participants cp where cp.call_id = p_call and p_users is null
      union select c.host_id where p_users is null
      union select unnest(p_users)
    ) x where x.id is not null and x.id is distinct from auth.uid()
  loop
    perform public.call_push(
      u, p_call,
      case p_what when 'new' then '📅 Nuova call in calendario'
                  when 'moved' then '🔁 Call spostata' else '❌ Call annullata' end,
      public.call_label(p_call, u) || case p_what
        when 'moved' then ' · ora è ' || public.call_when_label(c.starts_at)
        when 'cancelled' then ' · era ' || public.call_when_label(c.starts_at)
        else ' · ' || public.call_when_label(c.starts_at) || p_extra end,
      case when public.call_user_is_staff(u) then '/staff/calendario?call=' else '/student/calendario?call=' end || p_call,
      p_what || ':' || p_call || ':' || u || ':' || extract(epoch from clock_timestamp())::text);
  end loop;
end;
$$;

-- Consegna a send-push (solo service_role): testo e dispositivi, una volta sola.
create or replace function public.claim_call_push(p_id uuid, p_nonce uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v public.call_pushes;
begin
  update public.call_pushes set sent_at = now()
   where id = p_id and nonce = p_nonce and sent_at is null
  returning * into v;
  if v.id is null then return jsonb_build_object('ok', false, 'reason', 'invalid_or_sent'); end if;
  return jsonb_build_object('ok', true, 'title', v.title, 'body', v.body, 'url', v.url,
    'subs', coalesce((
      select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'keys', s.keys,
               'platform', s.platform, 'native_token', s.native_token))
      from public.push_subscriptions s join public.profiles p on p.id = s.user_id
      where s.user_id = v.user_id
        and (public.call_user_is_staff(v.user_id) or p.status = 'active')), '[]'::jsonb));
end;
$$;

-- Ogni minuto: promemoria, richiesta esito, avviso serale, nuovi tentativi.
create or replace function public.calls_tick()
returns void language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  r       record;
  v_rome  timestamp := now() at time zone 'Europe/Rome';
begin
  -- Promemoria a tutti i partecipanti. La chiave contiene l'orario della call:
  -- se viene spostata i promemoria ripartono.
  for r in
    select c.id, c.starts_at, u.id as user_id, k.kind
    from public.calls c
    cross join lateral (
      select case
        when c.starts_at <= now() + interval '10 minutes' then '10m'
        when c.starts_at <= now() + interval '1 hour' and c.starts_at > now() + interval '20 minutes'
             and c.notified_at < now() - interval '30 minutes' then '1h'
        when c.starts_at <= now() + interval '24 hours' and c.starts_at > now() + interval '20 hours'
             and c.notified_at < now() - interval '2 hours' then '1d'
      end as kind) k
    cross join lateral (
      select cp.user_id as id from public.call_participants cp where cp.call_id = c.id
      union select c.host_id) u
    where c.status = 'scheduled' and c.starts_at > now() and c.starts_at <= now() + interval '24 hours'
      and k.kind is not null and u.id is not null
      and not exists (select 1 from public.call_pushes q where q.dedupe_key =
        'rem' || k.kind || ':' || c.id || ':' || extract(epoch from c.starts_at)::bigint || ':' || u.id)
  loop
    perform public.call_push(r.user_id, r.id,
      case r.kind when '10m' then '🔔 La call sta per iniziare'
                  when '1h'  then '⏰ Call alle ' || to_char(r.starts_at at time zone 'Europe/Rome', 'HH24:MI')
                  else '📅 Promemoria call' end,
      public.call_label(r.id, r.user_id) || ' · ' || case r.kind
        when '1d' then public.call_when_label(r.starts_at) else 'tocca per i dettagli e il link' end,
      case when public.call_user_is_staff(r.user_id) then '/staff/calendario?call=' else '/student/calendario?call=' end || r.id,
      'rem' || r.kind || ':' || r.id || ':' || extract(epoch from r.starts_at)::bigint || ':' || r.user_id);
  end loop;

  -- Un'ora dopo la fine: com'è andata? (solo call finite nelle ultime 24 ore)
  for r in
    select c.id, c.host_id, c.starts_at,
      (select count(*) from public.calls o where o.host_id = c.host_id and o.status = 'scheduled'
         and o.starts_at + make_interval(mins => o.duration_minutes) <= now()) as pending
    from public.calls c
    where c.status = 'scheduled' and c.host_id is not null
      and c.starts_at + make_interval(mins => c.duration_minutes) <= now() - interval '1 hour'
      and c.starts_at + make_interval(mins => c.duration_minutes) >  now() - interval '25 hours'
      and not exists (select 1 from public.call_pushes q
        where q.dedupe_key = 'out:' || c.id || ':' || extract(epoch from c.starts_at)::bigint)
  loop
    perform public.call_push(r.host_id, r.id, '📝 Com''è andata la call?',
      public.call_label(r.id, r.host_id) || case when r.pending > 1
        then ' · hai ' || r.pending || ' esiti da compilare' else ' · segna l''esito' end,
      '/staff/calendario?esiti=1', 'out:' || r.id || ':' || extract(epoch from r.starts_at)::bigint);
  end loop;

  -- Dalle 21:00 (ora italiana), una volta al giorno: esiti ancora mancanti.
  if v_rome::time >= time '21:00' and v_rome::time < time '22:00' then
    for r in
      select c.host_id, count(*) as n from public.calls c
      where c.status = 'scheduled' and c.host_id is not null
        and c.starts_at + make_interval(mins => c.duration_minutes) <= now()
      group by c.host_id
    loop
      perform public.call_push(r.host_id, null, '⚠️ Importante: esiti da compilare',
        case when r.n = 1 then 'Una call è ancora senza esito. Compilalo prima di chiudere la giornata.'
             else r.n || ' call sono ancora senza esito. Compilale prima di chiudere la giornata.' end,
        '/staff/calendario?esiti=1', 'eod:' || r.host_id || ':' || v_rome::date);
    end loop;
  end if;

  -- Chiamate non andate a buon fine: nuovi tentativi (max 5 in 30 minuti).
  for r in
    select q.id, q.nonce from public.call_pushes q
    where q.sent_at is null and q.attempts < 5
      and q.created_at > now() - interval '30 minutes'
      and coalesce(q.last_attempt_at, q.created_at) < now() - interval '1 minute'
  loop
    begin
      perform public.call_push_request(r.id, r.nonce);
    exception when others then
      raise warning 'call push: nuovo tentativo non accodato (%): %', r.id, sqlerrm;
    end;
  end loop;

  delete from public.call_pushes where created_at < now() - interval '60 days';
end;
$$;

-- ---------------------------------------------------------------------------
-- (C) Funzioni per l'app
-- ---------------------------------------------------------------------------

-- Con chi posso fissare una call: admin → tutti; coach e mental coach → i
-- propri studenti e lo staff. Solo studenti attivi con piano completo (gli
-- altri non vedono il calendario).
create or replace function public.call_directory()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select case when not public.is_staff() then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'name', x.name, 'side', x.side, 'role', x.role,
    'avatar_url', x.avatar_url, 'avatar_preset', x.avatar_preset) order by x.side desc, x.name), '[]'::jsonb) end
  from (
    select p.id, p.name, p.avatar_url, p.avatar_preset,
      case when public.call_user_is_staff(p.id) then 'staff' else 'student' end as side,
      case when p.role = 'admin' or 'admin' = any(coalesce(p.roles::text[], '{}')) then 'admin'
           when p.role = 'mental_coach' or 'mental_coach' = any(coalesce(p.roles::text[], '{}')) then 'mental_coach'
           when p.role = 'coach' or 'coach' = any(coalesce(p.roles::text[], '{}')) then 'coach'
           else 'student' end as role
    from public.profiles p
    where public.call_user_is_staff(p.id)
       or (p.role = 'student' and p.status = 'active' and p.tier = 'full'
           and (public.is_admin() or auth.uid() in (p.assigned_coach_id, p.assigned_mental_coach_id)))
  ) x;
$$;

-- Le call in un periodo. p_mine = solo quelle a cui partecipo; altrimenti anche
-- quelle dei miei studenti (coordinamento coach/mental) e, per l'admin, tutte.
create or replace function public.list_calls(p_from timestamptz, p_to timestamptz, p_mine boolean default true)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(public.call_json(c) order by c.starts_at), '[]'::jsonb)
  from public.calls c
  where c.starts_at >= p_from and c.starts_at < p_to
    and c.status <> 'cancelled'
    and (public.is_staff() or (public.is_active_student() and c.status in ('scheduled','completed')))
    and (c.host_id = auth.uid()
         or exists (select 1 from public.call_participants cp where cp.call_id = c.id and cp.user_id = auth.uid())
         or (not p_mine and public.is_staff() and (
               public.is_admin() or c.created_by = auth.uid()
               or exists (select 1 from public.call_participants cp
                          where cp.call_id = c.id and cp.side = 'student'
                            and public.call_follows_student(cp.user_id)))));
$$;

-- Call finite di cui devo ancora segnare l'esito (due = è passata un'ora).
create or replace function public.pending_call_outcomes()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(public.call_json(c) || jsonb_build_object(
      'due', c.starts_at + make_interval(mins => c.duration_minutes) <= now() - interval '1 hour')
    order by c.starts_at), '[]'::jsonb)
  from public.calls c
  where public.is_staff() and c.status = 'scheduled'
    and c.starts_at + make_interval(mins => c.duration_minutes) <= now()
    and (c.host_id = auth.uid() or (c.host_id is null and public.is_admin()));
$$;

-- Sovrapposizioni con altre call delle persone scelte (avviso, non blocco).
create or replace function public.call_conflicts(p_people uuid[], p_starts_at timestamptz, p_duration int,
                                                 p_exclude uuid default null, p_weeks int default 1)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select case when not public.is_staff() then '[]'::jsonb else coalesce(jsonb_agg(distinct jsonb_build_object(
    'name', p.name, 'starts_at', c.starts_at)), '[]'::jsonb) end
  from generate_series(0, least(greatest(coalesce(p_weeks, 1), 1), 26) - 1) w
  cross join lateral (select ((p_starts_at at time zone 'Europe/Rome') + make_interval(days => 7 * w)) at time zone 'Europe/Rome' as s) o
  join public.calls c on c.status = 'scheduled' and c.id is distinct from p_exclude
    and c.starts_at < o.s + make_interval(mins => p_duration)
    and c.starts_at + make_interval(mins => c.duration_minutes) > o.s
  join public.profiles p on p.id = any(p_people)
    and (p.id = c.host_id or exists (select 1 from public.call_participants cp where cp.call_id = c.id and cp.user_id = p.id));
$$;

-- Crea (p_id nullo) o modifica una call. p_weeks > 1 = ripeti ogni settimana.
create or replace function public.save_call(
  p_id uuid, p_kind text, p_title text, p_agenda text, p_starts_at timestamptz, p_duration int,
  p_meeting_url text, p_host uuid, p_people uuid[], p_weeks int default 1)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_me      uuid := auth.uid();
  v_admin   boolean := public.is_admin();
  v_old     public.calls;
  v_host    uuid;
  v_people  uuid[];
  v_before  uuid[] := '{}';
  v_url     text := nullif(btrim(coalesce(p_meeting_url, '')), '');
  v_first   uuid;
  v_id      uuid;
  v_series  uuid;
  v_weeks   int := least(greatest(coalesce(p_weeks, 1), 1), 26);
  v_student uuid;
  i         int;
begin
  if v_me is null or not public.is_staff() then
    raise exception 'Solo coach, mental coach e admin possono organizzare le call';
  end if;
  if p_starts_at is null then raise exception 'Scegli giorno e ora'; end if;
  if v_url is not null and v_url !~* '^https?://' then v_url := 'https://' || v_url; end if;

  if p_id is not null then
    select * into v_old from public.calls where id = p_id for update;
    if not found then raise exception 'Call non trovata'; end if;
    if not (v_admin or v_me in (v_old.host_id, v_old.created_by)) then
      raise exception 'Puoi modificare solo le call che organizzi tu';
    end if;
    if v_old.status <> 'scheduled' then raise exception 'Questa call è già chiusa'; end if;
    select coalesce(array_agg(user_id), '{}') into v_before from public.call_participants where call_id = p_id;
    v_weeks := 1;
  end if;

  v_host := case when v_admin then coalesce(p_host, v_old.host_id, v_me) else coalesce(v_old.host_id, v_me) end;
  if not public.call_user_is_staff(v_host) then raise exception 'La call deve essere condotta da un membro dello staff'; end if;

  if not v_admin and p_kind is distinct from v_old.kind and not (
       p_kind = 'team'
       or (p_kind = 'coaching' and 'coach' = any(public.my_roles()))
       or (p_kind = 'mental' and 'mental_coach' = any(public.my_roles()))) then
    raise exception 'Non puoi organizzare questo tipo di call';
  end if;

  -- Chi conduce è sempre dentro; niente doppioni.
  select array_agg(distinct x) into v_people from unnest(coalesce(p_people, '{}') || v_host) x where x is not null;
  if array_length(v_people, 1) < 2 then raise exception 'Scegli almeno una persona'; end if;
  if array_length(v_people, 1) > 30 then raise exception 'Massimo 30 persone per call'; end if;
  if exists (
    select 1 from unnest(v_people) x
    where x <> v_host and not (x = any(v_before)) and not exists (
      select 1 from jsonb_array_elements(public.call_directory()) d where (d->>'id')::uuid = x)) then
    raise exception 'Una delle persone scelte non è disponibile per le tue call';
  end if;
  if p_kind <> 'team' and not exists (select 1 from unnest(v_people) x where not public.call_user_is_staff(x)) then
    raise exception 'Scegli lo studente';
  end if;

  if p_id is null then
    v_series := case when v_weeks > 1 then gen_random_uuid() end;
    for i in 0 .. v_weeks - 1 loop
      -- +7 giorni in ora italiana: l'orario resta uguale anche col cambio ora.
      insert into public.calls (kind, title, agenda, starts_at, duration_minutes, meeting_url, host_id, created_by, series_id)
      values (p_kind, nullif(btrim(coalesce(p_title, '')), ''), nullif(btrim(coalesce(p_agenda, '')), ''),
              ((p_starts_at at time zone 'Europe/Rome') + make_interval(days => 7 * i)) at time zone 'Europe/Rome',
              coalesce(p_duration, 60), v_url, v_host, v_me, v_series)
      returning id into v_id;
      insert into public.call_participants (call_id, user_id, side)
      select v_id, x, case when public.call_user_is_staff(x) then 'staff' else 'student' end from unnest(v_people) x;
      v_first := coalesce(v_first, v_id);
    end loop;
    perform public.call_notify(v_first, 'new', null,
      case when v_weeks > 1 then ' · poi ogni settimana, ' || v_weeks || ' call in tutto' else '' end);
  else
    v_first := p_id;
    -- Chi viene tolto va avvisato con i dati di prima.
    perform public.call_notify(p_id, 'cancelled', array(select x from unnest(v_before) x where not (x = any(v_people))));
    update public.calls set
      kind = p_kind, title = nullif(btrim(coalesce(p_title, '')), ''), agenda = nullif(btrim(coalesce(p_agenda, '')), ''),
      starts_at = p_starts_at, duration_minutes = coalesce(p_duration, duration_minutes), meeting_url = v_url, host_id = v_host,
      notified_at = case when p_starts_at <> v_old.starts_at then now() else notified_at end, updated_at = now()
    where id = p_id;
    delete from public.call_participants where call_id = p_id and not (user_id = any(v_people));
    insert into public.call_participants (call_id, user_id, side)
    select p_id, x, case when public.call_user_is_staff(x) then 'staff' else 'student' end from unnest(v_people) x
    on conflict do nothing;
    perform public.call_notify(p_id, 'new', array(select x from unnest(v_people) x where not (x = any(v_before))));
    if p_starts_at <> v_old.starts_at then
      perform public.call_notify(p_id, 'moved', array(select x from unnest(v_people) x where x = any(v_before)));
    end if;
  end if;

  if p_kind = 'mental' or v_old.kind = 'mental' then
    for v_student in select distinct x from unnest(v_people || v_before) x where not public.call_user_is_staff(x) loop
      perform public.call_sync_mental(v_student);
    end loop;
  end if;
  return v_first;
end;
$$;

-- Annulla una call (p_series = anche le prossime della stessa serie).
create or replace function public.cancel_call(p_id uuid, p_series boolean default false)
returns int language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  c         public.calls;
  r         record;
  v_n       int := 0;
  v_student uuid;
begin
  select * into c from public.calls where id = p_id for update;
  if not found then raise exception 'Call non trovata'; end if;
  if not (public.is_admin() or (public.is_staff() and auth.uid() in (c.host_id, c.created_by))) then
    raise exception 'Puoi annullare solo le call che organizzi tu';
  end if;
  if c.status <> 'scheduled' then raise exception 'Questa call è già chiusa'; end if;
  for r in
    select x.id from public.calls x
    where x.status = 'scheduled'
      and (x.id = p_id or (p_series and c.series_id is not null and x.series_id = c.series_id and x.starts_at >= c.starts_at))
    order by x.starts_at
  loop
    if v_n = 0 then perform public.call_notify(r.id, 'cancelled'); end if;
    update public.calls set status = 'cancelled', updated_at = now() where id = r.id;
    v_n := v_n + 1;
  end loop;
  if c.kind = 'mental' then
    for v_student in select user_id from public.call_participants where call_id = p_id and side = 'student' loop
      perform public.call_sync_mental(v_student);
    end loop;
  end if;
  return v_n;
end;
$$;

-- Segna (o corregge) l'esito. p_reports: [{student_id, outcome, difficulty,
-- areas, notes, next_steps, recording_url}]. p_next_starts_at: fissa subito la
-- call successiva (o la nuova data, se rimandata) con le stesse persone.
create or replace function public.submit_call_outcome(p_id uuid, p_outcome text, p_reports jsonb,
                                                      p_next_starts_at timestamptz default null)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  c      public.calls;
  r      record;
  v_rep  jsonb;
  v_out  text;
  v_url  text;
  v_next uuid;
begin
  select * into c from public.calls where id = p_id for update;
  if not found then raise exception 'Call non trovata'; end if;
  if not (public.is_admin() or (public.is_staff() and auth.uid() = c.host_id)) then
    raise exception 'L''esito lo compila chi ha condotto la call';
  end if;
  if p_outcome is null or p_outcome not in ('completed','missed','postponed') then raise exception 'Scegli l''esito'; end if;
  if c.status = 'cancelled' then raise exception 'Questa call è stata annullata'; end if;
  if p_outcome <> 'postponed' and c.starts_at > now() then raise exception 'La call non è ancora iniziata'; end if;

  delete from public.call_reports where call_id = p_id;
  for r in
    select cp.user_id as student from public.call_participants cp where cp.call_id = p_id and cp.side = 'student'
    union all
    select null::uuid where not exists (select 1 from public.call_participants cp where cp.call_id = p_id and cp.side = 'student')
  loop
    select e into v_rep from jsonb_array_elements(coalesce(p_reports, '[]'::jsonb)) e
     where nullif(e->>'student_id', '')::uuid is not distinct from r.student limit 1;
    v_rep := coalesce(v_rep, '{}'::jsonb);
    v_url := nullif(btrim(coalesce(v_rep->>'recording_url', '')), '');
    if v_url is not null and v_url !~* '^https?://' then v_url := 'https://' || v_url; end if;
    -- In un gruppo uno studente può essere assente anche se la call si è svolta.
    v_out := case when p_outcome = 'completed' and v_rep->>'outcome' = 'missed' then 'missed' else p_outcome end;
    insert into public.call_reports (call_id, student_id, outcome, difficulty, areas, notes, next_steps, recording_url, author_id)
    values (p_id, r.student, v_out,
      case when v_out = 'completed' and r.student is not null then (v_rep->>'difficulty')::int end,
      case when v_out = 'completed' and jsonb_typeof(v_rep->'areas') = 'array'
           then array(select left(a, 60) from jsonb_array_elements_text(v_rep->'areas') a limit 12) else '{}' end,
      left(nullif(btrim(coalesce(v_rep->>'notes', '')), ''), 5000),
      case when v_out = 'completed' then left(nullif(btrim(coalesce(v_rep->>'next_steps', '')), ''), 2000) end,
      case when v_out = 'completed' then v_url end, auth.uid());
  end loop;

  update public.calls set status = p_outcome, outcome_at = now(), updated_at = now() where id = p_id;

  if p_next_starts_at is not null then
    insert into public.calls (kind, title, agenda, starts_at, duration_minutes, meeting_url, host_id, created_by, rescheduled_from)
    values (c.kind, c.title, case when p_outcome = 'postponed' then c.agenda end, p_next_starts_at, c.duration_minutes,
            c.meeting_url, c.host_id, auth.uid(), case when p_outcome = 'postponed' then c.id end)
    returning id into v_next;
    insert into public.call_participants (call_id, user_id, side)
    select v_next, user_id, side from public.call_participants where call_id = p_id;
    perform public.call_notify(v_next, case when p_outcome = 'postponed' then 'moved' else 'new' end);
  end if;

  if c.kind = 'mental' then
    for r in select user_id from public.call_participants where call_id = p_id and side = 'student' loop
      perform public.call_sync_mental(r.user_id);
    end loop;
  end if;
  return v_next;
end;
$$;

-- Schede studenti: numeri di sintesi. p_student nullo = tutti quelli che seguo.
create or replace function public.staff_students(p_student uuid default null)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  with mine as (
    select p.* from public.profiles p
    where public.is_staff() and p.role = 'student' and p.tier = 'full'
      and (p_student is null or p.id = p_student)
      and (public.is_admin() or auth.uid() in (p.assigned_coach_id, p.assigned_mental_coach_id))
  ),
  hist as (
    select r.student_id, c.kind, c.starts_at, r.outcome, r.difficulty, r.areas
    from public.call_reports r join public.calls c on c.id = r.call_id
    where r.student_id in (select id from mine)
  ),
  upcoming as (
    select cp.user_id as student_id, c.kind, min(c.starts_at) as at
    from public.calls c join public.call_participants cp on cp.call_id = c.id
    where c.status = 'scheduled' and c.starts_at > now() and cp.user_id in (select id from mine)
    group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'name', m.name, 'avatar_url', m.avatar_url, 'avatar_preset', m.avatar_preset,
    'status', m.status, 'phase', m.phase,
    'coach_name', (select name from public.profiles where id = m.assigned_coach_id),
    'mental_name', (select name from public.profiles where id = m.assigned_mental_coach_id),
    'coach_id', m.assigned_coach_id, 'mental_id', m.assigned_mental_coach_id,
    'unlocked_at', k.unlocked_at, 'unlocked_estimated', coalesce(k.unlocked_estimated, false),
    'program_days', coalesce(k.program_days, 90),
    'planned_coaching', coalesce(k.planned_coaching, 12), 'planned_mental', coalesce(k.planned_mental, 2),
    'starting_point', k.starting_point, 'goals', k.goals, 'next_milestone', k.next_milestone,
    'calls_done',    (select count(*) from hist h where h.student_id = m.id and h.outcome = 'completed'),
    'coaching_done', (select count(*) from hist h where h.student_id = m.id and h.outcome = 'completed' and h.kind = 'coaching'),
    'mental_done',   (select count(*) from hist h where h.student_id = m.id and h.outcome = 'completed' and h.kind = 'mental'),
    'closing_done',  exists (select 1 from hist h where h.student_id = m.id and h.outcome = 'completed' and h.kind = 'closing'),
    'missed',        (select count(*) from hist h where h.student_id = m.id and h.outcome = 'missed'),
    'postponed',     (select count(*) from hist h where h.student_id = m.id and h.outcome = 'postponed'),
    'last_call_at',     (select max(h.starts_at) from hist h where h.student_id = m.id and h.outcome = 'completed'),
    'last_coaching_at', (select max(h.starts_at) from hist h where h.student_id = m.id and h.outcome = 'completed' and h.kind = 'coaching'),
    'last_mental_at',   (select max(h.starts_at) from hist h where h.student_id = m.id and h.outcome = 'completed' and h.kind = 'mental'),
    'next_call_at',     (select min(u.at) from upcoming u where u.student_id = m.id),
    'next_coaching_at', (select u.at from upcoming u where u.student_id = m.id and u.kind = 'coaching'),
    'next_mental_at',   (select u.at from upcoming u where u.student_id = m.id and u.kind = 'mental'),
    'next_closing_at',  (select u.at from upcoming u where u.student_id = m.id and u.kind = 'closing'),
    'last_difficulty',  (select h.difficulty from hist h where h.student_id = m.id and h.difficulty is not null order by h.starts_at desc limit 1),
    'last_areas',       (select to_jsonb(h.areas) from hist h where h.student_id = m.id and h.difficulty is not null order by h.starts_at desc limit 1)
  ) order by m.name), '[]'::jsonb)
  from mine m left join public.student_cards k on k.student_id = m.id;
$$;

-- Storico delle call di uno studente, con tutto quello che è stato riportato.
create or replace function public.student_call_history(p_student uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select case when not public.call_follows_student(p_student) then '[]'::jsonb else coalesce(jsonb_agg(
    public.call_json(c) || jsonb_build_object(
      'outcome', r.outcome, 'difficulty', r.difficulty, 'areas', coalesce(to_jsonb(r.areas), '[]'::jsonb),
      'notes', r.notes, 'next_steps', r.next_steps, 'recording_url', r.recording_url,
      'author_name', (select name from public.profiles where id = r.author_id))
    order by c.starts_at desc), '[]'::jsonb) end
  from public.calls c
  join public.call_participants cp on cp.call_id = c.id and cp.user_id = p_student and cp.side = 'student'
  left join public.call_reports r on r.call_id = c.id and r.student_id = p_student
  where c.status <> 'cancelled';
$$;

-- Aggiorna obiettivi, partenza, sessioni previste, data di sblocco.
create or replace function public.update_student_card(p_student uuid, p_patch jsonb)
returns void language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  if not public.call_follows_student(p_student) then raise exception 'Non segui questo studente'; end if;
  insert into public.student_cards (student_id) values (p_student) on conflict do nothing;
  update public.student_cards set
    starting_point     = case when p_patch ? 'starting_point' then left(nullif(btrim(p_patch->>'starting_point'), ''), 3000) else starting_point end,
    goals              = case when p_patch ? 'goals' then left(nullif(btrim(p_patch->>'goals'), ''), 3000) else goals end,
    next_milestone     = case when p_patch ? 'next_milestone' then left(nullif(btrim(p_patch->>'next_milestone'), ''), 1000) else next_milestone end,
    program_days       = coalesce((p_patch->>'program_days')::int, program_days),
    planned_coaching   = coalesce((p_patch->>'planned_coaching')::int, planned_coaching),
    planned_mental     = coalesce((p_patch->>'planned_mental')::int, planned_mental),
    unlocked_at        = coalesce((p_patch->>'unlocked_at')::timestamptz, unlocked_at),
    unlocked_estimated = case when p_patch->>'unlocked_at' is not null then false else unlocked_estimated end,
    updated_by = auth.uid(), updated_at = now()
  where student_id = p_student;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permessi: solo le funzioni per l'app, solo a chi ha fatto il login.
-- ---------------------------------------------------------------------------
revoke all on function
  public.track_student_unlock(), public.call_user_is_staff(uuid), public.call_follows_student(uuid),
  public.call_when_label(timestamptz), public.call_label(uuid, uuid), public.call_json(public.calls),
  public.call_sync_mental(uuid), public.call_push_request(uuid, uuid),
  public.call_push(uuid, uuid, text, text, text, text), public.call_notify(uuid, text, uuid[], text),
  public.claim_call_push(uuid, uuid), public.calls_tick(),
  public.call_directory(), public.list_calls(timestamptz, timestamptz, boolean), public.pending_call_outcomes(),
  public.call_conflicts(uuid[], timestamptz, int, uuid, int),
  public.save_call(uuid, text, text, text, timestamptz, int, text, uuid, uuid[], int),
  public.cancel_call(uuid, boolean), public.submit_call_outcome(uuid, text, jsonb, timestamptz),
  public.staff_students(uuid), public.student_call_history(uuid), public.update_student_card(uuid, jsonb)
from public, anon, authenticated;

grant execute on function
  public.call_directory(), public.list_calls(timestamptz, timestamptz, boolean), public.pending_call_outcomes(),
  public.call_conflicts(uuid[], timestamptz, int, uuid, int),
  public.save_call(uuid, text, text, text, timestamptz, int, text, uuid, uuid[], int),
  public.cancel_call(uuid, boolean), public.submit_call_outcome(uuid, text, jsonb, timestamptz),
  public.staff_students(uuid), public.student_call_history(uuid), public.update_student_card(uuid, jsonb)
to authenticated;
grant execute on function public.claim_call_push(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- (D) Sessioni mental già presenti → diventano call (senza notifiche).
-- ---------------------------------------------------------------------------
do $$
declare
  s record;
  v_id uuid;
begin
  for s in
    select * from public.mental_coach_sessions
    where call_id is null
      and ((status = 'scheduled' and scheduled_at is not null)
           or (status = 'completed' and coalesce(scheduled_at, completed_at) is not null))
  loop
    insert into public.calls (kind, starts_at, duration_minutes, host_id, created_by, status, outcome_at)
    values ('mental', case when s.status = 'completed' then least(s.scheduled_at, s.completed_at) else s.scheduled_at end,
            60, s.mental_coach_id, s.mental_coach_id, s.status, case when s.status = 'completed' then s.completed_at end)
    returning id into v_id;
    insert into public.call_participants (call_id, user_id, side)
    values (v_id, s.mental_coach_id, 'staff'), (v_id, s.student_id, 'student') on conflict do nothing;
    if s.status = 'completed' then
      insert into public.call_reports (call_id, student_id, outcome, author_id) values (v_id, s.student_id, 'completed', s.mental_coach_id);
    end if;
    update public.mental_coach_sessions set call_id = v_id where id = s.id;
  end loop;
end $$;

commit;

select cron.schedule('calls-tick', '* * * * *', $cron$ select public.calls_tick() $cron$);
