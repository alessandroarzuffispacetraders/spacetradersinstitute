import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Minus, Plus, Search } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { normalizeRoles } from '../../router/navConfig'
import {
  Call, CallKind, CallPerson, KIND, addDays, callConflicts, cap, dateKey, fetchCalls, fromKeys, saveCall, timeKey, useCallDirectory, whenLabel,
} from '../../lib/calls'
import { Btn, Chip, ErrorNote, Field, PersonAvatar, Sheet, inputCls } from './kit'

export interface CallFormInit { call?: Call; people?: string[]; date?: Date; kind?: CallKind }

const LINK_KEY = 'ist_call_link'
const ROLE = { student: 'Studente', coach: 'Coach', mental_coach: 'Mental coach', admin: 'Admin' }
const readLink = () => { try { return localStorage.getItem(LINK_KEY) ?? '' } catch { return '' } }

// Prossima mezz'ora libera da proporre come orario.
function defaultStart(date?: Date): Date {
  const now = new Date(); const d = new Date(date ?? now)
  if (!date || dateKey(date) === dateKey(now)) { d.setTime(now.getTime() + 60 * 60_000); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0) } else d.setHours(15, 0, 0, 0)
  return d
}

// Crea o modifica una call. Il tipo si capisce da solo da chi organizza e da
// chi partecipa; il link è quello usato l'ultima volta.
export default function CallForm({ init, onClose, onSaved }: { init: CallFormInit; onClose: () => void; onSaved: (msg: string) => void }) {
  const { user } = useAuth()
  const me = user?.id ?? ''
  const roles = user ? normalizeRoles(user.role, user.roles) : []
  const isAdmin = roles.includes('admin')
  const edit = init.call
  const { people: directory, loading, error: dirError } = useCallDirectory(true)

  const start = useMemo(() => edit ? new Date(edit.starts_at) : defaultStart(init.date), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [selected, setSelected] = useState<string[]>(edit ? edit.people.filter(p => p.id !== edit.host_id).map(p => p.id) : init.people ?? [])
  const [query, setQuery] = useState('')
  const [picking, setPicking] = useState(!edit && !init.people?.length)
  const [kindPick, setKindPick] = useState<CallKind | null>(edit?.kind ?? init.kind ?? null)
  const [date, setDate] = useState(dateKey(start))
  const [time, setTime] = useState(timeKey(start))
  const [duration, setDuration] = useState(edit?.duration_minutes ?? 60)
  const [weeks, setWeeks] = useState(1)
  const [link, setLink] = useState(edit ? edit.meeting_url ?? '' : readLink())
  const [title, setTitle] = useState(edit?.title ?? '')
  const [agenda, setAgenda] = useState(edit?.agenda ?? '')
  const [host, setHost] = useState<string>(edit?.host_id ?? me)
  const [conflicts, setConflicts] = useState<{ name: string; starts_at: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Primo uso su questo dispositivo: riprende il link dell'ultima call condotta.
  useEffect(() => {
    if (edit || link) return
    void fetchCalls(addDays(new Date(), -90), addDays(new Date(), 90), true).then(r => {
      const last = (r.data ?? []).filter(c => c.host_id === me && c.meeting_url).pop()
      if (last?.meeting_url) setLink(l => l || last.meeting_url!)
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Rubrica + chi è già nella call (anche se nel frattempo non più selezionabile).
  const everyone = useMemo(() => {
    const m = new Map<string, CallPerson>()
    edit?.people.forEach(p => m.set(p.id, p)); directory.forEach(p => m.set(p.id, p))
    return m
  }, [directory, edit])
  const chosen = selected.map(id => everyone.get(id)).filter((p): p is CallPerson => !!p)
  const students = chosen.filter(p => p.side === 'student')
  const hostRole = everyone.get(host)?.role
  const autoKind: CallKind = !students.length ? 'team' : hostRole === 'mental_coach' || (!isAdmin && !roles.includes('coach')) ? 'mental' : 'coaching'
  const allowed: CallKind[] = !students.length ? ['team'] : isAdmin ? ['coaching', 'mental', 'closing', 'team']
    : [...(roles.includes('coach') ? ['coaching' as const] : []), ...(roles.includes('mental_coach') ? ['mental' as const] : []), 'team',
      ...(edit && !['team'].includes(edit.kind) ? [edit.kind] : [])].filter((k, i, a) => a.indexOf(k) === i) as CallKind[]
  const kind = kindPick && allowed.includes(kindPick) ? kindPick : autoKind
  const when = fromKeys(date, time)

  // Sovrapposizioni: si controllano mentre si sceglie, senza bloccare.
  const peopleKey = [host, ...selected].sort().join(',')
  useEffect(() => {
    const at = fromKeys(date, time)
    if (!at || !selected.length) { setConflicts([]); return }
    let active = true
    const t = window.setTimeout(() => {
      void callConflicts([host, ...selected], at.toISOString(), duration, edit?.id ?? null, weeks).then(r => { if (active) setConflicts(r.data ?? []) })
    }, 350)
    return () => { active = false; window.clearTimeout(t) }
  }, [peopleKey, date, time, duration, weeks]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => { setSelected(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]); setQuery('') }
  const matches = directory.filter(p => p.id !== host && p.name.toLowerCase().includes(query.trim().toLowerCase()))
  const quickDays = Array.from({ length: 7 }, (_, i) => addDays(new Date(), i))

  const save = async () => {
    if (!when) { setError('Scegli giorno e ora'); return }
    setBusy(true); setError(null)
    const r = await saveCall({
      id: edit?.id ?? null, kind, title, agenda, startsAt: when.toISOString(), duration, meetingUrl: link,
      hostId: isAdmin ? host : null, people: selected, weeks: edit ? 1 : weeks,
    })
    setBusy(false)
    if (r.error) { setError(r.error); return }
    if (link.trim() && host === me) { try { localStorage.setItem(LINK_KEY, link.trim()) } catch { /* ignore */ } }
    onSaved(edit ? 'Call aggiornata' : weeks > 1 ? `${weeks} call fissate` : 'Call fissata')
  }

  return (
    <Sheet title={edit ? 'Modifica call' : 'Nuova call'} onClose={onClose} footer={<>
      {error && <ErrorNote>{error}</ErrorNote>}
      <Btn onClick={save} busy={busy} disabled={!selected.length || !when} icon={Check}>
        {!selected.length ? 'Scegli con chi' : edit ? 'Salva e avvisa' : `Fissa ${when ? whenLabel(when.toISOString()) : ''}${weeks > 1 ? ` × ${weeks}` : ''}`}
      </Btn>
    </>}>
      <Field label="Con chi">
        {chosen.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {chosen.map(p => (
              <button key={p.id} type="button" onClick={() => toggle(p.id)} aria-label={`Togli ${p.name}`} className="flex items-center gap-2 pl-1.5 pr-3 lg:pr-2.5 min-h-[40px] lg:min-h-[30px] rounded-full lg:rounded-lg text-[13px] lg:text-xs font-semibold" style={{ background: 'var(--ist-w8)', color: 'var(--ist-text)' }}>
                <PersonAvatar p={p} size={22} />{p.name}<span style={{ color: 'var(--ist-text-muted)' }}>×</span>
              </button>
            ))}
            {!picking && <Chip onClick={() => setPicking(true)}>+ Aggiungi</Chip>}
          </div>
        )}
        {picking && (
          <div className="rounded-2xl lg:rounded-lg overflow-hidden" style={{ background: 'var(--ist-w5)', border: '1px solid var(--ist-border)' }}>
            <label className="flex items-center gap-2 px-4 lg:px-3" style={{ borderBottom: '1px solid var(--ist-border)' }}>
              <Search size={15} style={{ color: 'var(--ist-text-muted)' }} />
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cerca per nome" className="flex-1 min-w-0 bg-transparent outline-none min-h-[44px] lg:min-h-[36px] lg:text-[13px]" style={{ color: 'var(--ist-text)' }} />
            </label>
            <div className="max-h-[216px] lg:max-h-[176px] overflow-y-auto p-1.5 lg:p-1">
              {loading && <p className="text-sm px-3 py-3" style={{ color: 'var(--ist-text-muted)' }}>Carico l'elenco…</p>}
              {!loading && matches.length === 0 && (
                <p className="text-sm px-3 py-3" style={{ color: 'var(--ist-text-muted)' }}>{dirError ?? (query ? 'Nessuno con questo nome.' : 'Nessuna persona disponibile. Gli studenti si assegnano da Admin → Utenti.')}</p>
              )}
              {matches.map(p => {
                const on = selected.includes(p.id)
                return (
                  <button key={p.id} type="button" onClick={() => toggle(p.id)} aria-pressed={on} className="w-full flex items-center gap-3 px-2.5 py-2 lg:py-1.5 rounded-xl lg:rounded-md text-left" style={on ? { background: 'rgba(124,187,208,0.16)' } : undefined}>
                    <PersonAvatar p={p} size={26} />
                    <span className="flex-1 min-w-0 truncate text-sm lg:text-[13px] font-semibold lg:font-medium" style={{ color: 'var(--ist-text)' }}>{p.name}</span>
                    <span className="text-xs" style={{ color: 'var(--ist-text-muted)' }}>{ROLE[p.role ?? 'student']}</span>
                    {on && <Check size={16} strokeWidth={2.6} style={{ color: 'var(--ist-accent-text)' }} />}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </Field>

      <Field label="Quando">
        <div className="flex gap-2 lg:gap-1.5 overflow-x-auto no-scrollbar -mx-5 px-5">
          {quickDays.map((d, i) => (
            <Chip key={i} active={date === dateKey(d)} onClick={() => setDate(dateKey(d))}>
              {i === 0 ? 'Oggi' : i === 1 ? 'Domani' : cap(d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' }))}
            </Chip>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="Giorno" className={inputCls} />
          <input type="time" value={time} step={300} onChange={e => setTime(e.target.value)} aria-label="Ora" className={inputCls} />
        </div>
        <div className="flex gap-2">
          {[30, 45, 60, 90].map(m => <Chip key={m} active={duration === m} onClick={() => setDuration(m)} className="flex-1 !px-1">{m} min</Chip>)}
        </div>
        {conflicts.length > 0 && (
          <p className="flex gap-2 text-[13px] lg:text-xs rounded-2xl lg:rounded-lg px-4 lg:px-3 py-3 lg:py-2" style={{ color: 'var(--ist-text)', background: 'rgba(246,200,95,0.13)' }}>
            <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" style={{ color: '#E9B949' }} />
            <span>Si sovrappone a un'altra call: {conflicts.slice(0, 3).map(c => `${c.name} (${whenLabel(c.starts_at)})`).join(', ')}. Puoi fissarla lo stesso.</span>
          </p>
        )}
      </Field>

      {!edit && (
        <Field label="Ripeti">
          <div className="flex items-center gap-2 flex-wrap">
            <Chip active={weeks === 1} onClick={() => setWeeks(1)}>Solo questa</Chip>
            <Chip active={weeks > 1} onClick={() => setWeeks(w => w > 1 ? w : 4)}>Ogni settimana</Chip>
            {weeks > 1 && (
              <span className="flex items-center gap-1 rounded-xl lg:rounded-md px-1" style={{ background: 'var(--ist-w7)', color: 'var(--ist-text)' }}>
                <button type="button" aria-label="Una settimana in meno" onClick={() => setWeeks(w => Math.max(2, w - 1))} className="w-10 h-10 lg:w-7 lg:h-[30px] flex items-center justify-center"><Minus size={15} /></button>
                <span className="text-sm lg:text-xs font-bold lg:font-semibold tabular-nums min-w-[56px] lg:min-w-[44px] text-center">{weeks} call</span>
                <button type="button" aria-label="Una settimana in più" onClick={() => setWeeks(w => Math.min(26, w + 1))} className="w-10 h-10 lg:w-7 lg:h-[30px] flex items-center justify-center"><Plus size={15} /></button>
              </span>
            )}
          </div>
        </Field>
      )}

      <Field label="Link della call" hint="Zoom, Meet…">
        <input type="url" inputMode="url" autoCapitalize="none" value={link} onChange={e => setLink(e.target.value)} placeholder="Incolla il link" className={inputCls} />
      </Field>

      {allowed.length > 1 && (
        <Field label="Tipo">
          <div className="flex gap-2 flex-wrap">
            {allowed.map(k => <Chip key={k} active={kind === k} color={KIND[k].color} onClick={() => setKindPick(k)}>{k === 'team' ? 'Gruppo' : KIND[k].label}</Chip>)}
          </div>
        </Field>
      )}

      {isAdmin && (
        <Field label="Chi la conduce" hint="gli verrà chiesto l'esito">
          <select value={host} onChange={e => { setHost(e.target.value); setSelected(s => s.filter(x => x !== e.target.value)) }} className={inputCls}>
            {[...everyone.values()].filter(p => p.side === 'staff').map(p => <option key={p.id} value={p.id}>{p.id === me ? `${p.name} (tu)` : p.name}</option>)}
            {!everyone.has(host) && <option value={host}>{edit?.host_name ?? user?.name}</option>}
          </select>
        </Field>
      )}

      <Field label="Argomento" hint="facoltativo, lo vede chi partecipa">
        {(kind === 'team' || title) && <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="Titolo, es. Allineamento settimanale" className={inputCls} />}
        <textarea value={agenda} onChange={e => setAgenda(e.target.value)} rows={2} maxLength={1000} placeholder="Di cosa parlate?" className={`${inputCls} resize-none`} />
      </Field>
    </Sheet>
  )
}
