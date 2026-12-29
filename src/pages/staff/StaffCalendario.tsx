import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Radio } from 'lucide-react'
import LiveCalendar, { sameDate } from '../../components/ui/LiveCalendar'
import CallRow from '../../components/calls/CallRow'
import { PendingBanner } from '../../components/calls/TodayPanel'
import { Btn, Chip, ErrorNote, Spinner, inputCls } from '../../components/calls/kit'
import { useAuth } from '../../context/AuthContext'
import { useCallsUi } from '../../context/CallsContext'
import { useCinemaMode } from '../../context/ThemeContext'
import { normalizeRoles } from '../../router/navConfig'
import { addDays, callToEvent, cap, dayDiff, hhmm, isOver, longDay, useCallDirectory, useCalls } from '../../lib/calls'
import { LiveEvent, useLiveEvents } from '../../lib/live'

// Calendario dello staff: le proprie call (o anche quelle degli studenti
// seguiti; per l'admin tutte) insieme alle live della community.
export default function StaffCalendario() {
  useCinemaMode()
  const navigate = useNavigate()
  const { user } = useAuth()
  const me = user?.id ?? ''
  const isAdmin = !!user && normalizeRoles(user.role, user.roles).includes('admin')
  const { openForm, openDetail, openOutcomes } = useCallsUi()
  const [mine, setMine] = useState(true)
  const [person, setPerson] = useState('')
  const { calls: raw, loading, error } = useCalls(mine)
  const { people: directory } = useCallDirectory(isAdmin && !mine)
  const { events: lives } = useLiveEvents()
  const [selected, setSelected] = useState<Date>(new Date())
  const [params, setParams] = useSearchParams()

  const calls = useMemo(() => (person ? raw.filter(c => c.host_id === person || c.people.some(p => p.id === person)) : raw), [raw, person])
  const staff = useMemo(() => {
    // L'admin vede tutto lo staff, anche chi non ha ancora nessuna call.
    const m = new Map<string, string>()
    if (isAdmin) directory.forEach(p => { if (p.side === 'staff') m.set(p.id, p.name) })
    raw.forEach(c => { if (c.host_id && c.host_name) m.set(c.host_id, c.host_name) })
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [raw, directory, isAdmin])

  // Arrivo da una notifica: ?esiti=1 apre gli esiti, ?call=… quella call.
  const callParam = params.get('call'); const outcomesParam = params.get('esiti')
  useEffect(() => { if (outcomesParam) { openOutcomes(); setParams({}, { replace: true }) } }, [outcomesParam]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!callParam || loading) return
    const c = raw.find(x => x.id === callParam)
    if (c) openDetail(c)
    setParams({}, { replace: true })
  }, [callParam, loading]) // eslint-disable-line react-hooks/exhaustive-deps

  const viewer = { id: me, staff: true }
  const community = lives.filter(e => e.startsAt && e.status !== 'replay')
  const events: LiveEvent[] = [...calls.map(c => callToEvent(c, viewer)), ...community]
  const dayCalls = calls.filter(c => sameDate(new Date(c.starts_at), selected))
  const dayLives = community.filter(e => sameDate(new Date(e.startsAt!), selected))
  const upcoming = calls.filter(c => c.status === 'scheduled' && dayDiff(c.starts_at) >= 0 && !sameDate(new Date(c.starts_at), selected) && new Date(c.starts_at).getTime() > Date.now()).slice(0, 8)

  // Questa settimana (lun–dom)
  const monday = addDays(new Date(), -((new Date().getDay() + 6) % 7)); monday.setHours(0, 0, 0, 0)
  const week = calls.filter(c => { const t = new Date(c.starts_at); return t >= monday && t < addDays(monday, 7) })
  const minutes = week.filter(c => c.status === 'scheduled' || c.status === 'completed').reduce((a, c) => a + c.duration_minutes, 0)
  const stats: [string, string][] = [
    [String(week.filter(c => c.status === 'scheduled' && !isOver(c)).length), 'da fare'], [String(week.filter(c => c.status === 'completed').length), 'svolte'],
    [String(week.filter(c => c.status === 'scheduled' && isOver(c)).length), 'senza esito'], [`${Math.round(minutes / 6) / 10} h`.replace('.', ','), 'in totale'],
  ]

  return (
    <div className="cinema-page pb-32 lg:pb-16">
      <section className="journey-hero">
        <div className="cinema-px pt-8 lg:pt-7 pb-6 lg:pb-4 flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[34px] lg:text-[26px] font-extrabold lg:font-bold tracking-tight leading-[1.02] lg:leading-tight text-white">Calendario</h1>
            <p className="mt-2 lg:mt-0.5 text-sm lg:text-[13px]" style={{ color: 'rgba(255,255,255,0.65)' }}>Le tue call e le live, in un posto solo</p>
          </div>
          <Btn icon={Plus} onClick={() => openForm({ date: dayDiff(selected) >= 0 ? selected : undefined })}>Nuova call</Btn>
        </div>
      </section>

      <div className="cinema-px flex flex-col gap-6 lg:gap-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        <PendingBanner />

        <div className="flex items-center gap-2 lg:gap-1.5 flex-wrap">
          <Chip active={mine} onClick={() => { setMine(true); setPerson('') }}>Le mie</Chip>
          <Chip active={!mine} onClick={() => setMine(false)}>{isAdmin ? 'Tutto lo staff' : 'Anche dei miei studenti'}</Chip>
          {!mine && staff.length > 1 && (
            <select value={person} onChange={e => setPerson(e.target.value)} aria-label="Filtra per persona" className={`${inputCls} !w-auto !min-h-[40px] lg:!min-h-[30px] !py-1.5 lg:!py-0.5 lg:!text-xs !rounded-xl lg:!rounded-md`}>
              <option value="">Tutti</option>
              {staff.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
          <p className="hidden lg:flex items-center gap-4 ml-auto text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
            Questa settimana{stats.map(([v, l]) => <span key={l}><b className="font-semibold tabular-nums text-white">{v}</b> {l}</span>)}
          </p>
        </div>

        {loading ? <Spinner /> : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] gap-6 lg:gap-5 items-start">
            <div className="flex flex-col gap-4">
              <LiveCalendar events={events} selected={selected} onSelect={d => setSelected(d)} />
              <div className="cal-card rounded-3xl p-5 lg:hidden">
                <p className="text-sm font-bold text-white mb-3">Questa settimana</p>
                <div className="grid grid-cols-4 gap-2">
                  {stats.map(([v, l]) => <div key={l}><p className="text-xl font-black tabular-nums text-white">{v}</p><p className="text-[11px] leading-tight" style={{ color: 'rgba(255,255,255,0.55)' }}>{l}</p></div>)}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-6 lg:gap-5 order-first lg:order-none">
              <section>
                <h2 className="text-lg lg:text-[13px] font-extrabold lg:font-semibold text-white mb-3 lg:mb-2">{dayDiff(selected) === 0 ? `Oggi, ${cap(selected.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }))}` : longDay(selected)}</h2>
                <div className="call-list flex flex-col gap-2">
                  {dayCalls.map(c => <CallRow key={c.id} call={c} />)}
                  {dayLives.map(e => (
                    <button key={e.id} onClick={() => { if (e.eventType === 'live') navigate(`/student/live/${e.id}`) }} className="call-row rounded-2xl p-3 flex items-center gap-3 text-left">
                      <span className="w-1 lg:w-[3px] self-stretch rounded-full" style={{ background: '#7CBBD0' }} />
                      <span className="w-[52px] text-[15px] lg:text-[13px] font-extrabold lg:font-semibold tabular-nums text-white">{hhmm(e.startsAt!)}</span>
                      <span className="flex-1 min-w-0"><span className="block text-sm lg:text-[13px] font-bold lg:font-semibold truncate text-white">{e.title}</span><span className="block text-xs" style={{ color: 'var(--ist-text-muted)' }}>{e.eventType === 'reminder' ? 'Promemoria' : 'Live della community'}</span></span>
                      <Radio size={15} style={{ color: '#7CBBD0' }} />
                    </button>
                  ))}
                  {!dayCalls.length && !dayLives.length && (
                    <div className="call-row rounded-2xl px-4 py-4 flex items-center justify-between gap-3">
                      <p className="text-sm lg:text-[13px]" style={{ color: 'var(--ist-text-muted)' }}>Giornata libera.</p>
                      {dayDiff(selected) >= 0 && <button onClick={() => openForm({ date: selected })} className="text-sm lg:text-xs font-bold lg:font-semibold min-h-[40px] lg:min-h-0" style={{ color: 'var(--ist-accent-text)' }}>Fissa una call</button>}
                    </div>
                  )}
                </div>
              </section>
              {upcoming.length > 0 && (
                <section>
                  <h2 className="text-lg lg:text-[13px] font-extrabold lg:font-semibold text-white mb-3 lg:mb-2">In arrivo</h2>
                  <div className="call-list flex flex-col gap-2">{upcoming.map(c => <CallRow key={c.id} call={c} showDay />)}</div>
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
