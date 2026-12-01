-- ============================================================
-- IST — Privacy delle chat + notifiche per pubblico (gratuiti / paganti)
-- Idempotente, ri-eseguibile nel SQL Editor di Supabase.
-- APPLICARE PRIMA di ridistribuire la edge function `send-push`
-- (la nuova send-push chiama claim_message_push, definita qui).
--
-- Problemi chiusi:
--   (1) NOTIFICHE: send-push mandava la push di un messaggio di gruppo a TUTTI
--       gli iscritti alle notifiche (solo il mittente escluso) → gli utenti
--       gratuiti ricevevano le notifiche dei canali a pagamento, gli studenti
--       scaduti/bloccati quelle di tutto. In più testo e canale arrivavano dal
--       client: si potevano spedire push inventate a chiunque.
--       Ora destinatari e testo li decide il database: stesso criterio di chi
--       può LEGGERE il canale, un messaggio = una sola notifica.
--   (2) LETTURA: la policy SELECT di `messages` controllava solo i DM; ogni
--       studente attivo (gratuiti compresi) poteva leggere via API — e ricevere
--       in realtime — i messaggi di QUALSIASI canale di gruppo, anche quelli a
--       pagamento o riservati allo staff. Ora un messaggio di gruppo si legge
--       solo se il canale è visibile (stessa regola della tabella `channels`).
--   (3) MODIFICA: chi modificava un proprio messaggio poteva cambiarne anche il
--       canale → spostarlo in un canale dove non può scrivere (es. un gratuito
--       dentro il canale dello staff), o aggiungergli allegati/campi di sistema.
--       Ora di un messaggio si cambia solo il testo.
--   (4) INSERIMENTO: i campi "di sistema" (kind, destinatario, invito live)
--       erano scrivibili da chiunque → finti messaggi di sistema.
--   (5) ALLEGATI: i bucket `chat-images` e `chat-media` (foto, vocali e file dei
--       DM) avevano la SELECT aperta a chiunque, anche senza login → con la
--       chiave pubblica dell'app si potevano ELENCARE e scaricare i vocali e i
--       file privati di tutti. Ora ognuno elenca solo la propria cartella; i
--       link già inviati in chat continuano a funzionare (URL pubblico).
--   (6) REGISTRAZIONE: il trigger handle_new_user prendeva ruolo e piano dai
--       user_metadata, che li sceglie chi si registra → chiunque poteva
--       registrarsi come admin, coach o pagante. Ora ruolo e piano arrivano
--       solo da app_metadata (impostabile solo col service role).
-- ============================================================

begin;

-- ============================================================
-- (A) Chi può leggere un canale — un'unica regola, per un utente QUALSIASI.
--     Ricalca la policy di `channels` ("channels read by role") e quella dei DM:
--       • studente non attivo (pending/expired/blocked) → niente
--       • DM 'dm_<uid>_<uid>' → solo i due partecipanti
--       • canale di gruppo → admin sempre; gli altri se il loro pubblico
--         (gratuito → 'free', pagante → 'student', staff → i suoi ruoli)
--         è tra i `roles` del canale.
-- ============================================================
create or replace function public.user_can_read_channel(p_user uuid, p_channel_id text)
returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_roles  text[];
  v_status text;
  v_tier   text;
  v_aud    text[];
begin
  if p_user is null or p_channel_id is null then return false; end if;

  v_roles := public.roles_of(p_user);
  if v_roles = '{}'::text[] then return false; end if;           -- nessun profilo

  select p.status, p.tier into v_status, v_tier from public.profiles p where p.id = p_user;

  -- Lo staff entra sempre; uno studente solo se attivo.
  if not (v_roles && array['admin','coach','mental_coach']::text[])
     and v_status is distinct from 'active' then
    return false;
  end if;

  if left(p_channel_id, 3) = 'dm_' then
    return p_user::text in (
      split_part(substring(p_channel_id from 4), '_', 1),
      split_part(substring(p_channel_id from 4), '_', 2)
    );
  end if;

  v_aud := case when v_tier = 'free' then array['free']::text[] else v_roles end;
  return exists (
    select 1 from public.channels c
    where c.id = p_channel_id
      and ('admin' = any(v_roles) or c.roles && v_aud)
  );
end;
$$;

-- Canali di gruppo leggibili dal CHIAMANTE: calcolato UNA volta per query dalla
-- policy di `messages` (InitPlan), invece di una verifica per ogni riga.
-- Senza parametri apposta: chiedendo per un altro utente se ne dedurrebbe il
-- piano (gratuito/pagante), che la rubrica pubblica tiene nascosto.
create or replace function public.my_readable_channel_ids()
returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(c.id), '{}'::text[])
  from public.channels c
  where public.user_can_read_channel(auth.uid(), c.id);
$$;

-- user_can_read_channel accetta un utente qualsiasi → solo per il server.
revoke all on function public.user_can_read_channel(uuid, text) from public, anon, authenticated;
grant execute on function public.user_can_read_channel(uuid, text) to service_role;
-- anon compreso: senza login restituisce {} (la lettura resta vuota, non un errore).
grant execute on function public.my_readable_channel_ids() to anon, authenticated, service_role;

-- ============================================================
-- (B) messages SELECT: un messaggio si legge solo se si può leggere il canale.
--     Vale anche per il realtime (postgres_changes applica la RLS).
--     Si rimuovono TUTTE le policy SELECT esistenti, così nessuna policy
--     permissiva rimasta (creata a mano o da migrazioni vecchie) riapre la falla.
-- ============================================================
do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'messages' and cmd = 'SELECT'
  loop
    execute format('drop policy if exists %I on public.messages', p.policyname);
  end loop;
end $$;

create policy "read messages" on public.messages
  for select using (
    case
      when left(channel_id, 3) = 'dm_' then
        (select public.is_staff() or public.is_active_student())
        and (select auth.uid())::text in (
          split_part(substring(channel_id from 4), '_', 1),
          split_part(substring(channel_id from 4), '_', 2)
        )
      else
        channel_id = any ((select public.my_readable_channel_ids())::text[])
    end
  );

-- Reazioni: si vedono solo quelle dei messaggi che si possono leggere
-- (la sottoquery passa dalla RLS di `messages` appena definita).
drop policy if exists "read reactions" on public.message_reactions;
create policy "read reactions" on public.message_reactions
  for select using (
    exists (select 1 from public.messages m where m.id = message_reactions.message_id)
  );

-- ============================================================
-- (C) messages: campi di sistema non falsificabili + modifica = solo testo.
--     Trigger (non policy) e confronto su to_jsonb: funziona qualunque sia
--     l'insieme di colonne presente in tabella.
--     Il service role e i trigger/RPC di sistema senza utente (auth.uid() NULL)
--     restano liberi; l'admin può inserire messaggi di sistema.
-- ============================================================
create or replace function public.guard_message_write()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_new jsonb;
  v_old jsonb;
  v_col text;
  -- Colonne che l'autore può cambiare modificando un messaggio (author_* le
  -- riscrive comunque il trigger anti-spoofing dal profilo; updated_at per
  -- un eventuale trigger di data automatica).
  v_editable text[] := array['content','edited_at','deleted_at','author_name','author_role','updated_at'];
begin
  if auth.uid() is null then
    return new;
  end if;

  v_new := to_jsonb(new);

  if tg_op = 'INSERT' then
    if not public.is_admin() and (
         coalesce(v_new->>'kind', 'video_share') <> 'video_share'
      or v_new->>'target_user_id' is not null
      or v_new->>'live_event_id'  is not null
    ) then
      raise exception 'Campi di sistema non consentiti nel messaggio'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- UPDATE: tutto il resto (canale, autore, allegati, tipo, data…) è bloccato.
  v_old := to_jsonb(old);

  -- Riferimenti con ON DELETE SET NULL (messaggio citato, video, live): quando
  -- l'originale viene eliminato Postgres li azzera da solo, con l'utente di chi
  -- elimina → azzerarli è sempre consentito, cambiarli no.
  foreach v_col in array array['reply_to', 'lesson_id', 'live_event_id'] loop
    if v_new ? v_col and v_new->>v_col is null then
      v_old := jsonb_set(v_old, array[v_col], 'null'::jsonb);
    end if;
  end loop;

  if (v_new - v_editable) is distinct from (v_old - v_editable) then
    raise exception 'Di un messaggio si può modificare solo il testo'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_message_write on public.messages;
create trigger trg_guard_message_write
  before insert or update on public.messages
  for each row execute function public.guard_message_write();

-- ============================================================
-- (D) Notifiche push dei messaggi: destinatari e testo decisi qui.
--     Usata SOLO dalla edge function send-push (service role).
--     • il messaggio deve esistere ed essere del mittente (verificato da
--       send-push col JWT); se l'id manca (app vecchie) si prende l'ultimo
--       messaggio del mittente in quel canale degli ultimi 2 minuti
--     • una notifica per messaggio (message_push_log): niente ripetizioni
--     • destinatari = chi può LEGGERE il canale (regola A), meno il mittente
--       e chi ha silenziato il canale
-- ============================================================
create table if not exists public.message_push_log (
  message_id uuid primary key references public.messages(id) on delete cascade,
  sent_at    timestamptz not null default now()
);
alter table public.message_push_log enable row level security;
revoke all on public.message_push_log from public, anon, authenticated;

create or replace function public.claim_message_push(
  p_sender     uuid,
  p_message_id uuid default null,
  p_channel_id text default null
)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_msg     jsonb;
  v_id      uuid;
  v_channel text;
  v_text    text;
  v_preview text;
  v_sender  text;
  v_subs    jsonb;
begin
  if p_sender is null then
    return jsonb_build_object('ok', false, 'reason', 'no_sender');
  end if;

  if p_message_id is not null then
    select to_jsonb(m) into v_msg from public.messages m
    where m.id = p_message_id and m.user_id = p_sender;
  elsif p_channel_id is not null then
    select to_jsonb(m) into v_msg from public.messages m
    where m.user_id = p_sender
      and m.channel_id = p_channel_id
      and m.created_at > now() - interval '2 minutes'
      and not exists (select 1 from public.message_push_log l where l.message_id = m.id)
    order by m.created_at desc
    limit 1;
  end if;

  if v_msg is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_msg->>'deleted_at' is not null then
    return jsonb_build_object('ok', false, 'reason', 'deleted');
  end if;

  v_id      := (v_msg->>'id')::uuid;
  v_channel := v_msg->>'channel_id';

  -- Una sola notifica per messaggio (anche se send-push viene richiamata).
  insert into public.message_push_log (message_id) values (v_id)
  on conflict (message_id) do nothing;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'already_sent');
  end if;

  -- Testo della notifica dal messaggio salvato, non da quello del client.
  v_text := btrim(regexp_replace(coalesce(v_msg->>'content', ''), '\s+', ' ', 'g'));
  v_preview := case
    when v_text <> '' then
      case when char_length(v_text) > 100 then left(v_text, 100) || '…' else v_text end
    when v_msg->>'audio_url' is not null then '🎤 Messaggio vocale'
    when v_msg->>'file_url'  is not null then '📎 ' || coalesce(nullif(v_msg->>'file_name', ''), 'File')
    when v_msg->>'image_url' is not null then '📷 Foto'
    when v_msg->>'kind' = 'video_share' then '🎬 Video'
    else 'Nuovo messaggio'
  end;

  select nullif(btrim(p.name), '') into v_sender from public.profiles p where p.id = p_sender;

  select coalesce(jsonb_agg(jsonb_build_object(
           'endpoint', s.endpoint, 'keys', s.keys,
           'platform', s.platform, 'native_token', s.native_token)), '[]'::jsonb)
    into v_subs
  from public.push_subscriptions s
  where s.user_id <> p_sender
    and public.user_can_read_channel(s.user_id, v_channel)
    and not exists (
      select 1 from public.channel_mutes cm
      where cm.user_id = s.user_id and cm.channel_id = v_channel
    );

  return jsonb_build_object(
    'ok', true,
    'message_id', v_id,
    'channel_id', v_channel,
    'sender_name', coalesce(v_sender, 'Nuovo messaggio'),
    'preview', v_preview,
    'subs', v_subs
  );
end;
$$;

revoke all on function public.claim_message_push(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_message_push(uuid, uuid, text) to service_role;

-- ============================================================
-- (E) Allegati delle chat: niente più elenco dei file altrui.
--     I bucket restano pubblici: i link nei messaggi (URL /object/public/…)
--     continuano a funzionare e non passano dalla RLS. La SELECT su
--     storage.objects serve solo a elencare/gestire: ora solo la propria
--     cartella <uid>/ (serve anche per cancellare i propri file).
-- ============================================================
drop policy if exists chat_images_read on storage.objects;
create policy chat_images_read on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists chat_media_read on storage.objects;
create policy chat_media_read on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-media' and (storage.foldername(name))[1] = auth.uid()::text);

-- ============================================================
-- (F) Registrazione: ruolo e piano NON più scelti da chi si registra.
--     user_metadata (options.data di signUp) lo scrive il client → ignorato
--     per role/tier. app_metadata lo può scrivere solo il service role
--     (es. auth.admin.createUser({ app_metadata: { role, tier } })).
--     Ricalca la versione attiva (phase_user_phone.sql), telefono compreso.
-- ============================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_role text := coalesce(nullif(new.raw_app_meta_data->>'role', ''), 'student');
  v_tier text := coalesce(nullif(new.raw_app_meta_data->>'tier', ''), 'free');
begin
  if v_role not in ('student', 'coach', 'mental_coach', 'admin') then v_role := 'student'; end if;
  if v_tier not in ('free', 'full') then v_tier := 'free'; end if;

  insert into public.profiles (id, email, name, role, status, tier)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    v_role,
    case when v_role = 'student' then 'active' else null end,
    case when v_role = 'student' then v_tier else 'full' end
  );

  insert into public.profiles_private (id, phone)
  values (new.id, nullif(new.raw_user_meta_data->>'phone', ''));

  return new;
end;
$$;

commit;

-- ============================================================
-- Verifiche (facoltative, da lanciare a parte)
-- ============================================================
-- Policy attive su messages:
--   select policyname, cmd, permissive from pg_policies where tablename = 'messages' order by cmd;
--
-- Account da ricontrollare: chi si è registrato chiedendo un ruolo diverso da
-- 'student' o un piano (l'app manda sempre role 'student' e nessun tier).
-- Gli utenti di prova creati con scripts/create-test-users.mjs compaiono qui
-- legittimamente.
--   select p.email, p.name, p.role, p.roles, p.tier, p.status, p.created_at,
--          u.raw_user_meta_data->>'role' as ruolo_chiesto,
--          u.raw_user_meta_data->>'tier' as piano_chiesto
--   from public.profiles p join auth.users u on u.id = p.id
--   where coalesce(u.raw_user_meta_data->>'role', 'student') <> 'student'
--      or u.raw_user_meta_data ? 'tier'
--   order by p.created_at desc;
