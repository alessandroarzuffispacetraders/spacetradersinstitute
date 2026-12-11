import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bookmark, BookmarkCheck, GitBranch, Loader2 } from 'lucide-react'
import MediaThumb from '../media/MediaThumb'
import { researchCoverUrl } from '../../lib/researchCovers'
import {
  SCIENTIFIC_LABELS, SCIENTIFIC_TONE, RELATION_LABELS, EDITORIAL_LABELS,
  type ArticleListItem, type ScientificStatus, type TaxonomyItem, type EditorialStatus,
} from '../../lib/research'

// Componenti condivisi di Institutional Research. Le pagine dello studente sono
// "cinema" come i Videocorsi (copertine, righe a catalogo, banner); da desktop
// diventano più "quant": spigoli netti, numeri monospazio, registro a tabella.

export function Spinner() {
  return (
    <div className="flex justify-center py-16">
      <Loader2 size={22} className="animate-spin" style={{ color: 'var(--ist-accent-text)' }} />
    </div>
  )
}

export function StatusBadge({ status, small = false }: { status: ScientificStatus; small?: boolean }) {
  const tone = SCIENTIFIC_TONE[status]
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-semibold whitespace-nowrap ${small ? 'text-[10px] px-2 py-0.5' : 'text-[11px] px-2.5 py-1'}`}
      style={{ color: tone, background: `${tone}1A`, border: `1px solid ${tone}40` }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: tone }} />
      {SCIENTIFIC_LABELS[status]}
    </span>
  )
}

// Stato scientifico come testo con pallino (righe compatte, banner).
export function StatusText({ status, className = '' }: { status: ScientificStatus; className?: string }) {
  const tone = SCIENTIFIC_TONE[status]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`} style={{ color: tone }}>
      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: tone }} />
      {SCIENTIFIC_LABELS[status]}
    </span>
  )
}

export function EditorialBadge({ status }: { status: EditorialStatus }) {
  const tone = status === 'published' ? '#4CC38A' : status === 'review' ? '#E8C46A' : status === 'draft' ? '#A9B4C2' : status === 'approved' ? '#7CBBD0' : '#6B7480'
  return (
    <span className="inline-flex items-center rounded-full text-[10px] font-semibold px-2 py-0.5 whitespace-nowrap"
      style={{ color: tone, background: `${tone}14`, border: `1px solid ${tone}35` }}>
      {EDITORIAL_LABELS[status]}
    </span>
  )
}

export function Chip({ children, active = false, onClick, title }: { children: ReactNode; active?: boolean; onClick?: () => void; title?: string }) {
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      title={title}
      className={`inline-flex items-center gap-1 rounded-full text-[11px] font-medium px-2.5 py-1 whitespace-nowrap transition-colors ${onClick ? 'cursor-pointer' : ''}`}
      style={active
        ? { background: 'var(--ist-nav-active-bg)', color: 'var(--ist-accent-text)', border: '1px solid var(--ist-border-strong)' }
        : { background: 'var(--ist-w6)', color: 'var(--ist-text-muted)', border: '1px solid var(--ist-w8)' }}
    >
      {children}
    </Tag>
  )
}

export function ScoreRing({ score, size = 40 }: { score: number | null; size?: number }) {
  if (score == null) return null
  const r = size / 2 - 3
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(10, score)) / 10
  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }} title={`Priorità di ricerca ${score}/10 (non è una probabilità di profitto)`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ist-w8)" strokeWidth={3} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#5A9AB1" strokeWidth={3} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold" style={{ color: 'var(--ist-text)' }}>
        {Number(score).toFixed(1)}
      </span>
    </div>
  )
}

// Barra a segmenti (0–10): il "misuratore" quant della priorità di ricerca.
export function Segments({ value, count = 10, className = '', height = 'h-1.5' }: { value: number; count?: number; className?: string; height?: string }) {
  const v = Math.max(0, Math.min(10, value)) / 10 * count
  return (
    <div className={`grid gap-[3px] ${className}`} style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
      {Array.from({ length: count }, (_, i) => {
        const fill = Math.max(0, Math.min(1, v - i))
        return (
          <span key={i} className={`${height} rounded-[1px]`}
            style={{ background: fill > 0 ? `rgba(124,187,208,${0.3 + 0.7 * fill})` : 'rgba(255,255,255,0.07)' }} />
        )
      })}
    </div>
  )
}

export function ScoreBar({ score }: { score: number | null }) {
  if (score == null) return <span className="rq-num text-[12px]" style={{ color: 'var(--ist-text-dim)' }}>—</span>
  return (
    <div className="flex items-center gap-2.5" title={`Priorità di ricerca ${score}/10 (non è una probabilità di profitto)`}>
      <Segments value={score} className="w-[64px]" height="h-3" />
      <span className="rq-num text-[12px] font-semibold text-white">{Number(score).toFixed(1)}</span>
    </div>
  )
}

export function tagsOf(article: Pick<ArticleListItem, 'tags'>, byId: Map<string, TaxonomyItem>) {
  const all = (article.tags ?? []).map(t => ({ ...t, item: byId.get(t.taxonomy_id) })).filter(t => t.item) as { taxonomy_id: string; is_primary: boolean; item: TaxonomyItem }[]
  const primary = all.find(t => t.is_primary && t.item.dimension === 'mechanism')?.item ?? all.find(t => t.item.dimension === 'mechanism')?.item
  const of = (d: TaxonomyItem['dimension']) => all.filter(t => t.item.dimension === d).map(t => t.item)
  return { primary, mechanisms: of('mechanism'), participants: of('participant'), markets: of('market'), constraints: of('constraint'), frequency: of('frequency') }
}

// Copertina generata della ricerca (stesso grafico ovunque per la stessa ricerca).
export function articleCover(article: Pick<ArticleListItem, 'id' | 'tags'>, byId: Map<string, TaxonomyItem>, variant: 'card' | 'hero' = 'card') {
  return researchCoverUrl({ seed: article.id, mechanism: tagsOf(article, byId).primary?.slug, variant })
}

function ThumbTag({ children, tone = 'glass' }: { children: ReactNode; tone?: 'glass' | 'amber' }) {
  return (
    <span className="inline-flex items-center gap-1 text-[9px] lg:text-[10px] font-bold uppercase tracking-[0.12em] px-1.5 py-0.5 rounded max-w-[160px] truncate"
      style={tone === 'amber'
        ? { background: 'rgba(240,163,94,0.9)', color: '#1a0f05' }
        : { background: 'rgba(5,7,13,0.72)', color: '#fff', border: '1px solid rgba(255,255,255,0.14)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}>
      {children}
    </span>
  )
}

export function ResearchThumb({ article, byId, showScore = true, showTags = true, rounded = 'rounded-xl' }: {
  article: ArticleListItem
  byId: Map<string, TaxonomyItem>
  showScore?: boolean
  showTags?: boolean
  rounded?: string
}) {
  const t = tagsOf(article, byId)
  const isUpdate = article.relation_type !== 'new_mechanism'
  return (
    <MediaThumb
      imageUrl={articleCover(article, byId)}
      accent="#5A9AB1"
      showPlay={false}
      rounded={rounded}
      topLeft={showTags && (t.primary || isUpdate) ? <>
        {t.primary && <ThumbTag>{t.primary.label}</ThumbTag>}
        {isUpdate && <ThumbTag tone="amber"><GitBranch size={9} strokeWidth={3} /> Agg.</ThumbTag>}
      </> : undefined}
    >
      {showScore && article.overall_score != null && (
        <span className="absolute bottom-2 right-2 rq-num text-[10px] font-bold px-1.5 py-0.5 rounded"
          style={{ background: 'rgba(5,7,13,0.8)', color: '#fff', border: '1px solid rgba(124,187,208,0.35)' }}
          title="Priorità di ricerca (non è una probabilità di profitto)">
          P {Number(article.overall_score).toFixed(1)}
        </span>
      )}
    </MediaThumb>
  )
}

export function SaveButton({ saved, onToggle, glass = false, size = 17 }: { saved: boolean; onToggle: () => void; glass?: boolean; size?: number }) {
  const label = saved ? 'Rimuovi dai salvati' : 'Salva'
  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); onToggle() }}
      className={`flex-shrink-0 flex items-center justify-center transition-colors ${glass ? 'w-8 h-8 rounded-full' : 'w-8 h-8 rounded-xl hover:bg-white/[0.06]'}`}
      style={glass
        ? { background: 'rgba(5,7,13,0.66)', border: '1px solid rgba(255,255,255,0.16)', color: saved ? '#7CBBD0' : '#fff', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }
        : { color: saved ? 'var(--ist-accent-text)' : 'var(--ist-text-dim)' }}
      title={label}
      aria-label={label}
    >
      {saved ? <BookmarkCheck size={size} strokeWidth={2} /> : <Bookmark size={size} strokeWidth={2} />}
    </button>
  )
}

const researchHref = (id: string) => `/student/research/r/${id}`

// Card a catalogo (righe orizzontali, griglia dei salvati): copertina + titolo.
export function ResearchCard({ article, byId, saved, onToggleSave }: {
  article: ArticleListItem
  byId: Map<string, TaxonomyItem>
  saved?: boolean
  onToggleSave?: () => void
}) {
  const navigate = useNavigate()
  return (
    <div className="relative">
      <button type="button" onClick={() => navigate(researchHref(article.id))} className="media-card group w-full text-left">
        <ResearchThumb article={article} byId={byId} />
        <div className="mt-2 px-0.5">
          <p className="text-[13px] lg:text-sm font-semibold leading-snug line-clamp-2" style={{ color: 'var(--ist-text)' }}>{article.title}</p>
          <div className="mt-1 flex items-center gap-2 text-[11px] min-w-0">
            <StatusText status={article.scientific_status} />
            <span className="rq-num truncate" style={{ color: 'var(--ist-text-dim)' }}>{formatShort(article.published_at ?? article.created_at)}</span>
          </div>
        </div>
      </button>
      {onToggleSave && (
        <div className="absolute top-2 right-2">
          <SaveButton saved={!!saved} onToggle={onToggleSave} glass size={15} />
        </div>
      )}
    </div>
  )
}

export function formatShort(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getFullYear()).slice(2)}`
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// Registro delle ricerche. Desktop: tabella (ora, copertina, ricerca, stato,
// priorità). Telefono: righe con miniatura a sinistra.
const ROW_GRID = 'lg:grid lg:grid-cols-[56px_132px_minmax(0,1fr)_150px_112px_32px] lg:items-center lg:gap-5'

export function RegisterHeader({ timeLabel = 'Ora' }: { timeLabel?: string }) {
  return (
    <div className={`hidden ${ROW_GRID} px-4 py-2.5 border-b rq-hair rq-label`} style={{ background: 'rgba(124,187,208,0.03)' }}>
      <span>{timeLabel}</span><span /><span>Ricerca</span><span>Stato</span><span>Priorità</span><span />
    </div>
  )
}

export function RegisterDivider({ label, count }: { label: string; count?: number }) {
  return (
    <div className="flex items-center gap-3 px-3 lg:px-4 pt-4 pb-2">
      <span className="text-[11px] font-bold tracking-[0.06em]" style={{ color: 'var(--ist-text-muted)' }}>{label.charAt(0).toUpperCase() + label.slice(1)}</span>
      <span className="flex-1 h-px" style={{ background: 'rgba(124,187,208,0.12)' }} />
      {count != null && <span className="rq-num text-[10px]" style={{ color: 'var(--ist-text-dim)' }}>{String(count).padStart(2, '0')}</span>}
    </div>
  )
}

export function ResearchRow({ article, byId, saved, onToggleSave, timeMode = 'time' }: {
  article: ArticleListItem
  byId: Map<string, TaxonomyItem>
  saved?: boolean
  onToggleSave?: () => void
  timeMode?: 'time' | 'date'
}) {
  const navigate = useNavigate()
  const t = tagsOf(article, byId)
  const iso = article.published_at ?? article.created_at
  const open = () => navigate(researchHref(article.id))
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={e => { if (e.key === 'Enter') open() }}
      className={`rq-row media-card group cursor-pointer flex items-start gap-3 px-3 py-3 lg:px-4 lg:py-2.5 border-b rq-hair last:border-b-0 ${ROW_GRID}`}
    >
      <span className="hidden lg:block rq-num text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>
        {timeMode === 'time' ? formatTime(iso) : formatShort(iso)}
      </span>
      <div className="w-[38%] max-w-[168px] flex-shrink-0 lg:w-auto lg:max-w-none">
        <ResearchThumb article={article} byId={byId} showScore={false} showTags={false} rounded="rounded-lg" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0 mb-0.5">
          {t.primary && <span className="text-[10px] lg:text-[10.5px] font-bold uppercase tracking-[0.1em] truncate" style={{ color: 'var(--ist-accent-text)' }}>{t.primary.label}</span>}
          {article.relation_type !== 'new_mechanism' && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold flex-shrink-0" style={{ color: '#F0A35E' }} title="Aggiorna o approfondisce una ricerca precedente">
              <GitBranch size={10} strokeWidth={2.5} /> <span className="hidden sm:inline">{RELATION_LABELS[article.relation_type]}</span>
            </span>
          )}
        </div>
        <h3 className="rq-row-title text-[14px] lg:text-[15px] font-semibold leading-snug line-clamp-2 lg:line-clamp-1 transition-colors" style={{ color: 'var(--ist-text)' }}>{article.title}</h3>
        {article.summary && <p className="hidden sm:block mt-0.5 text-[12.5px] leading-relaxed line-clamp-2 lg:line-clamp-1" style={{ color: 'var(--ist-text-muted)' }}>{article.summary}</p>}
        <div className="lg:hidden mt-1.5 flex items-center gap-2.5 text-[11px] flex-wrap">
          <StatusText status={article.scientific_status} />
          {article.overall_score != null && <span className="rq-num font-semibold" style={{ color: 'var(--ist-text-muted)' }}>P {Number(article.overall_score).toFixed(1)}</span>}
          <span className="rq-num" style={{ color: 'var(--ist-text-dim)' }}>{formatShort(iso)}</span>
        </div>
      </div>
      <div className="hidden lg:block"><StatusBadge status={article.scientific_status} small /></div>
      <div className="hidden lg:block"><ScoreBar score={article.overall_score} /></div>
      {onToggleSave ? <SaveButton saved={!!saved} onToggle={onToggleSave} /> : <span className="hidden lg:block" />}
    </div>
  )
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="rq-panel rq-grid px-6 py-10 text-center">
      <div className="mx-auto w-12 h-12 rounded-2xl flex items-center justify-center mb-4"
        style={{ background: 'rgba(90,154,177,0.12)', color: 'var(--ist-accent-text)', border: '1px solid rgba(124,187,208,0.2)' }}>
        {icon}
      </div>
      <h3 className="text-base font-semibold" style={{ color: 'var(--ist-text)' }}>{title}</h3>
      {children && <div className="mt-2 text-sm leading-relaxed max-w-md mx-auto" style={{ color: 'var(--ist-text-muted)' }}>{children}</div>}
    </div>
  )
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  const s = tone === 'warn'
    ? { background: 'rgba(232,196,106,0.08)', border: '1px solid rgba(232,196,106,0.25)' }
    : { background: 'rgba(124,187,208,0.08)', border: '1px solid rgba(124,187,208,0.22)' }
  return (
    <div className="rounded-2xl px-4 py-3 text-xs leading-relaxed" style={{ ...s, color: 'var(--ist-text-muted)' }}>
      {children}
    </div>
  )
}

// Intestazione di sezione nelle pagine cinema (come le righe dei Videocorsi).
export function SectionHead({ eyebrow, title, right }: { eyebrow?: string; title: string; right?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3 lg:mb-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-[10px] lg:text-[11px] font-bold uppercase tracking-[0.14em] mb-1 truncate" style={{ color: 'var(--ist-accent-text)' }}>{eyebrow}</p>}
        <h2 className="text-[22px] lg:text-[28px] font-extrabold tracking-tight leading-tight truncate" style={{ color: 'var(--ist-text)' }}>{title}</h2>
      </div>
      {right && <div className="flex-shrink-0 mb-0.5 lg:mb-1">{right}</div>}
    </div>
  )
}
