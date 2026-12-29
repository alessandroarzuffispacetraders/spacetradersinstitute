import { UserRole } from '../types'

export interface NavItem {
  label: string
  shortLabel?: string
  path: string
  icon: string
}

export type NavMode = 'use' | 'manage'

// ─── UTILIZZO ──────────────────────────────────────────────────────────────────
// Funzioni "d'uso" della piattaforma — uguali per tutti i ruoli (accesso completo).
// NB: Diario e Protocol Journal NON sono più qui: sono stati spostati nella
// sezione Profilo (ProfileModal → "Strumenti") per alleggerire la sidebar.
// Le route restano in AppRouter, quindi le pagine sono ancora raggiungibili.
const USE_NAV: NavItem[] = [
  { label: 'Dashboard', shortLabel: 'Home', path: '/student', icon: 'LayoutDashboard' },
  { label: 'Percorso', path: '/student/percorso', icon: 'Map' },
  { label: 'Videocorsi', shortLabel: 'Corsi', path: '/student/corsi', icon: 'BookOpen' },
  { label: 'Mental Coach', shortLabel: 'Mental', path: '/student/mental-coach', icon: 'Brain' },
  { label: 'Compiti', path: '/student/compiti', icon: 'ClipboardList' },
  { label: 'Community', path: '/student/chat', icon: 'MessageCircle' },
  { label: 'Live & Replay', shortLabel: 'Live', path: '/student/live', icon: 'Radio' },
  { label: 'Calendario', path: '/student/calendario', icon: 'CalendarDays' },
  { label: 'Progressi', path: '/student/progressi', icon: 'TrendingUp' },
  { label: 'Quant-Brain', shortLabel: 'Quant', path: '/student/spacequant', icon: 'QuantBrain' },
  // Visibile solo a chi rientra nel pubblico scelto dall'admin (research_has_access).
  { label: 'Institutional Research', shortLabel: 'Research', path: '/student/research', icon: 'Library' },
]
const USE_MOBILE_PRIMARY = ['/student', '/student/corsi', '/student/chat', '/student/live']

// ─── GESTIONE ──────────────────────────────────────────────────────────────────
// Calendario delle call e schede studente: comuni a tutto lo staff.
const CALLS_NAV: NavItem[] = [
  { label: 'Calendario', path: '/staff/calendario', icon: 'CalendarDays' },
  { label: 'Studenti', path: '/staff/studenti', icon: 'GraduationCap' },
]

// Strumenti gestionali per ciascun ruolo (esclusa la dashboard, gestita a parte).
const MANAGE_BY_ROLE: Record<UserRole, NavItem[]> = {
  student: [],
  coach: [
    ...CALLS_NAV,
    { label: 'Compiti', path: '/coach/review', icon: 'ClipboardList' },
    { label: 'Live', path: '/coach/live', icon: 'Radio' },
    { label: 'Segnalazioni', shortLabel: 'Segnal.', path: '/coach/segnalazioni', icon: 'AlertTriangle' },
  ],
  mental_coach: [
    ...CALLS_NAV,
    { label: 'Live', path: '/mental-coach/live', icon: 'Radio' },
    { label: 'Note', path: '/mental-coach/note', icon: 'FileText' },
    { label: 'Segnalazioni', shortLabel: 'Segnal.', path: '/mental-coach/segnalazioni', icon: 'AlertTriangle' },
  ],
  admin: [
    ...CALLS_NAV,
    { label: 'Utenti', path: '/admin/utenti', icon: 'Users' },
    { label: 'Contenuti', shortLabel: 'Contenuti', path: '/admin/contenuti', icon: 'Package' },
    { label: 'Programma', path: '/admin/programma', icon: 'Map' },
    { label: 'Segnalazioni', shortLabel: 'Segnal.', path: '/admin/segnalazioni', icon: 'AlertTriangle' },
    { label: 'Statistiche', shortLabel: 'Stats', path: '/admin/statistiche', icon: 'BarChart3' },
    { label: 'Canali', path: '/admin/chat', icon: 'MessageCircle' },
    { label: 'Research', path: '/admin/research', icon: 'Library' },
  ],
}

// Dashboard gestionale per ruolo + ordine di priorità (per chi ha più ruoli)
const MANAGE_HOME: Record<UserRole, string> = {
  admin: '/admin',
  coach: '/coach',
  mental_coach: '/mental-coach',
  student: '/student',
}
const MANAGE_PRIORITY: UserRole[] = ['admin', 'coach', 'mental_coach']

const ROLE_LABELS: Record<UserRole, string> = {
  student:      'Studente',
  coach:        'Coach',
  mental_coach: 'Mental Coach',
  admin:        'Admin',
}

export function getRoleLabel(role: UserRole): string {
  return ROLE_LABELS[role]
}

export function normalizeRoles(role: UserRole, roles?: UserRole[]): UserRole[] {
  return roles && roles.length > 0 ? roles : [role]
}

// Ha almeno un ruolo gestionale → vede il toggle e la modalità "Gestisci"
export function hasManagement(roles: UserRole[]): boolean {
  return roles.some(r => r === 'coach' || r === 'mental_coach' || r === 'admin')
}

export function getUseNav(): NavItem[] {
  return USE_NAV
}

export const USE_HOME = '/student'

// Home della modalità gestione, in base al ruolo gestionale di priorità più alta
export function getManageHome(roles: UserRole[]): string {
  const top = MANAGE_PRIORITY.find(r => roles.includes(r))
  return top ? MANAGE_HOME[top] : USE_HOME
}

// Voci gestione = Dashboard + unione deduplicata (per path) degli strumenti dei ruoli.
// Le "Segnalazioni" esistono per ogni ruolo (path diversi: /admin, /coach,
// /mental-coach) ma sono lo stesso concetto → ne teniamo UNA sola: la prima
// per priorità (admin > coach > mental), che per l'admin è la vista completa.
export function getManageNav(roles: UserRole[]): NavItem[] {
  const items: NavItem[] = [
    { label: 'Dashboard', shortLabel: 'Home', path: getManageHome(roles), icon: 'LayoutDashboard' },
  ]
  const seen = new Set(items.map(i => i.path))
  let hasSegnalazioni = false
  for (const role of MANAGE_PRIORITY) {
    if (!roles.includes(role)) continue
    for (const item of MANAGE_BY_ROLE[role]) {
      if (seen.has(item.path)) continue
      const isSegnalazioni = item.path.endsWith('/segnalazioni')
      if (isSegnalazioni && hasSegnalazioni) continue // una sola voce Segnalazioni
      if (isSegnalazioni) hasSegnalazioni = true
      seen.add(item.path)
      items.push(item)
    }
  }
  return items
}

export function getNavForMode(mode: NavMode, roles: UserRole[]): NavItem[] {
  return mode === 'manage' ? getManageNav(roles) : getUseNav()
}

export function getHomeForMode(mode: NavMode, roles: UserRole[]): string {
  return mode === 'manage' ? getManageHome(roles) : USE_HOME
}

// Config nav mobile per la modalità attiva: prime voci in barra, resto in "Altro"
export function getMobileNavConfig(mode: NavMode, roles: UserRole[]): { primary: NavItem[]; overflow: NavItem[] } {
  const items = getNavForMode(mode, roles)
  if (mode === 'use') {
    const primary  = USE_MOBILE_PRIMARY.map(p => items.find(i => i.path === p)).filter((i): i is NavItem => !!i)
    const overflow = items.filter(i => !USE_MOBILE_PRIMARY.includes(i.path))
    return { primary, overflow }
  }
  return { primary: items.slice(0, 4), overflow: items.slice(4) }
}
