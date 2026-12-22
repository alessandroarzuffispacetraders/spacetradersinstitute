-- CRM: data/ora di arrivo dal link + nuovi tentativi automatici se l'invio fallisce.
-- Segue phase_signup_attribution.sql.
--
-- • utm_arrived_at: quando la persona è arrivata dal link con UTM (dal browser).
-- • crm_attempts / crm_last_error: tentativi di invio al CRM e ultimo errore.
-- • pg_cron ogni 10 minuti chiama crm-sync in modalità RETRY: rimanda i
--   contatti non ancora sincronizzati (max 10 tentativi, ultimi 7 giorni).

ALTER TABLE public.profiles_private
  ADD COLUMN IF NOT EXISTS utm_arrived_at  timestamptz,
  ADD COLUMN IF NOT EXISTS crm_attempts    integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS crm_last_error  text;

-- Conversione a timestamptz che non lancia mai errori: un valore malformato
-- arrivato dal client non deve poter bloccare la registrazione.
CREATE OR REPLACE FUNCTION public.try_timestamptz(v text)
RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if v is null or v !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$' then return null; end if;
  return v::timestamptz;
exception when others then
  return null;
end;
$function$;

-- Trigger di registrazione: identico a phase_signup_attribution.sql + utm_arrived_at.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role    text        := coalesce(nullif(new.raw_app_meta_data->>'role', ''), 'student');
  v_tier    text        := coalesce(nullif(new.raw_app_meta_data->>'tier', ''), 'free');
  m         jsonb       := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_arrived timestamptz := public.try_timestamptz(m->>'utm_arrived_at');
begin
  if v_role not in ('student', 'coach', 'mental_coach', 'admin') then v_role := 'student'; end if;
  if v_tier not in ('free', 'full') then v_tier := 'free'; end if;
  -- Data di arrivo plausibile: non nel futuro, non oltre un anno fa.
  if v_arrived > now() + interval '5 minutes' or v_arrived < now() - interval '1 year' then
    v_arrived := null;
  end if;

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
    utm_source, utm_medium, utm_campaign, utm_content, utm_arrived_at,
    referrer, landing_url, signed_up_at
  )
  values (
    new.id,
    nullif(m->>'phone', ''),
    left(nullif(trim(m->>'utm_source'),   ''), 500),
    left(nullif(trim(m->>'utm_medium'),   ''), 500),
    left(nullif(trim(m->>'utm_campaign'), ''), 500),
    left(nullif(trim(m->>'utm_content'),  ''), 500),
    v_arrived,
    left(nullif(trim(m->>'referrer'),     ''), 500),
    left(nullif(trim(m->>'landing_url'),  ''), 500),
    coalesce(new.created_at, now())
  );

  return new;
end;
$function$;

-- Nuovi tentativi: ogni 10 minuti, stesso secret del trigger (Vault).
CREATE OR REPLACE FUNCTION public.crm_retry_pending()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_secret text;
begin
  if not exists (
    select 1 from public.profiles_private
     where crm_synced_at is null and crm_attempts < 10
       and signed_up_at between now() - interval '7 days' and now() - interval '2 minutes'
  ) then return; end if;

  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'crm_webhook_secret' limit 1;
  if v_secret is null then return; end if;

  perform net.http_post(
    url     := 'https://taoogdrhpcufacveikqw.supabase.co/functions/v1/crm-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret),
    body    := jsonb_build_object('type', 'RETRY'),
    timeout_milliseconds := 60000
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.crm_retry_pending() FROM public, anon, authenticated;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'crm-retry-pending';
SELECT cron.schedule('crm-retry-pending', '*/10 * * * *', 'select public.crm_retry_pending()');
