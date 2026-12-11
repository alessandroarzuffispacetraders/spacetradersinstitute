import { useMemo, useState, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  Bell, BookOpen, Bookmark, BookmarkCheck, CalendarClock, Search, SlidersHorizontal, X,
} from 'lucide-react'
import { useCinemaMode } from '../../context/ThemeContext'
import { useAuth } from '../../context/AuthContext'
import { normalizeRoles } from '../../router/navConfig'
import Billboard, { HeroButton, HeroTag } from '../../components/media/Billboard'
import MediaRow from '../../components/media/MediaRow'
import MediaThumb from '../../components/media/MediaThumb'
import {
  Chip, EmptyState, Notice, RegisterDivider, RegisterHeader, ResearchCard, ResearchRow, SectionHead, Spinner,
  StatusText, articleCover, tagsOf,
} from '../../components/research/ResearchUI'
import ChangeCard, { severityTone } from '../../components/research/ChangeCard'
import { researchCoverUrl } from '../../lib/researchCovers'
import {
  useResearchAccess, useTaxonomy, useResearchFeed, useResearchSearch, useFolderCounts, useBookmarks,
  useSavedArticles, useMarketChanges, useNotifyPrefs, dayKey, formatDay, formatDate, DIMENSIONS, DIMENSION_LABELS,
  SCIENTIFIC_LABELS, PAGE_SIZE, type ScientificStatus, type ArticleListItem, type TaxonomyItem,
  type NotifyPrefs, type MarketChange,
} from '../../lib/research'

type Tab = 'today' | 'archive' | 'saved' | 'changes'
const TABS: { id: Tab; label: string; path: string }[] = [
  { id: 'today', label: 'Today', path: '/student/research' },
  { id: 'archive', label: 'Archive', path: '/student/research/archive' },
  { id: 'saved', label: 'Saved', path: '/student/research/saved' },
  { id: 'changes', label: 'Market Changes', path: '/student/research/changes' },
]

const TAB_INTRO: Record<Exclude<Tab, 'today'>, { title: string; subtitle: string }> = {
  archive: { title: 'Archivio', subtitle: 'Ogni ricerca, per meccanismo, operatore, mercato, vincolo e frequenza.' },
  saved: { title: 'Salvate', subtitle: 'Le ricerche che vuoi ritrovare e seguire nel tempo.' },
  changes: { title: 'Market Changes', subtitle: 'Regole, metodologie e orari cambiati, con le ipotesi da ritestare.' },
}

type Bookmarks = ReturnType<typeof useBookmarks>
type Feed = ReturnType<typeof useResearchFeed>

// Institutional Research in stile "cinema" come i Videocorsi: banner con
// l'ultima ricerca, righe a catalogo con le copertine generate e, da desktop,
// un aspetto più "quant" (registro a tabella, numeri monospazio, spigoli netti).
export default function StudentResearch() {
  useCinemaMode()
  const { tab: tabParam } = useParams()
  const access = useResearchAccess()
  const tab: Tab = tabParam === 'archive' || tabParam === 'saved' || tabParam === 'changes' ? tabParam : 'today'

  if (access === null) return <div className="cinema-page"><Spinner /></div>
  if (!access) return <Navigate to="/student" replace />
  if (tabParam && !['archive', 'saved', 'changes'].includes(tabParam)) return <Navigate to="/student/research" replace />
  return <ResearchHome tab={tab} />
}

function ResearchHome({ tab }: { tab: Tab }) {
  const navigate = useNavigate()
  const [prefsOpen, setPrefsOpen] = useState(false)
  const feed = useResearchFeed(80)
  const { byId } = useTaxonomy()
  const bookmarks = useBookmarks()
  const { changes, loading: changesLoading } = useMarketChanges()

  const lead = feed.articles[0]
  const showHero = tab === 'today' && !!lead

  if (tab === 'today' && feed.loading) return <div className="cinema-page"><Spinner /></div>

  const bell = <BellButton open={prefsOpen} onClick={() => setPrefsOpen(v => !v)} />

  return (
    <div className="cinema-page pb-10">
      {showHero
        ? <LeadHero lead={lead} byId={byId} bookmarks={bookmarks} bell={bell} />
        : <PageTop tab={tab} bell={bell} />}

      <TabBar tab={tab} feed={feed} byId={byId} changes={changes} savedCount={bookmarks.ids.size} onGo={p => navigate(p)} />

      {prefsOpen && <div className="cinema-px mb-6"><NotifyPanel onClose={() => setPrefsOpen(false)} /></div>}

      {tab === 'today' && <TodayTab feed={feed} lead={lead} byId={byId} bookmarks={bookmarks} changes={changes} onChanges={() => navigate('/student/research/changes')} />}
      {tab === 'archive' && <ArchiveTab bookmarks={bookmarks} />}
      {tab === 'saved' && <SavedTab bookmarks={bookmarks} />}
      {tab === 'changes' && <ChangesTab changes={changes} loading={changesLoading} />}

      <p className="cinema-px mt-12 text-[11px] leading-relaxed max-w-2xl" style={{ color: 'var(--ist-text-dim)' }}>
        Le ricerche descrivono meccanismi istituzionali e ipotesi da verificare con i dati: non sono segnali operativi,
        raccomandazioni o strategie validate. I punteggi indicano la priorità di ricerca, non la probabilità di profitto.
      </p>
    </div>
  )
}

// ─── Testata ─────────────────────────────────────────────────────────────────

function BellButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-10 h-10 rounded-full flex items-center justify-center transition-colors"
      style={open
        ? { background: 'rgba(124,187,208,0.22)', border: '1px solid rgba(124,187,208,0.45)', color: '#fff' }
        : { background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.18)', color: '#fff', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' }}
      title="Notifiche" aria-label="Notifiche"
    >
      <Bell size={17} strokeWidth={2} />
    </button>
  )
}

function LeadHero({ lead, byId, bookmarks, bell }: { lead: ArticleListItem; byId: Map<string, TaxonomyItem>; bookmarks: Bookmarks; bell: ReactNode }) {
  const navigate = useNavigate()
  const t = tagsOf(lead, byId)
  const iso = lead.published_at ?? lead.created_at
  const isToday = dayKey(iso) === dayKey(new Date().toISOString())
  const saved = bookmarks.ids.has(lead.id)
  return (
    <Billboard
      compact
      imageUrl={articleCover(lead, byId, 'hero')}
      imagePosition="74% 50%"
      accent="#5A9AB1"
      topLeft={<p className="text-lg lg:text-2xl font-extrabold tracking-tight text-white">Institutional Research</p>}
      topRight={bell}
      eyebrow={<>
        <HeroTag tone="accent">{isToday ? 'Pubblicata oggi' : 'Ultima ricerca'}</HeroTag>
        {t.primary && <HeroTag>{t.primary.label}</HeroTag>}
        {lead.relation_type !== 'new_mechanism' && <HeroTag>Aggiornamento</HeroTag>}
      </>}
      title={lead.title}
      meta={<>
        <StatusText status={lead.scientific_status} />
        {lead.overall_score != null && <><span aria-hidden>·</span><span className="rq-num">Priorità {Number(lead.overall_score).toFixed(1)}/10</span></>}
        <span aria-hidden>·</span>
        <span>{formatDate(iso)}</span>
        {t.frequency[0] && <><span aria-hidden>·</span><span>{t.frequency[0].label}</span></>}
      </>}
      description={lead.summary}
      actions={<>
        <HeroButton icon={BookOpen} onClick={() => navigate(`/student/research/r/${lead.id}`)}>Leggi la ricerca</HeroButton>
        <HeroButton variant="secondary" icon={saved ? BookmarkCheck : Bookmark} onClick={() => bookmarks.toggle(lead.id)}>
          {saved ? 'Salvata' : 'Salva'}
        </HeroButton>
      </>}
    />
  )
}

function PageTop({ tab, bell }: { tab: Tab; bell: ReactNode }) {
  const intro = tab === 'today'
    ? { title: 'Institutional Research', subtitle: 'Meccanismi istituzionali, ipotesi quantitative e cosa verificare in SpaceQuant.' }
    : TAB_INTRO[tab]
  return (
    <div className="relative overflow-hidden">
      <div className="absolute inset-0 rq-grid pointer-events-none" style={{ maskImage: 'linear-gradient(to bottom, #000 0%, transparent 100%)', WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, transparent 100%)' }} />
      <div className="absolute -top-24 right-[10%] w-[520px] h-[260px] pointer-events-none" style={{ background: 'radial-gradient(closest-side, rgba(90,154,177,0.22), transparent)' }} />
      <div className="relative cinema-px pt-6 lg:pt-12 pb-5 lg:pb-7 flex items-start justify-between gap-4">
        <div className="min-w-0">
          {tab !== 'today' && <p className="text-[10px] lg:text-[11px] font-bold uppercase tracking-[0.16em] mb-1.5" style={{ color: 'var(--ist-accent-text)' }}>Institutional Research</p>}
          <h1 className="text-[28px] lg:text-[44px] font-extrabold tracking-tight leading-[1.05] text-white">{intro.title}</h1>
          <p className="mt-2 text-sm lg:text-[15px] max-w-xl" style={{ color: 'rgba(255,255,255,0.66)' }}>{intro.subtitle}</p>
        </div>
        {bell}
      </div>
    </div>
  )
}

function TabBar({ tab, feed, byId, changes, savedCount, onGo }: {
  tab: Tab; feed: Feed; byId: Map<string, TaxonomyItem>; changes: MarketChange[]; savedCount: number; onGo: (path: string) => void
}) {
  const counts: Partial<Record<Tab, number>> = { saved: savedCount, changes: changes.length }
  return (
    <div className="cinema-px mb-6 lg:mb-9">
      <div className="flex items-center gap-6 lg:border-b rq-hair">
        <div className="flex gap-2 lg:gap-8 overflow-x-auto no-scrollbar -mx-1 px-1 lg:mx-0 lg:px-0">
          {TABS.map(t => {
            const active = tab === t.id
            const n = counts[t.id]
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onGo(t.path)}
                className={`rq-tab ${active ? 'is-active' : ''} flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-full border flex-shrink-0
                  lg:px-0 lg:py-3.5 lg:rounded-none lg:border-0 lg:bg-transparent
                  ${active ? 'bg-white/[0.14] border-white/25 text-white' : 'bg-white/[0.05] border-white/[0.08] text-white/60 hover:text-white/90'}`}
              >
                {t.label}
                {!!n && <span className={`rq-num text-[10px] px-1.5 py-px rounded ${active ? 'bg-[#7CBBD0] text-[#05070d]' : 'bg-white/10 text-white/70'}`}>{n}</span>}
              </button>
            )
          })}
        </div>
        <Ticker feed={feed} byId={byId} changes={changes} />
      </div>
    </div>
  )
}

// Striscia di numeri da terminale (solo desktop).
function Ticker({ feed, byId, changes }: { feed: Feed; byId: Map<string, TaxonomyItem>; changes: MarketChange[] }) {
  const stats = useMemo(() => {
    const a = feed.articles
    const mechanisms = new Set(a.map(x => tagsOf(x, byId).primary?.id).filter(Boolean)).size
    const testing = a.filter(x => x.scientific_status === 'testing' || x.scientific_status === 'preliminary').length
    const last = a[0]?.published_at ?? a[0]?.created_at
    return { total: a.length, mechanisms, testing, last }
  }, [feed.articles, byId])
  if (feed.loading) return null
  const lastLabel = stats.last
    ? `${new Date(stats.last).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })} ${new Date(stats.last).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`
    : '—'
  const items: [string, string][] = [
    ['Ricerche', stats.total >= 80 ? '80+' : String(stats.total)],
    ['Meccanismi', String(stats.mechanisms)],
    ['In verifica', String(stats.testing)],
    ['Regole cambiate', String(changes.length)],
  ]
  return (
    <div className="hidden lg:flex items-center gap-6 ml-auto rq-num text-[11px] whitespace-nowrap">
      {items.map(([k, v]) => (
        <span key={k} className="flex items-baseline gap-2">
          <span className="uppercase tracking-[0.08em]" style={{ color: 'var(--ist-text-dim)' }}>{k}</span>
          <span className="text-[13px] font-semibold text-white">{v}</span>
        </span>
      ))}
      <span className="flex items-center gap-2 pl-5" style={{ borderLeft: '1px solid rgba(124,187,208,0.14)' }}>
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#46D39A' }} />
        <span className="uppercase tracking-[0.08em]" style={{ color: 'var(--ist-text-dim)' }}>Agg.</span>
        <span className="text-white">{lastLabel}</span>
      </span>
    </div>
  )
}

// Solo per l'amministratore: scorciatoia verso la revisione quando l'archivio è vuoto.
function AdminReviewLink() {
  const { user } = useAuth()
  const navigate = useNavigate()
  if (!user || !normalizeRoles(user.role, user.roles).includes('admin')) return null
  return (
    <div className="mt-4">
      <button type="button" onClick={() => navigate('/admin/research')}
        className="text-[13px] font-semibold px-3.5 py-2 rounded-xl"
        style={{ background: 'rgba(90,154,177,0.16)', color: '#fff', border: '1px solid rgba(124,187,208,0.35)' }}>
        Apri la revisione (admin)
      </button>
    </div>
  )
}

// ─── Today ───────────────────────────────────────────────────────────────────

function TodayTab({ feed, lead, byId, bookmarks, changes, onChanges }: {
  feed: Feed; lead?: ArticleListItem; byId: Map<string, TaxonomyItem>; bookmarks: Bookmarks; changes: MarketChange[]; onChanges: () => void
}) {
  const { articles } = feed
  const { ids: saved, toggle } = bookmarks

  const { top, days, todayCount } = useMemo(() => {
    const todayKey = dayKey(new Date().toISOString())
    const rest = articles.filter(a => a.id !== lead?.id)
    const top = [...rest].sort((a, b) => (b.overall_score ?? 0) - (a.overall_score ?? 0)).slice(0, 10)
    const groups = new Map<string, ArticleListItem[]>()
    let todayCount = 0
    for (const a of articles) {
      const k = dayKey(a.published_at ?? a.created_at)
      if (k === todayKey) todayCount++
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push(a)
    }
    return { top, days: [...groups.entries()], todayCount }
  }, [articles, lead?.id])

  if (articles.length === 0) {
    return (
      <div className="cinema-px">
        <EmptyState icon={<BookOpen size={20} strokeWidth={2} />} title="L’archivio è ancora vuoto">
          Le prime ricerche compariranno qui appena pubblicate: escono nei giorni di pubblicazione, solo dopo la verifica
          delle fonti e la revisione.
          <AdminReviewLink />
        </EmptyState>
      </div>
    )
  }

  return (
    <div>
      {todayCount === 0 && (
        <div className="cinema-px mb-6 -mt-2">
          <Notice>Nessuna nuova ricerca oggi: le ricerche escono nei giorni di pubblicazione, solo con meccanismi nuovi e documentati. Meglio nessuna ricerca che una ricerca ripetitiva o poco solida.</Notice>
        </div>
      )}

      {top.length > 0 && (
        <MediaRow eyebrow="Da verificare per prime" title="Priorità più alta" itemClassName="w-[72vw] sm:w-[42vw] md:w-[31vw] lg:w-[300px] xl:w-[330px]">
          {top.map(a => <ResearchCard key={a.id} article={a} byId={byId} saved={saved.has(a.id)} onToggleSave={() => toggle(a.id)} />)}
        </MediaRow>
      )}

      {changes.length > 0 && (
        <MediaRow eyebrow="Market Changes" title="Regole cambiate" actionLabel="Tutte" onAction={onChanges} itemClassName="w-[78vw] sm:w-[46vw] md:w-[34vw] lg:w-[340px] xl:w-[360px]">
          {changes.slice(0, 8).map(c => <ChangeTile key={c.id} change={c} onClick={onChanges} />)}
        </MediaRow>
      )}

      <section className="cinema-px">
        <SectionHead eyebrow="Registro" title="Tutte le ricerche"
          right={<span className="rq-num text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{articles.length} {articles.length === 1 ? 'ricerca' : 'ricerche'}</span>} />
        <div className="rq-panel overflow-hidden">
          <RegisterHeader />
          {days.map(([k, list]) => (
            <div key={k}>
              <RegisterDivider label={formatDay(list[0].published_at ?? list[0].created_at)} count={list.length} />
              {list.map(a => <ResearchRow key={a.id} article={a} byId={byId} saved={saved.has(a.id)} onToggleSave={() => toggle(a.id)} />)}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

// Riquadro di una modifica di regole nelle righe a catalogo: un piccolo "diff".
function ChangeTile({ change: c, onClick }: { change: MarketChange; onClick: () => void }) {
  const sev = severityTone(c.severity)
  return (
    <button type="button" onClick={onClick} className="media-card group w-full text-left">
      <div className="media-thumb rq-panel rq-grid relative overflow-hidden aspect-video p-3.5 lg:p-4 flex flex-col" style={{ boxShadow: `inset 3px 0 0 ${sev}` }}>
        <div className="flex items-center gap-2">
          <span className="rq-num text-[10px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 rounded" style={{ color: "#05070d", background: sev }}>
            {c.severity === 'high' ? 'High' : c.severity === 'medium' ? 'Med' : 'Low'}
          </span>
          {c.retest_required && <span className="rq-num text-[10px] uppercase tracking-[0.08em]" style={{ color: '#F0A35E' }}>Retest</span>}
          <span className="ml-auto rq-num text-[10px]" style={{ color: 'var(--ist-text-dim)' }}>{c.effective_on ? `dal ${c.effective_on}` : formatDate(c.published_at ?? c.created_at)}</span>
        </div>
        <StepChart tone={sev} seed={c.id} />
        <div className="space-y-1.5 rq-num text-[11px] lg:text-[11.5px] leading-snug">
          <div className="flex gap-2 min-w-0"><span style={{ color: '#FF6B7A' }}>−</span><span className="line-clamp-2" style={{ color: 'rgba(255,107,122,0.85)' }}>{c.previous_rule || '—'}</span></div>
          <div className="flex gap-2 min-w-0"><span style={{ color: '#46D39A' }}>+</span><span className="line-clamp-2" style={{ color: 'rgba(70,211,154,0.92)' }}>{c.new_rule || '—'}</span></div>
        </div>
      </div>
      <p className="mt-2 px-0.5 text-[13px] lg:text-sm font-semibold leading-snug line-clamp-2" style={{ color: 'var(--ist-text)' }}>{c.title}</p>
    </button>
  )
}

// Gradino "prima → dopo": la regola cambia alla data di entrata in vigore.
function StepChart({ tone, seed }: { tone: string; seed: string }) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296 }
  const pts: string[] = []
  const at = 0.52 + rnd() * 0.12
  const up = rnd() > 0.5
  for (let i = 0; i <= 40; i++) {
    const x = i / 40
    const base = x < at ? (up ? 0.68 : 0.32) : (up ? 0.3 : 0.7)
    pts.push(`${(x * 100).toFixed(1)},${((base + (rnd() - 0.5) * 0.05) * 100).toFixed(1)}`)
  }
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="flex-1 w-full my-2 min-h-0" aria-hidden>
      <line x1={at * 100} x2={at * 100} y1="0" y2="100" stroke={tone} strokeOpacity="0.55" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
      <polyline points={pts.join(' ')} fill="none" stroke={tone} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

// ─── Archive ─────────────────────────────────────────────────────────────────

const SCIENTIFIC_FILTERS: ScientificStatus[] = ['documented', 'hypothesis', 'testing', 'preliminary', 'validated', 'refuted', 'insufficient_data', 'modified', 'inactive']

const fieldStyle: React.CSSProperties = {
  background: '#0a0e17', border: '1px solid rgba(124,187,208,0.16)', color: 'var(--ist-text)', outline: 'none', width: '100%',
}

function ArchiveTab({ bookmarks }: { bookmarks: Bookmarks }) {
  const { items: taxonomy, byId } = useTaxonomy()
  const counts = useFolderCounts()
  const { ids: saved, toggle } = bookmarks
  const [q, setQ] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [scientific, setScientific] = useState<ScientificStatus[]>([])
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [page, setPage] = useState(0)
  const [acc, setAcc] = useState<ArticleListItem[]>([])

  const filtering = q.trim() !== '' || tags.length > 0 || scientific.length > 0
  const { results, total, loading } = useResearchSearch({ q: q.trim(), tags, scientific, page }, filtering)

  // Accumula le pagine ("Carica altre") finché i filtri non cambiano.
  const list = page === 0 ? results : [...acc, ...results.filter(r => !acc.some(a => a.id === r.id))]
  const resetPaging = () => { setPage(0); setAcc([]) }
  const toggleTag = (id: string) => { resetPaging(); setTags(t => t.includes(id) ? t.filter(x => x !== id) : [...t, id]) }
  const toggleSci = (s: ScientificStatus) => { resetPaging(); setScientific(v => v.includes(s) ? v.filter(x => x !== s) : [...v, s]) }
  const clear = () => { resetPaging(); setTags([]); setScientific([]); setQ('') }
  const nFilters = tags.length + scientific.length

  return (
    <div className="cinema-px space-y-5">
      <div className="flex gap-2 max-w-4xl">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--ist-text-dim)' }} />
          <input
            value={q}
            onChange={e => { resetPaging(); setQ(e.target.value) }}
            placeholder="Cerca per meccanismo, operatore, parola chiave…"
            className="pl-10 pr-3 py-3 text-sm rounded-2xl placeholder:text-[#56636F] focus:border-[#7CBBD0]"
            style={fieldStyle}
          />
        </div>
        <button
          type="button"
          onClick={() => setFiltersOpen(v => !v)}
          className="px-4 rounded-2xl flex items-center gap-1.5 text-sm font-semibold flex-shrink-0"
          style={filtersOpen || nFilters
            ? { background: 'rgba(124,187,208,0.16)', color: '#fff', border: '1px solid rgba(124,187,208,0.45)' }
            : { background: '#0a0e17', color: 'var(--ist-text-muted)', border: '1px solid rgba(124,187,208,0.16)' }}
        >
          <SlidersHorizontal size={15} strokeWidth={2} />
          <span className="hidden sm:inline">Filtri</span>
          {nFilters > 0 && <span className="rq-num text-[11px]">{nFilters}</span>}
        </button>
      </div>

      {filtersOpen && (
        <div className="rq-panel p-4 lg:p-5 space-y-4 max-w-4xl">
          {DIMENSIONS.map(dim => (
            <FilterGroup key={dim} label={DIMENSION_LABELS[dim]} items={taxonomy.filter(t => t.dimension === dim)}
              selected={tags} onToggle={toggleTag} counts={counts} />
          ))}
          <div>
            <div className="rq-label mb-2">Stato scientifico</div>
            <div className="flex flex-wrap gap-1.5">
              {SCIENTIFIC_FILTERS.map(s => <Chip key={s} active={scientific.includes(s)} onClick={() => toggleSci(s)}>{SCIENTIFIC_LABELS[s]}</Chip>)}
            </div>
          </div>
          {nFilters > 0 && (
            <button type="button" onClick={clear} className="text-xs font-semibold" style={{ color: 'var(--ist-accent-text)' }}>Azzera filtri</button>
          )}
        </div>
      )}

      {filtering && tags.length > 0 && !filtersOpen && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map(id => byId.get(id)).filter((t): t is TaxonomyItem => !!t).map(t => (
            <Chip key={t.id} active onClick={() => toggleTag(t.id)}>{t.label} <X size={11} /></Chip>
          ))}
        </div>
      )}

      {!filtering && <Folders taxonomy={taxonomy} counts={counts} onOpen={id => { resetPaging(); setTags([id]) }} />}

      {filtering && (
        loading && page === 0 ? <Spinner /> : list.length === 0 ? (
          <EmptyState icon={<Search size={20} strokeWidth={2} />} title="Nessuna ricerca trovata">
            Prova a togliere qualche filtro o a cercare un termine più generale.
          </EmptyState>
        ) : (
          <div>
            <SectionHead eyebrow="Risultati" title={`${total} ${total === 1 ? 'ricerca' : 'ricerche'}`}
              right={<button type="button" onClick={clear} className="text-xs font-semibold" style={{ color: 'var(--ist-text-muted)' }}>Azzera</button>} />
            <div className="rq-panel overflow-hidden">
              <RegisterHeader timeLabel="Data" />
              {list.map(a => <ResearchRow key={a.id} article={a} byId={byId} saved={saved.has(a.id)} onToggleSave={() => toggle(a.id)} timeMode="date" />)}
            </div>
            {list.length < total && (
              <button
                type="button"
                disabled={loading}
                onClick={() => { setAcc(list); setPage(p => p + 1) }}
                className="mt-3 w-full py-3 rounded-2xl text-sm font-semibold disabled:opacity-50"
                style={{ background: '#0a0e17', color: 'var(--ist-text-muted)', border: '1px solid rgba(124,187,208,0.16)' }}
              >
                {loading ? 'Caricamento…' : `Carica altre (${Math.min(PAGE_SIZE, total - list.length)})`}
              </button>
            )}
          </div>
        )
      )}
    </div>
  )
}

function FilterGroup({ label, items, selected, onToggle, counts }: {
  label: string; items: TaxonomyItem[]; selected: string[]; onToggle: (id: string) => void; counts: Map<string, number>
}) {
  return (
    <div>
      <div className="rq-label mb-2">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map(t => (
          <Chip key={t.id} active={selected.includes(t.id)} onClick={() => onToggle(t.id)} title={t.description ?? undefined}>
            {t.label}{counts.get(t.id) ? <span className="opacity-60 rq-num">· {counts.get(t.id)}</span> : null}
          </Chip>
        ))}
      </div>
    </div>
  )
}

// Cartelle dell'archivio come locandine: ogni voce ha la sua copertina generata
// (per i meccanismi è il grafico del meccanismo) e il conteggio delle ricerche.
function Folders({ taxonomy, counts, onOpen }: { taxonomy: TaxonomyItem[]; counts: Map<string, number>; onOpen: (id: string) => void }) {
  const [dim, setDim] = useState<(typeof DIMENSIONS)[number]>('mechanism')
  const items = taxonomy.filter(t => t.dimension === dim)
  const totalAny = [...counts.values()].reduce((a, b) => a + b, 0)
  return (
    <div className="space-y-4">
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
        {DIMENSIONS.map(d => <Chip key={d} active={dim === d} onClick={() => setDim(d)}>{DIMENSION_LABELS[d]}</Chip>)}
      </div>
      {totalAny === 0 && (
        <Notice>L’archivio si riempirà man mano che le ricerche vengono pubblicate. Ogni ricerca compare in tutte le cartelle pertinenti, senza duplicati.</Notice>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3 lg:gap-4">
        {items.map(t => {
          const n = counts.get(t.id) ?? 0
          return (
            <button key={t.id} type="button" onClick={() => onOpen(t.id)} title={t.description ?? undefined}
              className="media-card rq-folder group w-full text-left" style={{ opacity: n ? 1 : 0.55 }}>
              <MediaThumb
                imageUrl={researchCoverUrl({ seed: `folder:${t.slug}`, mechanism: dim === 'mechanism' ? t.slug : undefined })}
                accent="#5A9AB1"
                showPlay={false}
              >
                <div className="absolute inset-0 pointer-events-none" style={{ background: 'linear-gradient(to top, rgba(5,7,13,0.92) 0%, rgba(5,7,13,0.45) 45%, rgba(5,7,13,0.05) 75%)' }} />
                <span className="absolute top-2 right-2 rq-num text-[10px] font-bold px-1.5 py-0.5 rounded"
                  style={n ? { background: '#7CBBD0', color: '#05070d' } : { background: 'rgba(5,7,13,0.75)', color: 'rgba(255,255,255,0.6)', border: '1px solid rgba(255,255,255,0.12)' }}>
                  {String(n).padStart(2, '0')}
                </span>
                <span className="absolute left-2.5 right-2.5 bottom-2 lg:left-3 lg:bottom-2.5 text-[12.5px] lg:text-[14px] font-bold leading-tight text-white line-clamp-2">
                  {t.label}
                </span>
              </MediaThumb>
              {t.description && <p className="hidden lg:block mt-1.5 px-0.5 text-[11px] leading-snug line-clamp-1" style={{ color: 'var(--ist-text-dim)' }}>{t.description}</p>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ─── Saved ───────────────────────────────────────────────────────────────────

function SavedTab({ bookmarks }: { bookmarks: Bookmarks }) {
  const { articles, loading, reload } = useSavedArticles()
  const { byId } = useTaxonomy()
  const { ids: saved, toggle } = bookmarks
  if (loading) return <Spinner />
  if (!articles.length) {
    return (
      <div className="cinema-px">
        <EmptyState icon={<Bookmark size={20} strokeWidth={2} />} title="Nessuna ricerca salvata">
          Tocca il segnalibro su una ricerca per ritrovarla qui. Se attivi la notifica dedicata, ti avvisiamo quando una ricerca salvata viene aggiornata.
        </EmptyState>
      </div>
    )
  }
  return (
    <div className="cinema-px grid grid-cols-1 min-[440px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-x-4 gap-y-6 lg:gap-x-5">
      {articles.map(a => (
        <ResearchCard key={a.id} article={a} byId={byId} saved={saved.has(a.id)} onToggleSave={async () => { await toggle(a.id); reload() }} />
      ))}
    </div>
  )
}

// ─── Market Changes ──────────────────────────────────────────────────────────

function ChangesTab({ changes, loading }: { changes: MarketChange[]; loading: boolean }) {
  if (loading) return <Spinner />
  if (!changes.length) {
    return (
      <div className="cinema-px">
        <EmptyState icon={<CalendarClock size={20} strokeWidth={2} />} title="Nessuna modifica rilevata">
          Qui compaiono i cambiamenti di regole, metodologie e orari che riguardano i meccanismi già documentati
          (per esempio un nuovo orario di fixing o una nuova soglia di ribilanciamento), con le ipotesi da ritestare.
        </EmptyState>
      </div>
    )
  }
  return (
    <div className="cinema-px grid grid-cols-1 xl:grid-cols-2 gap-4 lg:gap-5 items-start">
      {changes.map(c => <ChangeCard key={c.id} change={c} cinema />)}
    </div>
  )
}

// ─── Notifiche ───────────────────────────────────────────────────────────────

const PREF_ROWS: { key: keyof NotifyPrefs; label: string; hint: string }[] = [
  { key: 'digest', label: 'Riepilogo giornaliero', hint: 'Una sola notifica al giorno con le ricerche pubblicate.' },
  { key: 'high_relevance', label: 'Ricerche molto rilevanti', hint: 'Subito, solo per le ricerche con priorità alta.' },
  { key: 'saved_updates', label: 'Aggiornamenti delle ricerche salvate', hint: 'Quando una ricerca che hai salvato riceve nuove evidenze o un aggiornamento.' },
  { key: 'market_changes', label: 'Modifiche importanti delle regole', hint: 'Cambi di metodologia, orari o soglie ad alto impatto.' },
  { key: 'new_evidence', label: 'Nuove evidenze', hint: 'Nuove evidenze o controevidenze su meccanismi già documentati.' },
]

function NotifyPanel({ onClose }: { onClose: () => void }) {
  const { prefs, loading, update } = useNotifyPrefs()
  return (
    <div className="rq-panel p-4 sm:p-5 max-w-xl">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Notifiche di Institutional Research</h3>
        <button type="button" onClick={onClose} className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-white/[0.06]" style={{ color: 'var(--ist-text-dim)' }} aria-label="Chiudi">
          <X size={15} />
        </button>
      </div>
      {loading ? <Spinner /> : (
        <div className="space-y-1">
          {PREF_ROWS.map(r => (
            <label key={r.key} className="flex items-start gap-3 py-2 cursor-pointer">
              <input type="checkbox" checked={prefs[r.key]} onChange={e => update({ [r.key]: e.target.checked })}
                className="mt-0.5 w-4 h-4 accent-[#5A9AB1] flex-shrink-0" />
              <span>
                <span className="block text-sm" style={{ color: 'var(--ist-text)' }}>{r.label}</span>
                <span className="block text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{r.hint}</span>
              </span>
            </label>
          ))}
          <p className="text-[11px] pt-2" style={{ color: 'var(--ist-text-dim)' }}>
            Le notifiche arrivano sui dispositivi dove le hai già attivate per la piattaforma.
          </p>
        </div>
      )}
    </div>
  )
}
