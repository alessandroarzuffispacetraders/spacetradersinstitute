import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, BookOpen, Braces, CandlestickChart, Check, ChevronDown, ChevronLeft, ChevronRight, Copy,
  Database, ExternalLink, FileSearch, FileText, GitBranch, Landmark, Link2, Quote, RadioTower, RefreshCcw, Settings2, Target, X,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useCinemaMode } from '../../context/ThemeContext'
import Billboard, { HeroButton, HeroTag } from '../../components/media/Billboard'
import MediaThumb from '../../components/media/MediaThumb'
import { normalizeRoles } from '../../router/navConfig'
import {
  EditorialBadge, Notice, SaveButton, Segments, Spinner, StatusText, articleCover, tagsOf,
} from '../../components/research/ResearchUI'
import { researchCoverUrl } from '../../lib/researchCovers'
import {
  useArticle, useBookmarks, useResearchAccess, useTaxonomy, formatDate, RELATION_LABELS, SCORE_KEYS, SCORE_LABELS,
  HYPOTHESIS_LABELS, SOURCE_ROLE_LABELS, VERIFICATION_LABELS, STATEMENT_BASIS, STATEMENT_NATURE,
  LIVE_LABELS, LIVE_HINTS, LIVE_COLORS, LIVE_KIND_LABELS, liveOf,
  SQ_GROUP_LABELS, SQ_GROUP_HINTS, SQ_GROUP_COLORS, CSV_BRIDGE_LABEL, CSV_BRIDGE_HINT,
  type ArticleDetail, type Hypothesis, type RelatedArticle, type TaxonomyItem,
} from '../../lib/research'

// ─── Le 9 parti di una ricerca ───────────────────────────────────────────────
// Ogni parte ha un'icona e una frase "A cosa serve"; il colore è una sfumatura
// del blu della piattaforma, una per fase. Si legge una
// parte alla volta (niente pagina lunghissima), nell'ordine logico:
// capire il meccanismo → verificarlo con i dati → controllarne i limiti.

type SectionId = 'executive' | 'mechanism' | 'evidence' | 'hypotheses' | 'testing' | 'data' | 'limitations' | 'sources' | 'related'

interface SectionDef {
  id: SectionId
  key: string          // nell'indirizzo: ?sezione=…
  en: string           // nome originale della sezione
  it: string           // titolo
  hint: string         // la domanda a cui risponde
  purpose: string      // a cosa serve
  icon: LucideIcon
  color: string
  phase: 0 | 1 | 2
}

const PHASES = ['Capire il meccanismo', 'Verificarlo con i dati', 'Controllare e approfondire']
// Sfumature del blu della piattaforma (teal → blu → acciaio), una per fase.
const SHADE = ['#7CBBD0', '#7FA9E6', '#9DB2C6'] as const

const SECTIONS: SectionDef[] = [
  {
    id: 'executive', key: 'sintesi', en: 'Executive Summary', it: 'Sintesi', icon: FileText, color: SHADE[0], phase: 0,
    hint: 'Il punto in 30 secondi',
    purpose: 'Riassume in poche righe qual è il meccanismo, perché potrebbe muovere il mercato e quanto vale la pena verificarlo. I punteggi dicono cosa testare per primo, non quanto si guadagna.',
  },
  {
    id: 'mechanism', key: 'meccanismo', en: 'Institutional Mechanism', it: 'Il meccanismo', icon: Landmark, color: SHADE[0], phase: 0,
    hint: 'Chi deve fare cosa, e quando',
    purpose: 'Spiega la causa: quale operatore istituzionale è obbligato o incentivato a comprare o vendere, per quale regola, in quali condizioni e con quale effetto possibile sul prezzo. Separa ciò che è scritto nei documenti da ciò che è dedotto.',
  },
  {
    id: 'evidence', key: 'evidenze', en: 'Evidence', it: 'Le evidenze', icon: FileSearch, color: SHADE[0], phase: 0,
    hint: 'Cosa dicono davvero i documenti',
    purpose: 'Raccoglie ciò che i documenti ufficiali confermano: estratti verificati, comportamenti che si ripetono e quelli che vanno in senso contrario. Serve a capire quanto il meccanismo è solido prima di spendere tempo nel test.',
  },
  {
    id: 'hypotheses', key: 'ipotesi', en: 'Research Hypotheses', it: 'Le ipotesi', icon: Target, color: SHADE[1], phase: 1,
    hint: 'Cosa dovremmo vedere nei dati',
    purpose: 'Trasforma il meccanismo in affermazioni verificabili: «se succede questo, il prezzo dovrebbe fare quest’altro». Ogni ipotesi ha la sua ipotesi nulla e le condizioni che la smentirebbero.',
  },
  {
    id: 'testing', key: 'test', en: 'SpaceQuant Testing', it: 'Il test in SpaceQuant', icon: CandlestickChart, color: SHADE[1], phase: 1,
    hint: 'Come verificarle con un backtest',
    purpose: 'È il piano del backtest: su quali strumenti e timeframe, in quali condizioni, con quali metriche, quanti casi servono e quali controlli evitano gli errori tipici. Nessun risultato è stato ancora calcolato: è una proposta, con lo schema pronto da importare in SpaceQuant appena la funzione sarà disponibile.',
  },
  {
    id: 'data', key: 'dati', en: 'Data Requirements', it: 'I dati necessari', icon: Database, color: SHADE[1], phase: 1,
    hint: 'Cosa serve e se è disponibile',
    purpose: 'Elenca i dati necessari per il test: se sono gratuiti o a pagamento, se SpaceQuant li ha già e se arrivano in tempo reale su MT5. Dice subito se il test è fattibile e quanto costa prepararlo.',
  },
  {
    id: 'limitations', key: 'limiti', en: 'Limitations', it: 'I limiti', icon: AlertTriangle, color: SHADE[2], phase: 2,
    hint: 'Perché potrebbe non funzionare',
    purpose: 'Mette in chiaro i punti deboli: evidenze contrarie, ipotesi non verificate, altri meccanismi che spiegherebbero lo stesso effetto, rischio che l’anomalia sparisca. Serve a non innamorarsi dell’idea.',
  },
  {
    id: 'sources', key: 'fonti', en: 'Sources', it: 'Le fonti', icon: BookOpen, color: SHADE[2], phase: 2,
    hint: 'I documenti originali',
    purpose: 'I documenti originali usati (regolamenti, prospetti, metodologie degli indici, paper) con data, sezione e link. Ogni affermazione del meccanismo rimanda qui con il suo codice [S1], [S2]… così puoi controllarla di persona.',
  },
  {
    id: 'related', key: 'collegate', en: 'Related Research', it: 'Ricerche collegate', icon: Link2, color: SHADE[2], phase: 2,
    hint: 'Cosa la aggiorna o la contraddice',
    purpose: 'Le altre ricerche dell’archivio legate a questa: versioni precedenti o successive, approfondimenti, ricerche che la contraddicono. Serve a seguire come un’idea evolve nel tempo.',
  },
]

const num = (i: number) => String(i + 1).padStart(2, '0')
const Tone = createContext<string>(SHADE[0])

function openExternal(url: string, e: React.MouseEvent) {
  e.preventDefault()
  window.open(url, '_blank', 'noopener,noreferrer')
}

export default function StudentResearchDetail() {
  useCinemaMode()
  const { articleId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const access = useResearchAccess()
  const { user } = useAuth()
  const isAdmin = !!user && normalizeRoles(user.role, user.roles).includes('admin')
  const { article, related, loading, notFound } = useArticle(articleId)
  const { byId } = useTaxonomy()
  const { ids: saved, toggle } = useBookmarks()
  const [hyp, setHyp] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)
  const contentTop = useRef<HTMLDivElement>(null)
  const chipBar = useRef<HTMLDivElement>(null)

  const activeIndex = Math.max(0, SECTIONS.findIndex(s => s.key === params.get('sezione')))
  const active = SECTIONS[activeIndex]

  useEffect(() => { setHyp(0) }, [articleId])

  // Su telefono la barra delle parti scorre fino a quella attiva.
  useEffect(() => {
    const bar = chipBar.current
    const chip = bar?.children[activeIndex] as HTMLElement | undefined
    if (!bar || !chip) return
    bar.scrollTo({ left: chip.offsetLeft - bar.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' })
  }, [activeIndex, article, loading])

  const goTo = (id: SectionId, anchor?: string) => {
    const s = SECTIONS.find(x => x.id === id)!
    setParams(p => {
      const n = new URLSearchParams(p)
      if (s.id === 'executive') n.delete('sezione'); else n.set('sezione', s.key)
      return n
    }, { replace: true })
    setTimeout(() => {
      if (anchor) {
        document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setFlash(anchor)
        setTimeout(() => setFlash(null), 2200)
      } else {
        contentTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 60)
  }

  const goBack = () => (window.history.length > 1 ? navigate(-1) : navigate('/student/research'))

  if (access === null || loading) return <div className="cinema-page"><Spinner /></div>
  if (!access) return <Navigate to="/student" replace />
  if (notFound || !article) {
    return (
      <div className="cinema-page cinema-px pt-6 lg:pt-10">
        <div className="mb-5"><BackButton onClick={goBack} /></div>
        <div className="max-w-2xl"><Notice>Questa ricerca non è disponibile: potrebbe essere stata archiviata o non essere ancora pubblicata.</Notice></div>
      </div>
    )
  }

  const t = tagsOf(article, byId)
  const isSaved = saved.has(article.id)
  const parent = related.find(r => r.kind === 'updates')
  const iso = article.published_at ?? article.created_at
  const chips = [...t.participants, ...t.markets, ...t.constraints]
  const counts: Partial<Record<SectionId, number>> = {
    hypotheses: article.research_hypotheses.length,
    sources: article.research_article_sources.length,
    related: related.length,
  }
  const prev = SECTIONS[activeIndex - 1]
  const next = SECTIONS[activeIndex + 1]

  return (
    <div className="cinema-page pb-10">
      <Billboard
        compact
        imageUrl={articleCover(article, byId, 'hero')}
        imagePosition="74% 50%"
        accent="#5A9AB1"
        topLeft={<BackButton onClick={goBack} glass />}
        topRight={<SaveButton saved={isSaved} onToggle={() => toggle(article.id)} glass size={16} />}
        eyebrow={<>
          {t.primary && <HeroTag tone="accent">{t.primary.label}</HeroTag>}
          {article.relation_type !== 'new_mechanism' && <HeroTag><GitBranch size={10} strokeWidth={2.5} /> {RELATION_LABELS[article.relation_type]}</HeroTag>}
          {isAdmin && <EditorialBadge status={article.editorial_status} />}
        </>}
        title={article.title}
        meta={<>
          <StatusText status={article.scientific_status} />
          {article.overall_score != null && <><span aria-hidden>·</span><span className="rq-num">Priorità {Number(article.overall_score).toFixed(1)}/10</span></>}
          <span aria-hidden>·</span>
          <span>{formatDate(iso)}</span>
          {article.version > 1 && <><span aria-hidden>·</span><span>Versione {article.version}</span></>}
        </>}
        description={article.subtitle || article.summary}
        extra={(parent || chips.length > 0) ? (
          <div className="space-y-2.5">
            {parent && (
              <p className="text-[12.5px]" style={{ color: 'rgba(255,255,255,0.7)' }}>
                Aggiorna la ricerca{' '}
                <Link to={`/student/research/r/${parent.id}`} className="font-semibold underline-offset-2 hover:underline text-white">{parent.title}</Link>
              </p>
            )}
            {chips.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {chips.slice(0, 6).map(x => (
                  <span key={x.id} className="text-[11px] font-medium px-2.5 py-1 rounded-full"
                    style={{ background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.86)', border: '1px solid rgba(255,255,255,0.14)' }}>
                    {x.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : undefined}
        actions={<>
          <HeroButton icon={Target} onClick={() => goTo('hypotheses')}>Vai alle ipotesi</HeroButton>
          <HeroButton variant="secondary" icon={CandlestickChart} onClick={() => goTo('testing')}>Test in SpaceQuant</HeroButton>
          {isAdmin && <HeroButton variant="secondary" icon={Settings2} onClick={() => navigate(`/admin/research?article=${article.id}`)}>Gestisci</HeroButton>}
        </>}
      />

      <div ref={contentTop} className="cinema-px mt-1 lg:mt-2 scroll-mt-0 lg:scroll-mt-6">
        {/* Parti della ricerca (telefono): barra fissa in alto */}
        <div className="lg:hidden sticky z-20 -mx-4 px-4 py-2.5 mb-4" style={{ top: 'env(safe-area-inset-top, 0px)', background: 'rgba(5,7,13,0.92)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}>
          <div ref={chipBar} className="flex gap-2 overflow-x-auto no-scrollbar">
            {SECTIONS.map((s, i) => <StepChip key={s.id} s={s} i={i} on={i === activeIndex} onClick={() => goTo(s.id)} />)}
          </div>
        </div>

        <div className="lg:grid lg:grid-cols-[272px_minmax(0,1fr)] xl:grid-cols-[292px_minmax(0,920px)] lg:gap-10 xl:gap-12">
          {/* Parti della ricerca (desktop): percorso a sinistra */}
          <aside className="hidden lg:block">
            <div className="sticky top-6">
              <Stepper activeIndex={activeIndex} counts={counts} onPick={id => goTo(id)} />
            </div>
          </aside>

          <main className="min-w-0">
            <Tone.Provider value={active.color}>
              <SectionHeader s={active} index={activeIndex} />
              <div key={active.id} className="space-y-4">
                {active.id === 'executive' && <SummarySection a={article} frequency={t.frequency[0]?.label} />}
                {active.id === 'mechanism' && <MechanismSection a={article} onSource={ref => goTo('sources', `src-${ref}`)} />}
                {active.id === 'evidence' && <EvidenceSection a={article} onSource={ref => goTo('sources', `src-${ref}`)} />}
                {active.id === 'hypotheses' && <HypothesesSection a={article} hyp={hyp} setHyp={setHyp} onTest={() => goTo('testing')} />}
                {active.id === 'testing' && <TestingSection a={article} hyp={hyp} setHyp={setHyp} />}
                {active.id === 'data' && <DataSection a={article} />}
                {active.id === 'limitations' && <LimitationsSection a={article} />}
                {active.id === 'sources' && <SourcesSection a={article} flash={flash} />}
                {active.id === 'related' && <RelatedSection related={related} byId={byId} />}
              </div>
            </Tone.Provider>

            <div className="mt-6 grid grid-cols-2 gap-3">
              {prev ? <NavCard s={prev} i={activeIndex - 1} dir="prev" onClick={() => goTo(prev.id)} /> : <span />}
              {next ? <NavCard s={next} i={activeIndex + 1} dir="next" onClick={() => goTo(next.id)} /> : <span />}
            </div>

            <p className="text-[11px] leading-relaxed pt-6" style={{ color: 'var(--ist-text-dim)' }}>
              Contenuto di ricerca: descrive un meccanismo e ipotesi da verificare. Non è un segnale operativo né una strategia validata.
            </p>
          </main>
        </div>
      </div>
    </div>
  )
}

// ─── Navigazione tra le parti ────────────────────────────────────────────────

function BackButton({ onClick, glass = false }: { onClick: () => void; glass?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 text-sm font-semibold ${glass ? 'h-9 pl-2.5 pr-3.5 rounded-full' : ''}`}
      style={glass
        ? { background: 'rgba(5,7,13,0.55)', color: '#fff', border: '1px solid rgba(255,255,255,0.16)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' }
        : { color: 'var(--ist-text-muted)' }}>
      <ArrowLeft size={16} /> Institutional Research
    </button>
  )
}

// Icone come nel resto della piattaforma: riquadro tenue con bordo sottile,
// tratto fine, nessun riempimento pieno e nessun bagliore.
function hexA(hex: string, a: number) {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h.slice(0, 6), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
const iconTile = (color: string, strong = false): React.CSSProperties => color === SHADE[0]
  ? { background: strong ? 'rgba(90,154,177,0.26)' : 'rgba(90,154,177,0.16)', border: `1px solid ${strong ? 'rgba(124,187,208,0.5)' : 'rgba(124,187,208,0.28)'}`, color: strong ? '#fff' : color }
  : { background: hexA(color, strong ? 0.22 : 0.13), border: `1px solid ${hexA(color, strong ? 0.5 : 0.28)}`, color: strong ? '#fff' : color }

function Stepper({ activeIndex, counts, onPick }: { activeIndex: number; counts: Partial<Record<SectionId, number>>; onPick: (id: SectionId) => void }) {
  return (
    <nav aria-label="Parti della ricerca">
      {PHASES.map((phase, p) => (
        <div key={phase} className={p ? 'mt-4' : ''}>
          <div className="rq-label mb-1.5 pl-2">{phase}</div>
          <div className="relative">
            <span className="absolute left-[23px] top-4 bottom-4 w-px" style={{ background: 'rgba(124,187,208,0.12)' }} />
            {SECTIONS.map((s, i) => {
              if (s.phase !== p) return null
              const on = i === activeIndex
              const Icon = s.icon
              const n = counts[s.id]
              return (
                <button key={s.id} type="button" onClick={() => onPick(s.id)}
                  className="relative flex items-center gap-3 w-full text-left py-1.5 pl-2 pr-2.5 rounded-lg transition-colors hover:bg-white/[0.03]"
                  style={on ? { background: 'rgba(124,187,208,0.08)', boxShadow: `inset 2px 0 0 ${s.color}` } : undefined}>
                  <span className="relative w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors" style={iconTile(s.color, on)}>
                    <Icon size={15} strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight" style={{ color: on ? '#fff' : 'var(--ist-text-muted)' }}>
                      <span className="rq-num text-[11px] font-bold" style={{ color: s.color }}>{num(i)}</span>
                      <span className="truncate">{s.it}</span>
                      {n != null && n > 0 && <span className="rq-num text-[10px] font-bold px-1.5 rounded" style={{ background: 'rgba(255,255,255,0.08)', color: 'var(--ist-text-muted)' }}>{n}</span>}
                    </span>
                    <span className="block text-[11px] leading-snug truncate mt-0.5" style={{ color: 'var(--ist-text-dim)' }}>{s.hint}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </nav>
  )
}

function StepChip({ s, i, on, onClick }: { s: SectionDef; i: number; on: boolean; onClick: () => void }) {
  const Icon = s.icon
  return (
    <button type="button" onClick={onClick}
      className="flex items-center gap-1.5 pl-2 pr-3 py-1.5 rounded-full text-[12.5px] font-semibold whitespace-nowrap flex-shrink-0 transition-colors"
      style={on
        ? { background: 'linear-gradient(135deg, #5A9AB1 0%, #286680 45%, #0A3346 100%)', color: '#fff', border: '1px solid rgba(124,187,208,0.45)' }
        : { background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.74)', border: '1px solid rgba(255,255,255,0.09)' }}>
      <span className="w-5 h-5 rounded-full flex items-center justify-center" style={{ color: on ? '#fff' : s.color }}>
        <Icon size={13} strokeWidth={1.9} />
      </span>
      <span className="rq-num opacity-70">{num(i)}</span> {s.it}
    </button>
  )
}

function SectionHeader({ s, index }: { s: SectionDef; index: number }) {
  const Icon = s.icon
  return (
    <header className="rq-panel relative overflow-hidden p-5 sm:p-6 mb-4"
      style={{ background: 'var(--ist-card-bg-premium), #0a0e17', borderColor: 'var(--ist-card-border-premium)' }}>
      <div className="flex items-start gap-4">
        <span className="w-12 h-12 lg:w-14 lg:h-14 rounded-2xl flex items-center justify-center flex-shrink-0" style={iconTile(s.color)}>
          <Icon size={24} strokeWidth={1.6} />
        </span>
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: s.color }}>
            Parte {num(index)} di 09 · {PHASES[s.phase]}
          </p>
          <h2 className="text-[24px] lg:text-[30px] font-extrabold tracking-tight leading-tight text-white mt-0.5">{s.it}</h2>
          <p className="text-[12px] font-medium" style={{ color: 'var(--ist-text-dim)' }}>{s.en}</p>
        </div>
      </div>
      <div className="mt-4 rounded-xl px-4 py-3 text-[13.5px] leading-relaxed" style={{ background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(124,187,208,0.14)', color: 'rgba(255,255,255,0.78)' }}>
        <span className="font-bold" style={{ color: s.color }}>A cosa serve · </span>{s.purpose}
      </div>
      <div className="mt-4 grid grid-cols-9 gap-1" aria-hidden>
        {SECTIONS.map((x, i) => (
          <span key={x.id} className="h-1 rounded-full" style={{ background: i === index ? '#7CBBD0' : i < index ? 'rgba(124,187,208,0.38)' : 'rgba(255,255,255,0.08)' }} />
        ))}
      </div>
    </header>
  )
}

function NavCard({ s, i, dir, onClick }: { s: SectionDef; i: number; dir: 'prev' | 'next'; onClick: () => void }) {
  const Icon = s.icon
  const next = dir === 'next'
  return (
    <button type="button" onClick={onClick} className={`rq-panel rq-row group p-3.5 lg:p-4 flex items-center gap-3 text-left ${next ? 'flex-row-reverse text-right' : ''}`}>
      {next ? <ChevronRight size={18} style={{ color: s.color }} className="flex-shrink-0" /> : <ChevronLeft size={18} style={{ color: s.color }} className="flex-shrink-0" />}
      <span className="w-9 h-9 rounded-xl hidden sm:flex items-center justify-center flex-shrink-0" style={iconTile(s.color)}>
        <Icon size={16} strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-bold uppercase tracking-[0.12em]" style={{ color: 'var(--ist-text-dim)' }}>{next ? 'Parte successiva' : 'Parte precedente'}</span>
        <span className="block text-[13.5px] lg:text-[15px] font-bold truncate text-white"><span className="rq-num" style={{ color: s.color }}>{num(i)}</span> {s.it}</span>
        <span className="hidden sm:block text-[11.5px] truncate" style={{ color: 'var(--ist-text-dim)' }}>{s.hint}</span>
      </span>
    </button>
  )
}

// ─── Mattoni ─────────────────────────────────────────────────────────────────

function Block({ title, icon: Icon, tone, children, className = '' }: { title?: string; icon?: LucideIcon; tone?: string; children: ReactNode; className?: string }) {
  const sectionTone = useContext(Tone)
  const c = tone ?? sectionTone
  return (
    <div className={`rq-panel p-5 sm:p-6 ${className}`}>
      {title && (
        <h3 className="flex items-center gap-2.5 text-[14px] lg:text-[15px] font-bold text-white mb-3.5">
          {Icon
            ? <span className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0" style={iconTile(c)}><Icon size={14} strokeWidth={1.9} /></span>
            : <span className="w-1 h-4 rounded-full flex-shrink-0" style={{ background: c }} />}
          {title}
        </h3>
      )}
      {children}
    </div>
  )
}

// Etichetta sopra, valore sotto (dentro griglie e blocchi).
function Item({ label, children }: { label: string; children: ReactNode }) {
  if (children == null || children === '' || (Array.isArray(children) && children.length === 0)) return null
  return (
    <div>
      <div className="rq-label mb-1">{label}</div>
      <div className="text-[14px] leading-relaxed whitespace-pre-line" style={{ color: 'var(--ist-text)' }}>{children}</div>
    </div>
  )
}

function Bullets({ items, tone, icon: Icon }: { items?: string[]; tone?: string; icon?: LucideIcon }) {
  const sectionTone = useContext(Tone)
  if (!items?.length) return null
  const c = tone ?? sectionTone
  return (
    <ul className="space-y-2 text-[14px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>
      {items.map((x, i) => (
        <li key={i} className="flex gap-2.5">
          {Icon
            ? <Icon size={15} strokeWidth={2.2} className="mt-[3px] flex-shrink-0" style={{ color: c }} />
            : <span className="mt-[9px] w-1.5 h-1.5 rounded-[1px] flex-shrink-0" style={{ background: c }} />}
          <span className="min-w-0">{x}</span>
        </li>
      ))}
    </ul>
  )
}

function Tags({ items }: { items?: string[] }) {
  if (!items?.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((x, i) => (
        <span key={i} className="text-[12px] font-medium px-2.5 py-1 rounded-full" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: 'var(--ist-text)' }}>{x}</span>
      ))}
    </div>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rq-cell px-3.5 py-3">
      <div className="rq-label">{label}</div>
      <div className="mt-1 text-[14px] font-semibold text-white truncate">{children}</div>
    </div>
  )
}

function Empty({ children = 'Non disponibile per questa ricerca.' }: { children?: ReactNode }) {
  return <p className="text-sm" style={{ color: 'var(--ist-text-dim)' }}>{children}</p>
}

function SourceRef({ code, onClick }: { code: string; onClick: (code: string) => void }) {
  return (
    <button type="button" onClick={() => onClick(code)} className="rq-num text-[11px] font-bold px-1.5 py-0.5 rounded hover:brightness-125"
      style={iconTile(SHADE[0])} title="Apri la fonte">
      {code}
    </button>
  )
}

function Markdown({ text, large = false }: { text: string; large?: boolean }) {
  return (
    <div className={`${large ? 'text-[15px] lg:text-[16px]' : 'text-[14px]'} leading-relaxed space-y-3`} style={{ color: 'var(--ist-text)' }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => <a href={href} onClick={e => href && openExternal(href, e)} className="underline" style={{ color: 'var(--ist-accent-text)' }}>{children}</a>,
          ul: ({ children }) => <ul className="list-disc pl-5 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1">{children}</ol>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

// ─── 01 Sintesi ──────────────────────────────────────────────────────────────

function SummarySection({ a, frequency }: { a: ArticleDetail; frequency?: string }) {
  const [open, setOpen] = useState(false)
  const scores = a.scores ?? {}
  const iso = a.published_at ?? a.created_at
  return (
    <>
      <Block title="In breve">
        {a.executive_summary ? <Markdown text={a.executive_summary} large /> : <Markdown text={a.summary} large />}
      </Block>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <Stat label="Stato scientifico"><StatusText status={a.scientific_status} /></Stat>
        <Stat label="Priorità di ricerca"><span className="rq-num">{a.overall_score != null ? `${Number(a.overall_score).toFixed(1)} / 10` : '—'}</span></Stat>
        <Stat label="Pubblicata">{formatDate(iso)}{a.version > 1 ? ` · v${a.version}` : ''}</Stat>
        <Stat label="Frequenza">{frequency ?? '—'}</Stat>
        <Stat label="Ipotesi da testare"><span className="rq-num">{a.research_hypotheses.length}</span></Stat>
        <Stat label="Fonti documentali"><span className="rq-num">{a.research_article_sources.length}</span></Stat>
      </div>

      {SCORE_KEYS.some(k => scores[k]) && (
        <Block title="Quanto vale la pena verificarla">
          <div className="flex items-end justify-between gap-4 mb-3">
            <div className="flex items-baseline gap-1.5">
              <span className="rq-num text-[34px] lg:text-[40px] font-extrabold leading-none text-white">{a.overall_score != null ? Number(a.overall_score).toFixed(1) : '—'}</span>
              <span className="rq-num text-sm" style={{ color: 'var(--ist-text-dim)' }}>/10</span>
            </div>
            <button type="button" onClick={() => setOpen(v => !v)} className="inline-flex items-center gap-1 text-[12px] font-semibold pb-1" style={{ color: 'var(--ist-text-muted)' }}>
              {open ? 'Nascondi motivazioni' : 'Mostra motivazioni'}
              <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          </div>
          {a.overall_score != null && <Segments value={a.overall_score} count={20} height="h-2" className="mb-5" />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {SCORE_KEYS.map(k => {
              const s = scores[k]
              if (!s) return null
              return (
                <div key={k} className="rq-cell px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px]" style={{ color: 'var(--ist-text-muted)' }}>{SCORE_LABELS[k]}</span>
                    <span className="rq-num text-[13px] font-bold text-white">{Number(s.score).toFixed(1)}</span>
                  </div>
                  <Segments value={s.score} className="mt-2" />
                  {open && s.rationale && <p className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>{s.rationale}</p>}
                </div>
              )
            })}
          </div>
          <p className="mt-3 text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>
            I punteggi servono a decidere cosa verificare per primo. Non indicano la probabilità di profitto.
          </p>
        </Block>
      )}
    </>
  )
}

// ─── 02 Il meccanismo ────────────────────────────────────────────────────────

const BASIS_TONE: Record<string, string> = { fatto_documentato: '#46D39A', inferenza_teorica: '#9AA8B6', ipotesi_sperimentale: '#F6C85F' }

function MechanismSection({ a, onSource }: { a: ArticleDetail; onSource: (code: string) => void }) {
  const tone = useContext(Tone)
  const m = a.mechanism ?? {}
  const statements = m.statements ?? []
  const when = [m.activation_conditions && `Condizioni: ${m.activation_conditions}`, m.timing && `Momento: ${m.timing}`].filter(Boolean).join('\n')
  const chain = [
    { label: 'Chi', q: 'Quale operatore è coinvolto', text: m.operator },
    { label: 'Perché', q: 'Quale obbligo o incentivo lo spinge', text: m.obligation_or_incentive },
    { label: 'Quando', q: 'In quali condizioni e in che momento', text: when },
    { label: 'Cosa fa', q: 'Quale esposizione deve modificare', text: m.exposure_to_adjust },
    { label: 'Effetto', q: 'Che pressione può creare sul prezzo', text: m.market_pressure },
  ].filter(x => x.text)
  const context = [
    { label: 'Perché esiste la regola', text: m.why_it_exists },
    { label: 'Capitale coinvolto', text: m.capital_involved },
    { label: 'Chi può assorbire il flusso', text: m.opposing_flows },
  ].filter(x => x.text)

  if (!chain.length && !statements.length) return <Block><Empty /></Block>
  return (
    <>
      {chain.length > 0 && (
        <Block title="La catena causale, passo per passo">
          <ol>
            {chain.map((c, i) => (
              <li key={c.label} className="relative flex gap-4 pb-4 last:pb-0">
                {i < chain.length - 1 && <span className="absolute left-[17px] top-9 bottom-0 w-px" style={{ background: `linear-gradient(${tone}80, ${tone}22)` }} />}
                <span className="relative z-10 w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 text-[13px] font-extrabold rq-num"
                  style={iconTile(tone)}>{i + 1}</span>
                <div className="rq-cell flex-1 min-w-0 px-4 py-3">
                  <div className="flex items-baseline gap-2 flex-wrap mb-1">
                    <span className="text-[13px] font-extrabold uppercase tracking-[0.08em]" style={{ color: tone }}>{c.label}</span>
                    <span className="text-[11.5px]" style={{ color: 'var(--ist-text-dim)' }}>{c.q}</span>
                  </div>
                  <p className="text-[14px] leading-relaxed whitespace-pre-line" style={{ color: 'var(--ist-text)' }}>{c.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Block>
      )}

      {context.length > 0 && (
        <div className={`grid grid-cols-1 gap-2.5 ${context.length >= 3 ? 'lg:grid-cols-3' : context.length === 2 ? 'lg:grid-cols-2' : ''}`}>
          {context.map(c => (
            <div key={c.label} className="rq-panel p-4">
              <div className="rq-label mb-1.5">{c.label}</div>
              <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{c.text}</p>
            </div>
          ))}
        </div>
      )}

      {statements.length > 0 && (
        <Block title="Cosa è documentato e cosa è dedotto">
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 mb-3.5 text-[11.5px]" style={{ color: 'var(--ist-text-muted)' }}>
            <Legend tone={BASIS_TONE.fatto_documentato}>Fatto documentato: scritto in un documento ufficiale</Legend>
            <Legend tone={BASIS_TONE.inferenza_teorica}>Inferenza teorica: dedotto dal ragionamento</Legend>
            <Legend tone={BASIS_TONE.ipotesi_sperimentale}>Ipotesi sperimentale: da verificare con i dati</Legend>
          </div>
          <div className="space-y-2">
            {statements.map((s, i) => {
              const c = BASIS_TONE[s.basis] ?? '#9AA8B6'
              return (
                <div key={i} className="rq-cell px-3.5 py-2.5" style={{ boxShadow: `inset 3px 0 0 ${c}` }}>
                  <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-[0.08em]" style={{ color: c }}>{STATEMENT_BASIS[s.basis]}</span>
                    <span className="text-[10.5px]" style={{ color: 'var(--ist-text-dim)' }}>· {STATEMENT_NATURE[s.nature]}</span>
                    {s.source_ref && <span className="ml-auto"><SourceRef code={s.source_ref} onClick={onSource} /></span>}
                  </div>
                  <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{s.text}</p>
                </div>
              )
            })}
          </div>
        </Block>
      )}
    </>
  )
}

function Legend({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: tone }} />{children}</span>
}

// ─── 03 Le evidenze ──────────────────────────────────────────────────────────

function EvidenceSection({ a, onSource }: { a: ArticleDetail; onSource: (code: string) => void }) {
  const ev = a.evidence_summary ?? {}
  const withExcerpt = a.research_article_sources.filter(s => s.excerpt)
  if (!ev.common_behaviors?.length && !ev.conflicting_behaviors?.length && !withExcerpt.length && !ev.notes) return <Block><Empty /></Block>
  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Block title="Cosa si ripete" icon={Check} tone="#46D39A">
          {ev.common_behaviors?.length ? <Bullets items={ev.common_behaviors} tone="#46D39A" icon={Check} /> : <Empty>Nessun comportamento ricorrente indicato.</Empty>}
        </Block>
        <Block title="Cosa va in senso contrario" icon={X} tone="#FF6B7A">
          {ev.conflicting_behaviors?.length ? <Bullets items={ev.conflicting_behaviors} tone="#FF6B7A" icon={X} /> : <Empty>Nessun documento contrastante trovato.</Empty>}
        </Block>
      </div>

      {ev.notes && (
        <Block title="Note">
          <p className="text-[14px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{ev.notes}</p>
        </Block>
      )}

      {withExcerpt.length > 0 && (
        <Block title="Estratti dai documenti" icon={Quote}>
          <div className="space-y-3">
            {withExcerpt.map(s => {
              const c = s.role === 'contrary' ? '#FF6B7A' : '#46D39A'
              return (
                <figure key={s.id} className="rq-cell px-4 py-3.5" style={{ boxShadow: `inset 3px 0 0 ${c}` }}>
                  <blockquote className="text-[14px] leading-relaxed italic" style={{ color: 'var(--ist-text)' }}>«{s.excerpt}»</blockquote>
                  <figcaption className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px]" style={{ color: 'var(--ist-text-dim)' }}>
                    {s.ref_code && <SourceRef code={s.ref_code} onClick={onSource} />}
                    <span>{s.publisher}{s.section_ref ? ` · ${s.section_ref}` : ''}</span>
                    {s.excerpt_verified && <span className="inline-flex items-center gap-1" style={{ color: '#46D39A' }}><Check size={11} strokeWidth={3} /> verificato sul documento</span>}
                  </figcaption>
                </figure>
              )
            })}
          </div>
        </Block>
      )}
    </>
  )
}

// ─── 04 Le ipotesi ───────────────────────────────────────────────────────────

function hypothesisTone(s: Hypothesis['status']) {
  return s === 'validated' ? '#4CC38A' : s === 'refuted' ? '#FF6B7A' : s === 'preliminary' ? '#9BD18B' : s === 'testing' ? '#E8C46A' : '#A9B4C2'
}

function HypothesisTabs({ list, hyp, setHyp }: { list: Hypothesis[]; hyp: number; setHyp: (i: number) => void }) {
  const tone = useContext(Tone)
  if (list.length < 2) return null
  return (
    <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1">
      {list.map((h, i) => {
        const on = i === hyp
        return (
          <button key={h.id} type="button" onClick={() => setHyp(i)}
            className="flex items-center gap-2 pl-2 pr-3.5 py-2 rounded-xl text-left flex-shrink-0 max-w-[300px] transition-colors"
            style={on
              ? { background: `${tone}1F`, border: `1px solid ${tone}70` }
              : { background: '#0a0e17', border: '1px solid rgba(255,255,255,0.08)' }}>
            <span className="rq-num text-[11px] font-bold px-1.5 py-0.5 rounded" style={on ? iconTile(tone, true) : { background: 'rgba(255,255,255,0.08)', color: 'var(--ist-text-muted)' }}>{h.code}</span>
            <span className="text-[12.5px] font-semibold truncate" style={{ color: on ? '#fff' : 'var(--ist-text-muted)' }}>{h.title}</span>
          </button>
        )
      })}
    </div>
  )
}

function HypothesesSection({ a, hyp, setHyp, onTest }: { a: ArticleDetail; hyp: number; setHyp: (i: number) => void; onTest: () => void }) {
  const tone = useContext(Tone)
  const list = a.research_hypotheses
  const h = list[Math.min(hyp, list.length - 1)]
  if (!h) return <Block><Empty>Nessuna ipotesi formulata.</Empty></Block>
  const d = h.details ?? {}
  const st = hypothesisTone(h.status)
  return (
    <>
      <HypothesisTabs list={list} hyp={hyp} setHyp={setHyp} />

      <Block>
        <div className="flex items-start gap-3 flex-wrap">
          <span className="rq-num text-[12px] font-bold px-2 py-1 rounded-md" style={iconTile(tone)}>{h.code}</span>
          <h3 className="flex-1 min-w-0 text-[17px] lg:text-[19px] font-bold leading-snug text-white">{h.title}</h3>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ color: st, background: `${st}14`, border: `1px solid ${st}35` }}>{HYPOTHESIS_LABELS[h.status]}</span>
        </div>
        {h.needs_retest && (
          <div className="mt-3 inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-lg" style={{ color: '#F0A35E', background: 'rgba(240,163,94,0.1)', border: '1px solid rgba(240,163,94,0.3)' }}>
            <RefreshCcw size={12} /> Le regole sono cambiate: i test vanno ripetuti.
          </div>
        )}
        <p className="mt-3 text-[15px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{h.description}</p>
      </Block>

      {(d.activation_conditions || d.expected_effect) && (
        <Block title="Se… allora…">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-2.5 items-stretch">
            <div className="rq-cell px-4 py-3.5">
              <div className="text-[12px] font-extrabold uppercase tracking-[0.1em] mb-1.5" style={{ color: tone }}>Se</div>
              <p className="text-[14px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{d.activation_conditions || '—'}</p>
            </div>
            <div className="flex items-center justify-center" style={{ color: tone }}>
              <ArrowRight size={20} className="hidden lg:block" /><ArrowDown size={18} className="lg:hidden" />
            </div>
            <div className="rq-cell px-4 py-3.5" style={{ background: `${tone}10`, borderColor: `${tone}40` }}>
              <div className="text-[12px] font-extrabold uppercase tracking-[0.1em] mb-1.5" style={{ color: tone }}>Allora ci aspettiamo</div>
              <p className="text-[14px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{d.expected_effect || '—'}</p>
            </div>
          </div>
          {(d.market || d.time_window) && (
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]" style={{ color: 'var(--ist-text-muted)' }}>
              {d.market && <span>Mercato: <b className="text-white font-semibold">{d.market}</b></span>}
              {d.time_window && <span>Finestra: <b className="text-white font-semibold">{d.time_window}</b></span>}
            </div>
          )}
        </Block>
      )}

      <Block title="Come si misura">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          <Item label="Variabili indipendenti (la causa)">{d.independent_variables?.length ? <Tags items={d.independent_variables} /> : null}</Item>
          <Item label="Variabile dipendente (l’effetto)">{d.dependent_variable}</Item>
          <Item label="Ipotesi nulla (se non c’è effetto)">{d.null_hypothesis}</Item>
          <Item label="Gruppo di controllo (il confronto)">{d.control_group}</Item>
        </div>
      </Block>

      {h.rationale && (
        <Block title="Perché dovrebbe succedere">
          <p className="text-[14px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{h.rationale}</p>
        </Block>
      )}

      {(d.confounders?.length || d.invalidation?.length) ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Block title="Cosa può falsare il risultato" icon={AlertTriangle} tone="#F0A35E">
            {d.confounders?.length ? <Bullets items={d.confounders} tone="#F0A35E" /> : <Empty>Nessun fattore indicato.</Empty>}
          </Block>
          <Block title="Quando la consideriamo smentita" icon={X} tone="#FF6B7A">
            {d.invalidation?.length ? <Bullets items={d.invalidation} tone="#FF6B7A" /> : <Empty>Nessuna condizione indicata.</Empty>}
          </Block>
        </div>
      ) : null}

      {(h.research_results ?? []).length > 0 && (
        <Block title="Risultati sperimentali">
          <div className="space-y-2">
            {(h.research_results ?? []).map(r => {
              const c = r.verdict === 'supports' ? '#4CC38A' : r.verdict === 'refutes' ? '#FF6B7A' : '#A9B4C2'
              return (
                <div key={r.id} className="rq-cell px-3.5 py-3" style={{ boxShadow: `inset 3px 0 0 ${c}` }}>
                  <div className="text-[12px] font-semibold" style={{ color: c }}>
                    {r.verdict === 'supports' ? 'A supporto' : r.verdict === 'refutes' ? 'Contro l’ipotesi' : 'Non conclusivo'}
                    <span className="font-normal" style={{ color: 'var(--ist-text-dim)' }}>
                      {' · '}{r.source === 'spacequant' ? 'SpaceQuant' : 'inserito dall’admin'}{r.sample_size ? ` · ${r.sample_size} osservazioni` : ''}
                      {r.period_from ? ` · ${r.period_from} → ${r.period_to ?? 'oggi'}` : ''}
                    </span>
                  </div>
                  <p className="mt-1 text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{r.summary}</p>
                </div>
              )
            })}
          </div>
        </Block>
      )}

      <button type="button" onClick={onTest} className="rq-panel rq-row w-full p-4 flex items-center gap-3 text-left">
        <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={iconTile(SHADE[1])}><CandlestickChart size={16} strokeWidth={1.8} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-[14px] font-bold text-white">Come si verifica {h.code}</span>
          <span className="block text-[12px]" style={{ color: 'var(--ist-text-dim)' }}>Apri il piano di test in SpaceQuant per questa ipotesi</span>
        </span>
        <ChevronRight size={18} style={{ color: SHADE[1] }} />
      </button>
    </>
  )
}

// ─── 05 Il test in SpaceQuant ────────────────────────────────────────────────

function TestingSection({ a, hyp, setHyp }: { a: ArticleDetail; hyp: number; setHyp: (i: number) => void }) {
  const tone = useContext(Tone)
  const list = a.research_hypotheses
  const h = list[Math.min(hyp, list.length - 1)]
  const [showJson, setShowJson] = useState(false)
  const [copied, setCopied] = useState(false)
  if (!h) return <Block><Empty>Nessuna ipotesi da testare.</Empty></Block>
  const tp = h.test_plan ?? {}
  const spec = { hypothesis: `${h.code} ${h.title}`, ...h.spacequant_spec }
  const copy = async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(spec, null, 2)); setCopied(true); setTimeout(() => setCopied(false), 1800) } catch { /* niente */ }
  }
  const groups: { title: string; n: number; items: [string, ReactNode][] }[] = [
    { title: 'Cosa testare', n: 1, items: [['Strumenti', tp.instruments?.length ? <Tags items={tp.instruments} /> : null], ['Timeframe', tp.timeframe], ['Orizzonte', tp.horizon]] },
    { title: 'Su quali casi', n: 2, items: [['Condizioni dell’evento', tp.conditions?.length ? <Bullets items={tp.conditions} /> : null], ['Dataset', tp.datasets?.length ? <Bullets items={tp.datasets} /> : null], ['Campione minimo', tp.sample_size]] },
    { title: 'Come misurare', n: 3, items: [['Metriche', tp.metrics?.length ? <Tags items={tp.metrics} /> : null], ['Confronto con i giorni normali', tp.baseline_comparison]] },
    { title: 'Controlli contro gli errori', n: 4, items: [['Test di robustezza', tp.robustness?.length ? <Bullets items={tp.robustness} /> : null], ['Look-ahead bias e data snooping', tp.bias_controls?.length ? <Bullets items={tp.bias_controls} /> : null], ['Spread, commissioni, slippage e swap', tp.costs_impact]] },
  ]
  return (
    <>
      <HypothesisTabs list={list} hyp={hyp} setHyp={setHyp} />
      {list.length < 2 && (
        <div className="flex items-center gap-2.5">
          <span className="rq-num text-[12px] font-bold px-2 py-1 rounded-md" style={iconTile(tone)}>{h.code}</span>
          <span className="text-[15px] font-bold text-white">{h.title}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {groups.map(g => (
          <div key={g.title} className="rq-panel p-5">
            <h3 className="flex items-center gap-2.5 text-[14px] font-bold text-white mb-3.5">
              <span className="rq-num w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-extrabold" style={iconTile(tone)}>{g.n}</span>
              {g.title}
            </h3>
            <div className="space-y-3.5">
              {g.items.map(([label, value]) => <Item key={label} label={label}>{value}</Item>)}
            </div>
          </div>
        ))}
      </div>

      <LiveBlock spec={h.spacequant_spec} />

      <Block title="Schema per SpaceQuant" icon={Braces}>
        <p className="text-[13px] leading-relaxed mb-4" style={{ color: 'var(--ist-text-muted)' }}>
          È la ricetta del backtest scritta in un formato che un programma sa leggere. Non è una strategia, non è codice da
          eseguire e non contiene risultati: descrive soltanto <b className="font-semibold text-white">cosa misurare, su quali mercati e in quali giorni</b>,
          così SpaceQuant potrà impostare il test da solo invece di configurarlo a mano. Ecco cosa contiene:
        </p>
        <SpecReadable spec={h.spacequant_spec} />
        <div className="flex gap-2 mt-4">
          <button type="button" onClick={() => setShowJson(v => !v)} className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl"
            style={{ background: 'rgba(90,154,177,0.16)', color: '#fff', border: '1px solid rgba(124,187,208,0.28)' }}>
            <Braces size={12} /> {showJson ? 'Nascondi il codice' : 'Mostra il codice (JSON)'}
          </button>
          <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl"
            style={{ background: 'var(--ist-w6)', color: copied ? '#4CC38A' : 'var(--ist-text-muted)', border: '1px solid var(--ist-w8)' }}>
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copiato' : 'Copia JSON'}
          </button>
        </div>
        {showJson && (
          <pre className="mt-3 p-3.5 rounded-xl text-[11.5px] leading-relaxed overflow-x-auto"
            style={{ background: '#05070d', border: '1px solid rgba(124,187,208,0.14)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' }}>
            <JsonView value={spec} />
          </pre>
        )}
      </Block>
    </>
  )
}

// Lo schema SpaceQuant spiegato a parole, campo per campo.
const VAR_ROLE: Record<string, string> = {
  independent: 'Causa', dependent: 'Effetto da misurare', control: 'Di controllo', filter: 'Filtro',
}
const strList = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []
const objList = (v: unknown) => Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []
const str = (v: unknown) => typeof v === 'string' && v.trim() ? v : null

// Il gruppo SpaceQuant dell'ipotesi (cosa si testa oggi e cosa va nell'EA) e cosa
// serve per farla girare in live su MT5 (non per verificarla).
function LiveBlock({ spec }: { spec: Record<string, unknown> }) {
  const live = liveOf(spec?.live)
  if (!live) return null
  const lc = LIVE_COLORS[live.level]
  const g = live.group
  const gc = g ? SQ_GROUP_COLORS[g] : lc
  const green = SQ_GROUP_COLORS.g1
  return (
    <Block title="SpaceQuant e live su MT5" icon={RadioTower}>
      <div className="flex items-center gap-2 flex-wrap">
        {g && (
          <span className="text-[12px] font-bold px-2.5 py-1 rounded-full" style={{ color: gc, background: `${gc}1F`, border: `1px solid ${gc}40` }}>
            {SQ_GROUP_LABELS[g]}
          </span>
        )}
        {live.csv_bridge && (
          <span className="text-[12px] font-bold px-2.5 py-1 rounded-full" style={{ color: green, background: `${green}14`, border: `1px dashed ${green}66` }}>
            {CSV_BRIDGE_LABEL}
          </span>
        )}
        <span className="text-[12px] font-semibold px-2.5 py-1 rounded-full" style={{ color: lc, background: 'transparent', border: `1px solid ${lc}40` }}>
          {LIVE_LABELS[live.level]}
        </span>
      </div>
      <p className="mt-2.5 text-[13px]" style={{ color: 'var(--ist-text-muted)' }}>{g ? SQ_GROUP_HINTS[g] : LIVE_HINTS[live.level]}</p>
      {live.csv_bridge && <p className="mt-1.5 text-[13px]" style={{ color: green }}>{CSV_BRIDGE_HINT}</p>}
      {live.group_note && <p className="mt-1.5 text-[13px] text-white">{live.group_note}</p>}
      {live.note && <p className="mt-2.5 text-[13px]" style={{ color: '#E8C46A' }}>{live.note}</p>}
      {live.inputs.length > 0 && (
        <div className="mt-3.5 rounded-xl overflow-hidden" style={{ border: '1px solid rgba(124,187,208,0.14)' }}>
          {live.inputs.map((x, i) => (
            <div key={i} className="px-4 py-3 grid grid-cols-1 sm:grid-cols-[110px_minmax(0,1fr)] gap-x-4 gap-y-1"
              style={{ background: i % 2 ? 'transparent' : 'rgba(124,187,208,0.035)', borderTop: i ? '1px solid rgba(124,187,208,0.1)' : undefined }}>
              <span className="text-[11px] font-semibold self-start inline-block px-2 py-0.5 rounded-full w-fit" style={iconTile(SHADE[0])}>
                {LIVE_KIND_LABELS[x.kind] ?? x.kind}
              </span>
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-white">{x.name}{x.optional && <span className="font-normal" style={{ color: 'var(--ist-text-dim)' }}> · facoltativo</span>}</p>
                <p className="text-[12.5px]" style={{ color: 'var(--ist-text-muted)' }}>{[x.source, x.timing].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </Block>
  )
}

function SpecReadable({ spec }: { spec: Record<string, unknown> }) {
  const markets = strList(spec.markets)
  const variables = objList(spec.variables)
  const events = objList(spec.events)
  const conditions = strList(spec.conditions)
  const controls = strList(spec.control_groups)
  const datasets = strList(spec.datasets)
  const metrics = strList(spec.metrics)
  const rows: { k: string; what: string; v: ReactNode }[] = []
  if (markets.length) rows.push({ k: 'Mercati', what: 'Su quali strumenti fare il test', v: <Tags items={markets} /> })
  if (str(spec.timeframe) || str(spec.horizon)) rows.push({
    k: 'Tempi', what: 'Grafico da usare e per quanto osservare dopo l’evento',
    v: <span className="text-[13.5px]" style={{ color: 'var(--ist-text)' }}>{[str(spec.timeframe) && `Timeframe ${spec.timeframe}`, str(spec.horizon) && `orizzonte ${spec.horizon}`].filter(Boolean).join(' · ')}</span>,
  })
  if (events.length) rows.push({
    k: 'Evento', what: 'La regola esatta per trovare nello storico ogni giorno in cui il meccanismo si attiva',
    v: <div className="space-y-1.5">{events.map((e, i) => (
      <p key={i} className="text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>
        <b className="font-semibold text-white">{String(e.name ?? '')}</b>{str(e.rule) && <> — {String(e.rule)}</>}
      </p>))}</div>,
  })
  if (conditions.length) rows.push({ k: 'Condizioni', what: 'Quando l’evento conta (gli altri casi si escludono)', v: <Bullets items={conditions} /> })
  if (variables.length) rows.push({
    k: 'Variabili', what: 'Cosa si misura, e che ruolo ha ogni misura',
    v: <div className="space-y-2">{variables.map((x, i) => (
      <div key={i} className="text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>
        <span className="inline-block text-[10.5px] font-semibold px-2 py-0.5 rounded-full mr-2 align-[1px]" style={iconTile(SHADE[0])}>{VAR_ROLE[String(x.role)] ?? String(x.role ?? '')}</span>
        <b className="font-semibold text-white">{String(x.name ?? '')}</b>{str(x.definition) && <>: {String(x.definition)}</>}
      </div>))}</div>,
  })
  if (controls.length) rows.push({ k: 'Confronto', what: 'I giorni “normali” con cui confrontare i giorni dell’evento', v: <Bullets items={controls} /> })
  if (str(spec.expected_behavior)) rows.push({ k: 'Cosa ci aspettiamo', what: 'Il risultato che confermerebbe l’ipotesi', v: <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{String(spec.expected_behavior)}</p> })
  if (metrics.length) rows.push({ k: 'Metriche', what: 'I numeri che il backtest dovrà calcolare', v: <Tags items={metrics} /> })
  if (datasets.length) rows.push({ k: 'Dati', what: 'Le serie storiche necessarie', v: <Bullets items={datasets} /> })
  if (!rows.length) return <Empty>Schema non disponibile per questa ipotesi.</Empty>
  return (
    <div className="rounded-xl overflow-hidden" style={{ border: '1px solid rgba(124,187,208,0.14)' }}>
      {rows.map((r, i) => (
        <div key={r.k} className="grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-x-5 gap-y-1.5 px-4 py-3.5"
          style={{ background: i % 2 ? 'transparent' : 'rgba(124,187,208,0.035)', borderTop: i ? '1px solid rgba(124,187,208,0.1)' : undefined }}>
          <div>
            <div className="text-[13px] font-bold text-white">{r.k}</div>
            <div className="text-[11.5px] leading-snug mt-0.5" style={{ color: 'var(--ist-text-dim)' }}>{r.what}</div>
          </div>
          <div className="min-w-0">{r.v}</div>
        </div>
      ))}
    </div>
  )
}

// JSON con colori da editor (chiavi, stringhe, numeri), senza dipendenze.
function JsonView({ value }: { value: unknown }) {
  const text = JSON.stringify(value, null, 2)
  const parts: ReactNode[] = []
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    if (m[1]) {
      parts.push(<span key={i++} style={{ color: m[2] ? '#7CBBD0' : '#9BD18B' }}>{m[1]}</span>)
      if (m[2]) parts.push(m[2])
    } else if (m[3]) parts.push(<span key={i++} style={{ color: '#F6C85F' }}>{m[3]}</span>)
    else if (m[4]) parts.push(<span key={i++} style={{ color: '#F0A35E' }}>{m[4]}</span>)
    last = re.lastIndex
  }
  if (last < text.length) parts.push(text.slice(last))
  return <code style={{ color: 'rgba(255,255,255,0.62)' }}>{parts}</code>
}

// ─── 06 I dati necessari ─────────────────────────────────────────────────────

const TRI: Record<string, string> = { yes: 'Sì', partial: 'In parte', no: 'No', unknown: 'Da verificare' }
const COST: Record<string, string> = { free: 'Gratuito', paid: 'A pagamento', mixed: 'Misto', unknown: 'Da verificare' }
const triTone = (v: string) => v === 'yes' ? '#4CC38A' : v === 'partial' ? '#E8C46A' : v === 'no' ? '#FF6B7A' : undefined
const costTone = (v: string) => v === 'free' ? '#4CC38A' : v === 'paid' ? '#FF6B7A' : v === 'mixed' ? '#E8C46A' : '#A9B4C2'

function DataSection({ a }: { a: ArticleDetail }) {
  const items = a.data_requirements?.items ?? []
  if (!items.length) return <Block><Empty /></Block>
  const free = items.filter(d => d.cost === 'free').length
  const inSq = items.filter(d => d.spacequant_usable === 'yes').length
  const live = items.filter(d => d.mt5_live === 'yes').length
  return (
    <>
      <div className="grid grid-cols-3 gap-2.5">
        <Stat label="Gratuiti"><span className="rq-num">{free} di {items.length}</span></Stat>
        <Stat label="Già in SpaceQuant"><span className="rq-num">{inSq} di {items.length}</span></Stat>
        <Stat label="Live su MT5"><span className="rq-num">{live} di {items.length}</span></Stat>
      </div>
      {items.map((d, i) => {
        const ct = costTone(d.cost)
        return (
          <Block key={i}>
            <div className="flex items-start gap-3 flex-wrap">
              <span className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0" style={iconTile(SHADE[1])}><Database size={14} strokeWidth={1.8} /></span>
              <div className="flex-1 min-w-0">
                <div className="text-[15px] font-bold text-white leading-snug">{d.data}</div>
                {d.sources && <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--ist-text-muted)' }}>Dove si trova: {d.sources}</p>}
              </div>
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ color: ct, background: `${ct}14`, border: `1px solid ${ct}35` }}>{COST[d.cost]}</span>
            </div>
            <div className="mt-3.5 grid grid-cols-2 lg:grid-cols-4 gap-2">
              <DataStat k="Granularità" v={d.granularity} />
              <DataStat k="Storico" v={d.history_depth} />
              <DataStat k="In SpaceQuant" v={TRI[d.spacequant_usable]} tone={triTone(d.spacequant_usable)} />
              <DataStat k="Live su MT5" v={TRI[d.mt5_live]} tone={triTone(d.mt5_live)} />
            </div>
            {d.limitations && <p className="mt-3 text-[12.5px] leading-relaxed" style={{ color: 'var(--ist-text-dim)' }}><b className="font-semibold" style={{ color: 'var(--ist-text-muted)' }}>Limiti:</b> {d.limitations}</p>}
          </Block>
        )
      })}
    </>
  )
}

function DataStat({ k, v, tone }: { k: string; v?: string | null; tone?: string }) {
  return (
    <div className="rounded-lg px-2.5 py-2" style={{ background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.05)' }}>
      <div className="text-[9.5px] font-bold uppercase tracking-[0.1em] truncate" style={{ color: 'var(--ist-text-dim)' }}>{k}</div>
      <div className="text-[12.5px] font-semibold mt-0.5 truncate flex items-center gap-1.5" style={{ color: v ? 'var(--ist-text)' : 'var(--ist-text-dim)' }}>
        {tone && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: tone }} />}
        {v || '—'}
      </div>
    </div>
  )
}

// ─── 07 I limiti ─────────────────────────────────────────────────────────────

function LimitationsSection({ a }: { a: ArticleDetail }) {
  const l = a.limitations ?? {}
  const cards: { title: string; items?: string[]; text?: string }[] = [
    { title: 'Evidenze contrarie', items: l.contrary_evidence },
    { title: 'Limiti dei dati', items: l.data_limits },
    { title: 'Ipotesi non ancora verificate', items: l.assumptions },
    { title: 'Altri meccanismi che spiegherebbero lo stesso effetto', items: l.competing_mechanisms },
    { title: 'Rischio che l’anomalia sparisca', text: l.decay_risk },
  ].filter(c => c.items?.length || c.text)
  if (!cards.length && !l.backtest_useless_if?.length) return <Block><Empty /></Block>
  return (
    <>
      {l.backtest_useless_if?.length ? (
        <div className="rq-panel p-5 sm:p-6" style={{ background: 'linear-gradient(135deg, rgba(255,107,122,0.12), transparent 70%), #0a0e17', borderColor: 'rgba(255,107,122,0.35)' }}>
          <h3 className="flex items-center gap-2.5 text-[15px] font-bold text-white mb-3">
            <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={iconTile('#FF6B7A')}><AlertTriangle size={14} strokeWidth={1.9} /></span>
            Il backtest sarebbe inutile se…
          </h3>
          <Bullets items={l.backtest_useless_if} tone="#FF6B7A" />
        </div>
      ) : null}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {cards.map(c => (
          <Block key={c.title} title={c.title}>
            {c.items?.length ? <Bullets items={c.items} /> : <p className="text-[14px] leading-relaxed" style={{ color: 'var(--ist-text)' }}>{c.text}</p>}
          </Block>
        ))}
      </div>
    </>
  )
}

// ─── 08 Le fonti ─────────────────────────────────────────────────────────────

const ROLE_TONE: Record<string, string> = { supporting: '#46D39A', contrary: '#FF6B7A', context: '#9AA8B6' }

function SourcesSection({ a, flash }: { a: ArticleDetail; flash: string | null }) {
  const list = a.research_article_sources
  if (!list.length) return <Block><Empty>Nessuna fonte registrata.</Empty></Block>
  const by = (r: string) => list.filter(s => s.role === r).length
  return (
    <>
      <div className="grid grid-cols-3 gap-2.5">
        <Stat label="A supporto"><span className="rq-num" style={{ color: ROLE_TONE.supporting }}>{by('supporting')}</span></Stat>
        <Stat label="Contrarie"><span className="rq-num" style={{ color: ROLE_TONE.contrary }}>{by('contrary')}</span></Stat>
        <Stat label="Di contesto"><span className="rq-num">{by('context')}</span></Stat>
      </div>
      <ol className="space-y-3">
        {list.map((s, i) => {
          const url = s.research_documents?.url
          const ref = s.ref_code || `S${i + 1}`
          const rt = ROLE_TONE[s.role] ?? '#9AA8B6'
          const lit = flash === `src-${ref}`
          return (
            <li key={s.id} id={`src-${ref}`} className="rq-panel p-4 sm:p-5 scroll-mt-24 transition-shadow"
              style={{ boxShadow: lit ? '0 0 0 2px #7CBBD0' : `inset 3px 0 0 ${rt}` }}>
              <div className="flex items-start gap-3">
                <span className="rq-num text-[12px] font-bold px-2 py-1 rounded-md flex-shrink-0" style={iconTile(SHADE[0])}>{ref}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-[14.5px] font-bold leading-snug text-white">{s.title || url}</div>
                  <div className="mt-0.5 text-[12px]" style={{ color: 'var(--ist-text-muted)' }}>
                    {[s.publisher, s.published_on, s.version && `versione ${s.version}`, s.section_ref].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0" style={{ color: rt, background: `${rt}14`, border: `1px solid ${rt}35` }}>{SOURCE_ROLE_LABELS[s.role]}</span>
              </div>
              {s.relevance && <p className="mt-3 text-[13.5px] leading-relaxed" style={{ color: 'var(--ist-text)' }}><b className="font-semibold" style={{ color: 'var(--ist-text-muted)' }}>Perché conta:</b> {s.relevance}</p>}
              {s.excerpt && (
                <blockquote className="mt-2.5 text-[12.5px] italic leading-relaxed pl-3" style={{ color: 'var(--ist-text-muted)', borderLeft: '2px solid rgba(255,255,255,0.12)' }}>«{s.excerpt}»</blockquote>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]" style={{ color: 'var(--ist-text-dim)' }}>
                <span>{VERIFICATION_LABELS[s.verification]}</span>
                {s.accessed_at && <span>Consultata il {formatDate(s.accessed_at)}</span>}
                {url && (
                  <a href={url} onClick={e => openExternal(url, e)} className="inline-flex items-center gap-1 font-semibold ml-auto" style={{ color: 'var(--ist-accent-text)' }}>
                    Apri documento <ExternalLink size={11} />
                  </a>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )
}

// ─── 09 Ricerche collegate ───────────────────────────────────────────────────

const RELATED_LABELS: Record<RelatedArticle['kind'], string> = {
  related: 'Correlata',
  updates: 'Versione precedente',
  updated_by: 'Aggiornamento successivo',
  contradicts: 'Contraddetta da questa',
  contradicted_by: 'La contraddice',
  extends: 'Approfondimento',
  duplicate: 'Duplicato',
}
const RELATED_TONE: Partial<Record<RelatedArticle['kind'], string>> = {
  updates: '#F0A35E', updated_by: '#F0A35E', contradicts: '#FF6B7A', contradicted_by: '#FF6B7A', extends: '#46D39A',
}

function RelatedSection({ related, byId }: { related: RelatedArticle[]; byId: Map<string, TaxonomyItem> }) {
  const navigate = useNavigate()
  if (!related.length) return <Block><Empty>Nessuna ricerca collegata per ora.</Empty></Block>
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
      {related.map(r => {
        const tone = RELATED_TONE[r.kind] ?? '#7CBBD0'
        return (
          <button key={r.id} type="button" onClick={() => navigate(`/student/research/r/${r.id}`)} className="media-card group w-full text-left">
            <MediaThumb
              imageUrl={researchCoverUrl({ seed: r.id, mechanism: tagsOf({ tags: r.tags ?? [] }, byId).primary?.slug })}
              accent="#5A9AB1"
              showPlay={false}
              topLeft={<span className="text-[10px] font-bold uppercase tracking-[0.1em] px-1.5 py-0.5 rounded" style={{ background: tone, color: '#05070d' }}>{RELATED_LABELS[r.kind]}</span>}
            />
            <p className="mt-2 px-0.5 text-[14px] font-semibold leading-snug line-clamp-2 text-white">{r.title}</p>
            {r.summary && <p className="mt-0.5 px-0.5 text-[12px] leading-relaxed line-clamp-2" style={{ color: 'var(--ist-text-muted)' }}>{r.summary}</p>}
          </button>
        )
      })}
    </div>
  )
}
