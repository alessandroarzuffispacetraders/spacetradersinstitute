import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, Search } from 'lucide-react'
import { Chip, ErrorNote, PersonAvatar, SIGNAL_STYLE, Spinner, Tag } from '../../components/calls/kit'
import { useAuth } from '../../context/AuthContext'
import { useCinemaMode } from '../../context/ThemeContext'
import { normalizeRoles } from '../../router/navConfig'
import { StaffStudent, program, relDay, studentSignals, urgency, useStaffStudents, whenLabel } from '../../lib/calls'

type Filter = 'all' | 'follow' | 'nocall'

// Da computer: una riga per studente, tutto confrontabile a colpo d'occhio.
function StudentTable({ list, showCoach, onOpen }: { list: StaffStudent[]; showCoach: boolean; onOpen: (id: string) => void }) {
  const muted = { color: 'var(--ist-text-muted)' }
  const td = 'px-3 py-2 whitespace-nowrap'
  return (
    <div className="cal-card desk-panel hidden lg:block overflow-x-auto">
      <table className="w-full text-[13px] text-left tabular-nums">
        <thead>
          <tr className="text-xs" style={muted}>
            {['Studente', 'Settimana', 'Ultima call', 'Prossima call', 'Coaching', 'Mental', ...(showCoach ? ['Coach'] : []), 'Da seguire'].map(h => <th key={h} scope="col" className="px-3 first:pl-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {list.map(s => {
            const p = program(s); const sig = studentSignals(s)
            return (
              <tr key={s.id} onClick={() => onOpen(s.id)} className="cursor-pointer transition-colors hover:bg-white/[0.04]" style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                <td className={`${td} pl-4`}>
                  <button onClick={e => { e.stopPropagation(); onOpen(s.id) }} className="flex items-center gap-2.5 font-semibold text-white"><PersonAvatar p={s} size={26} /><span className="truncate max-w-[200px]">{s.name}</span></button>
                </td>
                <td className={td} style={muted}>{p.over ? 'Finito' : p.week > 0 ? <><span className="text-white">{p.week}</span> di {p.weeks}</> : '–'}</td>
                <td className={td} style={muted}>{s.last_call_at ? relDay(s.last_call_at) : 'mai'}</td>
                <td className={td} style={{ color: s.next_call_at ? '#fff' : 'var(--ist-text-muted)' }}>{s.next_call_at ? whenLabel(s.next_call_at) : 'da fissare'}</td>
                <td className={td} style={muted}><span className="text-white">{s.coaching_done}</span>/{s.planned_coaching}</td>
                <td className={td} style={muted}><span className="text-white">{s.mental_done}</span>/{s.planned_mental}</td>
                {showCoach && <td className={td} style={muted}>{s.coach_name ?? 'nessuno'}</td>}
                <td className="px-3 py-2"><span className="flex flex-wrap gap-1.5">{sig.slice(0, 2).map(x => <Tag key={x.text} {...SIGNAL_STYLE[x.level]}>{x.text}</Tag>)}</span></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// Le schede degli studenti seguiti (per l'admin, tutti): prima chi ha bisogno.
export default function StaffStudenti() {
  useCinemaMode()
  const navigate = useNavigate()
  const { user } = useAuth()
  const isAdmin = !!user && normalizeRoles(user.role, user.roles).includes('admin')
  const { students, loading, error } = useStaffStudents()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const follow = students.filter(s => urgency(s) >= 3)
  const nocall = students.filter(s => !s.next_call_at && s.status === 'active' && !program(s).over)
  const list = (filter === 'follow' ? follow : filter === 'nocall' ? nocall : students)
    .filter(s => s.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => urgency(b) - urgency(a) || a.name.localeCompare(b.name))

  return (
    <div className="cinema-page pb-32 lg:pb-16">
      <section className="journey-hero">
        <div className="cinema-px pt-8 lg:pt-7 pb-6 lg:pb-4">
          <h1 className="text-[34px] lg:text-[26px] font-extrabold lg:font-bold tracking-tight leading-[1.02] lg:leading-tight text-white">Studenti</h1>
          <p className="mt-2 lg:mt-0.5 text-sm lg:text-[13px]" style={{ color: 'rgba(255,255,255,0.65)' }}>
            {loading ? 'Carico le schede…' : `${students.length} ${students.length === 1 ? 'studente' : 'studenti'}${follow.length ? ` · ${follow.length} da seguire` : ''}`}
          </p>
        </div>
      </section>

      <div className="cinema-px flex flex-col gap-5 lg:gap-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex flex-col sm:flex-row gap-3">
          <label className="call-input flex items-center gap-2 rounded-2xl lg:rounded-lg px-4 lg:px-3 sm:w-72 lg:w-60"><Search size={16} style={{ color: 'var(--ist-text-muted)' }} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cerca studente" className="flex-1 min-w-0 bg-transparent outline-none min-h-[44px] lg:min-h-[32px] lg:text-[13px] text-white" />
          </label>
          <div className="flex gap-2 lg:gap-1.5 overflow-x-auto no-scrollbar items-center">
            <Chip active={filter === 'all'} onClick={() => setFilter('all')}>Tutti</Chip>
            <Chip active={filter === 'follow'} onClick={() => setFilter('follow')}>Da seguire · {follow.length}</Chip>
            <Chip active={filter === 'nocall'} onClick={() => setFilter('nocall')}>Senza prossima call · {nocall.length}</Chip>
          </div>
        </div>

        {loading ? <Spinner /> : list.length === 0 ? (
          <p className="call-row rounded-3xl px-5 py-10 text-center text-sm" style={{ color: 'var(--ist-text-muted)' }}>
            {students.length === 0 ? (isAdmin ? 'Nessuno studente con piano completo.' : 'Nessuno studente assegnato. Le assegnazioni si fanno da Admin → Utenti.') : 'Nessuno studente in questo elenco.'}
          </p>
        ) : (
          <>
          <StudentTable list={list} showCoach={isAdmin} onOpen={id => navigate(`/staff/studenti/${id}`)} />
          <div className="lg:hidden flex flex-col gap-3">
            {list.map(s => {
              const p = program(s); const sig = studentSignals(s)
              return (
                <button key={s.id} onClick={() => navigate(`/staff/studenti/${s.id}`)} className="call-row rounded-3xl p-4 flex items-center gap-4 text-left">
                  <PersonAvatar p={s} size={46} />
                  <span className="flex-1 min-w-0 flex flex-col gap-1.5">
                    <span className="flex items-baseline gap-2"><span className="text-[15px] font-bold text-white truncate">{s.name}</span>
                      {p.week > 0 && !p.over && <span className="text-xs whitespace-nowrap" style={{ color: 'var(--ist-text-muted)' }}>sett. {p.week} di {p.weeks}</span>}</span>
                    <span className="text-xs leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>
                      Ultima call {s.last_call_at ? relDay(s.last_call_at) : 'mai'} · {s.next_call_at ? `prossima ${whenLabel(s.next_call_at)}` : 'nessuna in programma'}
                      <br />Coaching {s.coaching_done}/{s.planned_coaching} · Mental {s.mental_done}/{s.planned_mental}{isAdmin && ` · ${s.coach_name ?? 'senza coach'}`}
                    </span>
                    {sig.length > 0 && <span className="flex flex-wrap gap-1.5">{sig.slice(0, 2).map(x => <Tag key={x.text} {...SIGNAL_STYLE[x.level]}>{x.text}</Tag>)}</span>}
                  </span>
                  <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ist-text-muted)' }} />
                </button>
              )
            })}
          </div>
          </>
        )}
      </div>
    </div>
  )
}
