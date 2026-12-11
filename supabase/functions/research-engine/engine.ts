// Motore di Institutional Research.
//
// Ogni lavoro (research_jobs) è una macchina a stati che avanza a ogni «tick»
// (cron ogni 5 minuti o pulsante dell'admin). Le chiamate al modello passano
// dal Message Batches API: nessun limite di durata della funzione, metà prezzo
// sui token, e il lavoro sopravvive a qualunque riavvio perché lo stato sta
// nel database.
//
//   queued ──► researching ──► structuring ──► done
//                 │  (ricerca web,     │ (scheda JSON validata,
//                 │   pause_turn)      │  verifica fonti, dedup)
//                 └► discarded (evidenze insufficienti / duplicato)
//   qualunque passo ──► failed (dopo 3 tentativi) · cancelled (admin)
//
// Garanzie: una sola esecuzione pianificata al giorno (indice unico), un
// lavoro alla volta per job (lease), al massimo una ricerca per lavoro
// (research_save_article idempotente), limiti di spesa controllati prima di
// ogni invio.
import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { costOf, estimateStep } from './pricing.ts'
import { freeCheck, resetFingerprints, type DocCheck, type WatchedDoc } from './freecheck.ts'
import {
  collectEvidence, emptyPack, checkQuote, citationQuotes, parseDossierMeta, stripMetaBlock,
  urlKey, normalizeUrl, hostOf, normText, packSummary, type EvidencePack, type VerifiedQuote,
} from './evidence.ts'
import {
  articleSchema, marketChangeSchema, cleanScores, capScores, overallScore, cleanHypothesis,
  cleanDataRequirements, cleanLimitations, cleanMechanismSection, parseJsonLoose, s, sa, oneOf,
  uuidOrNull, RELATIONS, AI_SCIENTIFIC_STATUSES, type TaxonomyEntry, type TaxonomyByDim,
} from './schema.ts'
import {
  researchSystem, discoveryMessage, deepeningMessage, monitoringMessage, structureMessage,
  STRUCTURE_SYSTEM, MONITOR_STRUCTURE_SYSTEM, type ResearchContext, type ArchiveMechanism,
} from './prompts.ts'
import { processNotifyQueue, maybeSendDigest } from './notify.ts'

// deno-lint-ignore no-explicit-any
type Any = any

const MAX_TURNS = 4            // continuazioni dopo pause_turn
const MAX_ATTEMPTS = 3         // tentativi per passo in caso di errore
const JOBS_PER_TICK = 8        // i controlli dei batch in attesa costano pochissimo
const ACTIVE = ['queued', 'researching', 'structuring']
const LEASE_MS = 4 * 60_000
const BATCH_TIMEOUT_MS = 26 * 3600_000
const BUCKET = 'research-jobs'

// ─── Configurazione ───────────────────────────────────────────────────────────

export interface Config {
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
  score_weights: Record<string, number>
  researcher_prompt: string
}

export async function loadConfig(admin: SupabaseClient): Promise<Config> {
  const { data, error } = await admin.from('research_config').select('*').eq('id', 1).single()
  if (error || !data) throw new Error(`research_config: ${error?.message ?? 'mancante'}`)
  return {
    ...data,
    daily_budget_usd: Number(data.daily_budget_usd),
    monthly_budget_usd: Number(data.monthly_budget_usd),
    min_overall_score: Number(data.min_overall_score),
    run_days: Array.isArray(data.run_days) && data.run_days.length ? data.run_days.map(Number) : [1, 2, 3, 4, 5, 6, 7],
    max_fetch_tokens: Number(data.max_fetch_tokens ?? 12000),
    monitoring_full_check_days: Number(data.monitoring_full_check_days ?? 180),
    ai_enabled: data.ai_enabled === true,
    blocked_domains: (Array.isArray(data.blocked_domains) ? data.blocked_domains : [])
      .map((d: unknown) => String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''))
      .filter(Boolean),
  } as Config
}

// Siti esclusi dalle impostazioni (anche i sottodomini): mai consultati né citati.
export function isBlocked(url: string, blocked: string[]): boolean {
  const host = hostOf(url)
  return !!host && blocked.some(d => host === d || host.endsWith(`.${d}`))
}

export function anthropic(): Anthropic {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY non configurata')
  return new Anthropic({ apiKey })
}

// Client creato solo al primo uso: con la ricerca AI spenta i controlli
// gratuiti girano anche senza chiave API configurata.
export function lazyAnthropic(): Anthropic {
  let client: Anthropic | null = null
  return new Proxy({} as Anthropic, {
    get(_target, prop) {
      client ??= anthropic()
      return (client as Any)[prop]
    },
  })
}

export function localNow(tz: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date())
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? '00'
  const hour = g('hour') === '24' ? '00' : g('hour')
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${hour}:${g('minute')}` }
}

// Giorno della settimana ISO (1 = lunedì … 7 = domenica) di una data YYYY-MM-DD.
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay()
  return d === 0 ? 7 : d
}

export async function spend(admin: SupabaseClient): Promise<{ today: number; month: number }> {
  const { data, error } = await admin.rpc('research_spend')
  if (error) throw new Error(`research_spend: ${error.message}`)
  const row = Array.isArray(data) ? data[0] : data
  return { today: Number(row?.today_usd ?? 0), month: Number(row?.month_usd ?? 0) }
}

// Costo stimato di una ricerca completa (ricerca web + scheda strutturata).
function limits(cfg: Config) {
  return { searches: cfg.max_searches_per_job, fetches: cfg.max_fetches_per_job, fetchTokens: cfg.max_fetch_tokens, effort: cfg.effort }
}
function jobEstimate(cfg: Config): number {
  return estimateStep(cfg.model, 'research', limits(cfg)) + estimateStep(cfg.structuring_model || cfg.model, 'structure')
}

// Spesa già impegnata dai lavori attivi e non ancora registrata in
// research_usage (i batch in volo si pagano solo a risultato pronto): senza
// questa riserva più lavori partiti insieme supererebbero il limite.
async function reserved(admin: SupabaseClient, cfg: Config, excludeJobId?: string): Promise<number> {
  const { data, error } = await admin.from('research_jobs').select('id, state, mode, request_model:context->request->>model')
    .in('state', ['queued', 'researching', 'structuring'])
  if (error) throw new Error(`research_jobs: ${error.message}`)
  const structure = estimateStep(cfg.structuring_model || cfg.model, 'structure')
  let sum = 0
  for (const j of (data ?? []) as Any[]) {
    if (j.id === excludeJobId) continue
    // Un controllo delle regole non ancora preparato non impegna nulla: di
    // solito si chiude con il controllo gratuito; se serve l'AI, il suo
    // budget si verifica in quel momento.
    if (j.mode === 'monitoring' && j.state === 'queued' && !j.request_model) continue
    sum += j.state === 'structuring' ? structure : jobEstimate(cfg)
  }
  return sum
}

async function budgetCheck(admin: SupabaseClient, cfg: Config, estimate: number, excludeJobId?: string): Promise<string | null> {
  const [sp, held] = await Promise.all([spend(admin), reserved(admin, cfg, excludeJobId)])
  const detail = `stima ${estimate.toFixed(2)} $${held > 0 ? `, impegnati da altri lavori ${held.toFixed(2)} $` : ''}`
  if (sp.today + held + estimate > cfg.daily_budget_usd) {
    return `Limite di spesa giornaliero: spesi ${sp.today.toFixed(2)} $ di ${cfg.daily_budget_usd} $ (${detail})`
  }
  if (sp.month + held + estimate > cfg.monthly_budget_usd) {
    return `Limite di spesa mensile: spesi ${sp.month.toFixed(2)} $ di ${cfg.monthly_budget_usd} $ (${detail})`
  }
  return null
}

// ─── Tassonomia, registro, embedding ──────────────────────────────────────────

async function loadTaxonomy(admin: SupabaseClient): Promise<TaxonomyEntry[]> {
  const { data } = await admin.from('research_taxonomy').select('id, dimension, slug, label').eq('active', true).order('sort')
  return (data ?? []) as TaxonomyEntry[]
}

function byDim(tax: TaxonomyEntry[]): TaxonomyByDim {
  const pick = (d: string) => tax.filter(t => t.dimension === d).map(t => t.slug)
  return { mechanism: pick('mechanism'), participant: pick('participant'), market: pick('market'), constraint: pick('constraint'), frequency: pick('frequency') }
}

interface RegistrySource { id: string; name: string; kind: string; domains: string[]; description: string | null }

async function loadRegistry(admin: SupabaseClient): Promise<RegistrySource[]> {
  const { data } = await admin.from('research_sources').select('id, name, kind, domains, description').eq('active', true)
  return (data ?? []) as RegistrySource[]
}

function registryMatch(url: string, reg: RegistrySource[]): string | null {
  const host = hostOf(url)
  if (!host) return null
  for (const r of reg) {
    if ((r.domains ?? []).some(d => host === d || host.endsWith('.' + d))) return r.id
  }
  return null
}

// Embedding semantico gte-small, integrato nel runtime delle Edge Functions
// di Supabase (nessun servizio esterno). Il modello è inglese: per questo
// ogni meccanismo ha una frase canonica in inglese (canonical_en).
let embedSession: Any = null
async function embed(text: string): Promise<number[] | null> {
  try {
    const ai = (globalThis as Any).Supabase?.ai
    if (!ai || !text.trim()) return null
    embedSession ??= new ai.Session('gte-small')
    const out = await embedSession.run(text.slice(0, 2000), { mean_pool: true, normalize: true })
    const arr = Array.isArray(out) ? out : Array.from(out as ArrayLike<number>)
    return arr.length === 384 ? arr.map(Number) : null
  } catch (e) {
    console.warn('embedding non disponibile:', String(e))
    return null
  }
}

// ─── Contesto dall'archivio (retrieval selettivo, mai l'archivio intero) ──────

interface SimilarRow { id: string; title: string; canonical_en: string; scientific_status: string; sim_vec: number | null; sim_text: number }

async function similarMechanisms(admin: SupabaseClient, text: string, limit = 8): Promise<{ rows: SimilarRow[]; embedding: number[] | null }> {
  const embedding = await embed(text)
  const { data, error } = await admin.rpc('research_similar_mechanisms', {
    p_embedding: embedding ? JSON.stringify(embedding) : null, p_text: text, p_limit: limit,
  })
  if (error) throw new Error(`research_similar_mechanisms: ${error.message}`)
  return { rows: (data ?? []) as SimilarRow[], embedding }
}

const simScore = (r: SimilarRow) => Math.max(r.sim_vec ?? 0, (r.sim_text ?? 0) * 1.5)

async function archiveFor(admin: SupabaseClient, rows: SimilarRow[]): Promise<ArchiveMechanism[]> {
  const relevant = rows.filter(r => (r.sim_vec ?? 0) >= 0.78 || (r.sim_text ?? 0) >= 0.2).slice(0, 8)
  if (!relevant.length) return []
  const ids = relevant.map(r => r.id)
  const [{ data: arts }, { data: hyps }] = await Promise.all([
    admin.from('research_articles')
      .select('id, title, relation_type, editorial_status, mechanism_id, research_article_sources(research_documents(url))')
      .in('mechanism_id', ids).neq('editorial_status', 'discarded').order('created_at', { ascending: false }),
    admin.from('research_hypotheses').select('mechanism_id, code, title, status').in('mechanism_id', ids).limit(80),
  ])
  return relevant.map(r => {
    const a = (arts ?? []).filter((x: Any) => x.mechanism_id === r.id)
    const docs = new Set<string>()
    for (const x of a as Any[]) for (const src of (x.research_article_sources ?? []) as Any[]) if (src?.research_documents?.url) docs.add(src.research_documents.url)
    return {
      id: r.id, title: r.title, canonical_en: r.canonical_en, status: r.scientific_status,
      similarity: Math.round(simScore(r) * 100) / 100,
      articles: a.map((x: Any) => ({ id: x.id, title: x.title, relation: x.relation_type, status: x.editorial_status })),
      hypotheses: (hyps ?? []).filter((h: Any) => h.mechanism_id === r.id).map((h: Any) => ({ code: h.code, title: h.title, status: h.status })),
      documents: [...docs],
    }
  })
}

async function buildContext(admin: SupabaseClient, queryText: string, registry: RegistrySource[]): Promise<ResearchContext> {
  const { rows } = await similarMechanisms(admin, queryText, 10)
  const mechanisms = await archiveFor(admin, rows)
  const since = new Date(Date.now() - 30 * 86400_000).toISOString()
  const [{ data: jobs }, { data: refuted }] = await Promise.all([
    admin.from('research_jobs').select('focus, outcome, created_at').gt('created_at', since).order('created_at', { ascending: false }).limit(20),
    admin.from('research_hypotheses').select('code, title').eq('status', 'refuted').order('updated_at', { ascending: false }).limit(30),
  ])
  return {
    today: new Date().toISOString().slice(0, 10),
    mechanisms,
    recentTopics: (jobs ?? []).map((j: Any) => [j.focus?.title, j.focus?.mechanism_label, j.focus?.participant_label].filter(Boolean).join(' · ') + (j.outcome ? ` (${j.outcome})` : '')).filter((t: string) => t.length > 4),
    refutedHypotheses: (refuted ?? []).map((h: Any) => `${h.code} ${h.title}`),
    registry: registry.map(r => `- ${r.name} (${(r.domains ?? []).join(', ')})${r.description ? ` — ${r.description}` : ''}`),
  }
}

// ─── Esecuzioni e pianificazione ──────────────────────────────────────────────

interface Coverage { dimension: string; slug: string; label: string; n: number; last_at: string | null; last_focus_at: string | null }

function leastCovered(cov: Coverage[], dim: string, avoid: Set<string>): Coverage | null {
  const list = cov.filter(c => c.dimension === dim && !avoid.has(c.slug))
  if (!list.length) return null
  list.sort((a, b) => (Number(a.n) - Number(b.n))
    || ((a.last_focus_at ? Date.parse(a.last_focus_at) : 0) - (b.last_focus_at ? Date.parse(b.last_focus_at) : 0))
    || (Math.random() - 0.5))
  return list[0]
}

export interface PlanOptions { count?: number; topicId?: string | null; monitoring?: boolean; userId?: string | null }

export async function createRunAndJobs(
  admin: SupabaseClient, cfg: Config, trigger: 'schedule' | 'manual', runDate: string, opts: PlanOptions = {},
): Promise<{ runId: string | null; jobs: string[]; note: string | null }> {
  // Si pianificano solo le ricerche che il budget residuo copre per intero.
  // I controlli delle regole (monitoring) non occupano posti: partono da un
  // controllo gratuito e usano l'AI solo se serve, con il budget verificato
  // al momento dell'invio.
  // Con la ricerca AI spenta si fanno solo i controlli gratuiti delle regole.
  const onlyMonitoring = (trigger === 'manual' && opts.monitoring === true && !opts.topicId) || !cfg.ai_enabled
  const wanted = onlyMonitoring ? 0 : Math.max(0, Math.min(trigger === 'manual' ? (opts.count ?? 1) : cfg.max_daily, 10))
  const monitoringWanted = opts.topicId ? 0
    : trigger === 'schedule' ? cfg.monitoring_slots
    : onlyMonitoring ? Math.max(1, Math.min(opts.count ?? 1, cfg.monitoring_slots || 1)) : 0
  const est = jobEstimate(cfg)
  const [sp, held] = await Promise.all([spend(admin), reserved(admin, cfg)])
  const room = Math.min(cfg.daily_budget_usd - sp.today, cfg.monthly_budget_usd - sp.month) - held
  const affordable = Math.max(0, Math.floor(room / est))
  const budgetNote = wanted > 0 && affordable < 1
    ? `Budget insufficiente per una ricerca completa (stima ${est.toFixed(2)} $): spesi oggi ${sp.today.toFixed(2)} $ di ${cfg.daily_budget_usd} $, nel mese ${sp.month.toFixed(2)} $ di ${cfg.monthly_budget_usd} $${held > 0 ? `, impegnati ${held.toFixed(2)} $` : ''}`
    : null
  const blocked = budgetNote && monitoringWanted < 1 ? budgetNote : null

  const { data: run, error } = await admin.from('research_runs')
    .insert({ run_date: runDate, trigger, triggered_by: opts.userId ?? null, status: blocked ? 'skipped' : 'running', note: blocked })
    .select('id').single()
  if (error) {
    if (/duplicate key|unique/i.test(error.message)) return { runId: null, jobs: [], note: 'già eseguita oggi' }
    throw new Error(`research_runs: ${error.message}`)
  }
  if (blocked) return { runId: run.id, jobs: [], note: blocked }

  const slots = Math.min(wanted, affordable)
  const jobs: Any[] = []
  if (budgetNote) await admin.from('research_runs').update({ note: budgetNote }).eq('id', run.id)

  // 1) Argomenti in coda (priorità dell'admin)
  let topicQuery = admin.from('research_topics').select('*').eq('status', 'queued')
  if (opts.topicId) topicQuery = topicQuery.eq('id', opts.topicId)
  const { data: topics } = await topicQuery.order('priority', { ascending: false }).order('created_at').limit(slots)
  const tax = await loadTaxonomy(admin)
  const label = (dim: string, slug?: string | null) => (slug ? tax.find(t => t.dimension === dim && t.slug === slug)?.label : undefined)
  const claimedTopics: string[] = []
  for (const t of topics ?? []) {
    // Assegnazione atomica: un argomento già preso da un'altra esecuzione
    // contemporanea non genera un secondo lavoro.
    const { data: claimed } = await admin.from('research_topics')
      .update({ status: 'running', used_at: new Date().toISOString() })
      .eq('id', t.id).eq('status', 'queued').select('id')
    if (!claimed?.length) continue
    claimedTopics.push(t.id)
    jobs.push({
      run_id: run.id, topic_id: t.id, mode: t.mode,
      focus: {
        title: t.title, notes: t.notes,
        mechanism_slug: t.mechanism_slug, mechanism_label: label('mechanism', t.mechanism_slug),
        participant_slug: t.participant_slug, participant_label: label('participant', t.participant_slug),
        market_slug: t.market_slug, market_label: label('market', t.market_slug),
        target_article_id: t.target_article_id, target_mechanism_id: t.target_mechanism_id,
      },
    })
  }

  // 2) Discovery nelle aree meno esplorate
  if (!opts.topicId && jobs.length < slots) {
    const { data: cov } = await admin.rpc('research_coverage')
    const coverage = (cov ?? []) as Coverage[]
    const usedMech = new Set<string>(jobs.map(j => j.focus.mechanism_slug).filter(Boolean))
    const usedPart = new Set<string>()
    while (jobs.length < slots) {
      const m = leastCovered(coverage, 'mechanism', usedMech)
      if (!m) break
      usedMech.add(m.slug)
      const p = leastCovered(coverage, 'participant', usedPart)
      if (p) usedPart.add(p.slug)
      jobs.push({
        run_id: run.id, mode: 'discovery',
        focus: {
          title: `${m.label}${p ? ` · ${p.label}` : ''}`,
          mechanism_slug: m.slug, mechanism_label: m.label,
          participant_slug: p?.slug ?? null, participant_label: p?.label ?? null,
        },
      })
    }
  }

  // 3) Controllo delle regole dei meccanismi già documentati
  if (monitoringWanted > 0) {
    const cutoff = new Date(Date.now() - cfg.monitoring_interval_days * 86400_000).toISOString()
    // Solo meccanismi con almeno una ricerca pubblicata (join lato database,
    // così la query regge anche con migliaia di meccanismi).
    const { data: due, error: dueErr } = await admin.from('research_mechanisms')
      .select('id, title, last_monitored_at, research_articles!research_articles_mechanism_id_fkey!inner(id)')
      .eq('research_articles.editorial_status', 'published')
      .is('recheck_requested_at', null)   // già in attesa della sessione interna
      .or(`last_monitored_at.is.null,last_monitored_at.lt.${cutoff}`)
      .order('last_monitored_at', { ascending: true, nullsFirst: true })
      .limit(monitoringWanted)
    if (dueErr) console.warn('monitoring: selezione meccanismi non riuscita:', dueErr.message)
    for (const m of due ?? []) {
      jobs.push({ run_id: run.id, mode: 'monitoring', focus: { title: `Monitoring: ${m.title}`, target_mechanism_id: m.id } })
    }
  }

  if (!jobs.length) {
    await admin.from('research_runs').update({ status: 'done', finished_at: new Date().toISOString(), note: 'nessun argomento da ricercare' }).eq('id', run.id)
    return { runId: run.id, jobs: [], note: 'nessun argomento' }
  }

  const { data: inserted, error: jobErr } = await admin.from('research_jobs')
    .insert(jobs.map(j => ({ ...j, model: cfg.model }))).select('id, topic_id')
  if (jobErr) {
    if (claimedTopics.length) await admin.from('research_topics').update({ status: 'queued', used_at: null }).in('id', claimedTopics)
    await admin.from('research_runs').update({ status: 'failed', finished_at: new Date().toISOString(), note: jobErr.message }).eq('id', run.id)
    throw new Error(`research_jobs: ${jobErr.message}`)
  }
  for (const j of inserted ?? []) {
    if (j.topic_id) await admin.from('research_topics').update({ job_id: j.id }).eq('id', j.topic_id)
  }
  return { runId: run.id, jobs: (inserted ?? []).map((j: Any) => j.id), note: null }
}

// ─── Stato temporaneo della conversazione (pause_turn) ───────────────────────

interface Turn { batch_id: string; content: Anthropic.ContentBlockParam[] }

async function loadTurns(admin: SupabaseClient, jobId: string): Promise<Turn[]> {
  const { data, error } = await admin.storage.from(BUCKET).download(`${jobId}/conversation.json`)
  if (error || !data) return []
  try {
    const parsed = JSON.parse(await data.text())
    return Array.isArray(parsed?.turns) ? parsed.turns.filter((x: Any) => x && Array.isArray(x.content)) : []
  } catch {
    return []
  }
}

async function saveTurns(admin: SupabaseClient, jobId: string, turns: Turn[]) {
  const body = new Blob([JSON.stringify({ turns })], { type: 'application/json' })
  const { error } = await admin.storage.from(BUCKET).upload(`${jobId}/conversation.json`, body, { upsert: true, contentType: 'application/json' })
  if (error) throw new Error(`salvataggio conversazione: ${error.message}`)
}

async function dropTurns(admin: SupabaseClient, jobId: string) {
  await admin.storage.from(BUCKET).remove([`${jobId}/conversation.json`]).catch(() => {})
}

// ─── Lavori ───────────────────────────────────────────────────────────────────

interface Job {
  id: string
  run_id: string | null
  topic_id: string | null
  mode: 'discovery' | 'deepening' | 'monitoring'
  focus: Any
  state: string
  batch_id: string | null
  batch_submitted_at: string | null
  submit_started_at: string | null
  turns: number
  attempts: number
  has_conversation: boolean
  container_id: string | null
  batch_ids: string[]
  context: Any
  dossier: string | null
  evidence: Any
  structured: Any
  verification: Any
  model: string | null
  cost_usd: number
}

// Aggiorna un lavoro ancora attivo. Se nel frattempo è stato annullato (o
// chiuso) non lo resuscita: restituisce false.
async function patchJob(admin: SupabaseClient, id: string, patch: Record<string, unknown>, onlyActive = true): Promise<boolean> {
  let q = admin.from('research_jobs').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  if (onlyActive) q = q.in('state', ACTIVE)
  const { data, error } = await q.select('id')
  if (error) throw new Error(`research_jobs update: ${error.message}`)
  return (data?.length ?? 0) > 0
}

async function finishJob(admin: SupabaseClient, job: Job, state: 'done' | 'discarded' | 'failed' | 'cancelled', outcome: string, note: string | null, extra: Record<string, unknown> = {}) {
  const ok = await patchJob(admin, job.id, {
    ...extra, state, outcome, outcome_note: note ? note.slice(0, 2000) : null,
    finished_at: new Date().toISOString(), lease_until: null, batch_id: null, submit_started_at: null,
  })
  if (!ok) return // già chiuso o annullato
  if (job.topic_id) await admin.from('research_topics').update({ status: 'done' }).eq('id', job.topic_id)
  await dropTurns(admin, job.id)
  // Un monitoring non riuscito si riprova fra 3 giorni, non ogni giorno.
  const mechId = job.focus?.target_mechanism_id
  if (job.mode === 'monitoring' && mechId && state !== 'done' && outcome !== 'no_change') {
    const { data: c } = await admin.from('research_config').select('monitoring_interval_days').eq('id', 1).maybeSingle()
    const interval = Number(c?.monitoring_interval_days ?? 30)
    const retryAt = new Date(Date.now() - Math.max(0, interval - 3) * 86400_000).toISOString()
    await admin.from('research_mechanisms').update({ last_monitored_at: retryAt }).eq('id', mechId)
  }
}

async function recordUsage(admin: SupabaseClient, job: Job, step: string, batchId: string | null, model: string, usage: Anthropic.Usage, batch = true): Promise<number> {
  const row = costOf(model, usage, batch)
  const { error } = await admin.from('research_usage').insert({ job_id: job.id, step, batch_id: batchId, model, ...row })
  if (error) {
    if (/duplicate key|unique/i.test(error.message)) return 0 // già registrato (riprocessamento)
    throw new Error(`research_usage: ${error.message}`)
  }
  await patchJob(admin, job.id, { cost_usd: Number(job.cost_usd ?? 0) + row.cost_usd }, false)
  job.cost_usd = Number(job.cost_usd ?? 0) + row.cost_usd
  return row.cost_usd
}

function customId(job: Job, step: string): string {
  return `${job.id.replace(/-/g, '')}_${step}${job.turns}_${job.attempts}_${Date.now().toString(36)}`.slice(0, 64)
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// Invio di un batch. La marca submit_started_at resta impostata finché il
// batch non è registrato sul lavoro: se la funzione si interrompe in mezzo, il
// tick successivo ritrova il batch (recoverBatch) invece di pagarne un altro.
async function submitBatch(client: Anthropic, admin: SupabaseClient, job: Job, step: 'r' | 's', params: Anthropic.MessageCreateParamsNonStreaming, statePatch: Record<string, unknown>) {
  if (!await patchJob(admin, job.id, { submit_started_at: new Date().toISOString() })) return
  let batch: Anthropic.Messages.MessageBatch
  try {
    batch = await client.messages.batches.create({ requests: [{ custom_id: customId(job, step), params }] })
  } catch (e) {
    // Risposta d'errore dell'API: nessun batch creato. Errore di rete: il
    // batch potrebbe esistere, la marca resta per il recupero.
    if (!(e instanceof Anthropic.APIConnectionError)) await patchJob(admin, job.id, { submit_started_at: null }).catch(() => {})
    throw e
  }
  const patch = {
    ...statePatch, batch_id: batch.id, batch_submitted_at: new Date().toISOString(), submit_started_at: null,
    batch_ids: [...(job.batch_ids ?? []), batch.id],
  }
  for (let i = 0; ; i++) {
    try {
      if (!await patchJob(admin, job.id, patch)) {
        // Annullato mentre inviavamo: si annulla anche il batch.
        await client.messages.batches.cancel(batch.id).catch(() => {})
      }
      return
    } catch (e) {
      if (i >= 2) throw new TransientError(`batch ${batch.id} inviato ma non registrato: ${e instanceof Error ? e.message : String(e)}`)
      await sleep(700)
    }
  }
}

async function recoverBatch(client: Anthropic, admin: SupabaseClient, job: Job): Promise<boolean> {
  const started = Date.parse(job.submit_started_at!)
  const candidates: Anthropic.Messages.MessageBatch[] = []
  // L'elenco parte dai batch più recenti.
  for await (const b of client.messages.batches.list({ limit: 50 })) {
    const created = Date.parse(b.created_at)
    if (created < started - 120_000) break
    if (created <= started + 600_000) candidates.push(b)
  }
  let found: Anthropic.Messages.MessageBatch | null = null
  if (candidates.length) {
    const ids = candidates.map(b => b.id)
    const { data: known } = await admin.from('research_jobs').select('batch_ids').overlaps('batch_ids', ids)
    const used = new Set((known ?? []).flatMap((k: Any) => k.batch_ids ?? []))
    const orphans = candidates.filter(b => !used.has(b.id))
    if (orphans.length === 1) found = orphans[0]
    else if (orphans.length > 1) console.warn('recoverBatch: più batch orfani, nessuno adottato', job.id)
  }
  if (!found) {
    await patchJob(admin, job.id, { submit_started_at: null })
    return false
  }
  await patchJob(admin, job.id, {
    state: job.state === 'queued' ? 'researching' : job.state, batch_id: found.id, batch_submitted_at: found.created_at,
    batch_ids: [...(job.batch_ids ?? []), found.id], submit_started_at: null,
  })
  return true
}

// Errore di rete o dell'API durante il controllo di un batch già inviato: il
// batch resta valido, quindi non si consuma un tentativo e non se ne invia un
// altro (eviterebbe una spesa doppia).
class TransientError extends Error {}
// Il batch non ha prodotto un risultato utilizzabile: ne serve uno nuovo.
class BatchFailed extends Error {}

// Risultato di un batch da una sola richiesta: 'pending' finché non è pronto.
async function batchResult(client: Anthropic, job: Job): Promise<Anthropic.Messages.MessageBatchResult | 'pending' | 'timeout'> {
  let b: Anthropic.Messages.MessageBatch
  try {
    b = await client.messages.batches.retrieve(job.batch_id!)
  } catch (e) {
    if (e instanceof Anthropic.NotFoundError) throw new Error('batch non trovato')
    const age = Date.now() - Date.parse(job.batch_submitted_at ?? new Date().toISOString())
    if (age > BATCH_TIMEOUT_MS) throw new Error(`batch non raggiungibile da oltre 26 ore: ${e instanceof Error ? e.message : String(e)}`)
    throw new TransientError(`controllo del batch non riuscito: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (b.processing_status !== 'ended') {
    const age = Date.now() - Date.parse(job.batch_submitted_at ?? new Date().toISOString())
    return age > BATCH_TIMEOUT_MS ? 'timeout' : 'pending'
  }
  try {
    for await (const r of await client.messages.batches.results(job.batch_id!)) {
      return r.result
    }
  } catch (e) {
    throw new TransientError(`lettura dei risultati non riuscita: ${e instanceof Error ? e.message : String(e)}`)
  }
  throw new Error('batch senza risultati')
}

function batchError(result: Anthropic.Messages.MessageBatchResult): string {
  if (result.type === 'errored') {
    const e = (result as Any).error
    return `${e?.error?.type ?? e?.type ?? 'error'}: ${e?.error?.message ?? e?.message ?? 'richiesta non riuscita'}`
  }
  return result.type === 'expired' ? 'batch scaduto' : 'batch annullato'
}

// Testo finale: i blocchi di testo dopo l'ultima chiamata a uno strumento.
function trailingText(blocks: Any[]): string {
  let last = -1
  blocks.forEach((b, i) => { if (b?.type && b.type !== 'text' && b.type !== 'thinking' && b.type !== 'redacted_thinking') last = i })
  const tail = blocks.slice(last + 1).filter(b => b?.type === 'text').map(b => b.text).join('')
  return tail.trim() ? tail : blocks.filter(b => b?.type === 'text').map(b => b.text).join('')
}

// ─── Passo 1: ricerca (web search + web fetch) ────────────────────────────────

function researchTools(cfg: Config, registry: RegistrySource[]): Anthropic.Messages.ToolUnion[] {
  const domains = cfg.domain_policy === 'registry'
    ? [...new Set(registry.flatMap(r => r.domains ?? []))].filter(d => !isBlocked(`https://${d}/`, cfg.blocked_domains)).slice(0, 64)
    : []
  // Le API non accettano elenchi consentiti ed esclusi insieme: con il registro
  // i siti esclusi sono già tolti dall'elenco consentito.
  const dom = domains.length ? { allowed_domains: domains }
    : cfg.blocked_domains.length ? { blocked_domains: cfg.blocked_domains.slice(0, 64) } : {}
  return [
    { type: 'web_search_20260318', name: 'web_search', max_uses: cfg.max_searches_per_job, ...dom },
    { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: cfg.max_fetches_per_job, citations: { enabled: true }, max_content_tokens: cfg.max_fetch_tokens, ...dom },
  ]
}

async function prepareResearch(admin: SupabaseClient, cfg: Config, job: Job): Promise<{ system: string; user: string; context: Any } | { skip: string; free?: DocCheck[] }> {
  const registry = await loadRegistry(admin)

  if (job.mode === 'monitoring') {
    const mechId = job.focus?.target_mechanism_id
    const { data: mech } = await admin.from('research_mechanisms').select('id, title, canonical_en, last_full_check_at').eq('id', mechId).maybeSingle()
    if (!mech) return { skip: 'meccanismo non trovato' }
    const { data: arts } = await admin.from('research_articles')
      .select('id, mechanism, published_at, research_article_sources(role, excerpt, excerpt_verified, research_documents(url, url_key, title, version, published_on, content_hash))')
      .eq('mechanism_id', mech.id).eq('editorial_status', 'published').order('published_at', { ascending: false }).limit(5)
    const docs = new Map<string, { url: string; title: string | null; version: string | null; published: string | null }>()
    const watched = new Map<string, WatchedDoc>()
    for (const a of arts ?? []) {
      for (const src of (a as Any).research_article_sources ?? []) {
        const d = src?.research_documents
        if (!d?.url || src.role === 'contrary' || isBlocked(d.url, cfg.blocked_domains)) continue
        if (!docs.has(d.url)) docs.set(d.url, { url: d.url, title: d.title, version: d.version, published: d.published_on })
        const w: WatchedDoc = watched.get(d.url) ?? { url: d.url, url_key: d.url_key, content_hash: d.content_hash ?? null, quotes: [] }
        if (src.excerpt && src.excerpt_verified) w.quotes.push(src.excerpt)
        watched.set(d.url, w)
      }
    }
    if (!docs.size) return { skip: 'nessun documento da monitorare' }

    // Controllo gratuito: l'AI solo se un documento è cambiato o se è il
    // momento del controllo completo periodico (che trova anche annunci
    // pubblicati altrove).
    const fullDue = !mech.last_full_check_at
      || Date.parse(mech.last_full_check_at) < Date.now() - cfg.monitoring_full_check_days * 86400_000
    const fc = await freeCheck(admin, [...watched.values()])
    if (fc.outcome !== 'changed' && !fullDue) {
      return {
        skip: fc.outcome === 'unchanged'
          ? 'Nessuna modifica: documenti invariati (controllo gratuito, senza AI).'
          : 'Documenti non raggiungibili dal server: nessuna spesa, si attende il controllo completo periodico.',
        free: fc.docs,
      }
    }
    const m0 = (arts?.[0] as Any)?.mechanism ?? {}
    const rule = [m0.obligation_or_incentive, m0.activation_conditions && `Condizioni: ${m0.activation_conditions}`, m0.timing && `Quando: ${m0.timing}`].filter(Boolean).join('\n')
    const { data: hyps } = await admin.from('research_hypotheses').select('id, code, title').eq('mechanism_id', mech.id).limit(20)
    const user = monitoringMessage({
      mechanism_id: mech.id, title: mech.title, canonical_en: mech.canonical_en, documented_rule: rule,
      documents: [...docs.values()].slice(0, 8), hypotheses: (hyps ?? []) as Any,
    }, new Date().toISOString().slice(0, 10))
    return {
      system: researchSystem(cfg.researcher_prompt, true), user,
      context: {
        mechanisms: [], mechanism_id: mech.id, hypothesis_ids: (hyps ?? []).map((h: Any) => h.id),
        watched_keys: [...watched.values()].map(w => w.url_key).filter(Boolean),
        free_check: { outcome: fc.outcome, full_check_due: fullDue, docs: fc.docs.map(d => ({ url: d.url, status: d.status, reason: d.reason })) },
      },
    }
  }

  if (job.mode === 'deepening') {
    const artId = job.focus?.target_article_id
    const { data: art } = await admin.from('research_articles')
      .select('id, title, summary, mechanism, mechanism_id, research_article_sources(research_documents(url)), research_hypotheses(code, title, status)')
      .eq('id', artId).maybeSingle()
    if (!art) return { skip: 'ricerca da approfondire non trovata' }
    const a = art as Any
    const { data: mech } = a.mechanism_id ? await admin.from('research_mechanisms').select('canonical_en, title').eq('id', a.mechanism_id).maybeSingle() : { data: null }
    const ctx = await buildContext(admin, `${mech?.canonical_en ?? ''} ${a.title}`, registry)
    // Il meccanismo della ricerca bersaglio è sempre nel contesto.
    if (a.mechanism_id && !ctx.mechanisms.some(m => m.id === a.mechanism_id)) {
      const extra = await archiveFor(admin, [{ id: a.mechanism_id, title: mech?.title ?? a.title, canonical_en: mech?.canonical_en ?? '', scientific_status: '', sim_vec: 1, sim_text: 1 }])
      ctx.mechanisms.unshift(...extra)
    }
    const user = deepeningMessage({
      article_id: a.id, title: a.title, summary: a.summary,
      mechanism: [a.mechanism?.operator, a.mechanism?.obligation_or_incentive].filter(Boolean).join(' — '),
      hypotheses: (a.research_hypotheses ?? []).map((h: Any) => `${h.code} ${h.title} [${h.status}]`),
      sources: (a.research_article_sources ?? []).map((x: Any) => x?.research_documents?.url).filter(Boolean),
      notes: job.focus?.notes ?? undefined,
    }, ctx)
    return {
      system: researchSystem(cfg.researcher_prompt, false), user,
      context: { mechanisms: ctx.mechanisms, target_article_id: a.id, target_mechanism_id: a.mechanism_id },
    }
  }

  const f = job.focus ?? {}
  const query = [f.title, f.mechanism_label, f.participant_label, f.market_label, f.notes].filter(Boolean).join('. ')
  const ctx = await buildContext(admin, query || 'institutional flows', registry)
  return {
    system: researchSystem(cfg.researcher_prompt, false),
    user: discoveryMessage(f, ctx),
    context: { mechanisms: ctx.mechanisms },
  }
}

async function submitResearch(client: Anthropic, admin: SupabaseClient, cfg: Config, job: Job) {
  let context = job.context
  let prep: Awaited<ReturnType<typeof prepareResearch>> | null = null
  if (!context?.request) {
    // Ricerca AI spenta: nessun nuovo invio. I lavori già partiti (con la
    // richiesta salvata) arrivano comunque in fondo.
    if (!cfg.ai_enabled && job.mode !== 'monitoring') {
      await finishJob(admin, job, 'cancelled', 'cancelled', 'Ricerca con AI spenta: lavoro non inviato (si può riprovare dopo averla riaccesa).')
      return
    }
    // La preparazione non costa nulla (e per il monitoring include il
    // controllo gratuito dei documenti): si fa prima del controllo del budget.
    prep = await prepareResearch(admin, cfg, job)
    if ('skip' in prep) {
      if (job.mode === 'monitoring' && prep.free) {
        await monitoringNoChange(admin, job, null, prep.skip, { free: prep.free })
        return
      }
      if (job.mode === 'monitoring' && job.focus?.target_mechanism_id) {
        await admin.from('research_mechanisms').update({ last_monitored_at: new Date().toISOString() }).eq('id', job.focus.target_mechanism_id)
      }
      await finishJob(admin, job, 'discarded', job.mode === 'monitoring' ? 'no_change' : 'insufficient', prep.skip)
      return
    }
    if (!cfg.ai_enabled) {
      // Documenti cambiati o controllo completo dovuto: la regola si
      // riverifica nella sessione interna, senza spesa.
      await flagRecheck(admin, job, prep.context)
      return
    }
  }

  // Primo invio: si riserva il costo dell'intera ricerca; continuazioni dopo
  // pause_turn: stessa stima, prudenziale.
  const blocked = await budgetCheck(admin, cfg, jobEstimate(cfg), job.id)
  if (blocked) {
    await finishJob(admin, job, 'failed', 'error', blocked, { error: blocked })
    return
  }

  if (prep && !('skip' in prep)) {
    // Strumenti e modello restano identici per tutte le continuazioni: cambiarli
    // a metà conversazione invaliderebbe la cache e i blocchi di ragionamento.
    const registry = await loadRegistry(admin)
    context = { ...prep.context, request: { system: prep.system, user: prep.user, model: cfg.model, effort: cfg.effort, tools: researchTools(cfg, registry) } }
    await patchJob(admin, job.id, { context })
    job.context = context
  }

  const turns = job.has_conversation ? await loadTurns(admin, job.id) : []
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: context.request.user },
    ...turns.map((turn): Anthropic.MessageParam => ({ role: 'assistant', content: turn.content })),
  ]
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: context.request.model ?? cfg.model,
    max_tokens: 64000,
    output_config: { effort: context.request.effort ?? cfg.effort },
    system: [{ type: 'text', text: context.request.system, cache_control: { type: 'ephemeral' } }],
    tools: context.request.tools ?? researchTools(cfg, await loadRegistry(admin)),
    messages,
    ...(job.container_id ? { container: job.container_id } : {}),
  }
  await submitBatch(client, admin, job, 'r', params, { state: 'researching', error: null })
}

async function pollResearch(client: Anthropic, admin: SupabaseClient, cfg: Config, job: Job) {
  const result = await batchResult(client, job)
  if (result === 'pending') return
  if (result === 'timeout') throw new BatchFailed('il batch di ricerca non si è concluso entro 26 ore')
  if (result.type !== 'succeeded') throw new BatchFailed(batchError(result))

  const msg = result.message
  const model = job.context?.request?.model ?? cfg.model
  await recordUsage(admin, job, job.mode === 'monitoring' ? 'monitoring' : 'research', job.batch_id, model, msg.usage)
  if (msg.stop_reason === 'refusal') {
    await finishJob(admin, job, 'failed', 'error', 'Il modello ha rifiutato la richiesta (refusal).', { error: 'refusal' })
    return
  }

  const turns = job.has_conversation ? await loadTurns(admin, job.id) : []
  const content = msg.content as unknown as Anthropic.ContentBlockParam[]
  const containerId = (msg as Any).container?.id ?? job.container_id ?? null

  if (msg.stop_reason === 'pause_turn') {
    if (job.turns + 1 > MAX_TURNS) {
      await finishJob(admin, job, 'failed', 'error', `Ricerca interrotta dopo ${MAX_TURNS} continuazioni (pause_turn).`)
      return
    }
    // Idempotente: se questo batch è già stato accodato (riprocessamento dopo
    // un errore) non lo si aggiunge una seconda volta.
    if (!turns.some(x => x.batch_id === job.batch_id)) {
      turns.push({ batch_id: job.batch_id!, content })
      await saveTurns(admin, job.id, turns)
    }
    const next: Job = { ...job, turns: turns.length, has_conversation: true, container_id: containerId, batch_id: null }
    if (!await patchJob(admin, job.id, { turns: next.turns, has_conversation: true, container_id: containerId, batch_id: null })) return
    await submitResearch(client, admin, cfg, next)
    return
  }

  // Risposta finale: evidenze dalla conversazione completa.
  const allTurns = [...turns.filter(x => x.batch_id !== job.batch_id).map(x => x.content), content] as Any[][]
  const pack: EvidencePack = emptyPack()
  for (const t of allTurns) collectEvidence(t, pack)
  const lastText = trailingText(allTurns[allTurns.length - 1])
  const meta = parseDossierMeta(lastText)
  const dossier = stripMetaBlock(lastText).slice(0, 60000)

  if (!meta) {
    if (msg.stop_reason === 'max_tokens') {
      await finishJob(admin, job, 'failed', 'error', 'Risposta di ricerca troncata (max_tokens).', { dossier, evidence: packSummary(pack) })
      return
    }
    await finishJob(admin, job, 'discarded', 'insufficient', 'Il dossier non contiene il blocco finale con decisione e fonti.', {
      dossier, evidence: packSummary(pack),
    })
    return
  }

  // Verifica delle citazioni dichiarate nel dossier.
  const fetched = new Set(pack.fetched.map(f => f.urlKey))
  const searched = new Set(pack.searched.map(x => x.urlKey))
  const quotes: VerifiedQuote[] = citationQuotes(pack)
  const declared = meta.sources.map(src => {
    const key = urlKey(src.url)
    const status = !key ? 'invalid' : fetched.has(key) ? 'fetched' : searched.has(key) ? 'search_result' : 'not_consulted'
    const q = (src.quote ?? '').trim()
    const quoteCheck = q ? checkQuote(q, key, pack) : 'none'
    if (key && quoteCheck === 'verified' && !quotes.some(x => x.urlKey === key && normText(x.quote) === normText(q))) {
      quotes.push({ urlKey: key, quote: q.slice(0, 300), origin: 'dossier' })
    }
    return { url: src.url, url_key: key, status, quote_check: quoteCheck }
  })
  const verifiedDeclared = new Set(declared.filter(d => d.status === 'fetched').map(d => d.url_key))
  const verifiedCount = verifiedDeclared.size
  const evidence = {
    ...packSummary(pack),
    declared,
    verified_quotes: quotes.slice(0, 60),
    decision: meta.decision,
    reason: meta.reason,
    mechanism_hint: meta.mechanism_hint ?? null,
  }
  // La ricerca è pagata e conclusa: il lavoro passa subito alla
  // strutturazione, così un errore successivo non la fa ripetere.
  if (!await patchJob(admin, job.id, { state: 'structuring', dossier, evidence, batch_id: null, has_conversation: false })) return
  Object.assign(job, { state: 'structuring', dossier, evidence, batch_id: null, has_conversation: false })
  await dropTurns(admin, job.id)

  if (job.mode === 'monitoring') {
    if (meta.decision !== 'change') {
      await monitoringNoChange(admin, job, pack, meta.decision === 'unreachable' ? `Fonti non raggiungibili: ${meta.reason}` : (meta.reason || 'nessuna modifica rilevata'))
      return
    }
    await submitStructure(client, admin, cfg, job)
    return
  }

  if (meta.decision !== 'proceed') {
    await finishJob(admin, job, 'discarded', 'insufficient', meta.reason || 'Il ricercatore ha giudicato le evidenze insufficienti.')
    return
  }
  if (verifiedCount < cfg.min_verified_sources) {
    await finishJob(admin, job, 'discarded', 'insufficient',
      `Fonti verificate insufficienti: ${verifiedCount} aperte e citate su ${cfg.min_verified_sources} richieste.`)
    return
  }
  await submitStructure(client, admin, cfg, job)
}

async function monitoringNoChange(admin: SupabaseClient, job: Job, pack: EvidencePack | null, note: string, opts: { free?: DocCheck[] } = {}) {
  const mechId = job.focus?.target_mechanism_id
  const now = new Date().toISOString()
  if (opts.free) {
    // Controllo gratuito: nessun costo, impronte già aggiornate da freeCheck.
    if (mechId) await admin.from('research_mechanisms').update({ last_monitored_at: now }).eq('id', mechId)
    await finishJob(admin, job, 'done', 'no_change', note, {
      verification: { free_check: opts.free.map(d => ({ url: d.url, status: d.status, reason: d.reason })) },
    })
    return
  }
  await fullCheckDone(admin, job)
  const keys = pack ? pack.fetched.map(f => f.urlKey) : (job.evidence?.fetched ?? []).map((f: Any) => f.url_key)
  if (keys.length) await admin.from('research_documents').update({ last_checked_at: now }).in('url_key', keys)
  await finishJob(admin, job, 'done', 'no_change', note)
}

// Controllo completo concluso (con l'AI o importato dalla sessione interna):
// lo stato attuale dei documenti diventa il riferimento dei controlli gratuiti
// successivi e la regola esce dalle «da riverificare».
async function fullCheckDone(admin: SupabaseClient, job: Job) {
  const mechId = job.context?.mechanism_id ?? job.focus?.target_mechanism_id ?? null
  const now = new Date().toISOString()
  if (mechId) {
    await admin.from('research_mechanisms').update({
      last_monitored_at: now, last_full_check_at: now, recheck_requested_at: null, recheck_reason: null, recheck_details: null,
    }).eq('id', mechId)
  }
  await resetFingerprints(admin, job.context?.watched_keys ?? [])
}

// Modalità interna: il controllo gratuito non basta (documenti cambiati o
// controllo completo dovuto) e la regola va riverificata a mano.
async function flagRecheck(admin: SupabaseClient, job: Job, context: Any) {
  const mechId = context?.mechanism_id ?? job.focus?.target_mechanism_id ?? null
  const fc = context?.free_check ?? {}
  const changed = (fc.docs ?? []).filter((d: Any) => d.status === 'changed')
  const reason = changed.length
    ? `${changed.length === 1 ? 'Un documento ufficiale è cambiato' : `${changed.length} documenti ufficiali sono cambiati`} dall'ultimo controllo`
    : 'Controllo completo periodico dovuto'
  const now = new Date().toISOString()
  if (mechId) {
    await admin.from('research_mechanisms').update({
      last_monitored_at: now, recheck_requested_at: now, recheck_reason: reason,
      recheck_details: { outcome: fc.outcome ?? null, full_check_due: fc.full_check_due === true, docs: fc.docs ?? [] },
    }).eq('id', mechId)
  }
  await finishJob(admin, job, 'done', 'recheck', `${reason}: da riverificare nella sessione interna.`, { verification: { free_check: fc } })
}

// ─── Passo 2: scheda strutturata ──────────────────────────────────────────────

async function submitStructure(client: Anthropic, admin: SupabaseClient, cfg: Config, job: Job) {
  const model = cfg.structuring_model || cfg.model
  const blocked = await budgetCheck(admin, cfg, estimateStep(model, 'structure'), job.id)
  if (blocked) {
    await finishJob(admin, job, 'failed', 'error', blocked, { error: blocked })
    return
  }
  const ev = job.evidence ?? {}
  const fetchedKeys = new Set((ev.fetched ?? []).map((f: Any) => f.url_key))
  const urlByKey = new Map<string, string>()
  for (const f of ev.fetched ?? []) urlByKey.set(f.url_key, f.url)
  for (const x of ev.searched ?? []) if (!urlByKey.has(x.url_key)) urlByKey.set(x.url_key, x.url)

  const monitoring = job.mode === 'monitoring'
  const tax = await loadTaxonomy(admin)
  const archive: ArchiveMechanism[] = job.context?.mechanisms ?? []
  let extra: string | undefined
  if (monitoring) {
    const ids: string[] = job.context?.hypothesis_ids ?? []
    extra = `MECCANISMO MONITORATO: ${job.context?.mechanism_id}\nIPOTESI COLLEGATE (UUID utilizzabili): ${ids.join(', ') || 'nessuna'}`
  } else if (job.mode === 'deepening' && job.context?.target_article_id) {
    extra = `RICERCA APPROFONDITA: ${job.context.target_article_id} (usala come parent_article_id se la scheda la aggiorna o la approfondisce)`
  }

  const user = structureMessage({
    dossier: job.dossier ?? '',
    fetched: (ev.fetched ?? []).map((f: Any) => ({ url: f.url, title: f.title, retrieved_at: f.retrieved_at })),
    searchedOnly: (ev.searched ?? []).filter((x: Any) => !fetchedKeys.has(x.url_key)).map((x: Any) => ({ url: x.url, title: x.title })),
    quotes: (ev.verified_quotes ?? []).map((q: Any) => ({ url: urlByKey.get(q.urlKey) ?? q.urlKey, quote: q.quote })),
    archive,
    extra,
  })

  const schema = monitoring ? marketChangeSchema() : articleSchema(byDim(tax))
  const noFormat = !!job.context?.no_format
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model,
    max_tokens: 32000,
    output_config: noFormat ? { effort: 'medium' } : { effort: 'medium', format: { type: 'json_schema', schema } },
    system: monitoring ? MONITOR_STRUCTURE_SYSTEM : STRUCTURE_SYSTEM,
    messages: [{
      role: 'user',
      content: noFormat ? `${user}\n\nRispondi SOLO con un oggetto JSON valido conforme a questo schema:\n${JSON.stringify(schema)}` : user,
    }],
  }
  await submitBatch(client, admin, job, 's', params, { state: 'structuring', error: null })
}

async function pollStructure(client: Anthropic, admin: SupabaseClient, cfg: Config, job: Job) {
  const result = await batchResult(client, job)
  if (result === 'pending') return
  if (result === 'timeout') throw new BatchFailed('il batch di strutturazione non si è concluso entro 26 ore')
  if (result.type !== 'succeeded') {
    const err = batchError(result)
    // Schema non accettato dagli structured outputs: si riprova chiedendo il JSON nel testo.
    if (/schema|output_config|format/i.test(err) && !job.context?.no_format) {
      const context = { ...(job.context ?? {}), no_format: true }
      await patchJob(admin, job.id, { context, batch_id: null })
      await submitStructure(client, admin, cfg, { ...job, context, batch_id: null })
      return
    }
    throw new BatchFailed(err)
  }
  const msg = result.message
  const model = cfg.structuring_model || cfg.model
  await recordUsage(admin, job, 'structure', job.batch_id, model, msg.usage)
  if (msg.stop_reason === 'refusal') {
    await finishJob(admin, job, 'failed', 'error', 'Il modello ha rifiutato la strutturazione (refusal).', { error: 'refusal' })
    return
  }
  const text = msg.content.filter(b => b.type === 'text').map(b => (b as Anthropic.TextBlock).text).join('')
  const raw = parseJsonLoose(text)
  if (!raw || typeof raw !== 'object') {
    throw new BatchFailed(msg.stop_reason === 'max_tokens' ? 'scheda troncata (max_tokens)' : 'scheda non in formato JSON')
  }
  if (!await patchJob(admin, job.id, { structured: raw, batch_id: null })) return
  job.structured = raw
  job.batch_id = null
  await persistStructured(admin, cfg, job)
}

// ─── Verifica e salvataggio ───────────────────────────────────────────────────

interface CleanSource {
  url: string; url_key: string; ref_code: string; publisher: string; title: string; published_on: string
  version: string; section_ref: string; excerpt: string | null; excerpt_verified: boolean; relevance: string
  role: 'supporting' | 'contrary' | 'context'; verification: 'fetched' | 'search_result' | 'http_ok'
  retrieved_via: 'web_fetch' | 'web_search' | 'http_check'; accessed_at: string | null; source_id: string | null; http_status: number | null
}

// Controllo diretto dell'esistenza di un URL visto solo nei risultati di ricerca.
async function httpExists(url: string): Promise<number | null> {
  for (const method of ['HEAD', 'GET']) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 8000)
      const res = await fetch(url, { method, redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; InstitutionalResearchBot/1.0)' } })
      clearTimeout(timer)
      await res.body?.cancel().catch(() => {})
      if (res.status < 400) return res.status
      if (method === 'GET') return null
    } catch {
      if (method === 'GET') return null
    }
  }
  return null
}

async function verifySources(rawSources: Any[], job: Job, registry: RegistrySource[], blocked: string[] = []) {
  const ev = job.evidence ?? {}
  const fetched = new Map<string, Any>((ev.fetched ?? []).map((f: Any) => [f.url_key, f]))
  const searched = new Map<string, Any>((ev.searched ?? []).map((x: Any) => [x.url_key, x]))
  const quotes: { urlKey: string; quote: string }[] = ev.verified_quotes ?? []
  const removed: { url: string; reason: string }[] = []
  let removedExcerpts = 0
  const out: CleanSource[] = []
  const seen = new Set<string>()

  for (const r of (Array.isArray(rawSources) ? rawSources : []).slice(0, 25)) {
    const url = normalizeUrl(s(r?.url, 1000))
    const key = url ? urlKey(url) : null
    if (!url || !key) { removed.push({ url: s(r?.url, 300), reason: 'URL non valido' }); continue }
    if (isBlocked(url, blocked)) { removed.push({ url, reason: 'sito escluso dalle impostazioni' }); continue }
    if (seen.has(key)) continue
    const f = fetched.get(key)
    const sr = searched.get(key)
    if (!f && !sr) { removed.push({ url, reason: 'non consultato durante la ricerca' }); continue }
    seen.add(key)

    let excerpt: string | null = s(r?.excerpt, 400) || null
    let excerptVerified = false
    if (excerpt) {
      const ne = normText(excerpt)
      excerptVerified = quotes.some(q => q.urlKey === key && (normText(q.quote) === ne || (ne.length >= 20 && normText(q.quote).includes(ne))))
      if (!excerptVerified) { excerpt = null; removedExcerpts++ }
    }
    out.push({
      url: f?.url ?? sr?.url ?? url, url_key: key, ref_code: s(r?.ref, 10),
      publisher: s(r?.publisher, 200), title: s(r?.title, 400) || s(f?.title ?? sr?.title, 400),
      published_on: s(r?.published, 60), version: s(r?.version, 80), section_ref: s(r?.section, 200),
      excerpt, excerpt_verified: excerptVerified, relevance: s(r?.relevance, 800),
      role: f ? oneOf(r?.role, ['supporting', 'contrary', 'context'] as const, 'supporting') : 'context',
      verification: f ? 'fetched' : 'search_result',
      retrieved_via: f ? 'web_fetch' : 'web_search',
      accessed_at: f?.retrieved_at ?? null,
      source_id: registryMatch(url, registry), http_status: null,
    })
  }

  // Le fonti viste solo nei risultati di ricerca restano solo se il sito risponde.
  const toCheck = out.filter(x => x.verification === 'search_result')
  const statuses = await Promise.all(toCheck.map(x => httpExists(x.url)))
  toCheck.forEach((x, i) => {
    if (statuses[i]) { x.verification = 'http_ok'; x.retrieved_via = 'http_check'; x.http_status = statuses[i] }
  })
  const final = out.filter(x => {
    if (x.verification === 'search_result') { removed.push({ url: x.url, reason: 'non raggiungibile' }); return false }
    return true
  })
  return { sources: final, removed, removedExcerpts, verifiedCount: final.filter(x => x.verification === 'fetched').length }
}

// Un'affermazione presentata come «fatto documentato» resta tale solo se la
// sua fonte ha superato la verifica; altrimenti diventa un'inferenza.
function mechanismWithKeptRefs(raw: Any, sources: CleanSource[]) {
  const m = cleanMechanismSection(raw)
  const kept = new Set(sources.map(x => x.ref_code).filter(Boolean))
  m.statements = m.statements.map((st: Any) => {
    if (!st.source_ref || kept.has(st.source_ref)) return st
    return { ...st, source_ref: '', basis: st.basis === 'fatto_documentato' ? 'inferenza_teorica' : st.basis }
  })
  return m
}

// Salvataggio della scheda già ottenuta (anche al riprocessamento: nessun
// nuovo batch di strutturazione).
async function persistStructured(admin: SupabaseClient, cfg: Config, job: Job) {
  if (job.mode === 'monitoring') await persistMarketChange(admin, cfg, job, job.structured)
  else await persistArticle(admin, cfg, job, job.structured)
}

async function persistArticle(admin: SupabaseClient, cfg: Config, job: Job, raw: Any) {
  // Già salvata da un tentativo precedente interrotto dopo il salvataggio.
  const { data: existing } = await admin.from('research_articles').select('id').eq('job_id', job.id).maybeSingle()
  if (existing) {
    await finishJob(admin, job, 'done', 'article', 'Ricerca già salvata.', { article_id: existing.id })
    return
  }
  if (raw.decision === 'discard') {
    const reason = s(raw.discard_reason, 1000) || 'Scartata in fase di strutturazione.'
    await finishJob(admin, job, 'discarded', /duplic/i.test(reason) ? 'duplicate' : 'insufficient', reason)
    return
  }

  const [tax, registry] = await Promise.all([loadTaxonomy(admin), loadRegistry(admin)])
  const dims = byDim(tax)
  const cls = raw.classification ?? {}
  const pickSlugs = (v: unknown, allowed: string[], max: number) => [...new Set(sa(v, max * 2, 60).filter(x => allowed.includes(x)))].slice(0, max)
  const mechanisms = pickSlugs(cls.mechanisms, dims.mechanism, 4)
  const primary = dims.mechanism.includes(cls.primary_mechanism) ? cls.primary_mechanism : mechanisms[0]
  if (primary && !mechanisms.includes(primary)) mechanisms.unshift(primary)
  const participants = pickSlugs(cls.participants, dims.participant, 6)
  const markets = pickSlugs(cls.markets, dims.market, 6)
  const constraints = pickSlugs(cls.constraints, dims.constraint, 4)
  const frequency = dims.frequency.includes(cls.frequency) ? cls.frequency : null

  const { sources, removed, removedExcerpts, verifiedCount } = await verifySources(raw.sources, job, registry, cfg.blocked_domains)
  const scores = cleanScores(raw.scores)
  const scoreNotes = capScores(scores, verifiedCount, cfg.min_verified_sources)
  const overall = overallScore(scores, cfg.score_weights)
  let scientific = oneOf(raw.scientific_status, AI_SCIENTIFIC_STATUSES, 'hypothesis')
  if (verifiedCount < cfg.min_verified_sources) scientific = 'insufficient_data'

  // Relazione con l'archivio: solo id che il motore ha davvero proposto.
  const archive: ArchiveMechanism[] = job.context?.mechanisms ?? []
  const knownMech = new Set(archive.map(m => m.id))
  const knownArt = new Set(archive.flatMap(m => m.articles.map(a => a.id)))
  if (job.context?.target_mechanism_id) knownMech.add(job.context.target_mechanism_id)
  if (job.context?.target_article_id) knownArt.add(job.context.target_article_id)
  const rel = raw.relation ?? {}
  let relation = oneOf(rel.type, RELATIONS, 'new_mechanism')
  let mechanismId = uuidOrNull(rel.mechanism_id)
  if (mechanismId && !knownMech.has(mechanismId)) mechanismId = null
  let parentId = uuidOrNull(rel.parent_article_id)
  if (parentId && !knownArt.has(parentId)) parentId = null
  if (job.mode === 'deepening') {
    mechanismId ??= job.context?.target_mechanism_id ?? null
    parentId ??= job.context?.target_article_id ?? null
    if (relation === 'new_mechanism' && mechanismId) relation = 'deepening'
  }
  if (relation !== 'new_mechanism' && !mechanismId) relation = 'new_mechanism'
  if (relation === 'new_mechanism') parentId = null

  const title = s(raw.title, 300)
  const canonical = s(raw.canonical_en, 600) || s(job.evidence?.mechanism_hint, 600) || title
  const flags: string[] = []

  // Deduplicazione semantica (embedding + trigrammi) sulla frase canonica.
  const { rows: sims, embedding } = await similarMechanisms(admin, canonical, 6)
  const top = sims.find(r => r.id !== mechanismId)
  let duplicateCandidate: string | null = null
  if (relation === 'new_mechanism' && top && ((top.sim_vec ?? 0) >= 0.92 || (top.sim_text ?? 0) >= 0.6)) {
    flags.push('possible_duplicate')
    duplicateCandidate = top.id
  }

  // Stesso meccanismo e stesse fonti di una ricerca esistente → duplicato.
  let duplicateOf: string | null = null
  if (mechanismId && !['counter_evidence', 'regulatory_update'].includes(relation)) {
    const { data: siblings } = await admin.from('research_articles')
      .select('id, research_article_sources(research_documents(url_key))')
      .eq('mechanism_id', mechanismId).neq('editorial_status', 'discarded').or(`job_id.is.null,job_id.neq.${job.id}`)
    const mine = new Set(sources.map(x => x.url_key))
    for (const sib of siblings ?? []) {
      const theirs = new Set(((sib as Any).research_article_sources ?? []).map((x: Any) => x?.research_documents?.url_key).filter(Boolean))
      if (!mine.size || !theirs.size) continue
      const inter = [...mine].filter(k => theirs.has(k)).length
      const jaccard = inter / (mine.size + theirs.size - inter)
      if (jaccard >= 0.8) { duplicateOf = (sib as Any).id; break }
    }
  }
  if (duplicateOf) {
    await finishJob(admin, job, 'discarded', 'duplicate', 'Stesso meccanismo e stesse fonti di una ricerca già presente.', {
      verification: { duplicate_of: duplicateOf, sources: sources.map(x => x.url) },
    })
    return
  }

  const hypotheses = (Array.isArray(raw.hypotheses) ? raw.hypotheses : []).slice(0, 6).map(cleanHypothesis).filter((h: { title: string }) => h.title)

  // Collegamenti: ricerca aggiornata, controevidenza, ricerche correlate.
  const links: { to_article_id: string; kind: string; score: number | null }[] = []
  if (parentId) links.push({ to_article_id: parentId, kind: relation === 'counter_evidence' ? 'contradicts' : 'updates', score: null })
  const relatedMech = sims.filter(r => r.id !== mechanismId && ((r.sim_vec ?? 0) >= 0.84 || (r.sim_text ?? 0) >= 0.35)).slice(0, 4)
  if (relatedMech.length) {
    const { data: rel2 } = await admin.from('research_articles').select('id, mechanism_id, published_at')
      .in('mechanism_id', relatedMech.map(r => r.id)).eq('editorial_status', 'published').order('published_at', { ascending: false })
    for (const r of relatedMech) {
      const a = (rel2 ?? []).find((x: Any) => x.mechanism_id === r.id)
      if (a && a.id !== parentId) links.push({ to_article_id: a.id, kind: 'related', score: Math.round(simScore(r) * 100) / 100 })
    }
  }

  // Regole editoriali.
  const hardProblems: string[] = []
  if (!title) hardProblems.push('titolo mancante')
  if (verifiedCount < cfg.min_verified_sources) hardProblems.push(`fonti verificate ${verifiedCount}/${cfg.min_verified_sources}`)
  if (!hypotheses.length) hardProblems.push('nessuna ipotesi')
  const autoBlocks: string[] = [...hardProblems]
  if (overall < cfg.min_overall_score) autoBlocks.push(`punteggio ${overall} < ${cfg.min_overall_score}`)
  if (flags.includes('possible_duplicate')) autoBlocks.push('possibile duplicato')
  if (removed.length) autoBlocks.push(`${removed.length} fonti rimosse in verifica`)
  if (removedExcerpts) autoBlocks.push(`${removedExcerpts} estratti non verificabili rimossi`)
  if (scientific === 'insufficient_data') autoBlocks.push('dati insufficienti')
  const editorial = hardProblems.length ? 'draft' : (cfg.editorial_mode === 'auto' && !autoBlocks.length ? 'published' : 'review')

  const quality = {
    verified_sources: verifiedCount,
    removed_sources_count: removed.length,
    removed_excerpts: removedExcerpts,
    score_notes: scoreNotes,
    flags,
    duplicate_candidate: duplicateCandidate,
    blocked_auto_publish: autoBlocks,
    evidence: { fetched: job.evidence?.fetched?.length ?? 0, searched: job.evidence?.searched?.length ?? 0, citations: job.evidence?.citations ?? 0 },
    relation_rationale: s(rel.rationale, 1000),
    editorial_mode: cfg.editorial_mode,
  }

  const tags = [
    ...mechanisms.map(slug => ({ dimension: 'mechanism', slug, is_primary: slug === primary })),
    ...participants.map(slug => ({ dimension: 'participant', slug, is_primary: false })),
    ...markets.map(slug => ({ dimension: 'market', slug, is_primary: false })),
    ...constraints.map(slug => ({ dimension: 'constraint', slug, is_primary: false })),
    ...(frequency ? [{ dimension: 'frequency', slug: frequency, is_primary: false }] : []),
  ]

  const payload = {
    job_id: job.id,
    model: cfg.structuring_model || cfg.model,
    mechanism: {
      id: relation === 'new_mechanism' ? null : mechanismId,
      title, canonical_en: canonical, summary: s(raw.summary, 600),
      scientific_status: scientific, embedding: embedding && relation === 'new_mechanism' ? JSON.stringify(embedding) : null,
    },
    article: {
      relation_type: relation, parent_article_id: parentId, title, subtitle: s(raw.subtitle, 300),
      summary: s(raw.summary, 600), executive_summary: s(raw.executive_summary, 6000),
      mechanism: mechanismWithKeptRefs(raw.mechanism, sources),
      evidence_summary: {
        common_behaviors: sa(raw.evidence_summary?.common_behaviors, 12, 600),
        conflicting_behaviors: sa(raw.evidence_summary?.conflicting_behaviors, 12, 600),
        notes: s(raw.evidence_summary?.notes, 2000),
      },
      data_requirements: cleanDataRequirements(raw.data_requirements),
      limitations: cleanLimitations(raw.limitations),
      scores, overall_score: overall, keywords: sa(raw.keywords, 12, 60),
      frequency_slug: frequency, scientific_status: scientific, editorial_status: editorial,
      quality, duplicate_of: null,
    },
    tags, sources, hypotheses, links,
  }

  const { data: articleId, error } = await admin.rpc('research_save_article', { p: payload })
  if (error) throw new Error(`research_save_article: ${error.message}`)
  await finishJob(admin, job, 'done', 'article',
    editorial === 'published' ? 'Pubblicata automaticamente.' : editorial === 'review' ? `In revisione${autoBlocks.length ? `: ${autoBlocks.join('; ')}` : ''}.` : `Bozza: ${hardProblems.join('; ')}.`,
    { article_id: articleId, verification: { ...quality, removed_sources: removed } })
}

// ─── Import delle ricerche interne (nessuna chiamata AI) ──────────────────────
// File preparato con supabase/research-seed/tools/build_bundle.py: le fonti
// sono state lette e gli estratti verificati parola per parola prima di
// arrivare qui. Ogni ricerca passa dallo stesso salvataggio delle ricerche
// del motore (verifica fonti, deduplica, punteggi, regole editoriali) ed
// entra sempre in revisione. Importare due volte lo stesso file non crea
// doppioni: ogni ricerca ha una chiave e si salta se è già stata importata.
// Il file può contenere anche le verifiche delle regole segnalate «da
// riverificare» (kind: 'recheck'): regola confermata, oppure Market Change in
// revisione, con lo stesso salvataggio del controllo fatto dall'AI.

export const IMPORT_MODEL = 'ricerca interna'
const IMPORT_KEY = /^[a-z0-9][a-z0-9-]{1,79}$/

export interface ImportResult { key: string; title: string; outcome: 'imported' | 'skipped' | 'discarded' | 'error'; note: string; article_id?: string | null }

export async function importResearch(admin: SupabaseClient, cfg: Config, userId: string | null, bundle: Any): Promise<{ run_id: string | null; results: ImportResult[] }> {
  if (bundle?.format !== 'ist-research-import' || bundle?.version !== 1 || !Array.isArray(bundle?.items)) {
    throw new Error('File non valido: serve il bundle.json generato da build_bundle.py')
  }
  const items: Any[] = bundle.items.slice(0, 50)
  const results: ImportResult[] = []
  const keys = items.map(it => String(it?.key ?? '')).filter(k => IMPORT_KEY.test(k))
  const { data: done } = keys.length
    ? await admin.from('research_jobs').select('focus, state').in('focus->>import_key', keys).in('state', ['done', 'structuring'])
    : { data: [] }
  const already = new Set((done ?? []).map((j: Any) => j.focus?.import_key))

  const { date } = localNow(cfg.timezone || 'Europe/Malta')
  const { data: run, error: runErr } = await admin.from('research_runs')
    .insert({ run_date: date, trigger: 'import', triggered_by: userId, status: 'running', note: `Import di ${items.length} ricerche interne` })
    .select('id').single()
  if (runErr) throw new Error(`research_runs: ${runErr.message}`)
  // Sempre in revisione, con il modello indicato come «ricerca interna».
  const importCfg: Config = { ...cfg, editorial_mode: 'manual', model: IMPORT_MODEL, structuring_model: IMPORT_MODEL }

  for (const it of items) {
    const key = String(it?.key ?? '')
    if (it?.kind === 'recheck') {
      if (!IMPORT_KEY.test(key)) { results.push({ key, title: '', outcome: 'error', note: 'chiave non valida' }); continue }
      if (already.has(key)) { results.push({ key, title: s(it?.recheck?.title, 300), outcome: 'skipped', note: 'già importata' }); continue }
      try {
        results.push(await importRecheck(admin, importCfg, run.id, key, it))
      } catch (e) {
        results.push({ key, title: '', outcome: 'error', note: e instanceof Error ? e.message : String(e) })
      }
      continue
    }
    const article = it?.article
    const title = s(article?.title, 300)
    if (!IMPORT_KEY.test(key) || !article || typeof article !== 'object') {
      results.push({ key, title, outcome: 'error', note: 'chiave o contenuto non validi' })
      continue
    }
    if (already.has(key)) {
      results.push({ key, title, outcome: 'skipped', note: 'già importata' })
      continue
    }
    const { fetched, quotes } = importedEvidence(it, cfg)

    const { data: job, error: jobErr } = await admin.from('research_jobs').insert({
      run_id: run.id, mode: 'discovery', state: 'structuring', model: IMPORT_MODEL,
      focus: { title: title || key, import_key: key },
      context: { mechanisms: [], import: true },
      evidence: { fetched, searched: [], citations: 0, verified_quotes: quotes, decision: 'proceed', mechanism_hint: s(article.canonical_en, 600) },
      structured: article,
    }).select('*').single()
    if (jobErr || !job) {
      results.push({ key, title, outcome: 'error', note: jobErr?.message ?? 'lavoro non creato' })
      continue
    }
    try {
      await persistArticle(admin, importCfg, job as Job, article)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await finishJob(admin, job as Job, 'failed', 'error', msg, { error: msg })
    }
    const { data: after } = await admin.from('research_jobs').select('state, outcome, outcome_note, article_id').eq('id', job.id).single()
    results.push({
      key, title,
      outcome: after?.outcome === 'article' ? 'imported' : after?.state === 'discarded' ? 'discarded' : 'error',
      note: after?.outcome_note ?? '', article_id: after?.article_id ?? null,
    })
  }

  const counts = results.reduce((m: Record<string, number>, r) => ({ ...m, [r.outcome]: (m[r.outcome] ?? 0) + 1 }), {})
  await admin.from('research_runs').update({
    status: 'done', finished_at: new Date().toISOString(),
    note: `Import: ${counts.imported ?? 0} in revisione, ${counts.skipped ?? 0} già presenti, ${counts.discarded ?? 0} scartate, ${counts.error ?? 0} errori`,
  }).eq('id', run.id)
  return { run_id: run.id, results }
}

// Fonti lette e citazioni verificate da build_bundle.py (i siti esclusi non
// entrano nemmeno qui: la verifica delle fonti li toglierebbe comunque).
function importedEvidence(it: Any, cfg: Config) {
  const fetched = (Array.isArray(it?.evidence?.fetched) ? it.evidence.fetched : []).slice(0, 25)
    .map((f: Any) => {
      const url = normalizeUrl(s(f?.url, 1000))
      const k = url ? urlKey(url) : null
      return url && k && !isBlocked(url, cfg.blocked_domains)
        ? { url, url_key: k, title: s(f?.title, 400), retrieved_at: s(f?.retrieved_at, 40) || null, is_pdf: f?.is_pdf === true, has_text: true }
        : null
    }).filter(Boolean)
  const quotes = (Array.isArray(it?.evidence?.verified_quotes) ? it.evidence.verified_quotes : []).slice(0, 60)
    .map((q: Any) => {
      const url = normalizeUrl(s(q?.url, 1000))
      const k = url ? urlKey(url) : null
      const quote = s(q?.quote, 400)
      return k && quote ? { urlKey: k, quote, origin: 'dossier' } : null
    }).filter(Boolean)
  return { fetched, quotes }
}

// Verifica interna di una regola segnalata: stesso percorso del controllo
// completo con l'AI (regola confermata → nuove impronte dei documenti;
// modifica → Market Change in revisione).
async function importRecheck(admin: SupabaseClient, cfg: Config, runId: string, key: string, it: Any): Promise<ImportResult> {
  const r = it?.recheck ?? {}
  const mechId = uuidOrNull(r.mechanism_id)
  const { data: mech } = mechId
    ? await admin.from('research_mechanisms').select('id, title').eq('id', mechId).maybeSingle()
    : { data: null }
  if (!mech) return { key, title: s(r.title, 300), outcome: 'error', note: 'meccanismo non trovato' }
  const title = `Verifica: ${mech.title}`.slice(0, 300)
  const outcome = oneOf(r.outcome, ['unchanged', 'change'] as const, 'unchanged')
  if (r.outcome !== outcome) return { key, title, outcome: 'error', note: 'esito non valido (unchanged o change)' }
  const { fetched, quotes } = importedEvidence(it, cfg)
  if (!fetched.length) return { key, title, outcome: 'error', note: 'nessun documento riletto' }

  const { data: arts } = await admin.from('research_articles')
    .select('research_article_sources(research_documents(url_key))')
    .eq('mechanism_id', mech.id).eq('editorial_status', 'published')
  const watched = [...new Set((arts ?? []).flatMap((a: Any) => (a.research_article_sources ?? []).map((x: Any) => x?.research_documents?.url_key)).filter(Boolean))]
  const { data: hyps } = await admin.from('research_hypotheses').select('id').eq('mechanism_id', mech.id).limit(50)
  const structured = outcome === 'change' ? { ...(r.change ?? {}), decision: 'change' } : { decision: 'no_change' }

  const { data: job, error } = await admin.from('research_jobs').insert({
    run_id: runId, mode: 'monitoring', state: 'structuring', model: IMPORT_MODEL,
    focus: { title, target_mechanism_id: mech.id, import_key: key },
    context: { mechanism_id: mech.id, hypothesis_ids: (hyps ?? []).map((h: Any) => h.id), watched_keys: watched, import: true },
    evidence: { fetched, searched: [], citations: 0, verified_quotes: quotes, decision: 'proceed' },
    structured,
  }).select('*').single()
  if (error || !job) return { key, title, outcome: 'error', note: error?.message ?? 'lavoro non creato' }
  try {
    if (outcome === 'unchanged') await monitoringNoChange(admin, job as Job, null, `Verifica interna: regola confermata. ${s(r.note, 600)}`.trim())
    else await persistMarketChange(admin, cfg, job as Job, structured)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await finishJob(admin, job as Job, 'failed', 'error', msg, { error: msg })
  }
  const { data: after } = await admin.from('research_jobs').select('state, outcome, outcome_note').eq('id', job.id).single()
  return {
    key, title,
    outcome: after?.outcome === 'no_change' || after?.outcome === 'market_change' ? 'imported' : 'error',
    note: after?.outcome === 'no_change' ? 'Regola confermata: tolta dalle «da riverificare».'
      : after?.outcome === 'market_change' ? 'Modifica della regola: Market Change in revisione.' : (after?.outcome_note ?? ''),
  }
}

async function persistMarketChange(admin: SupabaseClient, cfg: Config, job: Job, raw: Any) {
  const { data: existing } = await admin.from('research_market_changes').select('id').eq('job_id', job.id).maybeSingle()
  if (existing) {
    await finishJob(admin, job, 'done', 'market_change', 'Modifica già salvata.', { market_change_id: existing.id })
    return
  }
  if (raw.decision !== 'change') {
    await monitoringNoChange(admin, job, null, raw.decision === 'unreachable' ? 'Fonti non raggiungibili.' : 'Nessuna modifica confermata in strutturazione.')
    return
  }
  const registry = await loadRegistry(admin)
  const { sources, removed, removedExcerpts, verifiedCount } = await verifySources(raw.sources, job, registry, cfg.blocked_domains)
  const allowedHyp = new Set<string>(job.context?.hypothesis_ids ?? [])
  const affected = sa(raw.affected_hypothesis_ids, 30, 40).map(uuidOrNull).filter((x): x is string => !!x && allowedHyp.has(x))
  const problems: string[] = []
  if (verifiedCount < 1) problems.push('nessuna fonte verificata')
  if (removed.length) problems.push(`${removed.length} fonti rimosse in verifica`)
  if (removedExcerpts) problems.push(`${removedExcerpts} estratti rimossi`)
  const editorial = verifiedCount < 1 ? 'draft' : (cfg.editorial_mode === 'auto' && !problems.length ? 'published' : 'review')
  const mechId = job.context?.mechanism_id ?? job.focus?.target_mechanism_id ?? null

  const payload = {
    job_id: job.id, mechanism_id: mechId,
    title: s(raw.title, 300) || 'Modifica rilevata', summary: s(raw.summary, 2000),
    previous_rule: s(raw.previous_rule, 3000), new_rule: s(raw.new_rule, 3000),
    announced_on: s(raw.announced_on, 60), effective_on: s(raw.effective_on, 60),
    affected_mechanism_ids: mechId ? [mechId] : [], affected_hypothesis_ids: affected,
    retest_required: raw.retest_required === true,
    proposed_mechanism_status: oneOf(raw.proposed_mechanism_status, ['modified', 'inactive', 'unchanged'] as const, 'unchanged'),
    severity: oneOf(raw.severity, ['low', 'medium', 'high'] as const, 'medium'),
    sources: sources.map(x => ({ url: x.url, title: x.title, publisher: x.publisher, published: x.published_on, excerpt: x.excerpt, excerpt_verified: x.excerpt_verified, relevance: x.relevance, verification: x.verification })),
    editorial_status: editorial,
    quality: { verified_sources: verifiedCount, removed_sources_count: removed.length, removed_excerpts: removedExcerpts, blocked_auto_publish: problems },
  }
  const { data: id, error } = await admin.rpc('research_save_market_change', { p: payload })
  if (error) throw new Error(`research_save_market_change: ${error.message}`)
  await fullCheckDone(admin, job)
  await finishJob(admin, job, 'done', 'market_change', editorial === 'published' ? 'Pubblicata automaticamente.' : 'In revisione.', {
    market_change_id: id, verification: { verified_sources: verifiedCount, removed_sources: removed, removed_excerpts: removedExcerpts },
  })
}

// ─── Avanzamento dei lavori ───────────────────────────────────────────────────

async function lease(admin: SupabaseClient, id: string): Promise<Job | null> {
  const now = new Date().toISOString()
  const { data } = await admin.from('research_jobs')
    .update({ lease_until: new Date(Date.now() + LEASE_MS).toISOString() })
    .eq('id', id).in('state', ACTIVE)
    .or(`lease_until.is.null,lease_until.lt.${now}`)
    .select('*')
  return (data?.[0] as Job) ?? null
}

export async function advanceJob(client: Anthropic, admin: SupabaseClient, cfg: Config, id: string): Promise<void> {
  const job = await lease(admin, id)
  if (!job) return
  try {
    // Invio interrotto a metà: prima si cerca il batch già creato.
    if (job.submit_started_at && !job.batch_id && await recoverBatch(client, admin, job)) return
    if (job.state === 'queued' || (job.state === 'researching' && !job.batch_id)) await submitResearch(client, admin, cfg, job)
    else if (job.state === 'researching') await pollResearch(client, admin, cfg, job)
    else if (job.state === 'structuring' && !job.batch_id && job.structured) await persistStructured(admin, cfg, job)
    else if (job.state === 'structuring' && !job.batch_id) await submitStructure(client, admin, cfg, job)
    else if (job.state === 'structuring') await pollStructure(client, admin, cfg, job)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    console.error('research job', job.id, message)
    try {
      if (e instanceof TransientError) {
        await patchJob(admin, job.id, { error: message })
        return
      }
      const attempts = job.attempts + 1
      if (attempts >= MAX_ATTEMPTS) {
        await finishJob(admin, job, 'failed', 'error', message, { error: message, attempts })
      } else {
        // BatchFailed: serve un batch nuovo. Altri errori (database, verifica,
        // salvataggio): il batch concluso resta valido e si riprocessa lo
        // stesso risultato, senza pagarne un altro.
        await patchJob(admin, job.id, { error: message, attempts, ...(e instanceof BatchFailed ? { batch_id: null } : {}) })
      }
    } catch (e2) {
      console.error('research job (registrazione errore)', job.id, e2 instanceof Error ? e2.message : String(e2))
    }
  } finally {
    await admin.from('research_jobs').update({ lease_until: null }).eq('id', job.id).in('state', ACTIVE)
  }
}

export async function tick(admin: SupabaseClient, _opts: { force?: boolean } = {}) {
  const cfg = await loadConfig(admin)
  const { date, time } = localNow(cfg.timezone || 'Europe/Malta')
  const report: Record<string, unknown> = { date, time }

  // 1) Esecuzione pianificata del giorno (una sola, garantita dall'indice unico).
  try {
    if (cfg.enabled && time >= cfg.run_time.slice(0, 5) && cfg.run_days.includes(isoWeekday(date))) {
      const { data: existing } = await admin.from('research_runs').select('id').eq('run_date', date).eq('trigger', 'schedule').maybeSingle()
      if (!existing) report.run = await createRunAndJobs(admin, cfg, 'schedule', date)
    }
  } catch (e) {
    report.run_error = e instanceof Error ? e.message : String(e)
    console.error('research schedule:', report.run_error)
  }

  // 2) Avanzamento dei lavori attivi (anche se la ricerca automatica è spenta:
  //    i lavori lanciati a mano devono arrivare in fondo).
  try {
    const { data: active } = await admin.from('research_jobs').select('id')
      .in('state', ACTIVE).order('created_at').limit(JOBS_PER_TICK)
    const ids = (active ?? []).map((j: Any) => j.id)
    if (ids.length) {
      const client = lazyAnthropic()
      for (const id of ids) await advanceJob(client, admin, cfg, id)
      report.advanced = ids.length
    }
  } catch (e) {
    report.advance_error = e instanceof Error ? e.message : String(e)
    console.error('research advance:', report.advance_error)
  }

  // 3) Chiusura delle esecuzioni senza lavori attivi.
  const { data: running } = await admin.from('research_runs').select('id').eq('status', 'running')
  for (const r of running ?? []) {
    const { count } = await admin.from('research_jobs').select('id', { count: 'exact', head: true })
      .eq('run_id', r.id).in('state', ACTIVE)
    if (!count) await admin.from('research_runs').update({ status: 'done', finished_at: new Date().toISOString() }).eq('id', r.id)
  }

  // 4) Notifiche.
  try {
    report.notified = await processNotifyQueue(admin)
    report.digest = await maybeSendDigest(admin, date, time, cfg.digest_time)
  } catch (e) {
    console.error('research notify:', String(e))
  }
  return report
}

// ─── Azioni dell'amministratore ───────────────────────────────────────────────

export async function cancelJob(admin: SupabaseClient, jobId: string) {
  const { data: job } = await admin.from('research_jobs').select('*').eq('id', jobId).maybeSingle()
  if (!job) throw new Error('lavoro non trovato')
  if (!ACTIVE.includes(job.state)) return
  // Prima si chiude il lavoro (gli aggiornamenti di un tick in corso non lo
  // riattivano più), poi si annulla il batch eventualmente in volo.
  await finishJob(admin, job as Job, 'cancelled', 'cancelled', 'Annullato dall\'amministratore.')
  if (job.batch_id) {
    try { await anthropic().messages.batches.cancel(job.batch_id) } catch { /* già concluso */ }
  }
}

export async function retryJob(admin: SupabaseClient, jobId: string) {
  const { data: job } = await admin.from('research_jobs').select('*').eq('id', jobId).maybeSingle()
  if (!job) throw new Error('lavoro non trovato')
  if (!['failed', 'cancelled'].includes(job.state)) throw new Error('si possono riprovare solo lavori falliti o annullati')
  if (job.article_id || job.market_change_id) throw new Error('questo lavoro ha già salvato il suo risultato')
  const fromStructure = !!job.dossier && !!job.evidence?.decision && job.outcome !== 'insufficient'
  await patchJob(admin, jobId, {
    state: fromStructure ? 'structuring' : 'queued', attempts: 0, batch_id: null, error: null, submit_started_at: null,
    outcome: null, outcome_note: null, finished_at: null, lease_until: null, structured: null,
    ...(fromStructure ? {} : { turns: 0, has_conversation: false, container_id: null, context: null, dossier: null, evidence: null }),
  }, false)
}

// Prova reale e minima degli strumenti web: una ricerca e una lettura di
// pagina (circa 2-4 centesimi), registrata nei costi.
export async function checkWebAccess(admin: SupabaseClient, cfg: Config) {
  const client = anthropic()
  const res = await client.messages.create({
    model: cfg.model,
    max_tokens: 4000,
    output_config: { effort: 'low' },
    tools: [
      { type: 'web_search_20260318', name: 'web_search', max_uses: 1 },
      { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 1, max_content_tokens: 3000 },
    ],
    messages: [{ role: 'user', content: 'Esegui UNA ricerca web per "CME Group equity index futures quarterly expiration", poi apri con web_fetch il primo risultato del sito cmegroup.com e rispondi solo con il titolo della pagina aperta.' }],
  })
  const usage = costOf(cfg.model, res.usage, false)
  await admin.from('research_usage').insert({ step: 'check', batch_id: null, model: cfg.model, ...usage })
  const pack = collectEvidence(res.content as Any[])
  const searches = res.usage?.server_tool_use?.web_search_requests ?? 0
  return {
    ok: searches > 0 && pack.searched.length > 0,
    fetch_ok: pack.fetched.length > 0,
    fetch_text: pack.fetched.some(f => !!f.text || f.isPdf),
    searches,
    fetches: res.usage?.server_tool_use?.web_fetch_requests ?? 0,
    results: pack.searched.slice(0, 3).map(x => ({ url: x.url, title: x.title })),
    fetched: pack.fetched.map(f => f.url),
    stop_reason: res.stop_reason,
    cost_usd: usage.cost_usd,
    model: cfg.model,
  }
}

export async function listModels() {
  const client = anthropic()
  const out: { id: string; name: string; web_search: boolean | null; created_at: string }[] = []
  for await (const m of client.models.list({ limit: 100 })) {
    const ws = (m as Any).capabilities?.server_tools?.web_search?.supported
    out.push({ id: m.id, name: m.display_name, web_search: typeof ws === 'boolean' ? ws : null, created_at: m.created_at })
  }
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at))
}
