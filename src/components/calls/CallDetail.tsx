import { useState } from 'react'
import { CalendarPlus, ClipboardCheck, Clock, Pencil, Trash2, Video } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Call, KIND, OUTCOME, callToEvent, callTitle, canJoin, cancelCall, hhmm, isOver, longDay, relDay } from '../../lib/calls'
import { downloadIcs, googleCalendarUrl } from '../../lib/calendarExport'
import { isNativeApp } from '../../lib/nativeUi'
import { Btn, ErrorNote, PersonAvatar, Sheet, Tag } from './kit'

// Dettaglio di una call: per lo studente solo informazioni e link, per chi la
// organizza anche modifica, annullamento ed esito.
export default function CallDetail({ call, viewer, onClose, onEdit, onReport, onCancelled }: {
  call: Call; viewer: { id: string; staff: boolean }; onClose: () => void; onEdit: () => void; onReport: () => void; onCancelled: (msg: string) => void
}) {
  const navigate = useNavigate()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = call.status === 'scheduled'
  const started = new Date(call.starts_at).getTime() <= Date.now()
  const k = KIND[call.kind]
  const event = callToEvent(call, viewer)

  const cancel = async (series: boolean) => {
    setBusy(true); setError(null)
    const r = await cancelCall(call.id, series)
    setBusy(false)
    if (r.error) setError(r.error)
    else onCancelled((r.data ?? 1) > 1 ? `${r.data} call annullate` : 'Call annullata')
  }

  return (
    <Sheet title={callTitle(call, viewer)} eyebrow={<span style={{ color: k.color }}>{k.label}</span>} onClose={onClose} footer={
      confirm ? <>
        {error && <ErrorNote>{error}</ErrorNote>}
        <p className="text-sm" style={{ color: 'var(--ist-text)' }}>Annullare la call? Chi partecipa riceve una notifica.</p>
        <div className="flex gap-2 flex-wrap">
          <Btn tone="soft" onClick={() => setConfirm(false)}>Indietro</Btn>
          <Btn tone="danger" busy={busy} onClick={() => cancel(false)} className="flex-1">Annulla {call.series_id ? 'solo questa' : 'la call'}</Btn>
          {call.series_id && <Btn tone="danger" busy={busy} onClick={() => cancel(true)} className="flex-1">Questa e le successive</Btn>}
        </div>
      </> : <>
        {call.meeting_url && open && !isOver(call) && <Btn href={call.meeting_url} icon={Video} tone={canJoin(call) ? 'primary' : 'soft'}>Entra nella call</Btn>}
        {call.can_report && open && started && <Btn icon={ClipboardCheck} onClick={onReport}>Segna l'esito</Btn>}
        {call.can_edit && open && (
          <div className="flex gap-2">
            <Btn tone="soft" icon={Pencil} onClick={onEdit} className="flex-1">Modifica o sposta</Btn>
            <Btn tone="danger" icon={Trash2} onClick={() => setConfirm(true)}>Annulla</Btn>
          </div>
        )}
      </>}>
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 lg:w-9 lg:h-9 rounded-2xl lg:rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: k.bg, color: k.color }}><Clock size={18} strokeWidth={2.3} /></span>
        <div>
          <p className="font-bold lg:text-sm lg:font-semibold" style={{ color: 'var(--ist-text)' }}>{longDay(call.starts_at)}</p>
          <p className="text-sm lg:text-[13px]" style={{ color: 'var(--ist-text-muted)' }}>{hhmm(call.starts_at)} – {hhmm(new Date(new Date(call.starts_at).getTime() + call.duration_minutes * 60_000).toISOString())} · {relDay(call.starts_at)}</p>
        </div>
        {call.status !== 'scheduled' && <span className="ml-auto"><Tag {...OUTCOME[call.status]}>{OUTCOME[call.status].label}</Tag></span>}
      </div>
      {call.agenda && <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--ist-text)' }}>{call.agenda}</p>}
      {open && !call.meeting_url && <p className="text-sm rounded-2xl lg:rounded-lg px-4 lg:px-3 py-3 lg:py-2 lg:text-[13px]" style={{ background: 'var(--ist-w6)', color: 'var(--ist-text-muted)' }}>{call.can_edit ? 'Manca il link: aggiungilo da Modifica.' : 'Il link per entrare arriva a breve.'}</p>}
      {call.people.length > 0 && (
        <div className="flex flex-col gap-1">
          {call.people.map(p => {
            const inner = <><PersonAvatar p={p} size={28} /><span className="flex-1 min-w-0 truncate text-sm lg:text-[13px] font-semibold lg:font-medium" style={{ color: 'var(--ist-text)' }}>{p.name}</span></>
            return viewer.staff && p.side === 'student'
              ? <button key={p.id} type="button" onClick={() => { onClose(); navigate(`/staff/studenti/${p.id}`) }} className="flex items-center gap-3 py-1.5 text-left min-h-[44px] lg:min-h-[36px]">{inner}<span className="text-xs font-semibold" style={{ color: 'var(--ist-accent-text)' }}>Apri scheda</span></button>
              : <div key={p.id} className="flex items-center gap-3 py-1.5 min-h-[44px] lg:min-h-[36px]">{inner}{p.id === call.host_id && <span className="text-xs" style={{ color: 'var(--ist-text-muted)' }}>Conduce</span>}</div>
          })}
        </div>
      )}
      {open && !isOver(call) && (
        <div className="flex gap-2 flex-wrap">
          <Btn tone="soft" icon={CalendarPlus} href={googleCalendarUrl(event) ?? undefined}>Google Calendar</Btn>
          {!isNativeApp() && <Btn tone="soft" icon={CalendarPlus} onClick={() => downloadIcs(event)}>Apple / Outlook</Btn>}
        </div>
      )}
    </Sheet>
  )
}
