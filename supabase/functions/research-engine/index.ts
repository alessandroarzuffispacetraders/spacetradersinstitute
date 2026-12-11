// research-engine — Institutional Research.
//
// Due tipi di chiamata, entrambe POST:
//   • { tick: <nonce> } dal cron di Postgres (research_tick ogni 5 minuti):
//     il nonce è monouso e scade in 10 minuti (research_claim_tick), quindi
//     nessun segreto viaggia nel comando del cron. Risposta immediata, lavoro
//     in background.
//   • { action: ... } dal pannello admin, con il JWT dell'utente verificato
//     crittograficamente (getUser) e ruolo admin. Fra le azioni, 'import'
//     carica le ricerche interne preparate senza API (supabase/research-seed).
//     Accettata anche la chiave di servizio del progetto (ha già pieno
//     accesso al database): serve a caricare le ricerche interne dagli
//     strumenti di supabase/research-seed senza usare un account personale.
//
// Deploy con --no-verify-jwt (come send-push e live-reminders): l'identità è
// verificata qui dentro. La chiave Anthropic resta un secret della funzione e
// non compare mai in risposte o log.
import { type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { CORS, json, adminClient, HttpError } from '../_shared/http.ts'
import {
  loadConfig, localNow, spend, tick, createRunAndJobs, advanceJob, lazyAnthropic,
  cancelJob, retryJob, checkWebAccess, listModels, importResearch,
} from './engine.ts'

// deno-lint-ignore no-explicit-any
type Any = any

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

function background(p: Promise<unknown>) {
  const guarded = p.catch(e => console.error('research-engine background:', e instanceof Error ? e.message : String(e)))
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(guarded)
}

function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// null = chiave di servizio (nessun utente).
async function requireAdmin(admin: SupabaseClient, req: Request): Promise<string | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'Non autenticato')
  const serviceKeys = [Deno.env.get('SERVICE_ROLE_KEY'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')].filter((k): k is string => !!k)
  if (serviceKeys.some(k => sameSecret(token, k))) return null
  const { data: { user }, error } = await admin.auth.getUser(token)
  if (error || !user) throw new HttpError(401, 'Token non valido')
  const { data: profile } = await admin.from('profiles').select('role, roles').eq('id', user.id).maybeSingle()
  const roles: string[] = Array.isArray(profile?.roles) ? profile.roles : []
  const isAdmin = profile?.role === 'admin' || roles.some(r => String(r).toLowerCase() === 'admin')
  if (!isAdmin) throw new HttpError(403, 'Riservato agli amministratori')
  return user.id
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = (v: unknown, field: string): string => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, `${field} non valido`)
  return v
}

// Invia subito i lavori appena creati (senza aspettare il prossimo tick).
async function kickJobs(admin: SupabaseClient, ids: string[]) {
  if (!ids.length) return
  const cfg = await loadConfig(admin)
  const client = lazyAnthropic()
  for (const id of ids.slice(0, 3)) await advanceJob(client, admin, cfg, id)
}

async function activeJobs(admin: SupabaseClient): Promise<number> {
  const { count } = await admin.from('research_jobs').select('id', { count: 'exact', head: true })
    .in('state', ['queued', 'researching', 'structuring'])
  return count ?? 0
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405)

  const admin = adminClient()
  let body: Any
  try { body = await req.json() } catch { return json({ error: 'JSON non valido' }, 400) }

  try {
    // ── Cron ────────────────────────────────────────────────────────────────
    if (typeof body?.tick === 'string') {
      const { data: ok, error } = await admin.rpc('research_claim_tick', { p_nonce: body.tick })
      if (error || ok !== true) return json({ error: 'Tick non valido' }, 401)
      background(tick(admin))
      return json({ ok: true }, 202)
    }

    // ── Pannello admin ──────────────────────────────────────────────────────
    const userId = await requireAdmin(admin, req)
    const action = String(body?.action ?? '')

    switch (action) {
      case 'status': {
        const cfg = await loadConfig(admin)
        const sp = await spend(admin)
        return json({
          spend: sp,
          budget: { daily: cfg.daily_budget_usd, monthly: cfg.monthly_budget_usd },
          local: localNow(cfg.timezone || 'Europe/Malta'),
          active_jobs: await activeJobs(admin),
          api_key: !!Deno.env.get('ANTHROPIC_API_KEY'),
          ai_enabled: cfg.ai_enabled,
        })
      }

      case 'run_now': {
        if (await activeJobs(admin) >= 6) throw new HttpError(409, 'Ci sono già troppi lavori in corso: attendi che si concludano.')
        const cfg = await loadConfig(admin)
        if (!cfg.ai_enabled && body?.monitoring !== true) {
          throw new HttpError(409, 'Ricerca con AI spenta: le nuove ricerche si preparano nella sessione interna. Qui puoi lanciare solo i controlli gratuiti delle regole.')
        }
        const count = Math.max(1, Math.min(Number(body?.count ?? 1) || 1, 3))
        const topicId = body?.topic_id ? uuid(body.topic_id, 'topic_id') : null
        const { date } = localNow(cfg.timezone || 'Europe/Malta')
        const res = await createRunAndJobs(admin, cfg, 'manual', date, {
          count, topicId, monitoring: body?.monitoring === true, userId,
        })
        background(kickJobs(admin, res.jobs))
        return json(res)
      }

      case 'deepen': {
        const articleId = uuid(body?.article_id, 'article_id')
        const notes = typeof body?.notes === 'string' ? body.notes.slice(0, 2000) : null
        const { data: art } = await admin.from('research_articles').select('id, title, mechanism_id').eq('id', articleId).maybeSingle()
        if (!art) throw new HttpError(404, 'Ricerca non trovata')
        const { data: topic, error } = await admin.from('research_topics').insert({
          title: `Approfondimento: ${art.title}`.slice(0, 300), notes, mode: 'deepening',
          target_article_id: art.id, target_mechanism_id: art.mechanism_id, priority: 100, requested_by: userId,
        }).select('id').single()
        if (error) throw new Error(error.message)
        if (body?.queue_only === true) return json({ topic_id: topic.id, queued: true })
        const cfg = await loadConfig(admin)
        // Con la ricerca AI spenta l'approfondimento resta in coda: lo svolge
        // la sessione interna (lo trova nel file di stato).
        if (!cfg.ai_enabled) return json({ topic_id: topic.id, queued: true, note: 'Ricerca con AI spenta: approfondimento in coda per la sessione interna.' })
        const { date } = localNow(cfg.timezone || 'Europe/Malta')
        const res = await createRunAndJobs(admin, cfg, 'manual', date, { count: 1, topicId: topic.id, userId })
        background(kickJobs(admin, res.jobs))
        return json({ topic_id: topic.id, ...res })
      }

      case 'advance': {
        const report = await tick(admin, { force: true })
        return json(report)
      }

      case 'cancel_job':
        await cancelJob(admin, uuid(body?.job_id, 'job_id'))
        return json({ ok: true })

      case 'retry_job':
        await retryJob(admin, uuid(body?.job_id, 'job_id'))
        return json({ ok: true })

      case 'models':
        return json({ models: await listModels() })

      // Ricerche interne preparate senza API (supabase/research-seed): nessun
      // costo, entrano in revisione. Il pannello invia pochi elementi per volta.
      case 'import': {
        const bundle = body?.bundle
        if (!Array.isArray(bundle?.items) || bundle.items.length > 10) throw new HttpError(400, 'Invia da 1 a 10 ricerche per volta')
        const cfg = await loadConfig(admin)
        return json(await importResearch(admin, cfg, userId, bundle))
      }

      case 'check_web': {
        const cfg = await loadConfig(admin)
        return json(await checkWebAccess(admin, cfg))
      }

      default:
        throw new HttpError(400, 'Azione sconosciuta')
    }
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status)
    const message = e instanceof Error ? e.message : String(e)
    console.error('research-engine:', message)
    return json({ error: message.slice(0, 500) }, 500)
  }
})
