import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useIsPreview } from './previewMode'
import type { LiveEvent } from './live'
import { useCallsVersion } from '../context/CallsVersion'

// ─── Call 1:1 e di gruppo (phase_calls.sql) ───────────────────────────────────
// Le tabelle non sono leggibili dal client: si passa solo dalle funzioni del
// database, che controllano il ruolo. Uno studente vede le proprie call, mai gli
// esiti; creare e modificare è riservato a coach, mental coach e admin.

export type CallKind = 'coaching' | 'mental' | 'closing' | 'team'
export type CallOutcome = 'completed' | 'missed' | 'postponed'
export type CallStatus = 'scheduled' | CallOutcome

export interface CallPerson {
  id: string
  name: string
  side: 'student' | 'staff'
  role?: 'student' | 'coach' | 'mental_coach' | 'admin'
  avatar_url: string | null
  avatar_preset: string | null
}

export interface Call {
  id: string
  kind: CallKind
  title: string | null
  agenda: string | null
  starts_at: string
  duration_minutes: number
  meeting_url: string | null
  host_id: string | null
  host_name: string | null
  status: CallStatus
  series_id: string | null
  can_edit: boolean
  can_report: boolean
  people: CallPerson[]
}

export interface PendingCall extends Call { due: boolean }

export interface CallHistoryItem extends Call {
  outcome: CallOutcome | null
  difficulty: number | null
  areas: string[]
  notes: string | null
  next_steps: string | null
  recording_url: string | null
  author_name: string | null
}

export interface StaffStudent {
  id: string
  name: string
  avatar_url: string | null
  avatar_preset: string | null
  status: 'active' | 'pending' | 'expired' | 'blocked' | null
  phase: string | null
  coach_id: string | null
  coach_name: string | null
  mental_id: string | null
  mental_name: string | null
  unlocked_at: string | null
  unlocked_estimated: boolean
  program_days: number
  planned_coaching: number
  planned_mental: number
  starting_point: string | null
  goals: string | null
  next_milestone: string | null
  calls_done: number
  coaching_done: number
  mental_done: number
  closing_done: boolean
  missed: number
  postponed: number
  last_call_at: string | null
  last_coaching_at: string | null
  last_mental_at: string | null
  next_call_at: string | null
  next_coaching_at: string | null
  next_mental_at: string | null
  next_closing_at: string | null
  last_difficulty: number | null
  last_areas: string[] | null
}

export const KIND: Record<CallKind, { label: string; color: string; bg: string }> = {
  coaching: { label: 'Coaching', color: '#5FD0A5', bg: 'rgba(95,208,165,0.15)' },
  mental: { label: 'Mental coach', color: '#B9A2FF', bg: 'rgba(185,162,255,0.16)' },
  closing: { label: 'Fine percorso', color: '#FF9F6B', bg: 'rgba(255,159,107,0.15)' },
  team: { label: 'Riunione', color: '#A9BDCE', bg: 'rgba(169,189,206,0.14)' },
}

export const OUTCOME: Record<CallOutcome, { label: string; color: string; bg: string }> = {
  completed: { label: 'Svolta', color: '#46D39A', bg: 'rgba(70,211,154,0.14)' },
  missed: { label: 'Saltata', color: '#FF6B7A', bg: 'rgba(255,107,122,0.14)' },
  postponed: { label: 'Rimandata', color: '#F6C85F', bg: 'rgba(246,200,95,0.14)' },
}

// Su cosa lo studente fa fatica (le voci cambiano per il mental coach).
export const AREAS: Record<'coaching' | 'mental', string[]> = {
  coaching: ['Metodo', 'Costruzione strategia', 'Codice e piattaforma', 'Backtest', 'Ottimizzazione', 'Portafoglio', 'Deploy a mercato', 'Gestione del rischio', 'Costanza', 'Poco tempo', 'Emotività'],
  mental: ['Costanza', 'Disciplina', 'Emotività', 'Fiducia', 'Gestione delle perdite', 'Impazienza', 'Organizzazione', 'Poco tempo', 'Motivazione'],
}

export function difficultyInfo(n: number): { label: string; color: string } {
  if (n === 0) return { label: 'Nessuna difficoltà', color: '#46D39A' }
  if (n <= 3) return { label: 'Lieve', color: '#7CD39A' }
  if (n <= 6) return { label: 'Media', color: '#F6C85F' }
  if (n <= 8) return { label: 'Alta', color: '#FF9F6B' }
  return { label: 'Molto alta', color: '#FF6B7A' }
}

// ─── Date ─────────────────────────────────────────────────────────────────────

const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const timeKey = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
export const fromKeys = (date: string, time: string): Date | null => {
  const d = new Date(`${date}T${time}`)
  return Number.isNaN(d.getTime()) ? null : d
}
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
export const shortDay = (iso: string | Date) => cap(new Date(iso).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }))
export const longDay = (iso: string | Date) => cap(new Date(iso).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }))
export const whenLabel = (iso: string) => `${shortDay(iso)} · ${hhmm(iso)}`
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

// Giorni di calendario tra oggi e una data (negativo = passata).
export function dayDiff(iso: string | Date): number {
  const a = new Date(iso); const b = new Date()
  return Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime() - new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime()) / DAY)
}
export function relDay(iso: string): string {
  const n = dayDiff(iso)
  if (n === 0) return 'oggi'
  if (n === 1) return 'domani'
  if (n === -1) return 'ieri'
  return n > 0 ? `tra ${n} giorni` : `${-n} giorni fa`
}

export const callEnd = (c: Call) => new Date(c.starts_at).getTime() + c.duration_minutes * 60_000
export const isOver = (c: Call) => callEnd(c) <= Date.now()
// Il pulsante «Entra» compare da 15 minuti prima fino a mezz'ora dopo la fine.
export const canJoin = (c: Call) => !!c.meeting_url && c.status === 'scheduled'
  && new Date(c.starts_at).getTime() - 15 * 60_000 <= Date.now() && callEnd(c) + 30 * 60_000 > Date.now()

export const studentsOf = (c: Call) => c.people.filter(p => p.side === 'student')
const listNames = (a: string[]) => a.length <= 2 ? a.join(' e ') : `${a[0]}, ${a[1]} +${a.length - 2}`

// Titolo visto dallo staff (il nome dello studente) o dallo studente (chi la conduce).
export function callTitle(c: Call, viewer: { id: string; staff: boolean }): string {
  if (c.title) return c.title
  if (!viewer.staff) {
    return `${c.kind === 'mental' ? 'Sessione mental coach' : c.kind === 'closing' ? 'Call di fine percorso' : c.kind === 'team' ? 'Call di gruppo' : 'Coaching'}${c.host_name ? ` con ${c.host_name}` : ''}`
  }
  const s = studentsOf(c)
  const names = (s.length ? s : c.people.filter(p => p.id !== viewer.id)).map(p => p.name)
  return names.length ? listNames(names) : KIND[c.kind].label
}

// La stessa call nella forma usata dal calendario delle live.
export function callToEvent(c: Call, viewer: { id: string; staff: boolean }): LiveEvent {
  return {
    id: c.id, title: callTitle(c, viewer), description: c.agenda ?? '', host: c.host_name ?? '',
    hostRole: c.kind === 'mental' ? 'mental_coach' : 'coach', status: 'upcoming', eventType: 'call', callKind: c.kind,
    isExternal: true, audience: 'all', notify: false, startsAt: c.starts_at, zoomUrl: c.meeting_url, liveEmbedUrl: null,
    replayVimeoId: null, durationMinutes: c.duration_minutes, accent: KIND[c.kind].color, accentEnd: '#0A3346', position: 0,
    ownerId: c.host_id, coverUrl: null, coverKeyword: null, coverStatus: null, coverUrlLight: null,
  }
}

// ─── Segnali: cosa richiede attenzione, calcolato dai dati ────────────────────

export interface Signal { level: 'high' | 'medium' | 'info'; text: string; action?: 'schedule' | 'goals' }

export function program(s: StaffStudent): { day: number; week: number; weeks: number; end: Date | null; over: boolean } {
  const weeks = Math.max(1, Math.floor(s.program_days / 7))
  if (!s.unlocked_at) return { day: 0, week: 0, weeks, end: null, over: false }
  const day = Math.max(1, 1 - dayDiff(s.unlocked_at))
  return { day, week: Math.min(weeks, Math.ceil(day / 7)), weeks, end: addDays(new Date(s.unlocked_at), s.program_days), over: day > s.program_days }
}

export function studentSignals(s: StaffStudent): Signal[] {
  const out: Signal[] = []
  if (s.status === 'blocked') return [{ level: 'info', text: 'Account bloccato' }]
  if (s.status === 'expired') return [{ level: 'info', text: 'Accesso scaduto' }]
  const p = program(s)
  if (p.over) {
    if (!s.closing_done && !s.next_closing_at) out.push({ level: 'medium', text: 'Percorso finito senza call finale', action: 'schedule' })
    else out.push({ level: 'info', text: 'Percorso concluso' })
    return out
  }
  if (!s.next_call_at) out.push({ level: 'high', text: 'Nessuna call in programma', action: 'schedule' })
  if ((s.last_difficulty ?? 0) >= 7) out.push({ level: 'high', text: `Difficoltà alta${s.last_areas?.length ? `: ${s.last_areas.slice(0, 2).join(', ')}` : ''}` })
  const since = s.last_call_at ? -dayDiff(s.last_call_at) : null
  if (since !== null && since > 14) out.push({ level: 'high', text: `Non fa una call da ${since} giorni` })
  else if (since === null && p.day > 7) out.push({ level: 'high', text: 'Nessuna call ancora svolta' })
  if (s.missed >= 2) out.push({ level: 'medium', text: `${s.missed} call saltate` })
  const expected = Math.floor(s.planned_coaching * (p.day / s.program_days))
  if (p.day > 0 && s.coaching_done < expected - 1) out.push({ level: 'medium', text: `In ritardo: ${s.coaching_done} coaching su ${expected} previsti a oggi` })
  if (s.planned_mental > 0 && p.week >= 6 && s.mental_done === 0 && !s.next_mental_at) out.push({ level: 'medium', text: 'Prima sessione mental da fissare' })
  if (p.weeks >= 4 && p.week === p.weeks - 1) out.push({ level: 'medium', text: 'Penultima settimana: controlla lacune, sessioni residue e obiettivi' })
  if (p.weeks >= 4 && p.week === p.weeks && !s.closing_done && !s.next_closing_at) out.push({ level: 'high', text: 'Ultima settimana: fissa la call finale', action: 'schedule' })
  if (!s.goals) out.push({ level: 'info', text: 'Obiettivi da scrivere', action: 'goals' })
  return out
}
const WEIGHT = { high: 10, medium: 3, info: 0 }
export const urgency = (s: StaffStudent) => studentSignals(s).reduce((a, x) => a + WEIGHT[x.level], 0)

// ─── Chiamate al database ─────────────────────────────────────────────────────

type Result<T> = { data: T | null; error: string | null }
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(name, args)
  if (!error) return { data: data as T, error: null }
  console.warn(`${name}:`, error.message)
  // PGRST202 = funzione assente (migrazione non ancora applicata).
  if (error.code === 'PGRST202') return { data: null, error: 'Le call non sono ancora attive sul database.' }
  // P0001 = messaggio scritto da noi nel database, già in italiano.
  return { data: null, error: error.code === 'P0001' ? error.message : 'Qualcosa non ha funzionato. Riprova.' }
}

export interface CallInput {
  id: string | null; kind: CallKind; title: string; agenda: string; startsAt: string; duration: number
  meetingUrl: string; hostId: string | null; people: string[]; weeks: number
}
export const saveCall = (i: CallInput) => rpc<string>('save_call', {
  p_id: i.id, p_kind: i.kind, p_title: i.title, p_agenda: i.agenda, p_starts_at: i.startsAt, p_duration: i.duration,
  p_meeting_url: i.meetingUrl, p_host: i.hostId, p_people: i.people, p_weeks: i.weeks,
})
export const cancelCall = (id: string, series: boolean) => rpc<number>('cancel_call', { p_id: id, p_series: series })
export const callConflicts = (people: string[], startsAt: string, duration: number, exclude: string | null, weeks: number) =>
  rpc<{ name: string; starts_at: string }[]>('call_conflicts', { p_people: people, p_starts_at: startsAt, p_duration: duration, p_exclude: exclude, p_weeks: weeks })

export interface ReportInput {
  student_id: string | null; outcome: CallOutcome; difficulty: number; areas: string[]
  notes: string; next_steps: string; recording_url: string
}
export const submitOutcome = (id: string, outcome: CallOutcome, reports: ReportInput[], nextStartsAt: string | null) =>
  rpc<string | null>('submit_call_outcome', { p_id: id, p_outcome: outcome, p_reports: reports, p_next_starts_at: nextStartsAt })
export const updateStudentCard = (id: string, patch: Record<string, unknown>) => rpc<null>('update_student_card', { p_student: id, p_patch: patch })
export const fetchPending = () => rpc<PendingCall[]>('pending_call_outcomes')
export const fetchCalls = (from: Date, to: Date, mine: boolean) =>
  rpc<Call[]>('list_calls', { p_from: from.toISOString(), p_to: to.toISOString(), p_mine: mine })
export const fetchStudent = async (id: string): Promise<StaffStudent | null> =>
  (await rpc<StaffStudent[]>('staff_students', { p_student: id })).data?.[0] ?? null

// ─── Hook ─────────────────────────────────────────────────────────────────────

// Carica e ricarica: quando una call cambia, e quando si torna sull'app.
function useRemote<T>(key: string, load: () => Promise<Result<T>>, empty: T, enabled = true) {
  const version = useCallsVersion()
  const [state, setState] = useState<{ data: T; loading: boolean; error: string | null }>({ data: empty, loading: enabled, error: null })
  const run = useCallback(load, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!enabled) { setState(s => ({ ...s, loading: false })); return }
    let active = true
    const go = () => run().then(r => {
      if (active) setState(s => ({ data: r.data ?? s.data, loading: false, error: r.error }))
    })
    void go()
    const onVisible = () => { if (document.visibilityState === 'visible') void go() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { active = false; document.removeEventListener('visibilitychange', onVisible) }
  }, [run, version, enabled])
  return state
}

function previewCalls(): Call[] {
  const at = (days: number, h: number) => { const d = addDays(new Date(), days); d.setHours(h, 0, 0, 0); return d.toISOString() }
  const mk = (id: string, kind: CallKind, starts_at: string, host_name: string): Call => ({
    id, kind, title: null, agenda: null, starts_at, duration_minutes: 60, meeting_url: null, host_id: null, host_name,
    status: 'scheduled', series_id: null, can_edit: false, can_report: false, people: [],
  })
  return [mk('pv-c1', 'coaching', at(1, 15), 'Coach Marco'), mk('pv-c2', 'mental', at(4, 18), 'Mental Coach Sara'), mk('pv-c3', 'coaching', at(8, 15), 'Coach Marco')]
}

// Da quattro mesi fa a otto mesi avanti.
export function useCalls(mine: boolean) {
  const preview = useIsPreview()
  const r = useRemote<Call[]>(`calls-${mine}`, () => fetchCalls(addDays(new Date(), -120), addDays(new Date(), 240), mine), [], !preview)
  const [fake] = useState(() => (preview ? previewCalls() : []))
  return { calls: preview ? fake : r.data, loading: r.loading, error: r.error }
}
export function useStaffStudents() {
  const r = useRemote<StaffStudent[]>('students', () => rpc<StaffStudent[]>('staff_students'), [])
  return { students: r.data, loading: r.loading, error: r.error }
}
export function useStudentCard(id: string) {
  const s = useRemote<StaffStudent[]>(`card-${id}`, () => rpc<StaffStudent[]>('staff_students', { p_student: id }), [])
  const h = useRemote<CallHistoryItem[]>(`hist-${id}`, () => rpc<CallHistoryItem[]>('student_call_history', { p_student: id }), [])
  return { student: s.data[0] ?? null, history: h.data, loading: s.loading || h.loading, error: s.error ?? h.error }
}
export function useCallDirectory(enabled: boolean) {
  const r = useRemote<CallPerson[]>('directory', () => rpc<CallPerson[]>('call_directory'), [], enabled)
  return { people: r.data, loading: r.loading, error: r.error }
}
