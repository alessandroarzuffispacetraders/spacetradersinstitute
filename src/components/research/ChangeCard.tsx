import type { ReactNode } from 'react'
import { AlertTriangle, RefreshCcw } from 'lucide-react'
import Card from '../ui/Card'
import { formatDate, type MarketChange } from '../../lib/research'

// Card di una modifica di regole/metodologia (Market Changes): regola
// precedente → nuova regola (come un "diff"), date, impatto, backtest da
// ripetere, fonti. `cinema`: pannello scuro delle pagine studente; in admin
// resta la Card normale (segue il tema chiaro/scuro).

export const severityTone = (s: MarketChange['severity']) => s === 'high' ? '#FF6B7A' : s === 'medium' ? '#E8C46A' : '#7CBBD0'
export const severityLabel = (s: MarketChange['severity']) => s === 'high' ? 'alto' : s === 'medium' ? 'medio' : 'basso'

export default function ChangeCard({ change: c, footer, cinema = false }: { change: MarketChange; footer?: ReactNode; cinema?: boolean }) {
  const sev = severityTone(c.severity)
  const body = (
    <>
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full"
          style={{ color: sev, background: `${sev}14`, border: `1px solid ${sev}35` }}>
          <AlertTriangle size={10} strokeWidth={2.5} /> Impatto {severityLabel(c.severity)}
        </span>
        {c.retest_required && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full"
            style={{ color: '#F0A35E', background: 'rgba(240,163,94,0.12)', border: '1px solid rgba(240,163,94,0.3)' }}>
            <RefreshCcw size={10} strokeWidth={2.5} /> Backtest da ripetere
          </span>
        )}
        <span className="text-[11px] ml-auto rq-num" style={{ color: 'var(--ist-text-dim)' }}>{formatDate(c.published_at ?? c.created_at)}</span>
      </div>
      <h3 className="text-[15px] lg:text-base font-semibold leading-snug" style={{ color: 'var(--ist-text)' }}>{c.title}</h3>
      {c.summary && <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>{c.summary}</p>}

      <div className="mt-3.5 rounded-xl overflow-hidden" style={{ border: '1px solid var(--ist-w8)' }}>
        <RuleLine sign="−" label="Regola precedente" text={c.previous_rule} tone="#FF6B7A" />
        <RuleLine sign="+" label="Nuova regola" text={c.new_rule} tone="#46D39A" />
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat label="Annunciata" value={c.announced_on} />
        <Stat label="In vigore dal" value={c.effective_on} />
        <Stat label="Ipotesi coinvolte" value={c.affected_hypothesis_ids.length ? String(c.affected_hypothesis_ids.length) : null} />
      </div>

      {c.sources.length > 0 && (
        <div className="mt-3 space-y-1">
          {c.sources.slice(0, 4).map(s => (
            <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="block text-[12px] truncate hover:underline" style={{ color: 'var(--ist-accent-text)' }}>
              {s.publisher ? `${s.publisher} — ` : ''}{s.title || s.url}
            </a>
          ))}
        </div>
      )}
      {footer}
    </>
  )
  if (cinema) return <div className="rq-panel p-4 sm:p-5 relative overflow-hidden" style={{ boxShadow: `inset 3px 0 0 ${sev}` }}>{body}</div>
  return <Card className="p-4 sm:p-5">{body}</Card>
}

function RuleLine({ sign, label, text, tone }: { sign: string; label: string; text: string; tone: string }) {
  return (
    <div className="flex gap-3 px-3.5 py-2.5 first:border-b" style={{ background: `${tone}0D`, borderColor: 'var(--ist-w8)' }}>
      <span className="rq-num text-[13px] font-bold leading-relaxed" style={{ color: tone }}>{sign}</span>
      <div className="min-w-0">
        <div className="text-[10px] font-bold uppercase tracking-[0.12em] mb-0.5" style={{ color: tone, opacity: 0.85 }}>{label}</div>
        <div className="text-[13px] leading-relaxed whitespace-pre-line" style={{ color: 'var(--ist-text)' }}>{text || '—'}</div>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-xl px-2.5 py-2" style={{ background: 'var(--ist-w6)' }}>
      <div className="text-[9.5px] font-bold uppercase tracking-[0.1em] truncate" style={{ color: 'var(--ist-text-dim)' }}>{label}</div>
      <div className="rq-num text-[12px] font-semibold mt-0.5 truncate" style={{ color: value ? 'var(--ist-text)' : 'var(--ist-text-dim)' }}>{value || '—'}</div>
    </div>
  )
}
