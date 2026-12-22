-- Registrazione: provenienza dell'iscritto (UTM, referrer, landing) + data di
-- iscrizione, da inviare al CRM Space Traders HQ (edge function `crm-sync`).
--
-- Tutto in `profiles_private` (RLS self-OR-admin, vedi phase_user_phone.sql):
-- coach e mental coach non devono vedere telefono né provenienza.
--
-- • utm_*, referrer, landing_url: catturati dal client all'arrivo, conservati in
--   localStorage e passati nei user_metadata di signUp.
-- • signed_up_at: data di iscrizione (= creazione dell'utente auth).
-- • crm_synced_at: quando il contatto è stato inviato al CRM (NULL = non ancora).
-- La "fonte" (organico/ads/lista_email/…) la calcola il CRM, non noi.

ALTER TABLE public.profiles_private
  ADD COLUMN IF NOT EXISTS utm_source     text,
  ADD COLUMN IF NOT EXISTS utm_medium     text,
  ADD COLUMN IF NOT EXISTS utm_campaign   text,
  ADD COLUMN IF NOT EXISTS utm_content    text,
  ADD COLUMN IF NOT EXISTS referrer       text,
  ADD COLUMN IF NOT EXISTS landing_url    text,
  ADD COLUMN IF NOT EXISTS signed_up_at   timestamptz,
  ADD COLUMN IF NOT EXISTS crm_synced_at  timestamptz;

-- Gli utenti esistenti: data di iscrizione = creazione dell'account.
UPDATE public.profiles_private pp
   SET signed_up_at = u.created_at
  FROM auth.users u
 WHERE u.id = pp.id AND pp.signed_up_at IS NULL;

-- Dal client l'utente può toccare SOLO il proprio telefono: provenienza, data
-- di iscrizione e stato CRM li scrivono solo il trigger (SECURITY DEFINER) e il
-- backend (service role).
REVOKE INSERT, UPDATE ON public.profiles_private FROM authenticated;
GRANT INSERT (id, phone) ON public.profiles_private TO authenticated;
GRANT UPDATE (phone)     ON public.profiles_private TO authenticated;

-- Trigger di registrazione: ricalca la versione ATTIVA IN PRODUZIONE (verificata
-- il 2026-12-22: ruolo e tier si leggono da raw_APP_meta_data, scrivibile solo
-- lato server, così nessuno può registrarsi come admin) + i nuovi campi.
-- Nome, telefono e provenienza arrivano dai user_metadata del client.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text  := coalesce(nullif(new.raw_app_meta_data->>'role', ''), 'student');
  v_tier text  := coalesce(nullif(new.raw_app_meta_data->>'tier', ''), 'free');
  m      jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  if v_role not in ('student', 'coach', 'mental_coach', 'admin') then v_role := 'student'; end if;
  if v_tier not in ('free', 'full') then v_tier := 'free'; end if;

  insert into public.profiles (id, email, name, role, status, tier)
  values (
    new.id,
    new.email,
    coalesce(m->>'name', split_part(new.email, '@', 1)),
    v_role,
    case when v_role = 'student' then 'active' else null end,
    case when v_role = 'student' then v_tier else 'full' end
  );

  insert into public.profiles_private (
    id, phone,
    utm_source, utm_medium, utm_campaign, utm_content, referrer, landing_url,
    signed_up_at
  )
  values (
    new.id,
    nullif(m->>'phone', ''),
    left(nullif(trim(m->>'utm_source'),   ''), 500),
    left(nullif(trim(m->>'utm_medium'),   ''), 500),
    left(nullif(trim(m->>'utm_campaign'), ''), 500),
    left(nullif(trim(m->>'utm_content'),  ''), 500),
    left(nullif(trim(m->>'referrer'),     ''), 500),
    left(nullif(trim(m->>'landing_url'),  ''), 500),
    coalesce(new.created_at, now())
  );

  return new;
end;
$function$;

-- Invio al CRM: dopo ogni nuova riga in profiles_private, pg_net chiama (in
-- modo asincrono) l'edge function `crm-sync` con l'header `x-webhook-secret`.
-- Il secret sta nel Vault (nome 'crm_webhook_secret'), creato a parte con:
--   select vault.create_secret('<secret>', 'crm_webhook_secret');
-- e deve coincidere col secret CRM_WEBHOOK_SECRET della funzione.
-- Qualunque errore qui viene ignorato: la registrazione non si blocca MAI per il CRM.
CREATE OR REPLACE FUNCTION public.notify_crm_new_signup()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'crm_webhook_secret' limit 1;
  if v_secret is null then return new; end if;

  perform net.http_post(
    url     := 'https://taoogdrhpcufacveikqw.supabase.co/functions/v1/crm-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret),
    body    := jsonb_build_object('type', 'INSERT', 'table', 'profiles_private', 'record', to_jsonb(new)),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.notify_crm_new_signup() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS on_profiles_private_created_crm ON public.profiles_private;
CREATE TRIGGER on_profiles_private_created_crm
  AFTER INSERT ON public.profiles_private
  FOR EACH ROW EXECUTE FUNCTION public.notify_crm_new_signup();
