import { ReactNode, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Circle, ExternalLink, Loader2, Lock, MessageCircle, Pencil, Plus } from 'lucide-react'
import { Btn, Chip, ErrorNote, Field, PersonAvatar, SIGNAL_STYLE, Sheet, Spinner, Tag, inputCls } from '../../components/calls/kit'
import { useAuth } from '../../context/AuthContext'
import { useCallsUi } from '../../context/CallsContext'
import { useCinemaMode } from '../../context/ThemeContext'
import { normalizeRoles } from '../../router/navConfig'
import { useJourney } from '../../lib/journey'
import { useMentalNotes } from '../../lib/coaching'
import {
  CallHistoryItem, CallKind, KIND, OUTCOME, StaffStudent, dateKey, dayDiff, difficultyInfo, fetchStudent, hhmm, isOver, program, relDay, shortDay,
  studentSignals, studentsOf, updateStudentCard, useStudentCard, whenLabel,
} from '../../lib/calls'

const fullDate = (iso: string | Date) => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })
const muted = { color: 'var(--ist-text-muted)' }

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="cal-card desk-panel rounded-3xl p-5 lg:p-4">
      <div className="flex items-center justify-between gap-3 mb-3 lg:mb-2 min-h-[32px] lg:min-h-[24px]"><h2 className="text-base lg:text-sm font-extrabold lg:font-semibold text-white">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

// Riassunto scritto a partire dagli esiti: andamento, temi ricorrenti, ultimi passi.
function buildSummary(s: StaffStudent, history: CallHistoryItem[]) {
  const done = history.filter(h => h.outcome === 'completed')
  const rated = done.filter(h => h.difficulty !== null)            // dalla più recente
  const areas = new Map<string, number>()
  rated.forEach(h => h.areas.forEach(a => areas.set(a, (areas.get(a) ?? 0) + 1)))
  const top = [...areas].sort((a, b) => b[1] - a[1]).slice(0, 5)
  const avg = (l: CallHistoryItem[]) => l.reduce((a, h) => a + (h.difficulty ?? 0), 0) / l.length
  let trend = ''
  if (rated.length >= 4) {
    const half = Math.min(3, Math.floor(rated.length / 2))
    const diff = avg(rated.slice(0, half)) - avg(rated.slice(half, half * 2))
    trend = diff >= 1.5 ? 'in aumento nelle ultime call' : diff <= -1.5 ? 'in calo nelle ultime call' : 'stabile'
  }
  const parts: string[] = []
  parts.push(done.length ? `${done.length} ${done.length === 1 ? 'call svolta' : 'call svolte'}${s.missed ? `, ${s.missed} ${s.missed === 1 ? 'saltata' : 'saltate'}` : ''}${s.postponed ? `, ${s.postponed} ${s.postponed === 1 ? 'rimandata' : 'rimandate'}` : ''}.` : 'Ancora nessuna call svolta.')
  if (rated.length) parts.push(`Difficoltà media ${avg(rated).toFixed(1).replace('.', ',')} su 10${trend ? `, ${trend}` : ''}.`)
  const nextSteps = done.find(h => h.next_steps)
  return { text: parts.join(' '), top, rated: rated.slice(0, 12).reverse(), nextSteps }
}

function EditCard({ s, onClose }: { s: StaffStudent; onClose: (saved: boolean) => void }) {
  const [f, setF] = useState({
    goals: s.goals ?? '', starting_point: s.starting_point ?? '', next_milestone: s.next_milestone ?? '',
    unlocked: s.unlocked_at ? dateKey(new Date(s.unlocked_at)) : '', program_days: String(s.program_days),
    planned_coaching: String(s.planned_coaching), planned_mental: String(s.planned_mental),
  })
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(p => ({ ...p, [k]: e.target.value }))
  const num = (v: string, min: number, max: number, old: number) => { const n = parseInt(v, 10); return Number.isNaN(n) ? old : Math.min(max, Math.max(min, n)) }
  const save = async () => {
    setBusy(true); setError(null)
    const patch: Record<string, unknown> = {
      goals: f.goals, starting_point: f.starting_point, next_milestone: f.next_milestone,
      program_days: num(f.program_days, 7, 730, s.program_days), planned_coaching: num(f.planned_coaching, 0, 200, s.planned_coaching), planned_mental: num(f.planned_mental, 0, 50, s.planned_mental),
    }
    if (f.unlocked && f.unlocked !== (s.unlocked_at ? dateKey(new Date(s.unlocked_at)) : '')) patch.unlocked_at = new Date(`${f.unlocked}T12:00`).toISOString()
    const r = await updateStudentCard(s.id, patch)
    setBusy(false)
    if (r.error) setError(r.error); else onClose(true)
  }
  return (
    <Sheet title="Piano e obiettivi" eyebrow={s.name} onClose={() => onClose(false)} footer={<>{error && <ErrorNote>{error}</ErrorNote>}<Btn onClick={save} busy={busy}>Salva</Btn></>}>
      <Field label="Punto di partenza"><textarea rows={2} value={f.starting_point} onChange={set('starting_point')} className={`${inputCls} resize-none`} placeholder="Esperienza, strumenti, tempo a disposizione" /></Field>
      <Field label="Obiettivi"><textarea rows={3} value={f.goals} onChange={set('goals')} className={`${inputCls} resize-none`} placeholder="Cosa vuole raggiungere entro fine percorso" /></Field>
      <Field label="Prossimo traguardo"><input value={f.next_milestone} onChange={set('next_milestone')} className={inputCls} placeholder="Es. primo backtest completo" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Sbloccato il"><input type="date" value={f.unlocked} onChange={set('unlocked')} className={inputCls} /></Field>
        <Field label="Durata (giorni)"><input type="number" inputMode="numeric" value={f.program_days} onChange={set('program_days')} className={inputCls} /></Field>
        <Field label="Coaching previsti"><input type="number" inputMode="numeric" value={f.planned_coaching} onChange={set('planned_coaching')} className={inputCls} /></Field>
        <Field label="Sessioni mental"><input type="number" inputMode="numeric" value={f.planned_mental} onChange={set('planned_mental')} className={inputCls} /></Field>
      </div>
    </Sheet>
  )
}

function Bar({ label, done, total, color }: { label: string; done: number; total: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between text-[13px] mb-1.5 lg:mb-1"><span style={muted}>{label}</span><span className="font-bold lg:font-semibold tabular-nums text-white">{done} di {total}</span></div>
      <div className="h-2 lg:h-1 rounded-full overflow-hidden" style={{ background: 'var(--ist-w8)' }}><div className="h-full rounded-full" style={{ width: `${total ? Math.min(100, (done / total) * 100) : 0}%`, background: color }} /></div>
    </div>
  )
}

function HistoryItem({ h, me }: { h: CallHistoryItem; me: string }) {
  const { openDetail, openOutcome } = useCallsUi()
  const k = KIND[h.kind]
  const missing = h.status === 'scheduled' && isOver(h)
  const o = h.outcome ? OUTCOME[h.outcome] : null
  // Correggibile da qui solo se la call aveva un solo studente.
  const canFix = h.can_report && !!h.outcome && studentsOf(h).length === 1
  const actions = <>
        {h.recording_url && <a href={h.recording_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 min-h-[40px] lg:min-h-0"><ExternalLink size={13} />Riepilogo</a>}
        {!h.outcome && missing && h.can_report && <button onClick={() => openOutcome(h)} className="min-h-[40px] lg:min-h-0">Segna l'esito</button>}
        {!h.outcome && !missing && <button onClick={() => openDetail(h)} className="min-h-[40px] lg:min-h-0">Dettagli</button>}
        {canFix && <button onClick={() => openOutcome(h, h)} className="min-h-[40px] lg:min-h-0">{h.host_id === me || h.notes ? 'Modifica' : 'Completa'}</button>}
  </>
  return (
    <article className="relative pl-6 pb-6 lg:pb-4 last:pb-0">
      <span className="absolute left-[5px] lg:left-[4px] top-4 bottom-0 w-px" style={{ background: 'var(--ist-w10)' }} />
      <span className="absolute left-0 top-1.5 w-[11px] h-[11px] lg:w-[9px] lg:h-[9px] rounded-full" style={{ background: k.color, boxShadow: '0 0 0 4px #0a0e17' }} />
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0 lg:flex lg:items-baseline lg:gap-2">
          <p className="text-sm lg:text-[13px] font-bold lg:font-semibold text-white">{shortDay(h.starts_at)}, {hhmm(h.starts_at)}</p>
          <p className="text-xs" style={muted}>{h.title || k.label}{h.host_name ? ` · ${h.host_name}` : ''} · {h.duration_minutes} min</p>
        </div>
        <span className="hidden lg:flex items-center gap-3 h-5 text-xs font-medium" style={{ color: 'var(--ist-accent-text)' }}>{actions}</span>
        {o ? <Tag {...o}>{o.label}</Tag> : missing ? <Tag color="#E9B949" bg="rgba(246,200,95,0.14)">Senza esito</Tag> : <Tag color="#7CBBD0" bg="rgba(124,187,208,0.15)">In programma</Tag>}
      </div>
      {h.agenda && !h.notes && <p className="text-sm lg:text-[13px] mt-2 lg:mt-1" style={muted}>{h.agenda}</p>}
      {h.difficulty !== null && (
        <p className="flex items-center gap-1.5 flex-wrap mt-2 lg:mt-1 text-xs" style={muted}>
          <span className="font-bold" style={{ color: difficultyInfo(h.difficulty).color }}>Difficoltà {h.difficulty}/10</span>
          {h.areas.map(a => <Tag key={a} color="var(--ist-text)" bg="var(--ist-w8)">{a}</Tag>)}
        </p>
      )}
      {h.notes && <p className="text-sm lg:text-[13px] leading-relaxed whitespace-pre-wrap mt-2 lg:mt-1 text-white/90">{h.notes}</p>}
      {h.next_steps && <p className="text-sm lg:text-[13px] mt-2 lg:mt-0.5 text-white/90"><b>Da fare:</b> {h.next_steps}</p>}
      <div className="flex lg:hidden gap-4 mt-1 text-[13px] font-semibold" style={{ color: 'var(--ist-accent-text)' }}>{actions}</div>
    </article>
  )
}

// Avanzamento nel percorso (video, attività, sessioni), in sola lettura.
function JourneyPanel({ s }: { s: StaffStudent }) {
  const { journey, loading } = useJourney(s.id, { hasPhoto: !!(s.avatar_url || s.avatar_preset), hasMentalCoach: !!s.mental_id })
  const [open, setOpen] = useState(false)
  return (
    <Panel title="Percorso sulla piattaforma" action={!loading && <button onClick={() => setOpen(o => !o)} className="text-[13px] font-semibold lg:text-xs min-h-[40px] lg:min-h-0" style={{ color: 'var(--ist-accent-text)' }}>{open ? 'Riduci' : 'Vedi tutto'}</button>}>
      {loading ? <Loader2 size={18} className="animate-spin" style={muted} /> : <>
        <p className="text-sm mb-3" style={muted}><b className="text-2xl lg:text-base font-black lg:font-semibold text-white tabular-nums">{journey.progress}%</b> · {journey.next ? <>prossimo passo: {journey.next.title}</> : 'completato'}</p>
        <div className="grid grid-cols-4 gap-2">
          {journey.phases.map(p => (
            <div key={p.id}>
              <div className="h-1.5 lg:h-1 rounded-full overflow-hidden mb-1.5" style={{ background: 'var(--ist-w8)' }}><div className="h-full rounded-full" style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%`, background: '#7CBBD0' }} /></div>
              <p className="text-[11px] font-semibold text-white">{p.label}</p><p className="text-[11px] tabular-nums" style={muted}>{p.done}/{p.total}</p>
            </div>
          ))}
        </div>
        {open && <div className="mt-4 flex flex-col gap-1">{journey.steps.map(st => (
          <p key={st.key} className="flex items-center gap-2 text-sm py-1" style={{ color: st.done ? 'var(--ist-text-muted)' : 'var(--ist-text)' }}>
            {st.done ? <CheckCircle2 size={15} className="flex-shrink-0" style={{ color: '#46D39A' }} /> : <Circle size={15} className="flex-shrink-0" style={muted} />}
            <span className="flex-1 min-w-0 truncate">{st.title}</span>{st.kind === 'videos' && st.total ? <span className="text-[11px] tabular-nums" style={muted}>{st.doneCount}/{st.total}</span> : null}
          </p>))}</div>}
      </>}
    </Panel>
  )
}

// Note del mental coach: le legge solo chi le scrive.
function PrivateNotes({ me, studentId }: { me: string; studentId: string }) {
  const { notes, addNote } = useMentalNotes(me, studentId)
  const [draft, setDraft] = useState(''); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState(false)
  const save = async () => { setBusy(true); const ok = await addNote(studentId, draft); setBusy(false); setFailed(!ok); if (ok) setDraft('') }
  return (
    <Panel title="Le tue note private" action={<Lock size={15} style={muted} />}>
      <p className="text-[13px] mb-3" style={muted}>Le vedi solo tu: né coach, né admin, né lo studente.</p>
      <textarea rows={2} value={draft} onChange={e => setDraft(e.target.value)} placeholder="Scrivi una nota" className={`${inputCls} resize-none`} />
      {failed && <p className="text-[13px] mt-2" style={{ color: '#FF6B7A' }}>Nota non salvata. Riprova.</p>}
      {draft.trim() && <Btn onClick={save} busy={busy} className="mt-2">Salva nota</Btn>}
      <div className="flex flex-col gap-3 mt-3">{notes.map(n => <div key={n.id}><p className="text-[11px] font-semibold" style={muted}>{fullDate(n.updated_at)}</p><p className="text-sm whitespace-pre-wrap text-white/90">{n.content}</p></div>)}</div>
    </Panel>
  )
}

// Scheda personale dello studente: numeri, segnali, riassunto e ogni call.
export default function StaffScheda() {
  useCinemaMode()
  const { studentId = '' } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { openForm } = useCallsUi()
  const { student: loaded, history, loading, error } = useStudentCard(studentId)
  const [local, setLocal] = useState(0)
  const [fresh, setFresh] = useState<StaffStudent | null>(null)
  const [editing, setEditing] = useState(false)
  const [filter, setFilter] = useState<'all' | CallKind>('all')

  // Dopo aver salvato piano e obiettivi, rilegge la scheda.
  useEffect(() => { setFresh(null) }, [loaded])
  useEffect(() => {
    if (!local) return
    void fetchStudent(studentId).then(s => { if (s) setFresh(s) })
  }, [local, studentId])

  const s = fresh ?? loaded
  const back = <button onClick={() => navigate('/staff/studenti')} className="inline-flex items-center gap-2 text-sm lg:text-[13px] font-semibold lg:font-medium min-h-[44px] lg:min-h-[28px]" style={{ color: 'rgba(255,255,255,0.7)' }}><ArrowLeft size={16} />Studenti</button>
  if (loading && !s) return <div className="cinema-page"><Spinner /></div>
  if (!s) return <div className="cinema-page cinema-px pt-8 flex flex-col gap-4 items-start">{back}<ErrorNote>{error ?? 'Scheda non disponibile: lo studente non è assegnato a te o non ha il piano completo.'}</ErrorNote></div>

  const p = program(s)
  const signals = studentSignals(s)
  const sum = buildSummary(s, history)
  const since = s.last_call_at ? -dayDiff(s.last_call_at) : null
  const isMental = s.mental_id === user?.id && !!user && normalizeRoles(user.role, user.roles).includes('mental_coach')
  const kinds = (Object.keys(KIND) as CallKind[]).filter(k => history.some(h => h.kind === k))
  const shown = filter === 'all' ? history : history.filter(h => h.kind === filter)
  const facts: [string, string, string][] = [
    ['Ultima call', since === null ? 'Mai' : since === 0 ? 'Oggi' : since === 1 ? 'Ieri' : `${since} giorni fa`, s.last_call_at ? shortDay(s.last_call_at) : 'nessuna call svolta'],
    ['Call svolte', String(s.calls_done), `${s.coaching_done} coaching · ${s.mental_done} mental`],
    ['Prossima call', s.next_call_at ? shortDay(s.next_call_at) : 'Da fissare', s.next_call_at ? `alle ${hhmm(s.next_call_at)}, ${relDay(s.next_call_at)}` : 'nessuna in programma'],
    ['Nell\'area privata dal', s.unlocked_at ? shortDay(s.unlocked_at) : 'Non registrato', s.unlocked_at ? `${s.unlocked_estimated ? 'data stimata' : new Date(s.unlocked_at).getFullYear()} · ${p.over ? 'percorso finito' : `settimana ${p.week} di ${p.weeks}`}` : 'aggiungila dal piano'],
  ]

  return (
    <div className="cinema-page pb-32 lg:pb-16">
      <section className="journey-hero">
        <div className="cinema-px pt-4 lg:pt-5 pb-6 lg:pb-4">
          {back}
          <div className="flex items-center gap-4 lg:gap-3 mt-2 lg:mt-1 flex-wrap">
            <span className="contents lg:hidden"><PersonAvatar p={s} size={64} /></span><span className="hidden lg:contents"><PersonAvatar p={s} size={42} /></span>
            <div className="flex-1 min-w-[200px]">
              <h1 className="text-[28px] lg:text-[22px] font-extrabold lg:font-bold tracking-tight leading-[1.05] text-white">{s.name}</h1>
              <p className="text-sm lg:text-[13px] mt-1 lg:mt-0.5" style={{ color: 'rgba(255,255,255,0.65)' }}>Coach {s.coach_name ?? 'da assegnare'} · Mental coach {s.mental_name ?? 'da assegnare'}</p>
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              <Btn icon={Plus} onClick={() => openForm({ people: [s.id] })} className="flex-1">Fissa una call</Btn>
              <Btn tone="soft" icon={MessageCircle} onClick={() => navigate('/student/chat', { state: { openDm: s.id, tab: 'direct' } })}>Scrivi</Btn>
            </div>
          </div>
        </div>
      </section>

      <div className="cinema-px flex flex-col gap-5 lg:gap-4">
        <div className="cal-card desk-panel rounded-3xl grid grid-cols-2 lg:grid-cols-4 overflow-hidden">
          {facts.map(([label, value, sub], i) => (
            <div key={label} className={`p-4 lg:px-4 lg:py-3 ${i % 2 ? 'border-l' : ''} ${i > 1 ? 'border-t lg:border-t-0' : ''} ${i === 2 ? 'lg:border-l' : ''}`} style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
              <p className="text-xs" style={muted}>{label}</p><p className="text-lg lg:text-[15px] font-extrabold lg:font-semibold text-white leading-tight mt-1 lg:mt-0.5">{value}</p><p className="text-xs mt-0.5" style={muted}>{sub}</p>
            </div>
          ))}
        </div>

        {signals.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {signals.map(x => x.action
              ? <button key={x.text} onClick={() => x.action === 'goals' ? setEditing(true) : openForm({ people: [s.id] })} className="min-h-[40px] lg:min-h-[28px] px-3.5 lg:px-2.5 rounded-xl lg:rounded-md text-[13px] lg:text-xs font-bold lg:font-semibold" style={{ color: SIGNAL_STYLE[x.level].color, background: SIGNAL_STYLE[x.level].bg }}>{x.text} →</button>
              : <span key={x.text} className="min-h-[40px] lg:min-h-[28px] inline-flex items-center px-3.5 lg:px-2.5 rounded-xl lg:rounded-md text-[13px] lg:text-xs font-bold lg:font-semibold" style={{ color: SIGNAL_STYLE[x.level].color, background: SIGNAL_STYLE[x.level].bg }}>{x.text}</span>)}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] gap-5 lg:gap-4 items-start">
          <div className="flex flex-col gap-5 lg:gap-4">
            <Panel title="In sintesi">
              <p className="text-sm lg:text-[13px] leading-relaxed text-white/90">{sum.text}</p>
              {sum.rated.length > 1 && (
                <div className="mt-4 lg:mt-3">
                  <div className="flex items-end gap-1.5 h-16 lg:h-12" role="img" aria-label={`Difficoltà nelle ultime call: ${sum.rated.map(h => h.difficulty).join(', ')} su 10`}>
                    {sum.rated.map(h => <span key={h.id} title={`${shortDay(h.starts_at)}: ${h.difficulty}/10`} className="flex-1 max-w-[32px] lg:max-w-[22px] rounded-t-md lg:rounded-t-[3px]" style={{ height: `${Math.max(6, (h.difficulty ?? 0) * 10)}%`, background: difficultyInfo(h.difficulty ?? 0).color }} />)}
                  </div>
                  <p className="text-[11px] mt-1.5" style={muted}>Difficoltà, dalla call più vecchia alla più recente</p>
                </div>
              )}
              {sum.top.length > 0 && <div className="mt-4 lg:mt-3"><p className="text-xs mb-2" style={muted}>Dove fa più fatica</p><div className="flex flex-wrap gap-2">{sum.top.map(([a, n]) => <Tag key={a} color="var(--ist-text)" bg="var(--ist-w8)">{a}{n > 1 ? ` ×${n}` : ''}</Tag>)}</div></div>}
              {sum.nextSteps && <p className="text-sm lg:text-[13px] mt-4 lg:mt-3 text-white/90"><b>Ultimi compiti dati:</b> {sum.nextSteps.next_steps} <span style={muted}>({shortDay(sum.nextSteps.starts_at)})</span></p>}
            </Panel>

            <Panel title="Tutte le call">
              {kinds.length > 1 && <div className="flex gap-2 lg:gap-1.5 flex-wrap mb-5 lg:mb-4"><Chip active={filter === 'all'} onClick={() => setFilter('all')}>Tutte</Chip>{kinds.map(k => <Chip key={k} active={filter === k} color={KIND[k].color} onClick={() => setFilter(k)}>{KIND[k].label}</Chip>)}</div>}
              {shown.length ? shown.map(h => <HistoryItem key={h.id} h={h} me={user?.id ?? ''} />) : <p className="text-sm" style={muted}>Qui compaiono le call con esito, difficoltà e note, dalla più recente.</p>}
            </Panel>
          </div>

          <div className="flex flex-col gap-5 lg:gap-4">
            <Panel title="Piano e obiettivi" action={<button onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 text-[13px] font-semibold lg:text-xs min-h-[40px] lg:min-h-0" style={{ color: 'var(--ist-accent-text)' }}><Pencil size={13} />Modifica</button>}>
              <div className="flex flex-col gap-3 mb-4">
                <Bar label="Coaching" done={s.coaching_done} total={s.planned_coaching} color={KIND.coaching.color} />
                <Bar label="Sessioni mental" done={s.mental_done} total={s.planned_mental} color={KIND.mental.color} />
                {p.end && <p className="text-[13px]" style={muted}>Fine percorso: <b className="text-white">{fullDate(p.end)}</b>{s.next_closing_at ? ` · call finale ${whenLabel(s.next_closing_at)}` : ''}</p>}
              </div>
              {([['Obiettivi', s.goals], ['Prossimo traguardo', s.next_milestone], ['Punto di partenza', s.starting_point]] as const).map(([l, v]) => (
                <div key={l} className="mb-3 last:mb-0"><p className="text-xs" style={muted}>{l}</p><p className="text-sm lg:text-[13px] whitespace-pre-wrap" style={{ color: v ? 'var(--ist-text)' : 'var(--ist-text-muted)' }}>{v || 'Da scrivere'}</p></div>
              ))}
            </Panel>
            {!isMental && <JourneyPanel s={s} />}
            {isMental && <PrivateNotes me={user!.id} studentId={s.id} />}
          </div>
        </div>
      </div>
      {editing && <EditCard s={s} onClose={saved => { setEditing(false); if (saved) setLocal(n => n + 1) }} />}
    </div>
  )
}
