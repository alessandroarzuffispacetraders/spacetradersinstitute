-- Anteprima pubblica della versione gratuita, per la pagina di login (anche
-- senza account): corsi gratuiti con locandina, numero e titoli delle lezioni.
-- Espone SOLO contenuti già gratuiti e pubblicati: niente video, niente utenti.
-- I video YouTube si leggono da public.youtube_videos (già pubblica).

create or replace function public.public_free_preview()
returns jsonb
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select coalesce(jsonb_agg(x order by x->>'position'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'title',      c.title,
      'position',   lpad(coalesce(c.position, 0)::text, 6, '0'),
      'poster_url', c.poster_url,
      'cover_url',  c.cover_url,
      'lessons',    (select count(*) from public.lessons l
                       join public.courses co on co.id = l.course_id
                      where co.category_id = c.id and l.published and co.published),
      'lesson_titles', (select coalesce(jsonb_agg(t.title), '[]'::jsonb) from (
                          select l.title from public.lessons l
                            join public.courses co on co.id = l.course_id
                           where co.category_id = c.id and l.published and co.published
                           order by co.position, l.position limit 5) t)
    ) as x
    from public.categories c
    where c.is_free and c.published
  ) s;
$function$;

revoke all on function public.public_free_preview() from public;
grant execute on function public.public_free_preview() to anon, authenticated;
