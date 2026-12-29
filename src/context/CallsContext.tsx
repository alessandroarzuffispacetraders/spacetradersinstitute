import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2 } from 'lucide-react'
import { useAuth } from './AuthContext'
import { hasManagement, normalizeRoles } from '../router/navConfig'
import { Call, CallHistoryItem, PendingCall, fetchPending } from '../lib/calls'
import { CallsVersionContext } from './CallsVersion'
import CallForm, { CallFormInit } from '../components/calls/CallForm'
import CallDetail from '../components/calls/CallDetail'
import OutcomeSheet from '../components/calls/OutcomeSheet'

type Panel =
  | { type: 'form'; init: CallFormInit }
  | { type: 'detail'; call: Call }
  | { type: 'outcomes' }                                             // tutte quelle in attesa
  | { type: 'outcome'; call: Call; previous?: CallHistoryItem | null } // una precisa

interface CallsCtx {
  isStaff: boolean
  pending: PendingCall[]
  openForm: (init?: CallFormInit) => void
  openDetail: (call: Call) => void
  openOutcomes: () => void
  openOutcome: (call: Call, previous?: CallHistoryItem | null) => void
}
const Ctx = createContext<CallsCtx>({ isStaff: false, pending: [], openForm: () => {}, openDetail: () => {}, openOutcomes: () => {}, openOutcome: () => {} })
export const useCallsUi = () => useContext(Ctx)

const SNOOZE_KEY = 'ist_outcome_snooze'
const SNOOZE_MS = 2 * 60 * 60_000
function readSnooze(): { ids: string[]; until: number } {
  try { const s = JSON.parse(localStorage.getItem(SNOOZE_KEY) || ''); return Array.isArray(s.ids) ? s : { ids: [], until: 0 } } catch { return { ids: [], until: 0 } }
}
const isTyping = () => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) }

// Pannelli delle call disponibili ovunque nell'app + popup automatico degli
// esiti: compare un'ora dopo la fine di ogni call, con tutte quelle ancora da
// compilare. «Più tardi» lo rimanda di due ore, ma una nuova call lo riapre.
export function CallsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const isStaff = !!user && hasManagement(normalizeRoles(user.role, user.roles))
  const [version, setVersion] = useState(0)
  const [pending, setPending] = useState<PendingCall[]>([])
  const [panel, setPanel] = useState<Panel | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const drafts = useRef(new Map<string, unknown>())
  const panelRef = useRef(panel); panelRef.current = panel

  const changed = useCallback((msg?: string) => { setVersion(v => v + 1); if (msg) setToast(msg) }, [])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 2800)
    return () => window.clearTimeout(t)
  }, [toast])

  // Esiti in attesa: all'apertura, ogni minuto e quando si torna sull'app.
  useEffect(() => {
    if (!isStaff || !userId) { setPending([]); return }
    let active = true
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const { data } = await fetchPending()
      if (!active || !data) return
      setPending(data)
      const due = data.filter(c => c.due)
      const snooze = readSnooze()
      const isNew = due.some(c => !snooze.ids.includes(c.id))
      if (due.length && (isNew || Date.now() > snooze.until) && !panelRef.current && !isTyping()) setPanel({ type: 'outcomes' })
    }
    void check()
    const iv = window.setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => { active = false; window.clearInterval(iv); document.removeEventListener('visibilitychange', check) }
  }, [isStaff, userId, version])

  const close = useCallback(() => {
    if (panelRef.current?.type === 'outcomes') {
      try { localStorage.setItem(SNOOZE_KEY, JSON.stringify({ ids: pending.map(c => c.id), until: Date.now() + SNOOZE_MS })) } catch { /* ignore */ }
    }
    setPanel(null)
  }, [pending])

  const ui = useMemo<CallsCtx>(() => ({
    isStaff, pending,
    openForm: (init = {}) => setPanel({ type: 'form', init }),
    openDetail: call => setPanel({ type: 'detail', call }),
    openOutcomes: () => setPanel({ type: 'outcomes' }),
    openOutcome: (call, previous) => setPanel({ type: 'outcome', call, previous }),
  }), [isStaff, pending])

  const queue = panel?.type === 'outcome' ? [panel.call] : panel?.type === 'outcomes' ? pending : []
  const onOutcomeSaved = (id: string, msg: string) => {
    const left = pending.filter(c => c.id !== id)
    setPending(left)
    if (panel?.type === 'outcome' || left.length === 0) setPanel(null)
    changed(msg)
  }

  return (
    <CallsVersionContext.Provider value={version}>
      <Ctx.Provider value={ui}>
        {children}
        {panel?.type === 'form' && <CallForm init={panel.init} onClose={close} onSaved={msg => { setPanel(null); changed(msg) }} />}
        {panel?.type === 'detail' && (
          <CallDetail call={panel.call} viewer={{ id: userId, staff: isStaff }} onClose={close}
            onEdit={() => setPanel({ type: 'form', init: { call: panel.call } })}
            onReport={() => setPanel({ type: 'outcome', call: panel.call })}
            onCancelled={msg => { setPanel(null); changed(msg) }} />
        )}
        {queue.length > 0 && (
          <OutcomeSheet queue={queue} previous={panel?.type === 'outcome' ? panel.previous : null} drafts={drafts.current} viewerId={userId} onClose={close} onSaved={onOutcomeSaved} />
        )}
        {toast && createPortal(
          <div role="status" className="call-sheet fixed z-[160] left-1/2 -translate-x-1/2 flex items-center gap-2.5 rounded-full px-5 py-3 text-sm font-bold whitespace-nowrap"
            style={{ top: 'calc(env(safe-area-inset-top, 0px) + 14px)', color: 'var(--ist-text)', animation: 'call-fade 160ms ease' }}>
            <CheckCircle2 size={17} style={{ color: '#46D39A' }} />{toast}
          </div>, document.body)}
      </Ctx.Provider>
    </CallsVersionContext.Provider>
  )
}
