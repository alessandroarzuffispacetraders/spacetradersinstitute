// Schemi JSON per i passi di strutturazione (structured outputs) e funzioni
// che ripuliscono e validano ciò che il modello restituisce. Ogni campo che
// arriva al database passa da qui: tipi, enum, lunghezze massime.
//
// Gli schemi usano solo parole chiave supportate dagli structured outputs:
// oggetti con tutti i campi obbligatori e additionalProperties false, niente
// vincoli numerici o di lunghezza (li applichiamo noi dopo).

export const RELATIONS = ['new_mechanism', 'deepening', 'new_hypothesis', 'new_evidence', 'counter_evidence', 'regulatory_update'] as const
export const SCORE_KEYS = [
  'obligation', 'recurrence', 'economic_relevance', 'timing_predictability',
  'direction_predictability', 'evidence_quality', 'data_availability', 'automatability',
] as const
export type ScoreKey = typeof SCORE_KEYS[number]
export const AI_SCIENTIFIC_STATUSES = ['documented', 'hypothesis', 'insufficient_data'] as const
// Cosa serve per far girare l'ipotesi in live su MT5 (non per verificarla):
// mt5 = solo prezzi/tick del broker e calendari; free_data / paid_data = serve
// un dato esterno gratuito / a pagamento; not_tradable = lo strumento non si
// trada in una prop (solo studio).
export const LIVE_LEVELS = ['mt5', 'free_data', 'paid_data', 'not_tradable'] as const
export const LIVE_INPUT_KINDS = ['calendar', 'mt5', 'free', 'paid'] as const
// Gruppo SpaceQuant (stato del 16/12/2026): cosa si testa oggi e cosa arriva nell'EA.
export const SQ_GROUPS = ['g1', 'g2', 'g3', 'out'] as const

export interface TaxonomyEntry { id: string; dimension: string; slug: string; label: string }
export interface TaxonomyByDim { mechanism: string[]; participant: string[]; market: string[]; constraint: string[]; frequency: string[] }

type Schema = Record<string, unknown>
const str = (description?: string): Schema => ({ type: 'string', ...(description ? { description } : {}) })
const int = (description?: string): Schema => ({ type: 'integer', ...(description ? { description } : {}) })
const bool = (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) })
const arr = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) })
const en = (values: readonly string[], description?: string): Schema => ({ type: 'string', enum: [...values], ...(description ? { description } : {}) })
const obj = (properties: Record<string, Schema>, description?: string): Schema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  ...(description ? { description } : {}),
})

const nonEmpty = (v: string[], fallback: string) => (v.length ? v : [fallback])

export function articleSchema(tax: TaxonomyByDim): Schema {
  const mech = nonEmpty(tax.mechanism, 'market_structure')
  const part = nonEmpty(tax.participant, 'other_institutional')
  const mkt = nonEmpty(tax.market, 'intermarket')
  const cons = nonEmpty(tax.constraint, 'economic')
  const freq = nonEmpty(tax.frequency, 'event_driven')
  const score = obj({ score: int('Da 0 a 10'), rationale: str('Motivazione del punteggio, legata alle evidenze') })

  const hypothesis = obj({
    code: str('H1, H2, …'),
    title: str(),
    description: str(),
    rationale: str('Razionale economico'),
    activation_conditions: str(),
    independent_variables: arr(str()),
    dependent_variable: str(),
    market: str('Mercato o strumento da analizzare'),
    time_window: str('Finestra temporale in cui l’effetto dovrebbe manifestarsi'),
    expected_effect: str('Effetto teoricamente atteso'),
    null_hypothesis: str(),
    control_group: str(),
    confounders: arr(str()),
    invalidation: arr(str('Condizione che invaliderebbe l’ipotesi')),
    test_plan: obj({
      instruments: arr(str()),
      timeframe: str(),
      datasets: arr(str()),
      conditions: arr(str()),
      horizon: str('Orizzonte storico da analizzare'),
      metrics: arr(str()),
      sample_size: str('Numero atteso di eventi/osservazioni e come stimarlo'),
      baseline_comparison: str('Confronto con il comportamento ordinario del mercato'),
      robustness: arr(str()),
      bias_controls: arr(str('Controlli contro look-ahead bias e data snooping')),
      costs_impact: str('Impatto potenziale di spread, commissioni, slippage, swap'),
    }),
    spacequant_spec: obj({
      markets: arr(str()),
      variables: arr(obj({ name: str(), role: en(['independent', 'dependent', 'control', 'filter']), definition: str() })),
      timeframe: str(),
      conditions: arr(str()),
      events: arr(obj({ name: str(), rule: str('Regola deterministica per datare ogni occorrenza') })),
      horizon: str(),
      control_groups: arr(str()),
      datasets: arr(str()),
      expected_behavior: str(),
      metrics: arr(str()),
      live: obj({
        level: en(LIVE_LEVELS, 'Cosa serve per farla girare in live: mt5 = solo dati del broker MT5 e calendari; free_data = serve un dato esterno gratuito; paid_data = serve un dato a pagamento; not_tradable = lo strumento non si trada in una prop'),
        inputs: arr(obj({
          name: str('Dato o calendario che serve in live (non i dati che servono solo a verificare la ricerca)'),
          kind: en(LIVE_INPUT_KINDS, 'calendar = date e orari; mt5 = prezzi, tick, spread o swap dal broker; free = dato esterno gratuito; paid = dato esterno a pagamento'),
          source: str('Da dove arriva'),
          timing: str('Quando è disponibile (tempo reale, giornaliero dopo…, annuale)'),
          optional: bool('true se serve solo per una variante o un filtro facoltativo'),
        })),
        note: str('Avvertenza breve, es. strumento non presente in tutte le prop'),
        group: en(SQ_GROUPS, 'Gruppo SpaceQuant: g1 = backtest oggi e in MT5 dopo la prova di parità (un simbolo, fino a H1, solo calendari di eventi FOMC/BCE/BoE/CSV e regole di sole date e orari); g2 = backtest oggi, MT5 più avanti (calendari di borsa, calendario economico MT5, due mercati); g3 = solo studio (dati di livello C come la curva del Tesoro, o valori importati); out = non testabile (non tradabile in prop, dati assenti come VIX, petrolio, azioni, obbligazioni, tick, o a pagamento)'),
        group_note: str('Cosa si riduce o cosa serve per stare nel gruppo (breve)'),
        csv_bridge: bool('true se è g2 ma passa a g1 importando le date come lista di eventi CSV'),
      }, 'Requisiti per l’esecuzione live su MT5'),
    }, 'Schema per l’import futuro in SpaceQuant Market Research'),
  })

  return obj({
    decision: en(['publish_candidate', 'discard'], 'discard se le evidenze verificate non bastano o se è un duplicato senza nulla di nuovo'),
    discard_reason: str('Motivo dello scarto, altrimenti stringa vuota'),
    relation: obj({
      type: en(RELATIONS),
      mechanism_id: str('UUID di un meccanismo dell’ARCHIVIO PERTINENTE se la ricerca lo riguarda, altrimenti stringa vuota'),
      parent_article_id: str('UUID della ricerca dell’archivio che questa aggiorna o approfondisce, altrimenti stringa vuota'),
      rationale: str('Perché è nuova rispetto all’archivio'),
    }),
    title: str('Titolo in italiano, specifico (termini tecnici inglesi ammessi)'),
    subtitle: str(),
    summary: str('Descrizione sintetica, massimo 2 frasi'),
    executive_summary: str('Executive summary, 1-3 paragrafi'),
    canonical_en: str('UNA frase in inglese che descrive il meccanismo in forma canonica (chi, cosa è obbligato a fare, quando). Serve alla deduplicazione.'),
    keywords: arr(str()),
    classification: obj({
      primary_mechanism: en(mech),
      mechanisms: arr(en(mech)),
      participants: arr(en(part)),
      markets: arr(en(mkt)),
      constraints: arr(en(cons)),
      frequency: en(freq),
    }),
    mechanism: obj({
      operator: str('Chi è l’operatore coinvolto'),
      obligation_or_incentive: str('Quale obbligo o incentivo ne determina il comportamento'),
      why_it_exists: str(),
      activation_conditions: str(),
      timing: str('Quando avviene'),
      exposure_to_adjust: str('Quale esposizione deve essere modificata'),
      market_pressure: str('Quale pressione potrebbe generare sul mercato'),
      capital_involved: str('Capitale coinvolto se documentabile, altrimenti «non documentato»'),
      opposing_flows: str('Operatori che potrebbero generare pressioni opposte'),
      statements: arr(obj({
        text: str(),
        nature: en(['obbligatorio', 'incentivato', 'osservato']),
        basis: en(['fatto_documentato', 'inferenza_teorica', 'ipotesi_sperimentale']),
        source_ref: str('Riferimento S1, S2… per i fatti documentati, altrimenti stringa vuota'),
      })),
    }),
    evidence_summary: obj({
      common_behaviors: arr(str('Comportamenti comuni fra operatori/fonti')),
      conflicting_behaviors: arr(str('Comportamenti o documenti contrastanti')),
      notes: str(),
    }),
    sources: arr(obj({
      ref: str('S1, S2, …'),
      url: str('URL ESATTO preso dall’elenco FONTI CONSULTATE'),
      publisher: str('Ente o autore'),
      title: str(),
      published: str('Data di pubblicazione come indicata nel documento, altrimenti stringa vuota'),
      version: str('Versione/edizione se indicata, altrimenti stringa vuota'),
      section: str('Sezione o pagina se nota con certezza, altrimenti stringa vuota'),
      excerpt: str('Estratto copiato IDENTICO dall’elenco ESTRATTI VERIFICATI per questo URL, altrimenti stringa vuota'),
      relevance: str('Perché questa fonte è rilevante'),
      role: en(['supporting', 'contrary', 'context']),
    })),
    hypotheses: arr(hypothesis),
    data_requirements: obj({
      items: arr(obj({
        data: str(),
        sources: str('Fonti potenziali dei dati'),
        cost: en(['free', 'paid', 'mixed', 'unknown']),
        granularity: str(),
        history_depth: str(),
        spacequant_usable: en(['yes', 'partial', 'no', 'unknown']),
        mt5_live: en(['yes', 'partial', 'no', 'unknown']),
        limitations: str(),
      })),
    }),
    limitations: obj({
      contrary_evidence: arr(str()),
      data_limits: arr(str()),
      assumptions: arr(str()),
      competing_mechanisms: arr(str()),
      decay_risk: str('Possibile deterioramento dell’anomalia'),
      backtest_useless_if: arr(str('Condizioni che renderebbero inutile il backtest')),
    }),
    scores: obj(Object.fromEntries(SCORE_KEYS.map(k => [k, score]))),
    scientific_status: en(AI_SCIENTIFIC_STATUSES),
  })
}

export function marketChangeSchema(): Schema {
  return obj({
    decision: en(['change', 'no_change', 'unreachable']),
    title: str(),
    summary: str(),
    previous_rule: str('Regola precedente, come documentata'),
    new_rule: str('Nuova regola, come documentata'),
    announced_on: str('Data di annuncio se documentata, altrimenti stringa vuota'),
    effective_on: str('Data di entrata in vigore se documentata, altrimenti stringa vuota'),
    severity: en(['low', 'medium', 'high']),
    retest_required: bool('Servono nuovi backtest delle ipotesi collegate?'),
    proposed_mechanism_status: en(['modified', 'inactive', 'unchanged']),
    affected_hypothesis_ids: arr(str('UUID di ipotesi elencate nel contesto')),
    sources: arr(obj({
      url: str('URL ESATTO preso dall’elenco FONTI CONSULTATE'),
      publisher: str(),
      title: str(),
      published: str(),
      excerpt: str('Estratto IDENTICO dall’elenco ESTRATTI VERIFICATI, altrimenti stringa vuota'),
      relevance: str(),
    })),
  })
}

// ─── Pulizia ──────────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function s(v: unknown, max = 2000): string {
  // deno-lint-ignore no-control-regex -- Postgres rifiuta i caratteri NUL nel testo
  return typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : ''
}
export function sa(v: unknown, maxItems = 12, maxLen = 600): string[] {
  return Array.isArray(v) ? v.map(x => s(x, maxLen)).filter(Boolean).slice(0, maxItems) : []
}
export function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : fallback
}
export function uuidOrNull(v: unknown): string | null {
  return typeof v === 'string' && UUID_RE.test(v.trim()) ? v.trim() : null
}
function clampScore(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : 0
}

// deno-lint-ignore no-explicit-any
type Any = any

export interface CleanScores { [k: string]: { score: number; rationale: string } }

export function cleanScores(raw: Any): CleanScores {
  const out: CleanScores = {}
  for (const k of SCORE_KEYS) {
    out[k] = { score: clampScore(raw?.[k]?.score), rationale: s(raw?.[k]?.rationale, 800) }
  }
  return out
}

// Nessun punteggio alto senza evidenze verificabili.
export function capScores(scores: CleanScores, verifiedSources: number, minVerified: number): string[] {
  const notes: string[] = []
  const evidenceCap = [1, 4, 7, 10][Math.min(verifiedSources, 3)]
  if (scores.evidence_quality.score > evidenceCap) {
    scores.evidence_quality.score = evidenceCap
    notes.push(`Qualità delle evidenze limitata a ${evidenceCap} (fonti verificate: ${verifiedSources}).`)
  }
  if (verifiedSources < minVerified) {
    for (const k of SCORE_KEYS) {
      if (scores[k].score > 3) scores[k].score = 3
    }
    notes.push(`Tutti i punteggi limitati a 3: fonti verificate ${verifiedSources} su ${minVerified} richieste.`)
  }
  return notes
}

export function overallScore(scores: CleanScores, weights: Record<string, number>): number {
  let num = 0
  let den = 0
  for (const k of SCORE_KEYS) {
    const w = Number(weights?.[k] ?? 1)
    if (!Number.isFinite(w) || w <= 0) continue
    num += scores[k].score * w
    den += w
  }
  return den > 0 ? Math.round((num / den) * 10) / 10 : 0
}

export function cleanHypothesis(h: Any, i: number) {
  const tp = h?.test_plan ?? {}
  const sq = h?.spacequant_spec ?? {}
  const live = cleanLive(sq.live)
  return {
    code: s(h?.code, 8) || `H${i + 1}`,
    title: s(h?.title, 300),
    description: s(h?.description, 3000),
    rationale: s(h?.rationale, 3000),
    details: {
      activation_conditions: s(h?.activation_conditions, 1500),
      independent_variables: sa(h?.independent_variables, 12, 300),
      dependent_variable: s(h?.dependent_variable, 400),
      market: s(h?.market, 300),
      time_window: s(h?.time_window, 400),
      expected_effect: s(h?.expected_effect, 1000),
      null_hypothesis: s(h?.null_hypothesis, 1000),
      control_group: s(h?.control_group, 800),
      confounders: sa(h?.confounders, 12, 400),
      invalidation: sa(h?.invalidation, 12, 400),
    },
    test_plan: {
      instruments: sa(tp.instruments, 12, 120),
      timeframe: s(tp.timeframe, 200),
      datasets: sa(tp.datasets, 12, 300),
      conditions: sa(tp.conditions, 15, 400),
      horizon: s(tp.horizon, 300),
      metrics: sa(tp.metrics, 15, 200),
      sample_size: s(tp.sample_size, 400),
      baseline_comparison: s(tp.baseline_comparison, 800),
      robustness: sa(tp.robustness, 12, 400),
      bias_controls: sa(tp.bias_controls, 12, 400),
      costs_impact: s(tp.costs_impact, 800),
    },
    spacequant_spec: {
      schema_version: 1,
      markets: sa(sq.markets, 12, 120),
      variables: (Array.isArray(sq.variables) ? sq.variables : []).slice(0, 20).map((v: Any) => ({
        name: s(v?.name, 80), role: oneOf(v?.role, ['independent', 'dependent', 'control', 'filter'] as const, 'independent'),
        definition: s(v?.definition, 500),
      })).filter((v: { name: string }) => v.name),
      timeframe: s(sq.timeframe, 60),
      conditions: sa(sq.conditions, 15, 400),
      events: (Array.isArray(sq.events) ? sq.events : []).slice(0, 10).map((e: Any) => ({ name: s(e?.name, 120), rule: s(e?.rule, 600) })).filter((e: { name: string }) => e.name),
      horizon: s(sq.horizon, 200),
      control_groups: sa(sq.control_groups, 10, 300),
      datasets: sa(sq.datasets, 12, 300),
      expected_behavior: s(sq.expected_behavior, 800),
      metrics: sa(sq.metrics, 15, 200),
      ...(live ? { live } : {}),
    },
    status: 'proposed' as const,
  }
}

// Requisiti live: il livello non può essere più «facile» di quanto dicono gli
// input obbligatori (un dato a pagamento rende l'ipotesi paid_data anche se il
// modello ha scritto mt5). not_tradable resta com'è.
export function cleanLive(l: Any) {
  if (!l || typeof l !== 'object') return null
  const inputs = (Array.isArray(l.inputs) ? l.inputs : []).slice(0, 12).map((x: Any) => ({
    name: s(x?.name, 160),
    kind: oneOf(x?.kind, LIVE_INPUT_KINDS, 'mt5'),
    source: s(x?.source, 200),
    timing: s(x?.timing, 160),
    optional: x?.optional === true,
  })).filter((x: { name: string }) => x.name)
  const given = oneOf(l.level, LIVE_LEVELS, 'mt5')
  const need = inputs.filter((x: { optional: boolean }) => !x.optional).map((x: { kind: string }) => x.kind)
  const derived = need.includes('paid') ? 'paid_data' : need.includes('free') ? 'free_data' : 'mt5'
  const rank = { mt5: 0, free_data: 1, paid_data: 2 } as const
  const level = given === 'not_tradable' ? given : rank[derived] > rank[given] ? derived : given
  if (!inputs.length && !l.level) return null
  // Gruppo SpaceQuant: un'ipotesi non tradabile o con dati a pagamento è sempre «out».
  const g = (SQ_GROUPS as readonly string[]).includes(l.group) ? l.group as typeof SQ_GROUPS[number] : null
  const group = g && (level === 'not_tradable' || level === 'paid_data') ? 'out' : g
  return {
    level, inputs, note: s(l.note, 300),
    ...(group ? { group, group_note: s(l.group_note, 300), csv_bridge: group === 'g2' && l.csv_bridge === true } : {}),
  }
}

export function cleanDataRequirements(d: Any) {
  const items = Array.isArray(d?.items) ? d.items : []
  return {
    items: items.slice(0, 15).map((x: Any) => ({
      data: s(x?.data, 300),
      sources: s(x?.sources, 500),
      cost: oneOf(x?.cost, ['free', 'paid', 'mixed', 'unknown'] as const, 'unknown'),
      granularity: s(x?.granularity, 200),
      history_depth: s(x?.history_depth, 200),
      spacequant_usable: oneOf(x?.spacequant_usable, ['yes', 'partial', 'no', 'unknown'] as const, 'unknown'),
      mt5_live: oneOf(x?.mt5_live, ['yes', 'partial', 'no', 'unknown'] as const, 'unknown'),
      limitations: s(x?.limitations, 600),
    })).filter((x: { data: string }) => x.data),
  }
}

export function cleanLimitations(l: Any) {
  return {
    contrary_evidence: sa(l?.contrary_evidence, 12, 600),
    data_limits: sa(l?.data_limits, 12, 600),
    assumptions: sa(l?.assumptions, 12, 600),
    competing_mechanisms: sa(l?.competing_mechanisms, 12, 600),
    decay_risk: s(l?.decay_risk, 1000),
    backtest_useless_if: sa(l?.backtest_useless_if, 12, 600),
  }
}

export function cleanMechanismSection(m: Any) {
  return {
    operator: s(m?.operator, 1000),
    obligation_or_incentive: s(m?.obligation_or_incentive, 2000),
    why_it_exists: s(m?.why_it_exists, 2000),
    activation_conditions: s(m?.activation_conditions, 1500),
    timing: s(m?.timing, 1000),
    exposure_to_adjust: s(m?.exposure_to_adjust, 1000),
    market_pressure: s(m?.market_pressure, 1500),
    capital_involved: s(m?.capital_involved, 1000),
    opposing_flows: s(m?.opposing_flows, 1500),
    statements: (Array.isArray(m?.statements) ? m.statements : []).slice(0, 20).map((x: Any) => ({
      text: s(x?.text, 800),
      nature: oneOf(x?.nature, ['obbligatorio', 'incentivato', 'osservato'] as const, 'osservato'),
      basis: oneOf(x?.basis, ['fatto_documentato', 'inferenza_teorica', 'ipotesi_sperimentale'] as const, 'inferenza_teorica'),
      source_ref: s(x?.source_ref, 20),
    })).filter((x: { text: string }) => x.text),
  }
}

export function parseJsonLoose(text: string): Any | null {
  const t = text.trim()
  try { return JSON.parse(t) } catch { /* continua */ }
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) { try { return JSON.parse(fenced[1]) } catch { /* continua */ } }
  const first = t.indexOf('{')
  const last = t.lastIndexOf('}')
  if (first >= 0 && last > first) { try { return JSON.parse(t.slice(first, last + 1)) } catch { /* niente */ } }
  return null
}
