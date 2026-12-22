// Invia i nuovi iscritti al CRM Space Traders HQ.
//
// Due modalità, entrambe con l'header `x-webhook-secret` = CRM_WEBHOOK_SECRET
// (lo stesso salvato nel Vault come 'crm_webhook_secret'):
// • { type: 'INSERT', table: 'profiles_private', record: { id } } — dal trigger
//   on_profiles_private_created_crm, subito dopo la registrazione;
// • { type: 'RETRY' } — dal job pg_cron 'crm-retry-pending' ogni 10 minuti:
//   rimanda chi non è ancora sincronizzato (max 10 tentativi, ultimi 7 giorni).
// I dati si rileggono sempre dal database (la riga del trigger serve solo per l'id).
// Deploy senza verifica JWT: `supabase functions deploy crm-sync --no-verify-jwt`.
//
// Secret richiesti: CRM_WEBHOOK_SECRET, CRM_INGEST_URL, CRM_INGEST_KEY
// (quest'ultima va al CRM come `Authorization: Bearer …`).
//
// Fonte (organico/ads/…) e doppioni li gestisce il CRM: se l'email esiste già
// registra un rientro senza creare un nuovo contatto.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { adminClient, json } from '../_shared/http.ts'

const WEBHOOK_SECRET = Deno.env.get('CRM_WEBHOOK_SECRET') ?? ''
const INGEST_URL = Deno.env.get('CRM_INGEST_URL') ?? ''
const INGEST_KEY = Deno.env.get('CRM_INGEST_KEY') ?? ''

const MAX_ATTEMPTS = 10
const RETRY_BATCH = 25

// Consenso alla chiamata: nell'app non c'è una casella dedicata; ogni iscritto
// lascia il telefono (obbligatorio) per essere richiamato → true, con data/ora
// = momento dell'iscrizione. Così compare nella vista «Da chiamare» del CRM.
const CALL_CONSENT = true

type PrivateRow = {
  id: string
  phone: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_arrived_at: string | null
  referrer: string | null
  landing_url: string | null
  signed_up_at: string | null
  crm_synced_at: string | null
  crm_attempts: number
}

const PRIVATE_COLS =
  'id, phone, utm_source, utm_medium, utm_campaign, utm_content, utm_arrived_at, referrer, landing_url, signed_up_at, crm_synced_at, crm_attempts'

// Confronto a tempo costante, per non rivelare il secret byte per byte.
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

type Outcome = 'sent' | 'skipped' | 'failed'

async function syncOne(admin: SupabaseClient, row: PrivateRow): Promise<Outcome> {
  if (row.crm_synced_at) return 'skipped'

  const { data: profile } = await admin
    .from('profiles')
    .select('name, email, role')
    .eq('id', row.id)
    .maybeSingle()
  // Solo gli studenti che si registrano: lo staff creato dall'admin non va nel
  // CRM. Lo segniamo come "chiuso" così i nuovi tentativi non lo ripescano.
  if (!profile || profile.role !== 'student') {
    await admin
      .from('profiles_private')
      .update({ crm_attempts: MAX_ATTEMPTS, crm_last_error: 'non inviato: non studente' })
      .eq('id', row.id)
    return 'skipped'
  }

  const payload = {
    full_name: profile.name,
    email: profile.email,
    phone: row.phone,
    call_consent: CALL_CONSENT,
    call_consent_at: CALL_CONSENT ? row.signed_up_at : null,
    utm_source: row.utm_source,
    utm_medium: row.utm_medium,
    utm_campaign: row.utm_campaign,
    utm_content: row.utm_content,
    utm_arrived_at: row.utm_arrived_at,
    referrer: row.referrer,
    landing_url: row.landing_url,
    registered_at: row.signed_up_at,
  }

  let error: string | null = null
  try {
    const res = await fetch(INGEST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${INGEST_KEY}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) error = `HTTP ${res.status}`
  } catch (e) {
    error = e instanceof Error ? e.name : 'errore di rete'
  }

  if (error) {
    // Niente dati personali nei log: solo id interno, tentativo ed esito.
    console.error(`crm-sync: invio fallito per ${row.id} (tentativo ${row.crm_attempts + 1}): ${error}`)
    await admin
      .from('profiles_private')
      .update({ crm_attempts: row.crm_attempts + 1, crm_last_error: error })
      .eq('id', row.id)
    return 'failed'
  }

  await admin
    .from('profiles_private')
    .update({ crm_synced_at: new Date().toISOString(), crm_attempts: row.crm_attempts + 1, crm_last_error: null })
    .eq('id', row.id)
  return 'sent'
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405)
  if (!sameSecret(req.headers.get('x-webhook-secret') ?? '', WEBHOOK_SECRET)) {
    return json({ error: 'Non autorizzato' }, 401)
  }
  if (!INGEST_URL || !INGEST_KEY) return json({ error: 'CRM non configurato' }, 500)

  let body: { type?: string; table?: string; record?: { id?: string } }
  try { body = await req.json() } catch { return json({ error: 'JSON non valido' }, 400) }

  const admin = adminClient()

  if (body.type === 'INSERT' && body.table === 'profiles_private' && body.record?.id) {
    const { data: row } = await admin
      .from('profiles_private')
      .select(PRIVATE_COLS)
      .eq('id', body.record.id)
      .maybeSingle()
    if (!row) return json({ error: 'Profilo non trovato' }, 404)
    const outcome = await syncOne(admin, row as PrivateRow)
    return json({ outcome }, outcome === 'failed' ? 502 : 200)
  }

  if (body.type === 'RETRY') {
    const now = Date.now()
    const { data: rows, error } = await admin
      .from('profiles_private')
      .select(PRIVATE_COLS)
      .is('crm_synced_at', null)
      .lt('crm_attempts', MAX_ATTEMPTS)
      .gte('signed_up_at', new Date(now - 7 * 24 * 3600 * 1000).toISOString())
      .lte('signed_up_at', new Date(now - 2 * 60 * 1000).toISOString())
      .order('signed_up_at', { ascending: true })
      .limit(RETRY_BATCH)
    if (error) return json({ error: 'Lettura fallita' }, 500)
    const counts: Record<Outcome, number> = { sent: 0, skipped: 0, failed: 0 }
    for (const row of rows ?? []) counts[await syncOne(admin, row as PrivateRow)]++
    if (counts.failed) console.error(`crm-sync RETRY: ${counts.failed} invii ancora falliti`)
    return json(counts)
  }

  return json({ skipped: 'evento non pertinente' })
})
