-- ============================================================================
-- DM automatico di benvenuto, con testo diverso in base alla provenienza.
-- Sostituisce il DM "solo video" di phase_youtube_videos.sql.
--
-- Ordine di scelta:
--   1. utm_content = codice clip di un video noto → link a QUEL video
--   2. utm_source = tiktok     → arriva dal profilo TikTok
--   3. utm_source = youtube    → arriva dal link sotto ai video YouTube
--   4. utm_source = instagram  → arriva dal profilo Instagram
--   5. altre UTM (email, whatsapp, ads, …) → benvenuto generico
--   Nessuna UTM → nessun DM.
-- Il testo lo costruisce lead_welcome_text() (pura, provabile con una SELECT);
-- il trigger lo invia una sola volta per persona e non blocca mai la registrazione.
-- ============================================================================

create or replace function public.lead_welcome_text(
  p_name text, p_utm_source text, p_utm_medium text, p_utm_content text
)
returns text
language plpgsql stable
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_video  public.youtube_videos%rowtype;
  v_src    text := lower(coalesce(trim(p_utm_source), ''));
  v_hello  text := 'Ciao' || coalesce(' ' || nullif(split_part(trim(coalesce(p_name, '')), ' ', 1), ''), '') || '! 👋 ';
  v_intro  text;
  v_guide  text :=
       E'Ti spiego in due parole come funziona la parte gratuita della piattaforma:\n'
    || E'🎓 Corsi: il percorso «Perchè il modello Quantitativo» è già sbloccato per te, è il punto migliore da cui partire.\n'
    || E'💬 Chat: in #generale-free puoi fare domande e confrontarti con gli altri, in #video-youtube trovi tutti i miei video completi.\n'
    || E'🔒 Le altre sezioni (percorso guidato, live, diario, mental coach) le vedi già, ma sono riservate a chi segue il coaching 1:1.\n\n'
    || 'Per qualsiasi dubbio scrivimi pure qui. Buono studio! 🚀';
begin
  -- 1. Da un video preciso (codice clip AAAA-MM-GG_cNN).
  if p_utm_content ~ '^\d{4}-\d{2}-\d{2}' then
    select * into v_video from public.youtube_videos
     where video_date = public.try_timestamptz(left(p_utm_content, 10) || 'T00:00:00Z')::date;
    if found then
      v_intro := 'Ho visto che arrivi dal mio video «' || v_video.title || '»: '
              || 'se vuoi guardarlo per intero lo trovi qui 👉 ' || v_video.url;
    end if;
  end if;

  if v_intro is null then
    v_intro := case
      when v_src = 'tiktok' then
        'Ho visto che arrivi dal mio profilo TikTok: grazie per avermi seguito fin qui! '
        || 'Su TikTok trovi i pezzi più brevi, qui nel canale #video-youtube ci sono i video completi da cui nascono.'
      when v_src = 'youtube' then
        'Ho visto che arrivi da YouTube, dal link sotto ai miei video: grazie! '
        || 'Se ti sei perso qualche puntata, nel canale #video-youtube le trovi tutte, una per post.'
      when v_src = 'instagram' then
        'Ho visto che arrivi dal mio profilo Instagram: grazie per avermi seguito fin qui! '
        || 'Nel canale #video-youtube trovi i video completi da cui nascono i reel.'
      when v_src <> '' or coalesce(trim(p_utm_medium), '') <> '' or coalesce(trim(p_utm_content), '') <> '' then
        'Ti do il benvenuto nella community gratuita di Space Traders, sono contento di averti qui!'
      else null
    end;
  end if;

  if v_intro is null then return null; end if;
  return v_hello || v_intro || E'\n\n' || v_guide;
end;
$function$;

revoke all on function public.lead_welcome_text(text, text, text, text) from public, anon, authenticated;

-- Trigger: stesso nome di funzione/trigger di phase_youtube_videos.sql, ora
-- con il testo per categoria. Un solo DM di benvenuto per persona.
create or replace function public.dm_video_welcome()
returns trigger
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_admin_id   uuid;
  v_admin_name text;
  v_name       text;
  v_text       text;
  v_channel    text;
begin
  -- Solo studenti che si registrano (non staff).
  select p.name into v_name from public.profiles p
   where p.id = new.id and p.role = 'student';
  if not found then return new; end if;

  v_text := public.lead_welcome_text(v_name, new.utm_source, new.utm_medium, new.utm_content);
  if v_text is null then return new; end if;

  select p.id, p.name into v_admin_id, v_admin_name
    from public.profiles p
   where p.role = 'admin' or p.roles::text ilike '%admin%'
   order by p.created_at asc limit 1;
  if v_admin_id is null or v_admin_id = new.id then return new; end if;

  v_channel := 'dm_' || least(v_admin_id::text, new.id::text) || '_' || greatest(v_admin_id::text, new.id::text);
  if exists (select 1 from public.messages
              where channel_id = v_channel and kind in ('video_welcome', 'lead_welcome')) then
    return new;
  end if;

  insert into public.messages (channel_id, user_id, author_name, author_role, content, kind, target_user_id)
  values (v_channel, v_admin_id, v_admin_name, 'admin', v_text, 'lead_welcome', new.id);
  return new;
exception when others then
  raise warning 'dm_video_welcome: %', sqlerrm;
  return new;
end;
$function$;

revoke all on function public.dm_video_welcome() from public, anon, authenticated;
