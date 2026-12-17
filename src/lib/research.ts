import { useCallback, useEffect, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './supabase'

// ─── Institutional Research: tipi, etichette, accesso ai dati ────────────────
// Tutte le letture passano dalla RLS: lo studente vede solo le ricerche
// pubblicate e solo se rientra nel pubblico scelto dall'admin
// (research_config.audience). Le azioni del motore passano dalla Edge
// Function research-engine, che verifica il ruolo admin lato server.

export type Dimension = 'mechanism' | 'participant' | 'market' | 'constraint' | 'frequency'
export type ScientificStatus =
  | 'documented' | 'hypothesis' | 'testing' | 'preliminary' | 'validated'
  | 'refuted' | 'insufficient_data' | 'modified' | 'inactive'
export type EditorialStatus = 'draft' | 'review' | 'approved' | 'published' | 'archived' | 'discarded'
export type RelationType = 'new_mechanism' | 'deepening' | 'new_hypothesis' | 'new_evidence' | 'counter_evidence' | 'regulatory_update'
export type HypothesisStatus = 'proposed' | 'testing' | 'preliminary' | 'validated' | 'refuted' | 'insufficient_data'

export interface TaxonomyItem {
  id: string
  dimension: Dimension
  slug: string
  label: string
  description: string | null
  sort: number
  active: boolean
}

export interface ArticleTag { taxonomy_id: string; is_primary: boolean }

export interface ArticleListItem {
  id: string
  title: string
  subtitle: string | null
  summary: string
  relation_type: RelationType
  parent_article_id: string | null
  mechanism_id: string | null
  scientific_status: ScientificStatus
  editorial_status: EditorialStatus
  overall_score: number | null
  frequency_slug: string | null
  published_at: string | null
  created_at: string
  updated_at: string
  version: number
  tags: ArticleTag[]
}

export interface ScoreEntry { score: number; rationale: string }

export interface MechanismSection {
  operator?: string
  obligation_or_incentive?: string
  why_it_exists?: string
  activation_conditions?: string
  timing?: string
  exposure_to_adjust?: string
  market_pressure?: string
  capital_involved?: string
  opposing_flows?: string
  statements?: { text: string; nature: 'obbligatorio' | 'incentivato' | 'osservato'; basis: 'fatto_documentato' | 'inferenza_teorica' | 'ipotesi_sperimentale'; source_ref: string }[]
}

export interface DataRequirementItem {
  data: string; sources: string; cost: 'free' | 'paid' | 'mixed' | 'unknown'; granularity: string
  history_depth: string; spacequant_usable: Tri; mt5_live: Tri; limitations: string
}
type Tri = 'yes' | 'partial' | 'no' | 'unknown'

export interface Limitations {
  contrary_evidence?: string[]
  data_limits?: string[]
  assumptions?: string[]
  competing_mechanisms?: string[]
  decay_risk?: string
  backtest_useless_if?: string[]
}

export interface ArticleSource {
  id: string
  ref_code: string | null
  role: 'supporting' | 'contrary' | 'context'
  publisher: string | null
  title: string | null
  published_on: string | null
  version: string | null
  section_ref: string | null
  excerpt: string | null
  excerpt_verified: boolean
  relevance: string | null
  verification: 'fetched' | 'search_result' | 'http_ok' | 'manual'
  accessed_at: string | null
  sort: number
  research_documents: { url: string; source_id: string | null } | null
}

export interface ResearchResult {
  id: string
  hypothesis_id: string
  source: 'manual' | 'spacequant'
  verdict: 'supports' | 'refutes' | 'inconclusive'
  summary: string
  metrics: Record<string, unknown>
  sample_size: number | null
  period_from: string | null
  period_to: string | null
  instruments: string[]
  external_ref: string | null
  created_at: string
}

export interface Hypothesis {
  id: string
  article_id: string
  code: string
  title: string
  description: string
  rationale: string
  details: {
    activation_conditions?: string; independent_variables?: string[]; dependent_variable?: string; market?: string
    time_window?: string; expected_effect?: string; null_hypothesis?: string; control_group?: string
    confounders?: string[]; invalidation?: string[]
  }
  test_plan: {
    instruments?: string[]; timeframe?: string; datasets?: string[]; conditions?: string[]; horizon?: string
    metrics?: string[]; sample_size?: string; baseline_comparison?: string; robustness?: string[]
    bias_controls?: string[]; costs_impact?: string
  }
  spacequant_spec: Record<string, unknown>
  status: HypothesisStatus
  needs_retest: boolean
  sort: number
  research_results?: ResearchResult[]
}

export interface ArticleDetail extends ArticleListItem {
  executive_summary: string
  mechanism: MechanismSection
  evidence_summary: { common_behaviors?: string[]; conflicting_behaviors?: string[]; notes?: string }
  data_requirements: { items?: DataRequirementItem[] }
  limitations: Limitations
  scores: Record<string, ScoreEntry>
  keywords: string[]
  quality: Record<string, unknown>
  model: string | null
  research_article_sources: ArticleSource[]
  research_hypotheses: Hypothesis[]
}

export interface RelatedArticle {
  id: string
  title: string
  summary: string
  published_at: string | null
  scientific_status?: ScientificStatus
  overall_score?: number | null
  tags?: ArticleTag[]
  kind: 'related' | 'updates' | 'contradicts' | 'extends' | 'duplicate' | 'updated_by' | 'contradicted_by'
}

export interface MarketChange {
  id: string
  mechanism_id: string | null
  title: string
  summary: string
  previous_rule: string
  new_rule: string
  announced_on: string | null
  effective_on: string | null
  affected_mechanism_ids: string[]
  affected_hypothesis_ids: string[]
  retest_required: boolean
  proposed_mechanism_status: 'modified' | 'inactive' | 'unchanged' | null
  severity: 'low' | 'medium' | 'high'
  sources: { url: string; title?: string; publisher?: string; published?: string; excerpt?: string | null; excerpt_verified?: boolean; relevance?: string; verification?: string }[]
  editorial_status: EditorialStatus
  quality: Record<string, unknown>
  published_at: string | null
  created_at: string
}

// ─── Etichette ───────────────────────────────────────────────────────────────

export const DIMENSION_LABELS: Record<Dimension, string> = {
  mechanism: 'Meccanismo',
  participant: 'Operatore',
  market: 'Mercato',
  constraint: 'Natura del vincolo',
  frequency: 'Frequenza',
}
export const DIMENSIONS: Dimension[] = ['mechanism', 'participant', 'market', 'constraint', 'frequency']

export const SCIENTIFIC_LABELS: Record<ScientificStatus, string> = {
  documented: 'Meccanismo documentato',
  hypothesis: 'Ipotesi da verificare',
  testing: 'In fase di verifica',
  preliminary: 'Evidenza preliminare',
  validated: 'Validata',
  refuted: 'Confutata',
  insufficient_data: 'Dati insufficienti',
  modified: 'Meccanismo modificato',
  inactive: 'Meccanismo non più attivo',
}

// Colori sobri e coerenti con il design system (accento blu IST per i neutri).
export const SCIENTIFIC_TONE: Record<ScientificStatus, string> = {
  documented: '#7CBBD0',
  hypothesis: '#A9B4C2',
  testing: '#E8C46A',
  preliminary: '#9BD18B',
  validated: '#4CC38A',
  refuted: '#FF6B7A',
  insufficient_data: '#8A94A3',
  modified: '#F0A35E',
  inactive: '#6B7480',
}

export const EDITORIAL_LABELS: Record<EditorialStatus, string> = {
  draft: 'Bozza',
  review: 'In revisione',
  approved: 'In calendario',
  published: 'Pubblicata',
  archived: 'Archiviata',
  discarded: 'Scartata',
}

export const RELATION_LABELS: Record<RelationType, string> = {
  new_mechanism: 'Nuovo meccanismo',
  deepening: 'Approfondimento',
  new_hypothesis: 'Nuova ipotesi',
  new_evidence: 'Nuova evidenza',
  counter_evidence: 'Controevidenza',
  regulatory_update: 'Aggiornamento normativo',
}

export const HYPOTHESIS_LABELS: Record<HypothesisStatus, string> = {
  proposed: 'Da verificare',
  testing: 'In fase di verifica',
  preliminary: 'Evidenza preliminare',
  validated: 'Validata',
  refuted: 'Confutata',
  insufficient_data: 'Dati insufficienti',
}

// Cosa serve per far girare un'ipotesi in live su MT5 (spacequant_spec.live).
export type LiveLevel = 'mt5' | 'free_data' | 'paid_data' | 'not_tradable'
export type LiveInputKind = 'calendar' | 'mt5' | 'free' | 'paid'
export interface LiveInput { name: string; kind: LiveInputKind; source: string; timing: string; optional?: boolean }
// Gruppo SpaceQuant: cosa si può fare oggi con SpaceQuant (backtest) e con l'EA che esporta.
export type SqGroup = 'g1' | 'g2' | 'g3' | 'out'
export interface LiveInfo {
  level: LiveLevel
  inputs: LiveInput[]
  note?: string
  group?: SqGroup
  group_note?: string
  csv_bridge?: boolean
}

export const SQ_GROUPS: SqGroup[] = ['g1', 'g2', 'g3', 'out']
export const SQ_GROUP_LABELS: Record<SqGroup, string> = {
  g1: 'Gruppo 1 · backtest e MT5',
  g2: 'Gruppo 2 · MT5 più avanti',
  g3: 'Gruppo 3 · solo studio',
  out: 'Non testabile',
}
export const SQ_GROUP_SHORT: Record<SqGroup, string> = {
  g1: 'Gruppo 1', g2: 'Gruppo 2', g3: 'Gruppo 3', out: 'Non testabile',
}
export const SQ_GROUP_HINTS: Record<SqGroup, string> = {
  g1: 'Si testa oggi in SpaceQuant e va in MT5 dopo la prova di parità: un simbolo, calendari di eventi (FOMC, BCE, BoE o CSV) e regole di sole date e orari.',
  g2: 'Si testa oggi in SpaceQuant, ma l’EA non ha ancora quello che serve: calendari di borsa, calendario economico di MT5 o due mercati.',
  g3: 'Solo studio: si regge su dati stimati (livello C, come la curva del Tesoro) o su valori importati, che l’EA non riceve.',
  out: 'Non si testa in SpaceQuant: strumento non tradabile in prop, dati che non ci sono (VIX, petrolio, azioni, obbligazioni, tick) o a pagamento.',
}
export const SQ_GROUP_COLORS: Record<SqGroup, string> = {
  g1: '#4CC38A', g2: '#7CBBD0', g3: '#E8C46A', out: '#A9B4C2',
}
export const CSV_BRIDGE_LABEL = 'Gruppo 1 con lista CSV'
export const CSV_BRIDGE_HINT = 'Le date si sanno in anticipo: importate in SpaceQuant come lista di eventi CSV arrivano anche nell’EA, e l’ipotesi passa al gruppo 1.'

export const LIVE_LEVELS: LiveLevel[] = ['mt5', 'free_data', 'paid_data', 'not_tradable']
export const LIVE_LABELS: Record<LiveLevel, string> = {
  mt5: 'Solo MT5 + calendario',
  free_data: 'Serve un dato gratuito',
  paid_data: 'Serve un dato a pagamento',
  not_tradable: 'Non tradabile in prop',
}
export const LIVE_HINTS: Record<LiveLevel, string> = {
  mt5: 'Bastano prezzi, tick e spread del broker più date e orari calcolabili o da un file calendario.',
  free_data: 'Serve anche un dato esterno gratuito, da portare in MT5 (file o richiesta web).',
  paid_data: 'Serve un dato esterno a pagamento in tempo reale.',
  not_tradable: 'Lo strumento non si trada in una prop: resta materiale di studio.',
}
export const LIVE_COLORS: Record<LiveLevel, string> = {
  mt5: '#4CC38A', free_data: '#7CBBD0', paid_data: '#E8C46A', not_tradable: '#A9B4C2',
}
export const LIVE_KIND_LABELS: Record<LiveInputKind, string> = {
  calendar: 'Calendario', mt5: 'MT5', free: 'Gratuito', paid: 'A pagamento',
}

export function liveOf(v: unknown): LiveInfo | null {
  const l = v as Partial<LiveInfo> | null | undefined
  if (!l || typeof l !== 'object' || !LIVE_LEVELS.includes(l.level as LiveLevel)) return null
  const inputs = Array.isArray(l.inputs) ? l.inputs.filter(x => x && typeof x.name === 'string') : []
  const group = SQ_GROUPS.includes(l.group as SqGroup) ? (l.group as SqGroup) : undefined
  return {
    level: l.level as LiveLevel,
    inputs,
    note: typeof l.note === 'string' ? l.note : '',
    group,
    group_note: typeof l.group_note === 'string' ? l.group_note : '',
    csv_bridge: group === 'g2' && l.csv_bridge === true,
  }
}

export const SCORE_LABELS: Record<string, string> = {
  obligation: 'Forza dell’obbligo istituzionale',
  recurrence: 'Ricorrenza del fenomeno',
  economic_relevance: 'Rilevanza economica',
  timing_predictability: 'Prevedibilità temporale',
  direction_predictability: 'Prevedibilità direzionale',
  evidence_quality: 'Qualità delle evidenze',
  data_availability: 'Disponibilità dei dati',
  automatability: 'Automatizzabilità',
}
export const SCORE_KEYS = Object.keys(SCORE_LABELS)

export const SOURCE_ROLE_LABELS = { supporting: 'A supporto', contrary: 'Contraria', context: 'Contesto' } as const
export const VERIFICATION_LABELS = {
  fetched: 'Documento letto e verificato',
  http_ok: 'Pagina raggiungibile (non letta per intero)',
  search_result: 'Vista nei risultati di ricerca',
  manual: 'Verificata dall’amministratore',
} as const

export const STATEMENT_NATURE = { obbligatorio: 'Obbligatorio', incentivato: 'Incentivato', osservato: 'Osservato' } as const
export const STATEMENT_BASIS = { fatto_documentato: 'Fatto documentato', inferenza_teorica: 'Inferenza teorica', ipotesi_sperimentale: 'Ipotesi sperimentale' } as const

// ─── Date ────────────────────────────────────────────────────────────────────

export function dayKey(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function formatDay(iso: string): string {
  const d = new Date(iso)
  const today = dayKey(new Date().toISOString())
  const yesterday = dayKey(new Date(Date.now() - 86400_000).toISOString())
  const k = dayKey(iso)
  if (k === today) return 'Oggi'
  if (k === yesterday) return 'Ieri'
  return d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ─── Accesso ─────────────────────────────────────────────────────────────────

let accessCache: boolean | null = null
// Il permesso vale per l'account: a ogni accesso o uscita si richiede di nuovo
// (chi entra dopo sullo stesso browser non eredita la voce di menu).
supabase.auth.onAuthStateChange(() => { accessCache = null })

export function useResearchAccess() {
  const [hasAccess, setHasAccess] = useState<boolean | null>(accessCache)
  useEffect(() => {
    let active = true
    supabase.rpc('research_has_access').then(({ data, error }) => {
      accessCache = !error && data === true
      if (active) setHasAccess(accessCache)
    })
    return () => { active = false }
  }, [])
  return hasAccess // null = in caricamento
}

// ─── Tassonomia ──────────────────────────────────────────────────────────────

let taxonomyCache: TaxonomyItem[] | null = null

export function useTaxonomy(includeInactive = false) {
  const [items, setItems] = useState<TaxonomyItem[]>(taxonomyCache ?? [])
  const [loading, setLoading] = useState(taxonomyCache === null || includeInactive)

  const load = useCallback(async () => {
    let q = supabase.from('research_taxonomy').select('id, dimension, slug, label, description, sort, active').order('sort')
    if (!includeInactive) q = q.eq('active', true)
    const { data } = await q
    const list = (data ?? []) as TaxonomyItem[]
    if (!includeInactive) taxonomyCache = list
    setItems(list)
    setLoading(false)
  }, [includeInactive])

  useEffect(() => { load() }, [load])

  const byId = new Map(items.map(t => [t.id, t]))
  return { items, byId, loading, reload: load }
}

export function invalidateTaxonomy() { taxonomyCache = null }

// ─── Elenchi ─────────────────────────────────────────────────────────────────

const LIST_COLUMNS = 'id, title, subtitle, summary, relation_type, parent_article_id, mechanism_id, scientific_status, editorial_status, overall_score, frequency_slug, published_at, created_at, updated_at, version, tags:research_article_tags(taxonomy_id, is_primary)'

export function useResearchFeed(limit = 80) {
  const [articles, setArticles] = useState<ArticleListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from('research_articles').select(LIST_COLUMNS)
      .eq('editorial_status', 'published').order('published_at', { ascending: false }).limit(limit)
    if (err) setError(err.message)
    setArticles((data ?? []) as unknown as ArticleListItem[])
    setLoading(false)
  }, [limit])

  useEffect(() => { load() }, [load])
  return { articles, loading, error, reload: load }
}

export interface SearchParams {
  q: string
  tags: string[]
  scientific: ScientificStatus[]
  editorial?: EditorialStatus[]
  page: number
}

export const PAGE_SIZE = 20

export function useResearchSearch(params: SearchParams, enabled = true) {
  const [results, setResults] = useState<ArticleListItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const key = JSON.stringify(params)

  useEffect(() => {
    if (!enabled) return
    let active = true
    setLoading(true)
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('research_search', {
        p_q: params.q || null,
        p_tags: params.tags,
        p_scientific: params.scientific,
        p_editorial: params.editorial ?? ['published'],
        p_limit: PAGE_SIZE,
        p_offset: params.page * PAGE_SIZE,
      })
      if (!active) return
      const rows = (error ? [] : data ?? []) as (Omit<ArticleListItem, 'tags'> & { total: number })[]
      const ids = rows.map(r => r.id)
      let tags: { article_id: string; taxonomy_id: string; is_primary: boolean }[] = []
      if (ids.length) {
        const { data: t2 } = await supabase.from('research_article_tags').select('article_id, taxonomy_id, is_primary').in('article_id', ids)
        tags = t2 ?? []
      }
      if (!active) return
      setResults(rows.map(r => ({ ...r, tags: tags.filter(t => t.article_id === r.id) })))
      setTotal(rows[0]?.total ? Number(rows[0].total) : 0)
      setLoading(false)
    }, params.q ? 250 : 0)
    return () => { active = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  return { results, total, loading }
}

export function useFolderCounts() {
  const [counts, setCounts] = useState<Map<string, number>>(new Map())
  useEffect(() => {
    supabase.rpc('research_folder_counts').then(({ data }) => {
      setCounts(new Map(((data ?? []) as { taxonomy_id: string; n: number }[]).map(r => [r.taxonomy_id, Number(r.n)])))
    })
  }, [])
  return counts
}

// ─── Dettaglio ───────────────────────────────────────────────────────────────

export function useArticle(id: string | undefined) {
  const [article, setArticle] = useState<ArticleDetail | null>(null)
  const [related, setRelated] = useState<RelatedArticle[]>([])
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    const { data, error } = await supabase.from('research_articles')
      .select(`*, tags:research_article_tags(taxonomy_id, is_primary),
        research_article_sources(*, research_documents(url, source_id)),
        research_hypotheses(*, research_results(*))`)
      .eq('id', id).maybeSingle()
    if (error || !data) { setNotFound(true); setLoading(false); return }
    const a = data as unknown as ArticleDetail
    a.research_article_sources = [...(a.research_article_sources ?? [])].sort((x, y) => x.sort - y.sort)
    a.research_hypotheses = [...(a.research_hypotheses ?? [])].sort((x, y) => x.sort - y.sort)
    setArticle(a)

    // Collegamenti in entrambe le direzioni + ricerche che aggiornano questa.
    const [{ data: out }, { data: inc }, { data: children }] = await Promise.all([
      supabase.from('research_links').select('to_article_id, kind').eq('from_article_id', id),
      supabase.from('research_links').select('from_article_id, kind').eq('to_article_id', id),
      supabase.from('research_articles').select('id').eq('parent_article_id', id),
    ])
    const kinds = new Map<string, RelatedArticle['kind']>()
    for (const l of out ?? []) kinds.set(l.to_article_id, l.kind as RelatedArticle['kind'])
    for (const l of inc ?? []) if (!kinds.has(l.from_article_id)) {
      kinds.set(l.from_article_id, l.kind === 'updates' ? 'updated_by' : l.kind === 'contradicts' ? 'contradicted_by' : (l.kind as RelatedArticle['kind']))
    }
    for (const c of children ?? []) if (!kinds.has(c.id)) kinds.set(c.id, 'updated_by')
    if (a.parent_article_id && !kinds.has(a.parent_article_id)) kinds.set(a.parent_article_id, 'updates')
    const ids = [...kinds.keys()]
    if (ids.length) {
      const { data: rel } = await supabase.from('research_articles').select('id, title, summary, published_at, scientific_status, overall_score, tags:research_article_tags(taxonomy_id, is_primary)').in('id', ids)
      setRelated((rel ?? []).map(r => ({ ...r, kind: kinds.get(r.id)! })) as RelatedArticle[])
    } else {
      setRelated([])
    }
    setLoading(false)
  }, [id])

  useEffect(() => { setLoading(true); setNotFound(false); load() }, [load])
  return { article, related, loading, notFound, reload: load }
}

// ─── Segnalibri ──────────────────────────────────────────────────────────────

export function useBookmarks() {
  const [ids, setIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const { data } = await supabase.from('research_bookmarks').select('article_id')
    setIds(new Set((data ?? []).map(b => b.article_id as string)))
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const toggle = useCallback(async (articleId: string) => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const saved = ids.has(articleId)
    setIds(prev => { const n = new Set(prev); if (saved) n.delete(articleId); else n.add(articleId); return n })
    const { error } = saved
      ? await supabase.from('research_bookmarks').delete().eq('user_id', user.id).eq('article_id', articleId)
      : await supabase.from('research_bookmarks').insert({ user_id: user.id, article_id: articleId })
    if (error) load()
  }, [ids, load])

  return { ids, loading, toggle, reload: load }
}

export function useSavedArticles() {
  const [articles, setArticles] = useState<ArticleListItem[]>([])
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_bookmarks')
      .select(`created_at, article:research_articles(${LIST_COLUMNS})`).order('created_at', { ascending: false })
    setArticles(((data ?? []) as unknown as { article: ArticleListItem | null }[]).map(r => r.article).filter((a): a is ArticleListItem => !!a))
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  return { articles, loading, reload: load }
}

// ─── Market Changes ──────────────────────────────────────────────────────────

export function useMarketChanges(editorial: EditorialStatus[] = ['published']) {
  const [changes, setChanges] = useState<MarketChange[]>([])
  const [loading, setLoading] = useState(true)
  const key = editorial.join(',')
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_market_changes').select('*')
      .in('editorial_status', key.split(',')).order('created_at', { ascending: false }).limit(100)
    setChanges((data ?? []) as MarketChange[])
    setLoading(false)
  }, [key])
  useEffect(() => { load() }, [load])
  return { changes, loading, reload: load }
}

// ─── Preferenze notifiche ────────────────────────────────────────────────────

export interface NotifyPrefs {
  digest: boolean
  high_relevance: boolean
  saved_updates: boolean
  market_changes: boolean
  new_evidence: boolean
}
export const DEFAULT_PREFS: NotifyPrefs = { digest: true, high_relevance: false, saved_updates: false, market_changes: false, new_evidence: false }

export function useNotifyPrefs() {
  const [prefs, setPrefs] = useState<NotifyPrefs>(DEFAULT_PREFS)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    supabase.from('research_notify_prefs').select('digest, high_relevance, saved_updates, market_changes, new_evidence').maybeSingle()
      .then(({ data }) => { if (data) setPrefs(data as NotifyPrefs); setLoading(false) })
  }, [])
  const update = useCallback(async (patch: Partial<NotifyPrefs>) => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const next = { ...prefs, ...patch }
    setPrefs(next)
    await supabase.from('research_notify_prefs').upsert({ user_id: user.id, ...next, updated_at: new Date().toISOString() })
  }, [prefs])
  return { prefs, loading, update }
}

// ─── Admin ───────────────────────────────────────────────────────────────────

export interface ResearchConfig {
  enabled: boolean
  ai_enabled: boolean
  blocked_domains: string[]
  run_time: string
  timezone: string
  digest_time: string
  max_daily: number
  run_days: number[]
  monitoring_slots: number
  monitoring_interval_days: number
  monitoring_full_check_days: number
  model: string
  structuring_model: string | null
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  editorial_mode: 'manual' | 'auto'
  min_verified_sources: number
  min_overall_score: number
  daily_budget_usd: number
  monthly_budget_usd: number
  max_searches_per_job: number
  max_fetches_per_job: number
  max_fetch_tokens: number
  domain_policy: 'open' | 'registry'
  audience: 'admin' | 'beta' | 'full' | 'all'
  score_weights: Record<string, number>
  researcher_prompt: string
  updated_at: string
}

export function useResearchConfig() {
  const [config, setConfig] = useState<ResearchConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_config').select('*').eq('id', 1).maybeSingle()
    setConfig(data as ResearchConfig | null)
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  const save = useCallback(async (patch: Partial<ResearchConfig>) => {
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.from('research_config')
      .update({ ...patch, updated_at: new Date().toISOString(), updated_by: user?.id ?? null }).eq('id', 1).select('*').single()
    if (error) throw new Error(error.message)
    setConfig(data as ResearchConfig)
  }, [])
  return { config, loading, save, reload: load }
}

// Stima prudente del costo di una ricerca (stessa formula di
// supabase/functions/research-engine/pricing.ts): serve al pannello per
// mostrare l'effetto delle impostazioni sulla spesa mensile.
const PRICE: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20], 'claude-opus-5': [5, 25], 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5': [2, 10],
  'claude-haiku-5-5': [0.5, 2.5], 'claude-fable-5-2': [8, 40],
}
const OUT_BY_EFFORT: Record<string, number> = { low: 8_000, medium: 15_000, high: 30_000, xhigh: 45_000, max: 60_000 }
export function estimateAttemptUsd(c: Pick<ResearchConfig, 'model' | 'structuring_model' | 'effort' | 'max_searches_per_job' | 'max_fetches_per_job' | 'max_fetch_tokens'>): number {
  const [ri, ro] = PRICE[c.model] ?? [10, 50]
  const [si, so] = PRICE[c.structuring_model || c.model] ?? [10, 50]
  const input = 30_000 + c.max_searches_per_job * 4_000 + c.max_fetches_per_job * c.max_fetch_tokens * 1.5
  const research = ((input * ri + (OUT_BY_EFFORT[c.effort] ?? 30_000) * ro) / 1e6) * 0.5 + c.max_searches_per_job * 0.01
  const structure = ((60_000 * si + 20_000 * so) / 1e6) * 0.5
  return research + structure
}

export async function invokeEngine<T = Record<string, unknown>>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('research-engine', { body: { action, ...body } })
  if (error) {
    const payload = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
    throw new Error(payload?.error ?? error.message ?? 'Errore di rete')
  }
  return data as T
}

export interface AdminArticle extends ArticleListItem {
  quality: {
    verified_sources?: number
    removed_sources_count?: number
    removed_excerpts?: number
    score_notes?: string[]
    flags?: string[]
    duplicate_candidate?: string | null
    blocked_auto_publish?: string[]
    relation_rationale?: string
  }
  duplicate_of: string | null
  job_id: string | null
  model: string | null
  scheduled_for: string | null
  research_hypotheses?: { code: string; live: unknown }[]
}

// Livelli live delle ipotesi di una ricerca, dal più semplice da automatizzare.
export function articleLiveLevels(a: AdminArticle): LiveLevel[] {
  const found = new Set((a.research_hypotheses ?? []).map(h => liveOf(h.live)?.level).filter(Boolean) as LiveLevel[])
  return LIVE_LEVELS.filter(l => found.has(l))
}

// Gruppi SpaceQuant delle ipotesi di una ricerca, dal più vicino al live.
export function articleGroups(a: AdminArticle): SqGroup[] {
  const found = new Set((a.research_hypotheses ?? []).map(h => liveOf(h.live)?.group).filter(Boolean) as SqGroup[])
  return SQ_GROUPS.filter(g => found.has(g))
}

export function useAdminArticles(statuses: EditorialStatus[]) {
  const [articles, setArticles] = useState<AdminArticle[]>([])
  const [loading, setLoading] = useState(true)
  const key = statuses.join(',')
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_articles').select(`${LIST_COLUMNS}, quality, duplicate_of, job_id, model, scheduled_for, research_hypotheses(code, live:spacequant_spec->live)`)
      .in('editorial_status', key.split(',')).order('created_at', { ascending: false }).limit(200)
    setArticles((data ?? []) as unknown as AdminArticle[])
    setLoading(false)
  }, [key])
  useEffect(() => { load() }, [load])
  return { articles, loading, reload: load }
}

// Approva e mette in calendario: primo giorno libero (giorni e orario delle
// impostazioni) oppure la data indicata. Esce da sola a quell'ora.
export async function scheduleArticle(id: string, at?: string | null): Promise<string> {
  const { data, error } = await supabase.rpc('research_schedule_article', { p_id: id, p_at: at ?? null })
  if (error) throw new Error(error.message)
  return data as string
}

// Scorta del calendario: quante ricerche approvate aspettano di uscire e
// quando esce l'ultima, per sapere quando preparare un nuovo lotto.
export function useScheduledStock(refreshKey: unknown) {
  const [stock, setStock] = useState<{ count: number; last: string | null } | null>(null)
  useEffect(() => {
    let alive = true
    supabase.from('research_articles').select('scheduled_for')
      .eq('editorial_status', 'approved').not('scheduled_for', 'is', null)
      .order('scheduled_for', { ascending: false })
      .then(({ data }) => {
        if (!alive) return
        const rows = (data ?? []) as { scheduled_for: string }[]
        setStock({ count: rows.length, last: rows[0]?.scheduled_for ?? null })
      })
    return () => { alive = false }
  }, [refreshKey])
  return stock
}

export function formatSlot(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export interface Recheck {
  id: string
  title: string
  canonical_en: string
  recheck_requested_at: string
  recheck_reason: string | null
  recheck_details: { outcome?: string | null; full_check_due?: boolean; docs?: { url: string; status: string; reason: string }[] } | null
}

// Regole segnalate dal controllo gratuito: si riverificano nella sessione interna.
export function useRechecks() {
  const [items, setItems] = useState<Recheck[]>([])
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_mechanisms')
      .select('id, title, canonical_en, recheck_requested_at, recheck_reason, recheck_details')
      .not('recheck_requested_at', 'is', null).order('recheck_requested_at', { ascending: true }).limit(100)
    setItems((data ?? []) as Recheck[])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  return { items, loading, reload: load }
}

export async function updateArticle(id: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('research_articles').update(patch).eq('id', id)
  if (error) throw new Error(error.message)
}

export async function updateMarketChange(id: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('research_market_changes').update(patch).eq('id', id)
  if (error) throw new Error(error.message)
}

export async function updateHypothesis(id: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('research_hypotheses').update(patch).eq('id', id)
  if (error) throw new Error(error.message)
}

export async function addResult(input: {
  hypothesis_id: string; verdict: ResearchResult['verdict']; summary: string; sample_size?: number | null
  period_from?: string | null; period_to?: string | null; instruments?: string[]; external_ref?: string | null
  metrics?: Record<string, unknown>
}) {
  const { data: { user } } = await supabase.auth.getUser()
  const { error } = await supabase.from('research_results').insert({ ...input, source: 'manual', recorded_by: user?.id ?? null })
  if (error) throw new Error(error.message)
}

export async function setArticleTags(articleId: string, tags: ArticleTag[]) {
  const { error: delErr } = await supabase.from('research_article_tags').delete().eq('article_id', articleId)
  if (delErr) throw new Error(delErr.message)
  if (tags.length) {
    const { error } = await supabase.from('research_article_tags').insert(tags.map(t => ({ article_id: articleId, ...t })))
    if (error) throw new Error(error.message)
  }
}

export interface ResearchJob {
  id: string
  run_id: string | null
  mode: 'discovery' | 'deepening' | 'monitoring'
  focus: { title?: string; notes?: string; mechanism_label?: string; participant_label?: string } | null
  state: 'queued' | 'researching' | 'structuring' | 'done' | 'discarded' | 'failed' | 'cancelled'
  turns: number
  attempts: number
  outcome: string | null
  outcome_note: string | null
  article_id: string | null
  market_change_id: string | null
  model: string | null
  error: string | null
  cost_usd: number
  created_at: string
  updated_at: string
  finished_at: string | null
}

export const JOB_STATE_LABELS: Record<ResearchJob['state'], string> = {
  queued: 'In coda',
  researching: 'Ricerca in corso',
  structuring: 'Strutturazione',
  done: 'Completato',
  discarded: 'Scartato',
  failed: 'Fallito',
  cancelled: 'Annullato',
}

export const OUTCOME_LABELS: Record<string, string> = {
  article: 'Ricerca salvata',
  market_change: 'Modifica rilevata',
  no_change: 'Nessuna modifica',
  insufficient: 'Evidenze insufficienti',
  duplicate: 'Duplicato',
  error: 'Errore',
  cancelled: 'Annullato',
}

export function useJobs(limit = 60) {
  const [jobs, setJobs] = useState<ResearchJob[]>([])
  const [runs, setRuns] = useState<{ id: string; run_date: string; trigger: string; status: string; note: string | null; created_at: string }[]>([])
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const [{ data: j }, { data: r }] = await Promise.all([
      supabase.from('research_jobs')
        .select('id, run_id, mode, focus, state, turns, attempts, outcome, outcome_note, article_id, market_change_id, model, error, cost_usd, created_at, updated_at, finished_at')
        .order('created_at', { ascending: false }).limit(limit),
      supabase.from('research_runs').select('id, run_date, trigger, status, note, created_at').order('created_at', { ascending: false }).limit(30),
    ])
    setJobs((j ?? []) as ResearchJob[])
    setRuns(r ?? [])
    setLoading(false)
  }, [limit])
  useEffect(() => { load() }, [load])
  return { jobs, runs, loading, reload: load }
}

export async function loadJobDetail(id: string) {
  const { data } = await supabase.from('research_jobs').select('dossier, evidence, verification, context').eq('id', id).maybeSingle()
  return data as { dossier: string | null; evidence: Record<string, unknown> | null; verification: Record<string, unknown> | null; context: Record<string, unknown> | null } | null
}

export interface UsageRow {
  id: string; job_id: string | null; step: string; model: string; input_tokens: number; output_tokens: number
  cache_read_tokens: number; cache_write_tokens: number; web_searches: number; web_fetches: number; cost_usd: number; created_at: string
}

export function useUsage(days = 31) {
  const [rows, setRows] = useState<UsageRow[]>([])
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const { data } = await supabase.from('research_usage').select('*').gt('created_at', since).order('created_at', { ascending: false }).limit(2000)
    setRows((data ?? []) as UsageRow[])
    setLoading(false)
  }, [days])
  useEffect(() => { load() }, [load])
  return { rows, loading, reload: load }
}

export interface Topic {
  id: string; title: string; notes: string | null; mode: 'discovery' | 'deepening' | 'monitoring'
  mechanism_slug: string | null; participant_slug: string | null; market_slug: string | null
  target_article_id: string | null; priority: number; status: 'queued' | 'running' | 'done' | 'skipped'
  job_id: string | null; created_at: string; used_at: string | null
}

export function useTopics() {
  const [topics, setTopics] = useState<Topic[]>([])
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_topics').select('*').order('status').order('priority', { ascending: false }).order('created_at', { ascending: false }).limit(200)
    setTopics((data ?? []) as Topic[])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  const add = useCallback(async (t: Partial<Topic>) => {
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('research_topics').insert({ ...t, requested_by: user?.id ?? null })
    if (error) throw new Error(error.message)
    await load()
  }, [load])
  const update = useCallback(async (id: string, patch: Partial<Topic>) => {
    const { error } = await supabase.from('research_topics').update(patch).eq('id', id)
    if (error) throw new Error(error.message)
    await load()
  }, [load])
  const remove = useCallback(async (id: string) => {
    const { error } = await supabase.from('research_topics').delete().eq('id', id)
    if (error) throw new Error(error.message)
    await load()
  }, [load])
  return { topics, loading, add, update, remove, reload: load }
}

export interface RegistrySource {
  id: string; name: string; kind: string; base_url: string | null; domains: string[]
  description: string | null; monitor: boolean; active: boolean
}

export const SOURCE_KIND_LABELS: Record<string, string> = {
  regulator: 'Autorità di vigilanza',
  exchange: 'Borsa',
  clearing: 'Clearing house',
  index_provider: 'Index provider',
  central_bank: 'Banca centrale / istituzione',
  interbank: 'Mercato interbancario',
  fund_issuer: 'Emittente di fondi',
  academic: 'Fonte accademica',
  other: 'Altro',
}

export function useSources() {
  const [sources, setSources] = useState<RegistrySource[]>([])
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const { data } = await supabase.from('research_sources').select('*').order('kind').order('name')
    setSources((data ?? []) as RegistrySource[])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  const save = useCallback(async (s: Partial<RegistrySource>) => {
    const row = { ...s, updated_at: new Date().toISOString() }
    const { error } = s.id
      ? await supabase.from('research_sources').update(row).eq('id', s.id)
      : await supabase.from('research_sources').insert(row)
    if (error) throw new Error(error.message)
    await load()
  }, [load])
  const remove = useCallback(async (id: string) => {
    const { error } = await supabase.from('research_sources').delete().eq('id', id)
    if (error) throw new Error(error.message)
    await load()
  }, [load])
  return { sources, loading, save, remove, reload: load }
}

export async function saveTaxonomy(t: Partial<TaxonomyItem>) {
  const { error } = t.id
    ? await supabase.from('research_taxonomy').update(t).eq('id', t.id)
    : await supabase.from('research_taxonomy').insert(t)
  invalidateTaxonomy()
  if (error) throw new Error(error.message)
}

// ─── Esportazione (admin) ────────────────────────────────────────────────────

function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

async function fetchAll(table: string, select = '*'): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(select).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function exportJson() {
  const tables = ['research_mechanisms', 'research_articles', 'research_article_tags', 'research_article_sources', 'research_documents',
    'research_hypotheses', 'research_results', 'research_links', 'research_market_changes', 'research_taxonomy', 'research_sources']
  const dump: Record<string, unknown> = { exported_at: new Date().toISOString(), schema_version: 1 }
  for (const t of tables) {
    dump[t] = await fetchAll(t, t === 'research_mechanisms' ? 'id, title, canonical_en, summary, scientific_status, last_monitored_at, created_at, updated_at' : t === 'research_articles' ? '*' : '*')
  }
  // fts è un indice interno: non serve nell'esportazione.
  dump.research_articles = (dump.research_articles as Record<string, unknown>[]).map(({ fts: _fts, ...rest }) => rest)
  download(`institutional-research-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(dump, null, 2), 'application/json')
}

// Stato per la sessione interna: cosa c'è già (per non fare doppioni), le
// regole da riverificare con i loro documenti, gli approfondimenti richiesti
// e il calendario. Solo metadati, estratti brevi e link.
export async function exportSessionState() {
  const [articles, mechanisms, tags, taxonomy, topics, hypotheses] = await Promise.all([
    fetchAll('research_articles', 'id, mechanism_id, title, editorial_status, scheduled_for, published_at, keywords, relation_type, created_at'),
    fetchAll('research_mechanisms', 'id, title, canonical_en, scientific_status, last_full_check_at, recheck_requested_at, recheck_reason, recheck_details'),
    fetchAll('research_article_tags', 'article_id, taxonomy_id, is_primary'),
    fetchAll('research_taxonomy', 'id, dimension, slug'),
    fetchAll('research_topics', 'id, title, notes, mode, status, target_article_id, target_mechanism_id, priority, created_at'),
    fetchAll('research_hypotheses', 'id, article_id, mechanism_id, code, title, status'),
  ])
  const slug = new Map(taxonomy.map(t => [t.id, `${t.dimension}:${t.slug}`]))
  const flagged = mechanisms.filter(m => m.recheck_requested_at)
  const flaggedIds = flagged.map(m => m.id as string)
  const { data: srcRows } = flaggedIds.length
    ? await supabase.from('research_articles')
      .select('id, mechanism_id, published_at, mechanism, research_article_sources(role, excerpt, excerpt_verified, research_documents(url, title, version, published_on))')
      .in('mechanism_id', flaggedIds).eq('editorial_status', 'published').order('published_at', { ascending: false })
    : { data: [] }
  const rows = (srcRows ?? []) as unknown as Record<string, any>[] // eslint-disable-line @typescript-eslint/no-explicit-any
  const cfg = (await supabase.from('research_config').select('run_days, run_time, timezone, max_daily, blocked_domains').eq('id', 1).maybeSingle()).data
  const state = {
    format: 'ist-research-state', version: 1, exported_at: new Date().toISOString(), config: cfg,
    articles: articles.filter(a => a.editorial_status !== 'discarded').map(a => ({
      ...a,
      tags: tags.filter(t => t.article_id === a.id).map(t => `${slug.get(t.taxonomy_id as string) ?? t.taxonomy_id}${t.is_primary ? '*' : ''}`),
    })),
    mechanisms: mechanisms.map(({ recheck_details: _d, ...m }) => m),
    rechecks: flagged.map(m => {
      const arts = rows.filter(r => r.mechanism_id === m.id)
      const latest = arts[0]?.mechanism ?? {}
      const docs = new Map<string, Record<string, unknown>>()
      for (const a of arts) for (const x of a.research_article_sources ?? []) {
        const d = x?.research_documents
        if (!d?.url) continue
        const cur = docs.get(d.url) ?? { url: d.url, title: d.title, version: d.version, published_on: d.published_on, role: x.role, excerpts: [] as string[] }
        if (x.excerpt && x.excerpt_verified) (cur.excerpts as string[]).push(x.excerpt)
        docs.set(d.url, cur)
      }
      return {
        mechanism_id: m.id, title: m.title, canonical_en: m.canonical_en,
        requested_at: m.recheck_requested_at, reason: m.recheck_reason, free_check: m.recheck_details,
        documented_rule: { obligation_or_incentive: latest.obligation_or_incentive ?? null, activation_conditions: latest.activation_conditions ?? null, timing: latest.timing ?? null },
        documents: [...docs.values()],
        hypotheses: hypotheses.filter(h => h.mechanism_id === m.id).map(h => ({ id: h.id, code: h.code, title: h.title })),
      }
    }),
    topics: topics.filter(t => t.status === 'queued'),
  }
  download(`stato-ricerche-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 2), 'application/json')
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function exportCsv(kind: 'articles' | 'hypotheses') {
  const rows = kind === 'articles'
    ? await fetchAll('research_articles', 'id, title, relation_type, scientific_status, editorial_status, overall_score, frequency_slug, keywords, published_at, created_at, version')
    : await fetchAll('research_hypotheses', 'id, article_id, code, title, status, needs_retest, description, created_at')
  if (!rows.length) { download(`research-${kind}.csv`, '', 'text/csv'); return }
  const cols = Object.keys(rows[0])
  const csv = [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n')
  download(`research-${kind}-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + csv, 'text/csv;charset=utf-8')
}
