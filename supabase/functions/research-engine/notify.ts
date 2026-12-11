// Notifiche di Institutional Research, sul sistema push già esistente
// (web push VAPID, APNs, FCM: stesse funzioni di send-push e live-reminders).
// Destinatari decisi dal database (research_push_targets): pubblico della
// sezione, stato dello studente e preferenze. Default: solo il riepilogo
// giornaliero. Ogni notifica parte una volta sola (coda con chiave unica,
// registro del riepilogo per data).
import webPush from 'npm:web-push@3.6.7'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { sendApns } from '../send-push/apns.ts'
import { sendFcm } from '../send-push/fcm.ts'

const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
let vapidReady = false
function ensureVapid() {
  if (vapidReady || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return
  webPush.setVapidDetails('mailto:admin@innerspacetrad.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)
  vapidReady = true
}

interface Sub { endpoint: string; keys: Record<string, string>; platform?: string | null; native_token?: string | null }
interface Payload { title: string; body: string; url: string }

async function dispatch(admin: SupabaseClient, subs: Sub[], payload: Payload): Promise<number> {
  ensureVapid()
  const web = subs.filter(s => !s.native_token && s.endpoint)
  const ios = subs.filter(s => s.native_token && s.platform !== 'android').map(s => s.native_token as string)
  const android = subs.filter(s => s.native_token && s.platform === 'android').map(s => s.native_token as string)

  const json = JSON.stringify(payload)
  const results = vapidReady
    ? await Promise.allSettled(web.map(s => webPush.sendNotification({ endpoint: s.endpoint, keys: s.keys as { p256dh: string; auth: string } }, json)))
    : []
  let sent = results.filter(r => r.status === 'fulfilled').length
  const deadEndpoints = results
    .map((r, i) => (r.status === 'rejected' && [404, 410].includes((r.reason as { statusCode?: number })?.statusCode ?? 0) ? web[i].endpoint : null))
    .filter((e): e is string => !!e)

  const [ap, fc] = await Promise.all([
    sendApns(ios, { title: payload.title, body: payload.body, url: payload.url }),
    sendFcm(android, { title: payload.title, body: payload.body, url: payload.url }),
  ])
  sent += ap.sent + fc.sent

  if (deadEndpoints.length) await admin.from('push_subscriptions').delete().in('endpoint', deadEndpoints)
  const deadTokens = [...ap.dead, ...fc.dead]
  if (deadTokens.length) await admin.from('push_subscriptions').delete().in('native_token', deadTokens)
  return sent
}

async function targets(admin: SupabaseClient, kind: string, ref: string | null): Promise<Sub[]> {
  const { data, error } = await admin.rpc('research_push_targets', { p_kind: kind, p_ref: ref })
  if (error) throw new Error(`research_push_targets: ${error.message}`)
  return Array.isArray(data) ? data as Sub[] : []
}

function short(t: string, n = 140): string {
  const x = t.replace(/\s+/g, ' ').trim()
  return x.length > n ? x.slice(0, n) + '…' : x
}

// Coda delle notifiche puntuali (rilevanza alta, aggiornamenti dei salvati,
// nuove evidenze, cambiamenti di mercato importanti).
export async function processNotifyQueue(admin: SupabaseClient): Promise<number> {
  const { data: rows } = await admin.from('research_notify_queue')
    .select('id, kind, ref_id, attempts')
    .is('sent_at', null).lt('attempts', 3)
    .order('created_at').limit(10)
  let total = 0
  for (const r of rows ?? []) {
    // Prenotazione: chi aggiorna per primo invia, gli altri saltano.
    const { data: claimed } = await admin.from('research_notify_queue')
      .update({ attempts: r.attempts + 1 }).eq('id', r.id).eq('attempts', r.attempts).is('sent_at', null)
      .select('id')
    if (!claimed?.length) continue
    try {
      let payload: Payload | null = null
      if (r.kind === 'market_change') {
        const { data: mc } = await admin.from('research_market_changes').select('title, summary, editorial_status').eq('id', r.ref_id).maybeSingle()
        if (mc?.editorial_status === 'published') {
          payload = { title: `⚠️ Market Change: ${short(mc.title, 80)}`, body: short(mc.summary || 'Una regola collegata a un meccanismo documentato è cambiata.'), url: '/student/research/changes' }
        }
      } else {
        const { data: a } = await admin.from('research_articles').select('title, summary, editorial_status').eq('id', r.ref_id).maybeSingle()
        if (a?.editorial_status === 'published') {
          const prefix = r.kind === 'high_relevance' ? '⭐ Ricerca rilevante' : r.kind === 'saved_update' ? '🔁 Aggiornamento a una ricerca salvata' : '🧩 Nuove evidenze'
          payload = { title: `${prefix}: ${short(a.title, 70)}`, body: short(a.summary || 'Apri Institutional Research'), url: `/student/research/r/${r.ref_id}` }
        }
      }
      if (payload) {
        const subs = await targets(admin, r.kind, r.ref_id)
        if (subs.length) total += await dispatch(admin, subs, payload)
      }
      await admin.from('research_notify_queue').update({ sent_at: new Date().toISOString() }).eq('id', r.id)
    } catch (e) {
      console.error('research notify:', r.kind, r.ref_id, String(e))
    }
  }
  return total
}

// Riepilogo giornaliero: una volta al giorno, dopo l'orario impostato, se dal
// riepilogo precedente sono state pubblicate ricerche.
export async function maybeSendDigest(admin: SupabaseClient, localDate: string, localTime: string, digestTime: string): Promise<number> {
  if (localTime < digestTime.slice(0, 5)) return 0
  const { data: done } = await admin.from('research_digest_log').select('digest_date').eq('digest_date', localDate).maybeSingle()
  if (done) return 0

  const { data: last } = await admin.from('research_digest_log').select('claimed_at').order('digest_date', { ascending: false }).limit(1).maybeSingle()
  const since = last?.claimed_at ?? new Date(Date.now() - 24 * 3600_000).toISOString()
  const { data: arts } = await admin.from('research_articles')
    .select('id, title').eq('editorial_status', 'published').gt('published_at', since)
    .order('overall_score', { ascending: false, nullsFirst: false }).limit(20)

  // Prenotazione del giorno (chiave primaria = data): un solo invio.
  const { error: claimErr } = await admin.from('research_digest_log').insert({ digest_date: localDate, articles: arts?.length ?? 0 })
  if (claimErr) return 0
  if (!arts?.length) return 0

  const n = arts.length
  const payload: Payload = {
    title: n === 1 ? '📚 Institutional Research: 1 nuova ricerca' : `📚 Institutional Research: ${n} nuove ricerche`,
    body: short(arts.slice(0, 3).map(a => a.title).join(' · ')),
    url: '/student/research',
  }
  const subs = await targets(admin, 'digest', null)
  const sent = subs.length ? await dispatch(admin, subs, payload) : 0
  await admin.from('research_digest_log').update({ sent_at: new Date().toISOString(), sent }).eq('digest_date', localDate)
  return sent
}
