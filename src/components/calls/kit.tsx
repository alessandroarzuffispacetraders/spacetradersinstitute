import { CSSProperties, ReactNode, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, X, type LucideIcon } from 'lucide-react'
import { useVisibleViewport } from '../../lib/useKeyboardViewport'
import UserAvatar from '../ui/UserAvatar'

// Pezzi condivisi dalle schermate delle call: pannello, pulsanti, campi, chip.

// Dal basso su telefono, al centro su desktop. Con la tastiera aperta segue
// l'area davvero visibile, così il pulsante in fondo resta raggiungibile.
export function Sheet({ title, eyebrow, onClose, children, footer, closeLabel = 'Chiudi' }: {
  title: string; eyebrow?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; closeLabel?: string
}) {
  const vp = useVisibleViewport()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])
  return createPortal(
    <div className="call-overlay fixed inset-x-0 z-[150] flex items-end sm:items-center justify-center sm:p-4"
      style={vp?.kbOpen ? { top: vp.top, height: vp.height } : { top: 0, bottom: 0 }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        className="call-sheet relative w-full sm:max-w-[520px] rounded-t-[28px] sm:rounded-2xl flex flex-col max-h-[92%] sm:max-h-[88vh]">
        <div className="flex items-start gap-3 px-5 pt-5 lg:pt-4 pb-3">
          <div className="flex-1 min-w-0">
            {eyebrow && <div className="text-[11px] font-bold uppercase tracking-[0.14em] lg:text-xs lg:font-semibold lg:normal-case lg:tracking-normal mb-1 lg:mb-0.5" style={{ color: 'var(--ist-accent-text)' }}>{eyebrow}</div>}
            <h2 className="text-xl lg:text-[17px] font-extrabold lg:font-bold tracking-tight leading-tight" style={{ color: 'var(--ist-text)' }}>{title}</h2>
          </div>
          <button onClick={onClose} aria-label={closeLabel} className="w-9 h-9 lg:w-7 lg:h-7 rounded-full lg:rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'var(--ist-w8)', color: 'var(--ist-text-muted)' }}><X size={16} /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-5 flex flex-col gap-5 lg:gap-4 [&>*]:shrink-0">{children}</div>
        {footer && <div className="px-5 pt-3 flex flex-col gap-2" style={{ borderTop: '1px solid var(--ist-border)', paddingBottom: vp?.kbOpen ? 12 : 'max(16px, env(safe-area-inset-bottom, 0px))' }}>{footer}</div>}
      </div>
    </div>, document.body)
}

export function Btn({ children, onClick, icon: Icon, tone = 'primary', busy, disabled, className = '', href }: {
  children: ReactNode; onClick?: () => void; icon?: LucideIcon; tone?: 'primary' | 'soft' | 'danger'; busy?: boolean; disabled?: boolean; className?: string; href?: string
}) {
  const style = tone === 'primary'
    ? { background: 'linear-gradient(135deg, #4E8EA6, #2C6C87)', color: '#fff' }
    : tone === 'danger' ? { background: 'rgba(255,107,122,0.12)', color: '#FF6B7A' } : { background: 'var(--ist-w8)', color: 'var(--ist-text)' }
  const cls = `inline-flex items-center justify-center gap-2 min-h-[44px] lg:min-h-[36px] px-5 lg:px-3.5 rounded-2xl lg:rounded-lg text-sm lg:text-[13px] font-bold lg:font-semibold whitespace-nowrap transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 ${className}`
  const inner = <>{busy ? <Loader2 size={16} className="animate-spin" /> : Icon ? <Icon size={16} strokeWidth={2.3} /> : null}{children}</>
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer" className={cls} style={style} onClick={e => e.stopPropagation()}>{inner}</a>
  return <button type="button" onClick={onClick} disabled={disabled || busy} className={cls} style={style}>{inner}</button>
}

export function Chip({ active, onClick, children, color = '#7CBBD0', className = '' }: { active?: boolean; onClick?: () => void; children: ReactNode; color?: string; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`min-h-[40px] lg:min-h-[30px] px-3.5 lg:px-2.5 rounded-xl lg:rounded-md text-[13px] lg:text-xs font-semibold lg:font-medium transition-colors flex-shrink-0 ${className}`}
      style={active ? { background: `${color}2E`, color: 'var(--ist-text)', boxShadow: `inset 0 0 0 1px ${color}` } : { background: 'var(--ist-w7)', color: 'var(--ist-text-muted)' }}>
      {children}
    </button>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 lg:gap-1.5">
      <p className="text-[13px] lg:text-xs font-bold lg:font-semibold" style={{ color: 'var(--ist-text)' }}>{label}{hint && <span className="font-medium" style={{ color: 'var(--ist-text-muted)' }}> · {hint}</span>}</p>
      {children}
    </div>
  )
}

export const inputCls = 'w-full min-h-[44px] lg:min-h-[36px] rounded-2xl lg:rounded-lg px-4 lg:px-3 py-2.5 lg:py-1.5 lg:text-[13px] outline-none call-input'

export function Tag({ color, bg, children }: { color: string; bg: string; children: ReactNode }) {
  return <span className="call-tag inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold lg:font-semibold leading-snug whitespace-nowrap" style={{ color, background: bg, '--tag': color } as CSSProperties}>{children}</span>
}

export const SIGNAL_STYLE = {
  high: { color: '#FF6B7A', bg: 'rgba(255,107,122,0.13)' },
  medium: { color: '#E9B949', bg: 'rgba(246,200,95,0.14)' },
  info: { color: 'var(--ist-text-muted)', bg: 'var(--ist-w8)' },
}

export function PersonAvatar({ p, size = 36 }: { p: { name: string; avatar_url: string | null; avatar_preset: string | null }; size?: number }) {
  return <span data-inverted className="contents"><UserAvatar user={{ name: p.name, avatarUrl: p.avatar_url ?? undefined, avatarPreset: p.avatar_preset ?? undefined }} size={size} /></span>
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p role="alert" className="text-sm lg:text-[13px] rounded-2xl lg:rounded-lg px-4 lg:px-3 py-3 lg:py-2" style={{ color: '#FF6B7A', background: 'rgba(255,107,122,0.10)' }}>{children}</p>
}

export function Spinner() {
  return <div className="flex justify-center py-16"><Loader2 size={24} className="animate-spin" style={{ color: 'var(--ist-accent-text)' }} /></div>
}
