-- ============================================================================
-- phase_bacheca_push.sql — notifica push a ogni nuovo post in bacheca
-- (#avvisi, #aggiornamenti-corso, #annunci-pubblico, ...).
--
-- PRIMA: un post pubblicato nella bacheca non mandava nessuna notifica (solo
-- il pulsante admin «Nuovo annuncio» con la push attiva ne mandava una).
--
-- ORA, lato server (vale subito per tutte le app già installate):
--  (A) ogni post scritto da una persona nell'app → il database chiama
--      send-push (pg_net) con l'id del post e un codice monouso (nonce);
--  (B) send-push chiede a claim_bacheca_push destinatari e testo: riceve la
--      notifica chi può leggere quella bacheca (stessa regola della chat:
--      user_can_read_channel, phase_chat_privacy.sql), tranne l'autore e chi
--      ha silenziato il canale. Una sola notifica per post;
--  (C) se la chiamata non va a buon fine, un cron la ripete ogni minuto
--      (max 5 tentativi, entro 30 minuti);
--  (D) «Nuovo annuncio» / condivisione live con bacheca + push: chi riceve
--      già la notifica del post non riceve anche la seconda.
--
-- I post automatici (service role, es. live-reminders → «Link Zoom») NON
-- passano da qui: quella funzione manda già la sua notifica.
--
-- Richiede: phase_chat_privacy.sql (user_can_read_channel), pg_net, pg_cron.
-- Ri-eseguibile.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- (A) Coda/registro delle notifiche dei post (nessun accesso dai client)
-- ---------------------------------------------------------------------------
create table if not exists public.bacheca_push_log (
  post_id    uuid primary key references public.bacheca_posts(id) on delete cascade,
  nonce      uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  attempts   int not null default 0,
  sent_at    timestamptz
);
create index if not exists bacheca_push_log_pending_idx
  on public.bacheca_push_log (created_at) where sent_at is null;
alter table public.bacheca_push_log enable row level security;
revoke all on public.bacheca_push_log from public, anon, authenticated;

-- Chiamata a send-push per un post (asincrona: pg_net la esegue dopo il commit).
create or replace function public.bacheca_push_request(p_post_id uuid, p_nonce uuid)
returns void
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  update public.bacheca_push_log set attempts = attempts + 1 where post_id = p_post_id;
  perform net.http_post(
    url                  := 'https://taoogdrhpcufacveikqw.supabase.co/functions/v1/send-push',
    body                 := jsonb_build_object('bacheca_post', jsonb_build_object('id', p_post_id, 'nonce', p_nonce)),
    params               := '{}'::jsonb,
    headers              := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 30000
  );
end;
$$;
revoke all on function public.bacheca_push_request(uuid, uuid) from public, anon, authenticated;

create or replace function public.bacheca_post_enqueue_push()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_nonce uuid;
begin
  -- Solo i post scritti da una persona nell'app (JWT utente).
  if auth.uid() is null then
    return null;
  end if;

  insert into public.bacheca_push_log (post_id) values (new.id)
  on conflict (post_id) do nothing
  returning nonce into v_nonce;
  if v_nonce is null then
    return null;
  end if;

  -- La pubblicazione del post non deve MAI fallire per colpa della notifica:
  -- se la chiamata non parte, ci pensa il cron di (C).
  begin
    perform public.bacheca_push_request(new.id, v_nonce);
  exception when others then
    raise warning 'bacheca push non accodata (post %): %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.bacheca_post_enqueue_push() from public, anon, authenticated;

drop trigger if exists trg_bacheca_post_push on public.bacheca_posts;
create trigger trg_bacheca_post_push
  after insert on public.bacheca_posts
  for each row execute function public.bacheca_post_enqueue_push();

-- ---------------------------------------------------------------------------
-- (B) Claim: chi riceve la notifica del post e con che testo. Solo service_role.
-- ---------------------------------------------------------------------------
create or replace function public.claim_bacheca_push(p_post_id uuid, p_nonce uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_post    public.bacheca_posts;
  v_channel text;
  v_title   text;
  v_body    text;
  v_subs    jsonb;
begin
  -- Il nonce lo conosce solo il database: nessuno può far partire notifiche
  -- per post altrui o rimandarne una già inviata.
  update public.bacheca_push_log
     set sent_at = now()
   where post_id = p_post_id and nonce = p_nonce and sent_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_or_sent');
  end if;

  select * into v_post from public.bacheca_posts b where b.id = p_post_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  select nullif(btrim(c.name), '') into v_channel from public.channels c where c.id = v_post.channel_id;

  v_title := '📢 ' || coalesce(
    nullif(btrim(v_post.title), ''),
    'Nuovo post in #' || coalesce(v_channel, v_post.channel_id));
  v_body := btrim(regexp_replace(coalesce(v_post.content, ''), '\s+', ' ', 'g'));
  if char_length(v_body) > 140 then
    v_body := left(v_body, 140) || '…';
  elsif v_body = '' then
    v_body := 'Tocca per leggerlo';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'endpoint', s.endpoint, 'keys', s.keys,
           'platform', s.platform, 'native_token', s.native_token)), '[]'::jsonb)
    into v_subs
  from public.push_subscriptions s
  where s.user_id <> v_post.author_id
    and public.user_can_read_channel(s.user_id, v_post.channel_id)
    and not exists (
      select 1 from public.channel_mutes cm
      where cm.user_id = s.user_id and cm.channel_id = v_post.channel_id
    );

  return jsonb_build_object(
    'ok', true, 'post_id', v_post.id, 'channel_id', v_post.channel_id,
    'title', v_title, 'body', v_body, 'subs', v_subs);
end;
$$;
revoke all on function public.claim_bacheca_push(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_bacheca_push(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- (C) Ripetizione delle chiamate non andate a buon fine (ogni minuto)
-- ---------------------------------------------------------------------------
create or replace function public.retry_bacheca_push()
returns int
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select l.post_id, l.nonce from public.bacheca_push_log l
    where l.sent_at is null
      and l.attempts < 5
      and l.created_at < now() - interval '1 minute'
      and l.created_at > now() - interval '30 minutes'
  loop
    begin
      perform public.bacheca_push_request(r.post_id, r.nonce);
      n := n + 1;
    exception when others then
      raise warning 'bacheca push: nuovo tentativo non accodato (post %): %', r.post_id, sqlerrm;
    end;
  end loop;
  return n;
end;
$$;
revoke all on function public.retry_bacheca_push() from public, anon, authenticated;

select cron.schedule('bacheca-push-retry', '* * * * *', $cron$ select public.retry_bacheca_push() $cron$);

-- ---------------------------------------------------------------------------
-- (D) Destinatari dell'annuncio admin («Nuovo annuncio», condivisione live).
--     Studenti attivi del segmento scelto; se lo stesso admin ha appena
--     pubblicato il post collegato (stessa bacheca o stessa live), chi può
--     leggere quella bacheca riceve già la notifica del post → escluso qui.
--     Solo service_role (send-push verifica che il chiamante sia admin).
-- ---------------------------------------------------------------------------
create or replace function public.broadcast_push_subs(p_caller uuid, p_tier text default 'all', p_url text default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_channel text;
  v_via     int := 0;
  v_subs    jsonb;
begin
  if p_caller is not null and p_url is not null then
    select b.channel_id into v_channel
    from public.bacheca_push_log l
    join public.bacheca_posts b on b.id = l.post_id
    where b.author_id = p_caller
      and l.created_at > now() - interval '5 minutes'
      and (p_url = '/student/chat?c=' || b.channel_id
           or (b.live_event_id is not null and p_url = '/student/live/' || b.live_event_id::text))
    order by l.created_at desc
    limit 1;
  end if;

  if v_channel is not null then
    select count(*) into v_via
    from public.push_subscriptions s
    where s.user_id <> p_caller
      and public.user_can_read_channel(s.user_id, v_channel)
      and not exists (
        select 1 from public.channel_mutes cm
        where cm.user_id = s.user_id and cm.channel_id = v_channel
      );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'endpoint', s.endpoint, 'keys', s.keys,
           'platform', s.platform, 'native_token', s.native_token)), '[]'::jsonb)
    into v_subs
  from public.push_subscriptions s
  join public.profiles p on p.id = s.user_id
  where p.role = 'student'
    and p.status = 'active'
    and case coalesce(p_tier, 'all')
          when 'free' then p.tier = 'free'
          when 'full' then (p.tier = 'full' or p.tier is null)
          else true
        end
    and (v_channel is null or not public.user_can_read_channel(s.user_id, v_channel));

  return jsonb_build_object('subs', v_subs, 'via_bacheca', v_via, 'channel_id', v_channel);
end;
$$;
revoke all on function public.broadcast_push_subs(uuid, text, text) from public, anon, authenticated;
grant execute on function public.broadcast_push_subs(uuid, text, text) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Verifica (dopo il deploy di send-push):
--   select l.*, b.channel_id from public.bacheca_push_log l
--   join public.bacheca_posts b on b.id = l.post_id order by l.created_at desc limit 5;
--   → sent_at valorizzato pochi secondi dopo created_at, attempts = 1.
-- ---------------------------------------------------------------------------
