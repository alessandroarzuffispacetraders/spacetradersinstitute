// Chi riceve le notifiche di una live e dove porta il tocco.
// Regola: i paganti ricevono solo quello che è per loro, i gratuiti solo quando
// sono compresi nel pubblico della live.

export type Tier = 'full' | 'free'

export interface LiveTarget {
  id: string
  event_type: string     // 'live' | 'reminder'
  audience: string       // 'all' | 'full' | 'free'
  is_external: boolean
  zoom_url: string | null
}

// Bacheca dove il cron posta il link Zoom 15 minuti prima (phase_link_zoom.sql):
// ognuno ci vede solo i link delle live a cui può partecipare.
export const ZOOM_BOARD_URL = '/student/chat?c=link-zoom'

export const hasZoomLink = (l: LiveTarget) => l.is_external && !!l.zoom_url?.trim()

// Gruppi di studenti che ricevono le notifiche. I promemoria del calendario
// vanno solo ai paganti: il calendario è una sezione per paganti.
export function tiersOf(l: LiveTarget): Tier[] {
  if (l.event_type === 'reminder') return ['full']
  if (l.audience === 'full') return ['full']
  if (l.audience === 'free') return ['free']
  return ['full', 'free']
}

// Dove porta il tocco. I gratuiti non possono aprire la pagina della live
// (sezione per paganti): per le live su Zoom vanno alla bacheca Link Zoom.
// All'inizio di una live su Zoom ci vanno anche i paganti: sulla pagina della
// live il pulsante Zoom compare solo quando la live è segnata «in diretta».
export function urlFor(l: LiveTarget, kind: string, tier: Tier): string {
  if (l.event_type === 'reminder') return '/student/calendario'
  if (hasZoomLink(l) && (tier === 'free' || kind === 'start')) return ZOOM_BOARD_URL
  return `/student/live/${l.id}`
}
