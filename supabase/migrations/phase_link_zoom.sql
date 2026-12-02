-- ============================================================
-- IST — Bacheca «Link Zoom» divisa per pubblico della live (2 dicembre 2026)
--
-- 15 minuti prima di una live su Zoom esterno il cron live-reminders posta il
-- link nella bacheca 'link-zoom' e manda la notifica. La bacheca però non
-- esisteva (phase_calendar_reminders_zoom.sql non è mai stata applicata per
-- intero): il post falliva in silenzio e la notifica apriva una chat vuota.
--
-- Regola: ognuno vede solo i link delle live a cui può partecipare.
--  - la bacheca è visibile a gratuiti, paganti e staff; scrive solo l'admin
--    (i link li posta il cron);
--  - un post collegato a una live (live_event_id) lo vedono lo staff e gli
--    studenti compresi nel pubblico della live: 'all' tutti, 'full' solo
--    paganti, 'free' solo gratuiti. Se si cambia il pubblico della live, la
--    visibilità del post segue;
--  - eliminando la live si elimina anche il suo post: altrimenti live_event_id
--    diventerebbe null e il link resterebbe visibile a tutta la bacheca.
-- Idempotente: si può rieseguire.
-- ============================================================

-- ---------- 1) chi può partecipare a una live ----------
create or replace function public.can_see_live(p_live_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and (
    public.is_staff() or exists (
      select 1 from public.live_events l
      where l.id = p_live_id
        and case l.audience
              when 'all'  then true
              when 'full' then not public.is_free_user()
              when 'free' then public.is_free_user()
              else false
            end
    )
  );
$$;
revoke all on function public.can_see_live(uuid) from public;
-- anche anon: la policy la valuta per chiunque legga la tabella; senza login risponde false.
grant execute on function public.can_see_live(uuid) to anon, authenticated, service_role;

-- ---------- 2) la bacheca ----------
insert into public.channels
  (id, name, description, type, category, category_icon, roles, can_post, position, pinned, free)
values (
  'link-zoom',
  'link-zoom',
  'Link per entrare nelle live su Zoom: compaiono 15 minuti prima dell''inizio',
  'bacheca',
  'Annunci',
  '📢',
  array['free','student','coach','mental_coach','admin'],
  array['admin'],
  2,
  false,
  true
)
on conflict (id) do nothing;

-- ---------- 3) lettura dei post: in 'link-zoom' solo le live a cui partecipi ----------
-- Stessa regola di prima (phase_free_channels / phase_rls_audit_fixes) più la
-- condizione sul pubblico della live, solo per questa bacheca.
drop policy if exists bacheca_read on public.bacheca_posts;
create policy bacheca_read on public.bacheca_posts for select using (
  (public.is_staff() or public.is_active_student())
  and exists (
    select 1 from public.channels c
    where c.id = bacheca_posts.channel_id and c.roles && public.my_audiences()
  )
  and (
    bacheca_posts.channel_id <> 'link-zoom'
    or bacheca_posts.live_event_id is null
    or public.can_see_live(bacheca_posts.live_event_id)
  )
);

-- ---------- 4) eliminando una live si elimina il suo link ----------
create or replace function public.live_delete_zoom_posts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.bacheca_posts
  where channel_id = 'link-zoom' and live_event_id = old.id;
  return old;
end;
$$;
revoke all on function public.live_delete_zoom_posts() from public, anon, authenticated;

drop trigger if exists trg_live_delete_zoom_posts on public.live_events;
create trigger trg_live_delete_zoom_posts
  before delete on public.live_events
  for each row execute function public.live_delete_zoom_posts();
