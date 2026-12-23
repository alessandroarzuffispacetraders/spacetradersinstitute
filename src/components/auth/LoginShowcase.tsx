import { useEffect, useState } from 'react'
import { GraduationCap, MessagesSquare, Play, PlayCircle, Lock } from 'lucide-react'
import { supabase } from '../../lib/supabase'

// Vetrina della versione gratuita nella pagina di login (solo web).
// Dati pubblici: corsi gratuiti (RPC public_free_preview) e video YouTube
// (tabella youtube_videos). Se qualcosa non arriva, la sezione si nasconde.

export interface FreeCourse {
  title: string
  poster_url: string | null
  cover_url: string | null
  lessons: number
  lesson_titles: string[]
}

export interface PreviewVideo {
  youtube_id: string
  title: string
  url: string
  cover_url: string
}

export function useFreePreview() {
  const [courses, setCourses] = useState<FreeCourse[]>([])
  const [videos, setVideos] = useState<PreviewVideo[]>([])

  useEffect(() => {
    let cancelled = false
    supabase.rpc('public_free_preview').then(({ data }) => {
      if (!cancelled && Array.isArray(data)) setCourses(data as FreeCourse[])
    })
    supabase
      .from('youtube_videos')
      .select('youtube_id, title, url, cover_url')
      .order('video_date', { ascending: false })
      .limit(8)
      .then(({ data }) => {
        if (!cancelled && data) setVideos(data as PreviewVideo[])
      })
    return () => { cancelled = true }
  }, [])

  return { courses, videos }
}

const glass: React.CSSProperties = {
  background: 'linear-gradient(160deg, rgba(255,255,255,0.075), rgba(255,255,255,0.025))',
  border: '1px solid rgba(255,255,255,0.09)',
  boxShadow: '0 18px 40px rgba(0,0,0,0.35)',
}

const LOCKED = ['Percorso guidato', 'Live', 'Diario di trading', 'Mental coach']

export default function LoginShowcase({ courses, videos }: { courses: FreeCourse[]; videos: PreviewVideo[] }) {
  const course = courses[0]

  return (
    <div className="w-full flex flex-col gap-6">
      <div>
        <span
          className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] px-3 py-1 rounded-full"
          style={{ background: 'rgba(124,187,208,0.14)', color: '#9FD3E3', border: '1px solid rgba(124,187,208,0.28)' }}
        >
          🎁 Community gratuita
        </span>
        <h2 className="mt-4 text-3xl lg:text-[44px] font-extrabold text-white tracking-tight leading-[1.08]">
          Accedi alla community gratuita.<br />
          <span style={{ color: '#7CBBD0' }}>Dentro trovi già questo.</span>
        </h2>
        <p className="mt-3 text-[15px] max-w-lg" style={{ color: 'rgba(247,250,252,0.62)' }}>
          Ti registri in un minuto, senza carta: corso introduttivo, community e tutti i video completi da cui nascono i reel.
        </p>
      </div>

      {course && (
        <div className="rounded-[26px] p-3 flex gap-4 items-stretch" style={glass}>
          <div className="relative w-[112px] sm:w-[132px] flex-shrink-0 overflow-hidden rounded-[18px]" style={{ aspectRatio: '2 / 3', background: '#0a0e17' }}>
            {course.poster_url && (
              <img src={course.poster_url} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" draggable={false} />
            )}
            <div className="absolute inset-x-0 bottom-0 p-2.5" style={{ background: 'linear-gradient(to top, rgba(5,7,13,0.92), transparent)' }}>
              <p className="text-[11px] font-extrabold uppercase leading-tight text-white">{course.title}</p>
            </div>
          </div>
          <div className="flex-1 min-w-0 py-1.5 pr-2 flex flex-col">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: '#7CBBD0' }}>
              <GraduationCap size={14} strokeWidth={2.4} /> Corso sbloccato
            </div>
            <p className="mt-1 text-lg font-extrabold text-white leading-snug">{course.title}</p>
            <p className="text-xs mt-0.5" style={{ color: 'rgba(247,250,252,0.5)' }}>{course.lessons} lezioni video</p>
            <ul className="mt-3 flex flex-col gap-1.5">
              {course.lesson_titles.slice(0, 4).map((t, i) => (
                <li key={i} className="flex items-center gap-2 text-[13px] min-w-0" style={{ color: 'rgba(247,250,252,0.78)' }}>
                  <PlayCircle size={14} strokeWidth={2} className="flex-shrink-0" style={{ color: 'rgba(124,187,208,0.85)' }} />
                  <span className="truncate">{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {videos.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between mb-2.5">
            <p className="text-sm font-bold text-white">I video completi dei reel</p>
            <p className="text-[11px]" style={{ color: 'rgba(247,250,252,0.45)' }}>nel canale #video-youtube</p>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1 media-scroller" style={{ scrollbarWidth: 'none' }}>
            {videos.map(v => (
              <a
                key={v.youtube_id}
                href={v.url}
                target="_blank"
                rel="noopener noreferrer"
                className="media-card group flex-shrink-0 w-[188px]"
                style={{ scrollSnapAlign: 'start' }}
              >
                <div className="media-thumb relative overflow-hidden rounded-2xl" style={{ aspectRatio: '16 / 9', background: '#0a0e17' }}>
                  <img src={v.cover_url} alt="" loading="lazy" draggable={false} className="media-thumb-img w-full h-full object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: 'rgba(5,7,13,0.65)', border: '1px solid rgba(255,255,255,0.22)' }}>
                      <Play size={14} strokeWidth={2.5} fill="white" style={{ color: 'white', marginLeft: 2 }} />
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 text-[12px] font-semibold leading-snug line-clamp-2" style={{ color: 'rgba(247,250,252,0.82)' }}>{v.title}</p>
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        <div className="rounded-[22px] p-4" style={glass}>
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: '#7CBBD0' }}>
            <MessagesSquare size={14} strokeWidth={2.4} /> Community
          </div>
          <div className="mt-3 flex flex-col gap-2">
            <div className="self-start max-w-[92%] rounded-2xl rounded-tl-md px-3 py-2 text-[12.5px]" style={{ background: 'rgba(255,255,255,0.07)', color: 'rgba(247,250,252,0.85)' }}>
              Come capisco se la mia strategia ha un edge? 🤔
            </div>
            <div className="self-end max-w-[92%] rounded-2xl rounded-tr-md px-3 py-2 text-[12.5px]" style={{ background: 'linear-gradient(135deg, rgba(90,154,177,0.55), rgba(40,102,128,0.55))', color: '#fff' }}>
              Parti dal corso gratuito, poi chiedi pure qui 👇
            </div>
          </div>
          <p className="mt-3 text-[11px]" style={{ color: 'rgba(247,250,252,0.45)' }}>#generale-free · domande e confronto</p>
        </div>
        <div className="rounded-[22px] p-4" style={glass}>
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'rgba(247,250,252,0.55)' }}>
            <Lock size={13} strokeWidth={2.4} /> Con il coaching 1:1
          </div>
          <ul className="mt-3 flex flex-col gap-2">
            {LOCKED.map(l => (
              <li key={l} className="flex items-center justify-between text-[13px]" style={{ color: 'rgba(247,250,252,0.6)' }}>
                <span>{l}</span>
                <Lock size={12} strokeWidth={2.2} style={{ color: 'rgba(247,250,252,0.32)' }} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px]" style={{ color: 'rgba(247,250,252,0.45)' }}>Le vedi già dentro, si sbloccano con il percorso</p>
        </div>
      </div>
    </div>
  )
}
