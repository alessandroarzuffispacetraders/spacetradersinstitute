import { useNavigate } from 'react-router-dom'
import { ChevronRight, ClipboardCheck, Plus } from 'lucide-react'
import Card from '../ui/Card'
import { useCallsUi } from '../../context/CallsContext'
import { dayDiff, studentSignals, urgency, useCalls, useStaffStudents } from '../../lib/calls'
import CallRow from './CallRow'
import { Btn, PersonAvatar, SIGNAL_STYLE, Tag } from './kit'

export function PendingBanner() {
  const { pending, openOutcomes } = useCallsUi()
  if (!pending.length) return null
  return (
    <button onClick={openOutcomes} className="w-full flex items-center gap-3 p-4 lg:px-3.5 lg:py-2 rounded-3xl lg:rounded-lg text-left" style={{ background: 'rgba(246,200,95,0.09)', border: '1px solid rgba(246,200,95,0.24)' }}>
      <ClipboardCheck size={17} strokeWidth={2.3} className="flex-shrink-0" style={{ color: '#E9B949' }} />
      <span className="flex-1 min-w-0 lg:flex lg:items-baseline lg:gap-2">
        <span className="block text-sm lg:text-[13px] font-bold lg:font-semibold" style={{ color: 'var(--ist-text)' }}>{pending.length === 1 ? 'Una call da chiudere' : `${pending.length} call da chiudere`}</span>
        <span className="block text-xs" style={{ color: 'var(--ist-text-muted)' }}>Segna com'è andata, bastano pochi secondi</span>
      </span>
      <ChevronRight size={16} style={{ color: '#E9B949' }} />
    </button>
  )
}

// In cima alle dashboard di coach, mental coach e admin: cosa c'è oggi, cosa
// manca e chi seguire.
export default function TodayPanel() {
  const navigate = useNavigate()
  const { openForm } = useCallsUi()
  const { calls, loading, error } = useCalls(true)
  const { students } = useStaffStudents()
  const today = calls.filter(c => dayDiff(c.starts_at) === 0)
  const next = today.length ? null : calls.find(c => c.status === 'scheduled' && dayDiff(c.starts_at) > 0)
  const follow = students.filter(s => urgency(s) >= 10).sort((a, b) => urgency(b) - urgency(a)).slice(0, 4)

  return (
    <div className="flex flex-col gap-4 mb-6">
      <PendingBanner />
      <div className={`grid grid-cols-1 gap-4 ${follow.length ? 'lg:grid-cols-2' : ''}`}>
        <Card className="p-5 lg:!p-4">
          <div className="flex items-center justify-between gap-3 mb-4 lg:mb-3">
            <h3 className="text-base lg:text-sm font-extrabold lg:font-semibold" style={{ color: 'var(--ist-text)' }}>Le tue call di oggi</h3>
            <Btn icon={Plus} onClick={() => openForm()} className="!px-4 lg:!px-3">Nuova call</Btn>
          </div>
          <div className="call-list flex flex-col gap-2">
            {today.map(c => <CallRow key={c.id} call={c} />)}
            {error && !calls.length ? <p className="text-sm" style={{ color: 'var(--ist-text-muted)' }}>{error}</p> : !today.length && !loading && <p className="text-sm" style={{ color: 'var(--ist-text-muted)' }}>{next ? 'Oggi nessuna call. La prossima:' : 'Nessuna call in programma.'}</p>}
            {next && <CallRow call={next} showDay />}
          </div>
          <button onClick={() => navigate('/staff/calendario')} className="mt-3 lg:mt-2 min-h-[40px] lg:min-h-[28px] text-sm lg:text-xs font-semibold" style={{ color: 'var(--ist-accent-text)' }}>Apri il calendario</button>
        </Card>
        {follow.length > 0 && (
          <Card className="p-5 lg:!p-4">
            <h3 className="text-base lg:text-sm font-extrabold lg:font-semibold mb-4 lg:mb-3 min-h-[44px] lg:min-h-[36px] flex items-center" style={{ color: 'var(--ist-text)' }}>Studenti da seguire</h3>
            <div className="call-list flex flex-col gap-2">
              {follow.map(s => {
                const sig = studentSignals(s)[0]
                return (
                  <button key={s.id} onClick={() => navigate(`/staff/studenti/${s.id}`)} className="call-row rounded-2xl p-3 flex items-center gap-3 text-left">
                    <PersonAvatar p={s} size={28} />
                    <span className="flex-1 min-w-0 lg:flex lg:items-center lg:justify-between lg:gap-3">
                      <span className="block text-sm lg:text-[13px] font-bold lg:font-semibold truncate" style={{ color: 'var(--ist-text)' }}>{s.name}</span>
                      <Tag {...SIGNAL_STYLE[sig.level]}>{sig.text}</Tag>
                    </span>
                    <ChevronRight size={16} style={{ color: 'var(--ist-text-muted)' }} />
                  </button>
                )
              })}
            </div>
            <button onClick={() => navigate('/staff/studenti')} className="mt-3 lg:mt-2 min-h-[40px] lg:min-h-[28px] text-sm lg:text-xs font-semibold" style={{ color: 'var(--ist-accent-text)' }}>Tutti gli studenti</button>
          </Card>
        )}
      </div>
    </div>
  )
}
