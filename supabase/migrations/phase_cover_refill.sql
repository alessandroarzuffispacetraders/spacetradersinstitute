-- ============================================================
-- IST — Scorta delle copertine che non si esaurisce (2 dicembre 2026)
--
-- A fine novembre la scorta (cover_pool) era finita: ogni voce aveva un
-- grafico protagonista diverso, disegnato a mano, usabile una volta sola, e
-- «Genera» rispondeva «La scorta di copertine è finita».
--
-- Ora la scorta si riempie con versioni nuove dei grafici della libreria
-- (scripts/covers/plan_refill.py: stesso disegno e stessa fotografia, dati
-- diversi). Nomi: '<famiglia>-v<n>'. Questa migrazione:
--  1) aggiunge la colonna family (il grafico di partenza, ricavato dal nome);
--  2) sceglie la copertina con pick_cover(), usata dalle tre funzioni claim_*:
--     prima le famiglie usate meno volte (così due copertine dello stesso
--     grafico arrivano solo dopo aver fatto il giro di tutti), poi quelle con
--     più parole del titolo nei tag; se il tema è finito, l'altro tema;
--  3) se la scorta è proprio vuota, invece dell'errore riusa l'immagine del
--     tema assegnata da più tempo: «Genera» dà sempre una copertina.
-- Le risposte restano quelle di prima ('ok', 'other_theme', 'kept', 'empty'):
-- vanno bene anche alle app già installate.
-- Idempotente: si può rieseguire.
-- ============================================================

-- ---------- 1) famiglia del grafico ----------
alter table public.cover_pool
  add column if not exists family text generated always as (regexp_replace(chart, '-v[0-9]+$', '')) stored;
create index if not exists cover_pool_family_idx on public.cover_pool (family);

-- ---------- 2) scelta della copertina ----------
-- p_theme 'trading' | 'mind'; p_text titolo + descrizione in minuscolo;
-- p_poster true = serve la locandina verticale; p_target l'elemento che la
-- riceve (al riuso non gli si ridà quella che ha già).
-- Ritorna l'id scelto (null se non c'è nulla) e come: 'ok' o 'other_theme'.
create or replace function public.pick_cover(
  p_theme text, p_text text, p_poster boolean, p_target uuid,
  out o_id uuid, out o_how text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- mai usata, del tema giusto
  select p.id into o_id
  from public.cover_pool p
  where p.used_id is null and p.theme = p_theme
    and (not p_poster or p.poster_dark is not null)
  order by (select count(*) from public.cover_pool u where u.family = p.family and u.used_id is not null),
           (select count(*) from unnest(p.tags) t where strpos(p_text, t) > 0) desc,
           p.created_at, random()
  limit 1
  for update of p skip locked;
  if o_id is not null then o_how := 'ok'; return; end if;

  -- tema finito: meglio una dell'altro tema che nessuna
  select p.id into o_id
  from public.cover_pool p
  where p.used_id is null
    and (not p_poster or p.poster_dark is not null)
  order by (select count(*) from public.cover_pool u where u.family = p.family and u.used_id is not null),
           p.created_at, random()
  limit 1
  for update of p skip locked;
  if o_id is not null then o_how := 'other_theme'; return; end if;

  -- scorta vuota: riusa quella del tema assegnata da più tempo
  select p.id into o_id
  from public.cover_pool p
  where p.theme = p_theme
    and (not p_poster or p.poster_dark is not null)
    and p.used_id is distinct from p_target
  order by p.used_at nulls first, random()
  limit 1
  for update of p skip locked;
  if o_id is not null then o_how := 'ok'; end if;
end;
$$;
revoke all on function public.pick_cover(text, text, boolean, uuid) from public, anon, authenticated;

-- ---------- 3) le tre funzioni che assegnano copertine e locandine ----------
create or replace function public.claim_lesson_cover(p_lesson_id uuid, p_keyword text default null, p_force boolean default false)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lesson  public.lessons%rowtype;
  v_section text;
  v_text    text;
  v_theme   text;
  v_id      uuid;
  v_how     text;
  v_pick    public.cover_pool%rowtype;
begin
  if not public.is_admin() then raise exception 'non autorizzato'; end if;
  select * into v_lesson from public.lessons where id = p_lesson_id;
  if not found then raise exception 'video non trovato'; end if;
  if v_lesson.cover_url is not null and not p_force then
    return json_build_object('status', 'kept', 'cover_url', v_lesson.cover_url);
  end if;

  select cat.section into v_section
  from public.courses c join public.categories cat on cat.id = c.category_id
  where c.id = v_lesson.course_id;

  v_text := lower(coalesce(v_lesson.title, '') || ' ' || coalesce(v_lesson.description, ''));
  v_theme := case
    when v_section = 'mental'
      or v_text ~ '\m(mental|mente\M|psicolog|emozion|dopamin|abitudin|comfort|stress|disciplin|ansia\M|paura\M|respir)'
    then 'mind' else 'trading' end;

  select o_id, o_how into v_id, v_how from public.pick_cover(v_theme, v_text, false, p_lesson_id);
  if v_id is null then return json_build_object('status', 'empty'); end if;
  select * into v_pick from public.cover_pool where id = v_id;

  update public.cover_pool set used_kind = 'lesson', used_id = p_lesson_id, used_at = now() where id = v_pick.id;
  update public.lessons set
    cover_url = v_pick.url_dark, cover_url_light = v_pick.url_light,
    cover_keyword = coalesce(nullif(trim(p_keyword), ''), cover_keyword),
    cover_status = 'ready', cover_error = null, cover_updated_at = now()
  where id = p_lesson_id;

  return json_build_object(
    'status', v_how,
    'cover_url', v_pick.url_dark, 'chart', v_pick.chart,
    'left', (select count(*) from public.cover_pool where used_id is null and theme = v_theme)
  );
end;
$$;
revoke all on function public.claim_lesson_cover(uuid, text, boolean) from public;
grant execute on function public.claim_lesson_cover(uuid, text, boolean) to authenticated;

create or replace function public.claim_live_cover(p_live_id uuid, p_keyword text default null, p_force boolean default false)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_live  public.live_events%rowtype;
  v_text  text;
  v_theme text;
  v_id    uuid;
  v_how   text;
  v_pick  public.cover_pool%rowtype;
begin
  if not public.is_staff() then raise exception 'non autorizzato'; end if;
  select * into v_live from public.live_events where id = p_live_id;
  if not found then raise exception 'live non trovata'; end if;
  if not public.is_admin() and v_live.owner_id is distinct from auth.uid() then raise exception 'non autorizzato'; end if;
  if v_live.cover_url is not null and not p_force then
    return json_build_object('status', 'kept', 'cover_url', v_live.cover_url);
  end if;

  v_text := lower(coalesce(v_live.title, '') || ' ' || coalesce(v_live.description, ''));
  v_theme := case
    when v_live.host_role = 'mental_coach'
      or v_text ~ '\m(mental|mente\M|psicolog|emozion|dopamin|abitudin|comfort|stress|disciplin|ansia\M|paura\M|respir)'
    then 'mind' else 'trading' end;

  select o_id, o_how into v_id, v_how from public.pick_cover(v_theme, v_text, false, p_live_id);
  if v_id is null then return json_build_object('status', 'empty'); end if;
  select * into v_pick from public.cover_pool where id = v_id;

  update public.cover_pool set used_kind = 'live', used_id = p_live_id, used_at = now() where id = v_pick.id;
  update public.live_events set
    cover_url = v_pick.url_dark, cover_url_light = v_pick.url_light,
    cover_keyword = coalesce(nullif(trim(p_keyword), ''), cover_keyword),
    cover_status = 'ready', cover_error = null, cover_updated_at = now()
  where id = p_live_id;

  return json_build_object(
    'status', v_how,
    'cover_url', v_pick.url_dark, 'chart', v_pick.chart,
    'left', (select count(*) from public.cover_pool where used_id is null and theme = v_theme)
  );
end;
$$;
revoke all on function public.claim_live_cover(uuid, text, boolean) from public;
grant execute on function public.claim_live_cover(uuid, text, boolean) to authenticated;

create or replace function public.claim_category_poster(p_category_id uuid, p_force boolean default false)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cat   public.categories%rowtype;
  v_text  text;
  v_theme text;
  v_id    uuid;
  v_how   text;
  v_pick  public.cover_pool%rowtype;
begin
  if not public.is_admin() then raise exception 'non autorizzato'; end if;
  select * into v_cat from public.categories where id = p_category_id;
  if not found then raise exception 'sezione non trovata'; end if;
  if v_cat.poster_url is not null and not p_force then
    return json_build_object('status', 'kept', 'cover_url', v_cat.poster_url);
  end if;

  v_text := lower(coalesce(v_cat.title, '') || ' ' || coalesce(v_cat.description, ''));
  v_theme := case
    when v_cat.section = 'mental'
      or v_text ~ '\m(mental|mente\M|psicolog|emozion|dopamin|abitudin|comfort|stress|disciplin|ansia\M|paura\M|respir)'
    then 'mind' else 'trading' end;

  select o_id, o_how into v_id, v_how from public.pick_cover(v_theme, v_text, true, p_category_id);
  if v_id is null then return json_build_object('status', 'empty'); end if;
  select * into v_pick from public.cover_pool where id = v_id;

  update public.cover_pool set used_kind = 'category', used_id = p_category_id, used_at = now() where id = v_pick.id;
  update public.categories set
    poster_url = v_pick.poster_dark, poster_url_light = v_pick.poster_light,
    poster_status = 'ready', poster_error = null, poster_updated_at = now()
  where id = p_category_id;

  return json_build_object(
    'status', v_how,
    'cover_url', v_pick.poster_dark, 'chart', v_pick.chart,
    'left', (select count(*) from public.cover_pool where used_id is null and theme = v_theme and poster_dark is not null)
  );
end;
$$;
revoke all on function public.claim_category_poster(uuid, boolean) from public;
grant execute on function public.claim_category_poster(uuid, boolean) to authenticated;
