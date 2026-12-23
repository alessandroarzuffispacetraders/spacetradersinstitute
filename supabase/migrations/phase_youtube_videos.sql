-- ============================================================================
-- Video YouTube dei reel: canale pubblico + DM automatico a chi arriva da un reel.
--
-- (1) youtube_videos: un video YouTube per ogni "sorgente" delle clip social.
--     La chiave è la DATA del video (AAAA-MM-GG), cioè i primi 10 caratteri del
--     codice clip (es. clip 2026-11-22_c14 → video del 2026-11-22). Pubblica in
--     lettura: sono contenuti già pubblici su YouTube.
-- (2) Canale bacheca 'video-youtube', visibile a TUTTI (free compresi), dove
--     pubblica solo l'admin: un post per video con copertina, titolo,
--     descrizione e link. bacheca_posts.link_url rende la copertina cliccabile.
-- (3) DM automatico: quando un nuovo studente si registra con utm_content =
--     codice clip di un video noto, l'admin gli scrive in privato con il link
--     a quel video e come funziona la parte gratuita.
-- Idempotente.
-- ============================================================================

-- (1) Video ------------------------------------------------------------------
create table if not exists public.youtube_videos (
  video_date   date primary key,            -- = left(codice clip, 10)
  youtube_id   text not null unique,
  title        text not null,
  description  text not null,
  url          text not null,
  cover_url    text not null,
  bacheca_post_id uuid references public.bacheca_posts(id) on delete set null,
  created_at   timestamptz not null default now()
);

alter table public.youtube_videos enable row level security;
drop policy if exists youtube_videos_read on public.youtube_videos;
create policy youtube_videos_read on public.youtube_videos for select using (true);
revoke all on public.youtube_videos from anon, authenticated;
grant select on public.youtube_videos to anon, authenticated;

-- Copertina cliccabile nei post bacheca (apre il link, es. il video YouTube).
alter table public.bacheca_posts add column if not exists link_url text;

-- (2) Canale pubblico -------------------------------------------------------
insert into public.channels (id, name, description, type, category, category_icon, roles, can_post, position, pinned, free)
values (
  'video-youtube', 'video-youtube',
  'Tutti i video completi da cui nascono i reel: copertina, titolo e link. 🎬',
  'bacheca', 'Annunci', '📣',
  '{student,coach,mental_coach,admin,free}', '{admin}',
  2, false, true
) on conflict (id) do nothing;

-- Dati dei video (copertina = miniatura YouTube in alta risoluzione).
insert into public.youtube_videos (video_date, youtube_id, title, description, url, cover_url)
select d::date, id, t, descr,
       case when id = 'P2hSld7PB4c' then 'https://www.youtube.com/shorts/' || id
            else 'https://www.youtube.com/watch?v=' || id end,
       'https://i.ytimg.com/vi/' || id || '/maxresdefault.jpg'
from (values
  ('2025-04-13', 'oG5JD3O9dzk', 'Ecco come il trading mi ha cambiato la vita.',
   'Ho comprato tutti i corsi di trading, poi ho capito cosa conta davvero: concetti oggettivi, contesto e un metodo che non dipende dall''esito del singolo trade.'),
  ('2025-04-15', 'XVtOXFye_gY', 'Se tornassi indietro ecco come diventerei profittevole.',
   'La trappola del corso X, Y e Z, perché se ragioni troppo il grafico ti frega e perché il vero sacro graal è un metodo: ragionare come se dovessi creare un bot.'),
  ('2025-06-11', 'LNP3Ilys0Tw', 'TRADING HOUSE EP. 3 - Il viaggo continua.',
   'Cos''è una Trading House e cosa succede quando si fa trading insieme per giorni: perché imparare da un palco non basta e perché la strategia migliore del mondo da sola non serve.'),
  ('2025-09-12', '8ZOjZCxTHZE', 'HOME TOUR - mi sono trasferito a Malta 🇲🇹',
   'Vi porto a casa mia a Malta: lo studio dove faccio trading, la routine di tutti i giorni e quanto costa davvero vivere qui.'),
  ('2026-01-18', 'IJcThcb8vdg', 'Molla il Lavoro grazie al Trading - Chiacchierata con Luca',
   'Chiacchierata con Luca su come si passa dal lavoro al trading: il budget da fare prima, il salto da discrezionale a protocollo e cosa separa chi ce la fa da chi no.'),
  ('2026-06-28', 'TgOpHxC6fy8', 'Bruciava Conti… Poi ha Trovato un Metodo Profittevole',
   'Tre anni di trading e tre mentorship senza risultati, poi una strategia meccanica semplice contro le emozioni. Una storia vera, con i consigli per chi oggi è confuso.'),
  ('2026-08-19', 'cH7bwX7CBmI', 'HO SMESSO CON IL BACKTEST (MA ANCHE CON IL TRADING)',
   'Ho smesso con il backtest manuale, ma non come credi: i due problemi del farlo a mano e come lo stesso processo diventa molto più veloce con lo strumento giusto.'),
  ('2026-08-20', 'iH4sXn7uTaA', '95% DA OLTRE 30 ANNI: la statistica da Taiwan',
   'Uno studio su 15 anni di day trader a Taiwan: perché la maggior parte perde, cosa fa la minoranza che resta profittevole e qual è il vero aiuto di un algoritmo.'),
  ('2026-08-22', '-z5AYkellEY', '"Strategia con 85% WR" - LA TESTO IO',
   'Una strategia promette l''85% di vincite: la testo in 3 passi, guardando MAE, MFE e commissioni. Mezz''ora di test che ti evita di perdere soldi.'),
  ('2026-08-23', 'P2hSld7PB4c', 'Overfitting, questo nostro amico…',
   'Se non controlli l''overfitting, il tuo backtest vale poco: in breve cosa guardare prima di fidarti dei risultati.'),
  ('2026-08-25', 'anpOWbzER1Y', 'STRATEGIA (e backtest) ISTITUZIONALE SPIEGATA - Compressione di Intenzione',
   'Ho chiesto all''AI di inventarmi una "strategia istituzionale" e l''ho messa in backtest: ecco dove cascano tutti, e come si passa da un''idea a un indicatore con Claude.'),
  ('2026-08-27', 'sb05J0XUKhM', 'Creare una strategia che funziona: FAI COSÌ',
   '"Ho un''idea, vediamo come va" è l''errore più comune. Una strategia nasce da un comportamento del mercato, con i paper come base: l''esempio del Nasdaq e la prova da fare sulle tue strategie.'),
  ('2026-08-30', 'PYmrMhCVQyg', 'HO DEMOLITO UNA STRATEGIA COSÌ (Fallo anche sulla tua)',
   'Una strategia perfetta su XAUUSD finché non entrano i costi veri: commissioni su 6.000 trade e una Monte Carlo realistica. Il procedimento da rifare sulla tua.'),
  ('2026-09-01', 'U84NF8JCH6Y', 'Perchè ho scelto il trading algoritmico',
   'Perché sono passato dal discrezionale al trading algoritmico pur non sapendo programmare, e cos''è davvero il trading meccanico: se non la puoi automatizzare, non è meccanica.'),
  ('2026-09-06', 'v2ZstiPOF-k', '"95% WR con questo ORB" - LA TESTO IO',
   'Una strategia ORB con il 95% di vincite messa alla prova: filtri aggiunti finché "funziona", 33R in 10 anni e un out of sample che racconta un''altra storia.'),
  ('2026-10-10', 'lgUIkcsTmcw', 'La tua strategia ha QUESTO problema [CORSO COMPLETO DI TRADING ONLINE]',
   'In backtest 8R di drawdown, a mercato -15R: perché il drawdown del backtest è solo una possibilità, come usare la Monte Carlo sui tuoi trade e quando spegnere una strategia.'),
  ('2026-10-14', 'VAMRQaal5pY', 'SPREMI XAUUSD CON QUESTA STRATEGIA SEMPLICISSIMA.',
   'Una strategia semplicissima su XAUUSD, smontata e verificata con i numeri.'),
  ('2026-10-25', '1qpVtbeK3ZQ', 'Come costruisco una strategia partendo da due paper di ricerca',
   'Come costruisco una strategia partendo da due paper di ricerca, senza essere un matematico: cosa fare quando un''idea non mostra nessun edge e perché si può vincere anche solo 1 trade su 5.'),
  ('2026-11-09', 'RNhZd2eiswg', 'LO ABBIAMO FATTO DAVVERO - Fiera di Roma',
   'In fiera a Roma con gli studenti: perché abbiamo creato Space Quant, perché "strategia meccanica" spesso è solo marketing e cosa abbiamo capito nel padiglione delle scommesse.'),
  ('2026-11-12', 'ZUyBH6TKP50', 'Claude mi sblocca un Conto Prop!? EP. 1',
   'Ho dato un conto prop all''AI senza nessun backtest: primo episodio dell''esperimento con Claude.'),
  ('2026-11-22', 'Cyiwaa1WkoY', 'Come INIZIARE a Fare TRADING nel 2027 (Metodo Completo)',
   'Il metodo completo per iniziare: perché non usare mai una strategia sola, il metodo scientifico applicato ai mercati, cos''è davvero un edge e perché 10 trade non dicono niente.'),
  ('2026-11-26', 'G2GLsgJxB1Y', 'Ho dato 50K a Claude per fare Trading EP.2',
   'Secondo episodio: 50K in mano a Claude. Un trade sbagliato e cosa è successo dopo.')
) as v(d, id, t, descr)
on conflict (video_date) do nothing;

-- Un post per video, a nome del primo admin, datato come il video (così la
-- bacheca li mostra dal più recente). Inseriti senza JWT → nessuna notifica push.
do $$
declare
  v_admin_id uuid; v_admin_name text; r record; v_post uuid;
begin
  select p.id, p.name into v_admin_id, v_admin_name
    from public.profiles p
   where p.role = 'admin' or p.roles::text ilike '%admin%'
   order by p.created_at asc limit 1;
  if v_admin_id is null then return; end if;

  for r in select * from public.youtube_videos where bacheca_post_id is null order by video_date loop
    insert into public.bacheca_posts
      (channel_id, author_id, author_name, author_role, title, content, tag, image_urls, link_url, created_at)
    values
      ('video-youtube', v_admin_id, v_admin_name, 'admin', r.title,
       r.description || E'\n\n▶️ Guarda il video completo: ' || r.url,
       'YouTube', array[r.cover_url], r.url,
       r.video_date::timestamptz + interval '18 hours')
    returning id into v_post;
    update public.youtube_videos set bacheca_post_id = v_post where video_date = r.video_date;
  end loop;
end $$;

-- (3) DM automatico ---------------------------------------------------------
create or replace function public.dm_video_welcome()
returns trigger
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_video     public.youtube_videos%rowtype;
  v_admin_id  uuid;
  v_admin_name text;
  v_name      text;
  v_channel   text;
begin
  if new.utm_content is null or new.utm_content !~ '^\d{4}-\d{2}-\d{2}' then return new; end if;

  select * into v_video from public.youtube_videos
   where video_date = public.try_timestamptz(left(new.utm_content, 10) || 'T00:00:00Z')::date;
  if not found then return new; end if;

  -- Solo studenti che si registrano da soli (non staff).
  select nullif(trim(p.name), '') into v_name from public.profiles p
   where p.id = new.id and p.role = 'student';
  if not found then return new; end if;

  select p.id, p.name into v_admin_id, v_admin_name
    from public.profiles p
   where p.role = 'admin' or p.roles::text ilike '%admin%'
   order by p.created_at asc limit 1;
  if v_admin_id is null or v_admin_id = new.id then return new; end if;

  v_channel := 'dm_' || least(v_admin_id::text, new.id::text) || '_' || greatest(v_admin_id::text, new.id::text);
  if exists (select 1 from public.messages where channel_id = v_channel and kind = 'video_welcome') then
    return new;
  end if;

  insert into public.messages (channel_id, user_id, author_name, author_role, content, kind, target_user_id)
  values (
    v_channel, v_admin_id, v_admin_name, 'admin',
    'Ciao ' || coalesce(split_part(v_name, ' ', 1), '') || '! 👋 Ho visto che arrivi dal mio video «' || v_video.title || '»: '
      || 'se vuoi guardarlo per intero lo trovi qui 👉 ' || v_video.url || E'\n\n'
      || E'Ti spiego in due parole come funziona la parte gratuita della piattaforma:\n'
      || E'🎓 Corsi: il percorso «Perchè il modello Quantitativo» è già sbloccato per te, è il punto migliore da cui partire.\n'
      || E'💬 Chat: in #generale-free puoi fare domande e confrontarti con gli altri, in #video-youtube trovi tutti i miei video completi.\n'
      || E'🔒 Le altre sezioni (percorso guidato, live, diario, mental coach) le vedi già, ma sono riservate a chi segue il coaching 1:1.\n\n'
      || 'Per qualsiasi dubbio scrivimi pure qui. Buono studio! 🚀',
    'video_welcome', new.id
  );
  return new;
exception when others then
  -- Il DM non deve mai bloccare la registrazione.
  raise warning 'dm_video_welcome: %', sqlerrm;
  return new;
end;
$function$;

revoke all on function public.dm_video_welcome() from public, anon, authenticated;

drop trigger if exists on_profiles_private_created_dm_video on public.profiles_private;
create trigger on_profiles_private_created_dm_video
  after insert on public.profiles_private
  for each row execute function public.dm_video_welcome();
