// Evidenze: cosa il modello ha DAVVERO letto durante la ricerca.
//
// La verità sulle fonti non viene dal testo scritto dal modello ma dai blocchi
// che l'API restituisce:
//   • web_fetch_tool_result  → pagina o PDF effettivamente scaricato (url,
//     retrieved_at, testo della pagina);
//   • web_search_tool_result → risultati di ricerca visti (url, titolo);
//   • citazioni dei blocchi di testo → coppie (url, cited_text) generate
//     dall'API, quindi reali per costruzione.
// Una fonte citata nella ricerca vale solo se il suo URL compare qui; un
// estratto vale solo se si ritrova parola per parola nel testo scaricato o in
// una citazione dell'API. Il testo dei documenti NON viene salvato: serve solo
// in memoria per la verifica.

export interface FetchedDoc {
  url: string
  urlKey: string
  title: string | null
  retrievedAt: string | null
  isPdf: boolean
  text: string | null // solo in memoria, mai salvato
}

export interface SearchHit {
  url: string
  urlKey: string
  title: string | null
  pageAge: string | null
}

export interface ApiCitation {
  urlKey: string | null
  documentTitle: string | null
  citedText: string
}

export interface EvidencePack {
  fetched: FetchedDoc[]
  searched: SearchHit[]
  citations: ApiCitation[]
  failedFetches: { url: string; error: string }[]
}

// ─── URL ──────────────────────────────────────────────────────────────────────

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_src$|cmpid$)/i

export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.toString()
  } catch {
    return null
  }
}

// Chiave stabile per confrontare URL scritti in modi diversi.
export function urlKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const path = u.pathname.replace(/\/+$/, '') || '/'
    const params = [...u.searchParams.entries()]
      .filter(([k]) => !TRACKING.test(k))
      .sort(([a], [b]) => a.localeCompare(b))
    const query = params.length ? '?' + params.map(([k, v]) => `${k}=${v}`).join('&') : ''
    return `${host}${path}${query}`
  } catch {
    return null
  }
}

export function hostOf(raw: string): string | null {
  try { return new URL(raw).hostname.toLowerCase().replace(/^www\./, '') } catch { return null }
}

// ─── Estrazione dai blocchi della risposta ────────────────────────────────────

// deno-lint-ignore no-explicit-any
type Block = any

export function emptyPack(): EvidencePack {
  return { fetched: [], searched: [], citations: [], failedFetches: [] }
}

// I risultati degli strumenti web possono arrivare al primo livello di
// content oppure annidati (filtraggio dinamico, blocchi con «caller»): si
// esplora tutto l'albero dei blocchi, una volta sola per oggetto.
function walk(node: Block, visit: (b: Block) => void, seen = new Set<Block>(), depth = 0) {
  if (!node || typeof node !== 'object' || seen.has(node) || depth > 12) return
  seen.add(node)
  if (Array.isArray(node)) { for (const x of node) walk(x, visit, seen, depth + 1); return }
  if (typeof node.type === 'string') visit(node)
  for (const k of ['content', 'result', 'results', 'output', 'blocks']) {
    if (node[k] && typeof node[k] === 'object') walk(node[k], visit, seen, depth + 1)
  }
}

export function collectEvidence(blocks: Block[], pack: EvidencePack = emptyPack()): EvidencePack {
  // Le chiamate web_fetch: tool_use_id → url richiesto (per gli errori).
  const requested = new Map<string, string>()
  walk(blocks, b => {
    if ((b.type === 'server_tool_use' || b.type === 'tool_use') && b.name === 'web_fetch' && typeof b.input?.url === 'string') {
      requested.set(b.id, b.input.url)
    }
  })

  walk(blocks, b => {
    if (b.type === 'web_fetch_tool_result') {
      const c = b.content
      if (c?.type === 'web_fetch_result' && typeof c.url === 'string') {
        const key = urlKey(c.url)
        if (!key) return
        const doc = c.content ?? {}
        const src = doc.source ?? {}
        const isPdf = src.type === 'base64' && /pdf/i.test(src.media_type ?? '')
        const text = src.type === 'text' && typeof src.data === 'string' ? src.data : null
        const existing = pack.fetched.find(f => f.urlKey === key)
        if (existing) {
          if (!existing.text && text) existing.text = text
        } else {
          pack.fetched.push({
            url: c.url, urlKey: key, title: typeof doc.title === 'string' ? doc.title : null,
            retrievedAt: typeof c.retrieved_at === 'string' ? c.retrieved_at : null, isPdf, text,
          })
        }
      } else if (c?.type === 'web_fetch_tool_result_error') {
        pack.failedFetches.push({ url: requested.get(b.tool_use_id) ?? '?', error: String(c.error_code ?? 'error') })
      }
      return
    }

    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) {
        if (r?.type !== 'web_search_result' || typeof r.url !== 'string') continue
        const key = urlKey(r.url)
        if (!key || pack.searched.some(s => s.urlKey === key)) continue
        pack.searched.push({ url: r.url, urlKey: key, title: r.title ?? null, pageAge: r.page_age ?? null })
      }
    }
  })

  // Citazioni: solo dai blocchi di testo della risposta (primo livello).
  for (const b of blocks) {
    if (b?.type !== 'text' || !Array.isArray(b.citations)) continue
    for (const c of b.citations) {
      const cited = typeof c?.cited_text === 'string' ? c.cited_text.trim() : ''
      if (cited.length < 12) continue
      if (c.type === 'web_search_result_location' && typeof c.url === 'string') {
        pack.citations.push({ urlKey: urlKey(c.url), documentTitle: c.title ?? null, citedText: cited })
      } else {
        pack.citations.push({ urlKey: null, documentTitle: c.document_title ?? null, citedText: cited })
      }
    }
  }

  // Citazioni di documenti scaricati senza URL esplicito: prima il documento
  // che contiene davvero il testo citato; il titolo vale solo se è univoco.
  for (const c of pack.citations) {
    if (c.urlKey) continue
    const needle = normText(c.citedText).replace(/(\.\.\.|…)$/, '').trim()
    const byText = pack.fetched.find(f => f.text && normText(f.text).includes(needle))
    const sameTitle = c.documentTitle ? pack.fetched.filter(f => f.title && f.title === c.documentTitle) : []
    c.urlKey = byText?.urlKey ?? (sameTitle.length === 1 ? sameTitle[0].urlKey : null)
  }
  return pack
}

export function finalText(blocks: Block[]): string {
  return blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('')
}

// ─── Verifica degli estratti ──────────────────────────────────────────────────

export function normText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/­/g, '')
    .replace(/[‘’‚‛′"“”„‟″«»]/g, "'")
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export type QuoteCheck = 'verified' | 'not_found' | 'too_short'

// Un estratto è verificato solo se OGNI suo pezzo (separati da «…») si
// ritrova parola per parola nel testo scaricato da quell'URL, oppure dentro
// UNA SOLA citazione generata dall'API per quell'URL. Un estratto che
// contiene una citazione vera più altro testo NON è verificato.
export function checkQuote(quote: string, key: string | null, pack: EvidencePack): QuoteCheck {
  const q = normText(quote.replace(/^["'«“]+|["'»”]+$/g, ''))
  if (q.length < 20) return 'too_short'
  const pieces = q.split(/\s*(?:\.\.\.|…|\[\.\.\.\])\s*/).map(p => p.trim()).filter(p => p.length > 0)
  if (pieces.length === 0 || pieces.every(p => p.length < 12)) return 'too_short'

  const docs = pack.fetched.filter(f => f.text && (!key || f.urlKey === key))
  for (const d of docs) {
    const hay = normText(d.text!)
    if (pieces.every(p => hay.includes(p))) return 'verified'
  }
  const cits = pack.citations.filter(c => !key || c.urlKey === key)
  for (const c of cits) {
    const ct = normText(c.citedText).replace(/(\.\.\.|…)$/, '').trim()
    if (pieces.every(p => ct.includes(p))) return 'verified'
  }
  return 'not_found'
}

// Estratti verificati che il passo di strutturazione può usare testualmente.
export interface VerifiedQuote { urlKey: string; quote: string; origin: 'citation' | 'dossier' }

export function citationQuotes(pack: EvidencePack): VerifiedQuote[] {
  const out: VerifiedQuote[] = []
  for (const c of pack.citations) {
    if (!c.urlKey) continue
    const quote = c.citedText.replace(/\s+/g, ' ').trim().slice(0, 300)
    if (quote.length < 20 || out.some(o => o.urlKey === c.urlKey && o.quote === quote)) continue
    out.push({ urlKey: c.urlKey, quote, origin: 'citation' })
  }
  return out
}

// ─── Blocco JSON finale del dossier ───────────────────────────────────────────

export interface DossierSource {
  url: string
  publisher?: string
  title?: string
  published?: string
  version?: string
  section?: string
  quote?: string
  relevance?: string
  role?: string
}

export interface DossierMeta {
  decision: string
  reason: string
  sources: DossierSource[]
  mechanism_hint?: string
}

export function parseDossierMeta(text: string): DossierMeta | null {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/gi)]
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(blocks[i][1])
      if (obj && typeof obj === 'object' && typeof obj.decision === 'string') {
        return {
          decision: String(obj.decision).toLowerCase().trim(),
          reason: typeof obj.reason === 'string' ? obj.reason : '',
          sources: Array.isArray(obj.sources) ? obj.sources.filter((s: DossierSource) => s && typeof s.url === 'string') : [],
          mechanism_hint: typeof obj.mechanism_hint === 'string' ? obj.mechanism_hint : undefined,
        }
      }
    } catch { /* blocco non valido: prova il precedente */ }
  }
  return null
}

// Dossier senza il blocco JSON (testo per il passo successivo).
export function stripMetaBlock(text: string): string {
  return text.replace(/```json\s*[\s\S]*?```\s*$/i, '').trim()
}

export function fetchedKeys(pack: EvidencePack): Set<string> {
  return new Set(pack.fetched.map(f => f.urlKey))
}

export function searchedKeys(pack: EvidencePack): Set<string> {
  return new Set(pack.searched.map(s => s.urlKey))
}

// Versione da salvare (senza testi dei documenti).
export function packSummary(pack: EvidencePack) {
  return {
    fetched: pack.fetched.map(f => ({ url: f.url, url_key: f.urlKey, title: f.title, retrieved_at: f.retrievedAt, is_pdf: f.isPdf, has_text: !!f.text })),
    searched: pack.searched.slice(0, 80).map(s => ({ url: s.url, url_key: s.urlKey, title: s.title, page_age: s.pageAge })),
    citations: pack.citations.length,
    failed_fetches: pack.failedFetches.slice(0, 30),
  }
}
