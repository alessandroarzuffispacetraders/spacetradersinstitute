import { useEffect, useState } from 'react'
import { CalendarClock, Check, Link2, Lock, UserX, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import {
  AREAS, Call, CallHistoryItem, CallOutcome, KIND, OUTCOME, ReportInput, addDays, callTitle, dateKey, difficultyInfo, fetchStudent,
  fromKeys, relDay, studentsOf, submitOutcome, timeKey, whenLabel,
} from '../../lib/calls'
import { Btn, Chip, ErrorNote, Field, PersonAvatar, Sheet, inputCls } from './kit'

type NextPick = 'none' | '7' | '14' | 'custom'
interface Draft { outcome: CallOutcome | null; reports: Record<string, ReportInput>; next: NextPick; date: string; time: string; showLink: boolean }

const STAFF_ONLY = '_'
const emptyReport = (id: string | null): ReportInput => ({ student_id: id, outcome: 'completed', difficulty: 0, areas: [], notes: '', next_steps: '', recording_url: '' })

function newDraft(call: Call, previous?: CallHistoryItem | null): Draft {
  const ids = studentsOf(call).map(s => s.id)
  const base = addDays(new Date(call.starts_at), 7)
  const reports = Object.fromEntries((ids.length ? ids : [STAFF_ONLY]).map(id => [id, emptyReport(id === STAFF_ONLY ? null : id)]))
  // Correzione di un esito già scritto (dalla scheda, call con un solo studente).
  if (previous && ids.length === 1) {
    reports[ids[0]] = {
      student_id: ids[0], outcome: 'completed', difficulty: previous.difficulty ?? 0, areas: previous.areas,
      notes: previous.notes ?? '', next_steps: previous.next_steps ?? '', recording_url: previous.recording_url ?? '',
    }
  }
  return { outcome: previous?.outcome ?? null, reports, next: 'none', date: dateKey(base), time: timeKey(base), showLink: !!previous?.recording_url }
}

const ICON = { completed: Check, missed: UserX, postponed: CalendarClock }

function Difficulty({ report, kind, onChange }: { report: ReportInput; kind: Call['kind']; onChange: (p: Partial<ReportInput>) => void }) {
  const info = difficultyInfo(report.difficulty)
  const base = AREAS[kind === 'mental' ? 'mental' : 'coaching']
  const areas = [...base, ...report.areas.filter(a => !base.includes(a))]
  return (
    <>
      <Field label="Quanta difficoltà sta facendo?">
        <div className="flex items-center gap-4">
          <input type="range" min={0} max={10} step={1} value={report.difficulty} aria-label="Livello di difficoltà da 0 a 10" aria-valuetext={`${report.difficulty} su 10, ${info.label}`}
            onChange={e => onChange({ difficulty: Number(e.target.value) })} className="call-range flex-1"
            style={{ '--range-color': info.color, '--range-pct': `${report.difficulty * 10}%` } as React.CSSProperties} />
          <span className="w-[92px] text-right leading-tight">
            <span className="block text-2xl lg:text-lg font-black lg:font-bold tabular-nums" style={{ color: 'var(--ist-text)' }}>{report.difficulty}<span className="text-sm lg:text-xs font-bold lg:font-medium" style={{ color: 'var(--ist-text-muted)' }}>/10</span></span>
            <span className="block text-[11px] font-bold lg:font-medium" style={{ color: 'var(--ist-text-muted)' }}>{info.label}</span>
          </span>
        </div>
      </Field>
      {report.difficulty > 0 && (
        <Field label="Su cosa?" hint="anche più di una">
          <div className="flex flex-wrap gap-2 lg:gap-1.5">
            {areas.map(a => {
              const on = report.areas.includes(a)
              return <Chip key={a} active={on} color={info.color} onClick={() => onChange({ areas: on ? report.areas.filter(x => x !== a) : [...report.areas, a] })}>{a}</Chip>
            })}
          </div>
        </Field>
      )}
    </>
  )
}

// Com'è andata la call. Se ci sono più call in attesa restano in lista in alto
// e, salvata una, si passa alla successiva.
export default function OutcomeSheet({ queue, previous, drafts, viewerId, onClose, onSaved }: {
  queue: Call[]
  previous?: CallHistoryItem | null
  drafts: Map<string, unknown>
  viewerId: string
  onClose: () => void
  onSaved: (id: string, msg: string) => void
}) {
  const navigate = useNavigate()
  const [currentId, setCurrentId] = useState(queue[0]?.id)
  const call = queue.find(c => c.id === currentId) ?? queue[0]
  const [draft, setDraftState] = useState<Draft>(() => (drafts.get(call.id) as Draft) ?? newDraft(call, previous))
  const [nextAt, setNextAt] = useState<string | null | undefined>(undefined)  // undefined = non ancora noto
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const students = studentsOf(call)
  const solo = students.length === 1 ? students[0] : null

  // Cambio call: riprende la bozza lasciata a metà.
  useEffect(() => {
    setDraftState((drafts.get(call.id) as Draft) ?? newDraft(call, previous)); setError(null); setNextAt(undefined)
    if (!solo) { setNextAt(null); return }
    let active = true
    void fetchStudent(solo.id).then(s => {
      if (!active) return
      setNextAt(!s ? null : call.kind === 'mental' ? s.next_mental_at : call.kind === 'coaching' ? s.next_coaching_at : s.next_call_at)
    })
    return () => { active = false }
  }, [call.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const setDraft = (p: Partial<Draft>) => setDraftState(d => { const n = { ...d, ...p }; drafts.set(call.id, n); return n })
  const setReport = (id: string, p: Partial<ReportInput>) => setDraft({ reports: { ...draft.reports, [id]: { ...draft.reports[id], ...p } } })

  const { outcome } = draft
  const start = new Date(call.starts_at)
  const nextDate = draft.next === 'custom' ? fromKeys(draft.date, draft.time) : draft.next === 'none' ? null : addDays(start, Number(draft.next))
  const showNext = !previous && !!outcome && (outcome === 'postponed' || !nextAt) && nextAt !== undefined
  const nextInPast = showNext && !!nextDate && nextDate.getTime() < Date.now()

  const save = async () => {
    if (!outcome) return
    setBusy(true); setError(null)
    const r = await submitOutcome(call.id, outcome, Object.values(draft.reports), showNext && nextDate ? nextDate.toISOString() : null)
    setBusy(false)
    if (r.error) { setError(r.error); return }
    drafts.delete(call.id)
    onSaved(call.id, showNext && nextDate ? 'Esito salvato e prossima call fissata' : 'Esito salvato')
  }

  const reportFields = (id: string) => {
    const rep = draft.reports[id] ?? emptyReport(id === STAFF_ONLY ? null : id)
    const absent = rep.outcome === 'missed'
    return (
      <>
        {outcome === 'completed' && id !== STAFF_ONLY && !absent && <Difficulty report={rep} kind={call.kind} onChange={p => setReport(id, p)} />}
        <Field label="Note" hint={id === STAFF_ONLY ? 'le vede chi ha partecipato' : 'vanno nella scheda, le vede lo staff e non lo studente'}>
          <textarea value={rep.notes} onChange={e => setReport(id, { notes: e.target.value })} rows={3} maxLength={5000} className={`${inputCls} resize-none`}
            placeholder={outcome === 'missed' || absent ? 'Ha avvisato? Perché è saltata?' : outcome === 'postponed' ? 'Perché è stata rimandata?' : 'Cosa avete fatto, cosa è emerso'} />
        </Field>
        {outcome === 'completed' && !absent && (
          <Field label="Prossimi passi" hint="facoltativo">
            <input value={rep.next_steps} onChange={e => setReport(id, { next_steps: e.target.value })} maxLength={2000} className={inputCls} placeholder="Cosa deve fare entro la prossima call" />
          </Field>
        )}
      </>
    )
  }

  return (
    <Sheet title={callTitle(call, { id: viewerId, staff: true })} onClose={onClose} closeLabel="Più tardi"
      eyebrow={<>{previous ? 'Correggi esito' : 'Com\'è andata?'}{queue.length > 1 && ` · ${queue.length} da compilare`}</>}
      footer={<>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex gap-2">
          <Btn tone="soft" onClick={onClose}>{previous ? 'Annulla' : 'Più tardi'}</Btn>
          <Btn onClick={save} busy={busy} disabled={!outcome || nextInPast} icon={Check} className="flex-1">{!outcome ? 'Scegli l\'esito' : queue.length > 1 ? 'Salva e vai alla prossima' : 'Salva esito'}</Btn>
        </div>
      </>}>

      {queue.length > 1 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5">
          {queue.map(c => (
            <button key={c.id} type="button" onClick={() => setCurrentId(c.id)} aria-pressed={c.id === call.id} className="flex-shrink-0 text-left rounded-2xl lg:rounded-lg px-3.5 lg:px-2.5 py-2 lg:py-1.5 min-h-[48px] lg:min-h-0 max-w-[190px]"
              style={c.id === call.id ? { background: 'rgba(124,187,208,0.18)', boxShadow: 'inset 0 0 0 1px #7CBBD0' } : { background: 'var(--ist-w7)' }}>
              <span className="block text-[13px] lg:text-xs font-bold lg:font-semibold truncate" style={{ color: 'var(--ist-text)' }}>{callTitle(c, { id: viewerId, staff: true })}</span>
              <span className="block text-[11px]" style={{ color: 'var(--ist-text-muted)' }}>{whenLabel(c.starts_at)}</span>
            </button>
          ))}
        </div>
      )}

      <p className="flex items-center gap-2 text-sm lg:text-[13px] -mt-2" style={{ color: 'var(--ist-text-muted)' }}>
        <span className="w-2 h-2 rounded-full" style={{ background: KIND[call.kind].color }} />{KIND[call.kind].label} · {whenLabel(call.starts_at)} · {relDay(call.starts_at)}
      </p>

      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Esito della call">
        {(Object.keys(OUTCOME) as CallOutcome[]).map(o => {
          const Icon = ICON[o]; const on = outcome === o
          return (
            <button key={o} type="button" onClick={() => setDraft({ outcome: o, next: o === 'postponed' ? 'custom' : 'none' })} aria-pressed={on} className="rounded-2xl lg:rounded-lg min-h-[76px] lg:min-h-[40px] flex flex-col lg:flex-row items-center justify-center gap-1.5 lg:gap-2 transition-all active:scale-[0.97]"
              style={on ? { background: OUTCOME[o].bg, boxShadow: `inset 0 0 0 1.5px ${OUTCOME[o].color}`, color: 'var(--ist-text)' } : { background: 'var(--ist-w7)', color: 'var(--ist-text-muted)' }}>
              <Icon size={18} strokeWidth={2.3} style={{ color: OUTCOME[o].color }} /><span className="text-sm lg:text-[13px] font-bold lg:font-semibold">{OUTCOME[o].label}</span>
            </button>
          )
        })}
      </div>

      {outcome && (students.length > 1 ? students.map(s => {
        const absent = draft.reports[s.id]?.outcome === 'missed'
        return (
          <div key={s.id} className="rounded-3xl lg:rounded-xl p-4 lg:p-3.5 flex flex-col gap-4" style={{ background: 'var(--ist-w5)', border: '1px solid var(--ist-border)' }}>
            <div className="flex items-center gap-3">
              <PersonAvatar p={s} size={32} /><span className="flex-1 min-w-0 truncate font-bold text-sm" style={{ color: 'var(--ist-text)' }}>{s.name}</span>
              {outcome === 'completed' && <Chip active={absent} color="#FF6B7A" onClick={() => setReport(s.id, { outcome: absent ? 'completed' : 'missed' })}>Assente</Chip>}
            </div>
            {reportFields(s.id)}
          </div>
        )
      }) : reportFields(solo?.id ?? STAFF_ONLY))}

      {outcome && call.kind === 'mental' && (
        <button type="button" onClick={() => { onClose(); navigate('/mental-coach/note') }} className="flex items-start gap-2 text-left text-[13px] rounded-2xl lg:rounded-lg px-4 lg:px-3 py-3 lg:py-2 lg:text-xs" style={{ background: 'var(--ist-w5)', color: 'var(--ist-text-muted)' }}>
          <Lock size={14} className="mt-0.5 flex-shrink-0" /><span>Queste note le leggono anche coach e admin. Le cose personali scrivile nelle tue <b style={{ color: 'var(--ist-text)' }}>note private</b>.</span>
        </button>
      )}

      {outcome === 'completed' && solo && (draft.showLink ? (
        <Field label="Riepilogo o registrazione" hint="link Fathom, solo se lo studente è informato">
          <input type="url" inputMode="url" autoCapitalize="none" value={draft.reports[solo.id]?.recording_url ?? ''} onChange={e => setReport(solo.id, { recording_url: e.target.value })} placeholder="https://fathom.video/…" className={inputCls} />
        </Field>
      ) : (
        <button type="button" onClick={() => setDraft({ showLink: true })} className="self-start flex items-center gap-2 text-[13px] font-semibold min-h-[40px] lg:min-h-[24px]" style={{ color: 'var(--ist-accent-text)' }}><Link2 size={15} />Aggiungi link Fathom</button>
      ))}

      {outcome && nextAt && outcome !== 'postponed' && !previous && (
        <p className="text-sm rounded-2xl lg:rounded-lg px-4 lg:px-3 py-3 lg:py-2 lg:text-xs" style={{ background: 'rgba(70,211,154,0.10)', color: 'var(--ist-text)' }}>Prossima già in calendario: <b>{whenLabel(nextAt)}</b></p>
      )}
      {showNext && (
        <Field label={outcome === 'postponed' ? 'Nuova data' : outcome === 'missed' ? 'Recuperala' : 'Prossima call'} hint="lo studente riceve la notifica">
          <div className="flex flex-wrap gap-2 lg:gap-1.5">
            {outcome !== 'postponed' && <>
              <Chip active={draft.next === '7'} onClick={() => setDraft({ next: '7' })}>{whenLabel(addDays(start, 7).toISOString())}</Chip>
              <Chip active={draft.next === '14'} onClick={() => setDraft({ next: '14' })}>{whenLabel(addDays(start, 14).toISOString())}</Chip>
            </>}
            <Chip active={draft.next === 'custom'} onClick={() => setDraft({ next: 'custom' })}>{outcome === 'postponed' ? 'Scegli ora' : 'Altra data'}</Chip>
            <Chip active={draft.next === 'none'} onClick={() => setDraft({ next: 'none' })}>{outcome === 'postponed' ? 'Da decidere' : 'Non ora'}</Chip>
          </div>
          {draft.next === 'custom' && (
            <div className="grid grid-cols-2 gap-2">
              <input type="date" aria-label="Giorno" value={draft.date} onChange={e => setDraft({ date: e.target.value })} className={inputCls} />
              <input type="time" aria-label="Ora" step={300} value={draft.time} onChange={e => setDraft({ time: e.target.value })} className={inputCls} />
            </div>
          )}
          {nextInPast && <p className="flex items-center gap-2 text-[13px]" style={{ color: '#FF6B7A' }}><X size={14} />Questa data è già passata.</p>}
        </Field>
      )}
    </Sheet>
  )
}
