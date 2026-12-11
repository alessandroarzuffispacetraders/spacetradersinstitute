import type { CSSProperties, ReactNode } from 'react'
import { Loader2 } from 'lucide-react'

// Piccoli mattoni per il pannello admin di Institutional Research, con gli
// stessi stili delle altre pagine admin (AdminProgramma, AdminContenuti).

export const inputStyle: CSSProperties = {
  background: 'var(--ist-w7)', border: '1px solid var(--ist-w10)',
  borderRadius: 12, color: 'var(--ist-text)', outline: 'none', width: '100%',
}

export function Btn({ children, onClick, kind = 'secondary', disabled, busy, title, small = false, type = 'button' }: {
  children: ReactNode
  onClick?: () => void
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost'
  disabled?: boolean
  busy?: boolean
  title?: string
  small?: boolean
  type?: 'button' | 'submit'
}) {
  const style: CSSProperties = kind === 'primary'
    ? { background: 'linear-gradient(135deg, #5A9AB1, #286680)', color: '#fff' }
    : kind === 'danger'
      ? { background: 'rgba(255,107,122,0.1)', color: '#FF6B7A', border: '1px solid rgba(255,107,122,0.3)' }
      : kind === 'ghost'
        ? { color: 'var(--ist-text-muted)' }
        : { background: 'var(--ist-w6)', color: 'var(--ist-text)', border: '1px solid var(--ist-w10)' }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      title={title}
      className={`inline-flex items-center justify-center gap-1.5 font-semibold rounded-xl transition-opacity disabled:opacity-45 flex-shrink-0 ${small ? 'text-[11px] px-2.5 py-1.5' : 'text-xs px-3.5 py-2'}`}
      style={style}
    >
      {busy && <Loader2 size={12} className="animate-spin" />}
      {children}
    </button>
  )
}

export function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--ist-text-dim)' }}>{label}</span>
      {children}
      {hint && <span className="block text-[11px] mt-1" style={{ color: 'var(--ist-text-dim)' }}>{hint}</span>}
    </label>
  )
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`px-3 py-2 text-sm placeholder:text-[#56636F] ${props.className ?? ''}`} style={{ ...inputStyle, ...props.style }} />
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`px-3 py-2 text-sm leading-relaxed placeholder:text-[#56636F] ${props.className ?? ''}`} style={{ ...inputStyle, resize: 'vertical', ...props.style }} />
}

export function Select({ value, onChange, options, disabled }: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  disabled?: boolean
}) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled} className="px-3 py-2 text-sm" style={inputStyle}>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer py-1">
      <span
        role="switch"
        aria-checked={checked}
        tabIndex={0}
        onClick={() => onChange(!checked)}
        onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!checked) } }}
        className="relative mt-0.5 w-9 h-5 rounded-full flex-shrink-0 transition-colors"
        style={{ background: checked ? '#5A9AB1' : 'var(--ist-w10)' }}
      >
        <span className="absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all" style={{ left: checked ? 18 : 2 }} />
      </span>
      <span onClick={() => onChange(!checked)}>
        <span className="block text-sm" style={{ color: 'var(--ist-text)' }}>{label}</span>
        {hint && <span className="block text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{hint}</span>}
      </span>
    </label>
  )
}

export function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null
  return <p className="text-xs mt-2" style={{ color: '#FF6B7A' }}>{message}</p>
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-2xl px-4 py-3" style={{ background: 'var(--ist-w6)', border: '1px solid var(--ist-w8)' }}>
      <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--ist-text-dim)' }}>{label}</div>
      <div className="text-lg font-bold mt-0.5" style={{ color: 'var(--ist-text)' }}>{value}</div>
      {sub && <div className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{sub}</div>}
    </div>
  )
}

export const usd = (n: number | null | undefined) => `${(Number(n ?? 0)).toFixed(2)} $`
