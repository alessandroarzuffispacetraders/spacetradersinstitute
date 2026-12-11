// Prezzi di listino Anthropic (USD per milione di token) usati per stimare e
// limitare la spesa. Le chiamate del motore passano dal Message Batches API:
// sconto del 50% sui token. Le ricerche web costano 10 $ ogni 1.000, fuori
// sconto; web fetch non ha costi oltre ai token letti.
// Un modello non in tabella usa la riga UNKNOWN (prudenziale: sovrastima).
import type Anthropic from 'npm:@anthropic-ai/sdk@1.18.0'

interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }

const PRICES: Record<string, Price> = {
  'claude-opus-5-5':   { input: 4,   output: 20,  cacheRead: 0.2,  cacheWrite: 5 },
  'claude-opus-5':     { input: 5,   output: 25,  cacheRead: 0.5,  cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2,   output: 10,  cacheRead: 0.1,  cacheWrite: 2.5 },
  'claude-sonnet-5':   { input: 2,   output: 10,  cacheRead: 0.2,  cacheWrite: 2.5 },
  'claude-haiku-5-5':  { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  'claude-fable-5-2':  { input: 8,   output: 40,  cacheRead: 0.2,  cacheWrite: 10 },
}
const UNKNOWN: Price = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 }
const BATCH_DISCOUNT = 0.5
const WEB_SEARCH_USD = 0.01

export function priceOf(model: string): Price {
  return PRICES[model] ?? UNKNOWN
}

export interface UsageRow {
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  web_searches: number
  web_fetches: number
  cost_usd: number
}

export function costOf(model: string, usage: Anthropic.Usage | null | undefined, batch = true): UsageRow {
  const p = priceOf(model)
  const input = usage?.input_tokens ?? 0
  const output = usage?.output_tokens ?? 0
  const cacheRead = usage?.cache_read_input_tokens ?? 0
  const cacheWrite = usage?.cache_creation_input_tokens ?? 0
  const searches = usage?.server_tool_use?.web_search_requests ?? 0
  const fetches = usage?.server_tool_use?.web_fetch_requests ?? 0
  const tokens = (input * p.input + output * p.output + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite) / 1_000_000
  const cost = tokens * (batch ? BATCH_DISCOUNT : 1) + searches * WEB_SEARCH_USD
  return {
    input_tokens: input, output_tokens: output, cache_read_tokens: cacheRead, cache_write_tokens: cacheWrite,
    web_searches: searches, web_fetches: fetches, cost_usd: Math.round(cost * 10000) / 10000,
  }
}

// Stima prudenziale del costo di un passo PRIMA di inviarlo, per non sforare
// i limiti di spesa. La ricerca legge: istruzioni e contesto (~30k token),
// i risultati delle ricerche web (~4k ciascuna) e i documenti aperti (fino a
// max_fetch_tokens ciascuno, ×1,5 per le riletture fra un passaggio e
// l'altro); scrive ragionamento e dossier in proporzione allo sforzo. La
// strutturazione legge ~60k token e ne scrive ~20k.
export interface StepLimits { searches: number; fetches: number; fetchTokens: number; effort: string }

const OUTPUT_BY_EFFORT: Record<string, number> = { low: 8_000, medium: 15_000, high: 30_000, xhigh: 45_000, max: 60_000 }

export function researchTokens(l: StepLimits): { input: number; output: number } {
  return {
    input: 30_000 + l.searches * 4_000 + Math.round(l.fetches * l.fetchTokens * 1.5),
    output: OUTPUT_BY_EFFORT[l.effort] ?? 30_000,
  }
}

export function estimateStep(model: string, step: 'research' | 'structure', l?: StepLimits): number {
  const p = priceOf(model)
  if (step === 'research') {
    const lim = l ?? { searches: 12, fetches: 10, fetchTokens: 30_000, effort: 'high' }
    const t = researchTokens(lim)
    return ((t.input * p.input + t.output * p.output) / 1_000_000) * BATCH_DISCOUNT + lim.searches * WEB_SEARCH_USD
  }
  return ((60_000 * p.input + 20_000 * p.output) / 1_000_000) * BATCH_DISCOUNT
}
