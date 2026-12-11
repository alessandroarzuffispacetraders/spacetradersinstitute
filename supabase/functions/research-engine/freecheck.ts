// Controllo gratuito delle regole (Market Changes): prima di spendere crediti
// AI, il server scarica i documenti già usati da un meccanismo e li confronta
// con l'ultima versione vista.
//
//   • PDF: impronta SHA-256 dei byte (un documento ufficiale cambia solo se
//     viene ripubblicato).
//   • Pagine con estratti verificati: la regola è invariata se OGNI estratto
//     si ritrova ancora parola per parola (date, menu e banner che cambiano non
//     contano).
//   • Altre pagine: impronta SHA-256 del testo normalizzato.
//
// Esito: 'changed' (almeno un documento cambiato → serve l'AI), 'unchanged'
// (almeno un documento raggiungibile e nessuno cambiato), 'unknown' (nessun
// documento raggiungibile). Alla prima lettura di un documento l'impronta
// diventa il riferimento.
import { type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { normText } from './evidence.ts'

const UA = 'Mozilla/5.0 (compatible; InstitutionalResearchBot/1.0)'
const MAX_BYTES = 15 * 1024 * 1024

export interface WatchedDoc { url: string; url_key: string; content_hash: string | null; quotes: string[] }
export interface DocCheck { url: string; status: 'changed' | 'unchanged' | 'baseline' | 'unreachable'; fingerprint: string | null; http: number | null; reason: string }
export interface FreeCheckResult { outcome: 'changed' | 'unchanged' | 'unknown'; docs: DocCheck[] }

async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return 'sha256:' + [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|table|ul|ol|dd|dt|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
}

function quotePieces(quote: string): string[] {
  const q = normText(quote.replace(/^["'«“]+|["'»”]+$/g, ''))
  return q.split(/\s*(?:\.\.\.|…|\[\.\.\.\])\s*/).map(p => p.trim()).filter(p => p.length >= 12)
}

async function download(url: string): Promise<{ http: number | null; bytes: Uint8Array | null; type: string }> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 15_000)
    const res = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'text/html,application/pdf;q=0.9,*/*;q=0.8' } })
    clearTimeout(timer)
    if (res.status >= 400) {
      await res.body?.cancel().catch(() => {})
      return { http: res.status, bytes: null, type: '' }
    }
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > MAX_BYTES) return { http: res.status, bytes: null, type: '' }
    return { http: res.status, bytes: buf, type: res.headers.get('content-type') ?? '' }
  } catch {
    return { http: null, bytes: null, type: '' }
  }
}

export async function checkDocument(doc: WatchedDoc): Promise<DocCheck> {
  const { http, bytes, type } = await download(doc.url)
  if (!bytes) return { url: doc.url, status: 'unreachable', fingerprint: null, http, reason: http ? `HTTP ${http}` : 'non raggiungibile' }
  const isPdf = (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) || /pdf/i.test(type)
  if (isPdf) {
    const fp = await sha256(bytes)
    if (!doc.content_hash) return { url: doc.url, status: 'baseline', fingerprint: fp, http, reason: 'prima lettura' }
    return fp === doc.content_hash
      ? { url: doc.url, status: 'unchanged', fingerprint: fp, http, reason: 'PDF identico' }
      : { url: doc.url, status: 'changed', fingerprint: fp, http, reason: 'PDF ripubblicato' }
  }
  const text = normText(htmlToText(new TextDecoder().decode(bytes)))
  if (text.length < 200) return { url: doc.url, status: 'unreachable', fingerprint: null, http, reason: 'pagina vuota o generata via JavaScript' }
  const fp = await sha256(text)
  const pieces = doc.quotes.flatMap(quotePieces)
  if (pieces.length) {
    const missing = pieces.filter(p => !text.includes(p))
    return missing.length
      ? { url: doc.url, status: 'changed', fingerprint: fp, http, reason: `estratto non più presente: «${missing[0].slice(0, 80)}»` }
      : { url: doc.url, status: 'unchanged', fingerprint: fp, http, reason: 'estratti ancora presenti' }
  }
  if (!doc.content_hash) return { url: doc.url, status: 'baseline', fingerprint: fp, http, reason: 'prima lettura' }
  return fp === doc.content_hash
    ? { url: doc.url, status: 'unchanged', fingerprint: fp, http, reason: 'testo identico' }
    : { url: doc.url, status: 'changed', fingerprint: fp, http, reason: 'testo modificato' }
}

export async function freeCheck(admin: SupabaseClient, docs: WatchedDoc[]): Promise<FreeCheckResult> {
  const checks = await Promise.all(docs.slice(0, 8).map(checkDocument))
  const now = new Date().toISOString()
  // Si aggiorna l'impronta solo dei documenti invariati o letti la prima
  // volta: quella di un documento cambiato resta la vecchia finché l'AI non ha
  // confermato (vedi resetFingerprints), così un controllo fallito non
  // nasconde la modifica alla volta successiva.
  for (const c of checks) {
    const d = docs.find(x => x.url === c.url)
    if (!d) continue
    const patch: Record<string, unknown> = { last_checked_at: now, last_http_status: c.http }
    if (c.status === 'unchanged' || c.status === 'baseline') patch.content_hash = c.fingerprint
    await admin.from('research_documents').update(patch).eq('url_key', d.url_key)
  }
  const outcome = checks.some(c => c.status === 'changed') ? 'changed'
    : checks.some(c => c.status === 'unchanged' || c.status === 'baseline') ? 'unchanged' : 'unknown'
  return { outcome, docs: checks }
}

// Dopo un controllo completo con l'AI lo stato attuale dei documenti diventa
// il nuovo riferimento: le impronte si azzerano e si ricalcolano alla lettura
// successiva.
export async function resetFingerprints(admin: SupabaseClient, urlKeys: string[]) {
  if (urlKeys.length) await admin.from('research_documents').update({ content_hash: null }).in('url_key', urlKeys)
}
