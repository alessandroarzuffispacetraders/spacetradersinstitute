// Invia un nuovo iscritto al CRM Space Traders HQ.
//
// Chiamata dal trigger on_profiles_private_created_crm (pg_net) su INSERT in
// public.profiles_private (la riga nasce da handle_new_user alla registrazione),
// con l'header `x-webhook-secret`: deve coincidere col secret CRM_WEBHOOK_SECRET
// (e con quello nel Vault, vedi phase_signup_attribution.sql).
// Deploy senza verifica JWT: `supabase functions deploy crm-sync --no-verify-jwt`.
//
// Secret richiesti:
//   CRM_WEBHOOK_SECRET  — condiviso col trigger (Vault: crm_webhook_secret)
//   CRM_INGEST_URL      — endpoint del CRM che riceve il contatto
//   CRM_INGEST_KEY      — chiave inviata al CRM come `Authorization: Bearer …`
//
// Fonte (organico/ads/…) e doppioni li gestisce il CRM: se l'email esiste già
// registra un rientro senza creare un nuovo contatto.

import { adminClient, json } from '../_shared/http.ts'

const WEBHOOK_SECRET = Deno.env.get('CRM_WEBHOOK_SECRET') ?? ''
const INGEST_URL = Deno.env.get('CRM_INGEST_URL') ?? ''
const INGEST_KEY = Deno.env.get('CRM_INGEST_KEY') ?? ''

// Consenso alla chiamata: nell'app non c'è una casella dedicata; ogni iscritto
// lascia il telefono per essere richiamato → true, così compare nella vista
// «Da chiamare» del CRM.
const CALL_CONSENT = true

type PrivateRow = {
  id: string
  phone: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  referrer: string | null
  landing_url: string | null
}

// Confronto a tempo costante, per non rivelare il secret byte per byte.
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405)
  if (!sameSecret(req.headers.get('x-webhook-secret') ?? '', WEBHOOK_SECRET)) {
    return json({ error: 'Non autorizzato' }, 401)
  }
  if (!INGEST_URL || !INGEST_KEY) return json({ error: 'CRM non configurato' }, 500)

  let body: { type?: string; table?: string; record?: PrivateRow }
  try { body = await req.json() } catch { return json({ error: 'JSON non valido' }, 400) }
  const row = body.record
  if (body.type !== 'INSERT' || body.table !== 'profiles_private' || !row?.id) {
    return json({ skipped: 'evento non pertinente' })
  }

  const admin = adminClient()
  const { data: profile, error: pErr } = await admin
    .from('profiles')
    .select('name, email, role')
    .eq('id', row.id)
    .single()
  if (pErr || !profile) return json({ error: 'Profilo non trovato' }, 404)
  // Solo gli studenti che si registrano: lo staff creato dall'admin non va nel CRM.
  if (profile.role !== 'student') return json({ skipped: 'non studente' })

  const payload = {
    full_name: profile.name,
    email: profile.email,
    phone: row.phone,
    call_consent: CALL_CONSENT,
    utm_source: row.utm_source,
    utm_medium: row.utm_medium,
    utm_campaign: row.utm_campaign,
    utm_content: row.utm_content,
    referrer: row.referrer,
    landing_url: row.landing_url,
  }

  const res = await fetch(INGEST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${INGEST_KEY}` },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    // Niente dati personali nei log: solo l'esito.
    console.error('crm-sync: CRM ha risposto', res.status)
    return json({ error: 'CRM non raggiungibile', status: res.status }, 502)
  }

  await admin.from('profiles_private').update({ crm_synced_at: new Date().toISOString() }).eq('id', row.id)
  return json({ ok: true })
})
