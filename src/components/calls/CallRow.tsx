import { Video } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useCallsUi } from '../../context/CallsContext'
import { Call, KIND, OUTCOME, callTitle, canJoin, hhmm, isOver, shortDay } from '../../lib/calls'
import { Btn, Tag } from './kit'

// Una call in elenco: orario, con chi, e la sola azione che serve adesso
// (entrare, oppure segnare l'esito).
export default function CallRow({ call, showDay }: { call: Call; showDay?: boolean }) {
  const { user } = useAuth()
  const { isStaff, openDetail, openOutcome } = useCallsUi()
  const k = KIND[call.kind]
  const missing = call.status === 'scheduled' && isOver(call)
  const other = isStaff && call.host_id !== user?.id && call.host_name
  return (
    <div role="button" tabIndex={0} onClick={() => openDetail(call)} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) openDetail(call) }}
      className="call-row rounded-2xl p-3 flex items-center gap-3 cursor-pointer" style={{ opacity: call.status === 'scheduled' ? 1 : 0.7 }}>
      <span className="w-1 lg:w-[3px] self-stretch rounded-full flex-shrink-0" style={{ background: k.color }} />
      <span className={`${showDay ? 'w-[68px]' : 'w-[52px]'} flex-shrink-0 whitespace-nowrap`}>
        {showDay && <span className="block text-[11px] font-semibold leading-tight" style={{ color: 'var(--ist-text-muted)' }}>{shortDay(call.starts_at)}</span>}
        <span className="block text-[15px] lg:text-[13px] font-extrabold lg:font-semibold tabular-nums" style={{ color: 'var(--ist-text)' }}>{hhmm(call.starts_at)}</span>
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm lg:text-[13px] font-bold lg:font-semibold truncate" style={{ color: 'var(--ist-text)' }}>{callTitle(call, { id: user?.id ?? '', staff: isStaff })}</span>
        <span className="block text-xs truncate" style={{ color: 'var(--ist-text-muted)' }}>{k.label} · {call.duration_minutes} min{other ? ` · ${call.host_name}` : ''}</span>
      </span>
      {call.status !== 'scheduled' ? <Tag {...OUTCOME[call.status]}>{OUTCOME[call.status].label}</Tag>
        : canJoin(call) && !missing ? <Btn href={call.meeting_url!} icon={Video} className="!min-h-[40px] lg:!min-h-[28px] !px-4 lg:!px-3 lg:!text-xs">Entra</Btn>
          : missing && call.can_report ? <span onClick={e => e.stopPropagation()}><Btn tone="soft" onClick={() => openOutcome(call)} className="!min-h-[40px] lg:!min-h-[28px] !px-4 lg:!px-3 lg:!text-xs">Esito</Btn></span>
            : missing ? <Tag color="#E9B949" bg="rgba(246,200,95,0.14)">Senza esito</Tag> : null}
    </div>
  )
}
