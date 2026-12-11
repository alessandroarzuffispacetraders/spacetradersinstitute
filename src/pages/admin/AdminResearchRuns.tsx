import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, Globe, Play, RefreshCw } from 'lucide-react'
import Card from '../../components/ui/Card'
import { Chip, Notice, Spinner } from '../../components/research/ResearchUI'
import { Btn, ErrorLine, Select, Stat, usd } from '../../components/research/AdminKit'
import {
  useJobs, useUsage, useTopics, invokeEngine, loadJobDetail, formatDate, JOB_STATE_LABELS, OUTCOME_LABELS,
  type ResearchJob,
} from '../../lib/research'

interface EngineStatus {
  spend: { today: number; month: number }
  budget: { daily: number; monthly: number }
  local: { date: string; time: string }
  active_jobs: number
  api_key: boolean
}

function useEngineStatus() {
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = async () => {
    try { setStatus(await invokeEngine<EngineStatus>('status')); setError(null) } catch (e) { setError((e as Error).message) }
  }
  useEffect(() => { load() }, [])
  return { status, error, reload: load }
}

// ─── Esecuzioni ──────────────────────────────────────────────────────────────

export function RunsTab() {
  const { jobs, runs, loading, reload } = useJobs()
  const { status, error: statusError, reload: reloadStatus } = useEngineStatus()
  const { topics } = useTopics()
  const [count, setCount] = useState('1')
  const [topicId, setTopicId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [web, setWeb] = useState<{ ok: boolean; fetch_ok: boolean; searches: number; fetches: number; results: { url: string; title: string | null }[]; cost_usd: number; model: string } | null>(null)

  const refresh = () => { reload(); reloadStatus() }
  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(null); setMsg(null)
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setBusy(null); refresh() }
  }

  const queued = topics.filter(t => t.status === 'queued')
  const active = jobs.filter(j => ['queued', 'researching', 'structuring'].includes(j.state))

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Stat label="Spesa oggi" value={status ? usd(status.spend.today) : '—'} sub={status ? `limite ${usd(status.budget.daily)}` : undefined} />
        <Stat label="Spesa del mese" value={status ? usd(status.spend.month) : '—'} sub={status ? `limite ${usd(status.budget.monthly)}` : undefined} />
        <Stat label="Lavori attivi" value={status?.active_jobs ?? active.length} sub="avanzano ogni 5 minuti" />
        <Stat label="Ora (Malta)" value={status?.local.time ?? '—'} sub={status?.local.date} />
      </div>
      {status && !status.api_key && <Notice tone="warn">La chiave Anthropic non risulta configurata nella funzione: il motore non può lavorare.</Notice>}
      <ErrorLine message={statusError} />

      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Lancio manuale</h3>
        <p className="text-[12px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>
          Ogni ricerca lavora in due passi (ricerca sul web, poi scheda strutturata) tramite l’API Batch di Anthropic, a metà prezzo.
          Di solito si conclude in 10–60 minuti; i limiti di spesa vengono controllati prima di ogni passo.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr_auto] gap-2 items-center">
          <Select value={count} onChange={setCount} options={[{ value: '1', label: '1 ricerca' }, { value: '2', label: '2 ricerche' }, { value: '3', label: '3 ricerche' }]} disabled={!!topicId} />
          <Select value={topicId} onChange={setTopicId}
            options={[{ value: '', label: 'Argomento scelto dal motore (aree meno esplorate)' }, ...queued.map(t => ({ value: t.id, label: `Dalla coda: ${t.title}` }))]} />
          <Btn kind="primary" busy={busy === 'run'} onClick={() => act('run', async () => {
            const r = await invokeEngine<{ jobs: string[]; note: string | null }>('run_now', { count: Number(count), topic_id: topicId || null })
            setMsg(r.jobs.length ? `Avviati ${r.jobs.length} lavori.` : `Nessun lavoro avviato${r.note ? `: ${r.note}` : ''}.`)
          })}><Play size={13} /> Avvia</Btn>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Btn busy={busy === 'advance'} onClick={() => act('advance', async () => { await invokeEngine('advance'); setMsg('Lavori aggiornati.') })}>
            <RefreshCw size={13} /> Controlla ora i lavori
          </Btn>
          <Btn busy={busy === 'web'} onClick={() => act('web', async () => { setWeb(await invokeEngine('check_web')) })}
            title="Una ricerca e una lettura web di prova (pochi centesimi)">
            <Globe size={13} /> Verifica accesso web
          </Btn>
        </div>
        {web && (
          <div className="rounded-xl px-3 py-2 text-[12px]" style={{ background: web.ok && web.fetch_ok ? 'rgba(76,195,138,0.08)' : 'rgba(255,107,122,0.08)', color: 'var(--ist-text-muted)' }}>
            {web.ok
              ? `Ricerca web attiva (${web.model}): ${web.searches} ricerca, ${usd(web.cost_usd)}. ` + (web.fetch_ok ? 'Lettura dei documenti attiva.' : 'Lettura dei documenti NON riuscita: senza di essa nessuna fonte può essere verificata.')
              : 'Il modello non ha eseguito ricerche web: controlla che gli strumenti web siano abilitati nella Console Anthropic.'}
            {web.results.slice(0, 2).map(r => <div key={r.url} className="truncate">{r.url}</div>)}
          </div>
        )}
        {msg && <p className="text-[12px]" style={{ color: '#4CC38A' }}>{msg}</p>}
        <ErrorLine message={error} />
      </Card>

      {loading ? <Spinner /> : (
        <>
          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] px-1" style={{ color: 'var(--ist-text-dim)' }}>Lavori</h3>
          {jobs.length === 0 && <Card className="p-6 text-center text-sm" style={{ color: 'var(--ist-text-muted)' }}>Nessun lavoro eseguito finora.</Card>}
          <div className="space-y-2">
            {jobs.map(j => <JobRow key={j.id} job={j} onChanged={refresh} />)}
          </div>

          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] px-1 pt-2" style={{ color: 'var(--ist-text-dim)' }}>Esecuzioni</h3>
          <Card className="p-2">
            {runs.length === 0 && <p className="p-3 text-sm" style={{ color: 'var(--ist-text-dim)' }}>Nessuna esecuzione.</p>}
            {runs.map(r => (
              <div key={r.id} className="flex items-center gap-3 px-3 py-2 text-[12px]" style={{ borderBottom: '1px solid var(--ist-w6)' }}>
                <span className="font-semibold w-24" style={{ color: 'var(--ist-text)' }}>{r.run_date}</span>
                <span className="w-24" style={{ color: 'var(--ist-text-muted)' }}>{r.trigger === 'schedule' ? 'Pianificata' : 'Manuale'}</span>
                <span className="w-20" style={{ color: r.status === 'skipped' || r.status === 'failed' ? '#E8C46A' : 'var(--ist-text-muted)' }}>
                  {r.status === 'running' ? 'In corso' : r.status === 'done' ? 'Conclusa' : r.status === 'skipped' ? 'Saltata' : 'Fallita'}
                </span>
                <span className="flex-1 truncate" style={{ color: 'var(--ist-text-dim)' }}>{r.note}</span>
              </div>
            ))}
          </Card>
        </>
      )}
    </div>
  )
}

function JobRow({ job: j, onChanged }: { job: ResearchJob; onChanged: () => void }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof loadJobDetail>>>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const activeState = ['queued', 'researching', 'structuring'].includes(j.state)
  const tone = j.state === 'failed' ? '#FF6B7A' : j.state === 'done' ? '#4CC38A' : activeState ? '#E8C46A' : 'var(--ist-text-dim)'

  const toggle = async () => {
    if (!open && !detail) setDetail(await loadJobDetail(j.id))
    setOpen(v => !v)
  }
  const act = async (action: 'cancel_job' | 'retry_job') => {
    setBusy(action); setError(null)
    try { await invokeEngine(action, { job_id: j.id }); onChanged() } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }
  const ev = detail?.evidence as { fetched?: { url: string; title: string | null }[]; declared?: { url: string; status: string; quote_check: string }[]; failed_fetches?: { url: string; error: string }[] } | null | undefined

  return (
    <Card className="p-3.5">
      <div className="flex items-start gap-3">
        <button type="button" onClick={toggle} className="flex-1 min-w-0 text-left">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-semibold" style={{ color: tone }}>{JOB_STATE_LABELS[j.state]}</span>
            <Chip>{j.mode === 'discovery' ? 'Discovery' : j.mode === 'monitoring' ? 'Monitoring' : 'Approfondimento'}</Chip>
            {j.outcome && <span className="text-[11px]" style={{ color: 'var(--ist-text-muted)' }}>{OUTCOME_LABELS[j.outcome] ?? j.outcome}</span>}
            <span className="text-[11px] ml-auto" style={{ color: 'var(--ist-text-dim)' }}>{formatDate(j.created_at)} · {usd(j.cost_usd)}</span>
          </div>
          <div className="mt-1 text-[13px] font-semibold truncate" style={{ color: 'var(--ist-text)' }}>{j.focus?.title ?? 'Argomento automatico'}</div>
          {j.outcome_note && <div className="mt-0.5 text-[12px] line-clamp-2" style={{ color: 'var(--ist-text-muted)' }}>{j.outcome_note}</div>}
          {j.error && j.state !== 'done' && <div className="mt-0.5 text-[11px] line-clamp-2" style={{ color: '#FF6B7A' }}>{j.error}{j.attempts ? ` (tentativi: ${j.attempts})` : ''}</div>}
        </button>
        <ChevronDown size={16} className={`mt-1 transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: 'var(--ist-text-dim)' }} />
      </div>
      <div className="mt-2 flex gap-2 flex-wrap">
        {j.article_id && <Btn small onClick={() => navigate(`/admin/research?article=${j.article_id}`)}>Vedi ricerca</Btn>}
        {activeState && <Btn small kind="danger" busy={busy === 'cancel_job'} onClick={() => act('cancel_job')}>Annulla</Btn>}
        {(j.state === 'failed' || j.state === 'cancelled') && <Btn small busy={busy === 'retry_job'} onClick={() => act('retry_job')}>Riprova</Btn>}
      </div>
      <ErrorLine message={error} />
      {open && detail && (
        <div className="mt-3 space-y-3 text-[12px]" style={{ color: 'var(--ist-text-muted)' }}>
          {ev?.fetched?.length ? (
            <div>
              <div className="font-semibold mb-1" style={{ color: 'var(--ist-text)' }}>Documenti aperti durante la ricerca ({ev.fetched.length})</div>
              {ev.fetched.map(f => <div key={f.url} className="truncate">{f.url}</div>)}
            </div>
          ) : null}
          {ev?.declared?.length ? (
            <div>
              <div className="font-semibold mb-1" style={{ color: 'var(--ist-text)' }}>Fonti dichiarate nel dossier</div>
              {ev.declared.map(d => (
                <div key={d.url} className="truncate">
                  <span style={{ color: d.status === 'fetched' ? '#4CC38A' : '#E8C46A' }}>{d.status === 'fetched' ? 'letta' : d.status === 'search_result' ? 'solo risultato di ricerca' : 'non consultata'}</span>
                  {d.quote_check === 'verified' ? ' · estratto verificato' : d.quote_check === 'not_found' ? ' · estratto non trovato' : ''} · {d.url}
                </div>
              ))}
            </div>
          ) : null}
          {ev?.failed_fetches?.length ? <div>Documenti non raggiungibili: {ev.failed_fetches.map(f => f.url).join(', ')}</div> : null}
          {detail.dossier && (
            <details>
              <summary className="cursor-pointer font-semibold" style={{ color: 'var(--ist-text)' }}>Dossier del ricercatore</summary>
              <pre className="mt-2 p-3 rounded-xl whitespace-pre-wrap text-[11px] leading-relaxed max-h-96 overflow-y-auto" style={{ background: 'rgba(0,0,0,0.2)' }}>{detail.dossier}</pre>
            </details>
          )}
        </div>
      )}
    </Card>
  )
}

// ─── Costi ───────────────────────────────────────────────────────────────────

const STEP_LABELS: Record<string, string> = { research: 'Ricerca', monitoring: 'Monitoring', structure: 'Strutturazione', check: 'Verifica accesso web' }

export function CostsTab() {
  const { rows, loading } = useUsage(62)
  const stats = useMemo(() => {
    const now = new Date()
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const byDay = new Map<string, number>()
    const byStep = new Map<string, { cost: number; n: number }>()
    let month = 0, tokensIn = 0, tokensOut = 0, searches = 0, fetches = 0
    for (const r of rows) {
      const d = r.created_at.slice(0, 10)
      byDay.set(d, (byDay.get(d) ?? 0) + Number(r.cost_usd))
      if (d.startsWith(monthKey)) {
        month += Number(r.cost_usd)
        tokensIn += r.input_tokens + r.cache_read_tokens + r.cache_write_tokens
        tokensOut += r.output_tokens
        searches += r.web_searches
        fetches += r.web_fetches
        const s = byStep.get(r.step) ?? { cost: 0, n: 0 }
        byStep.set(r.step, { cost: s.cost + Number(r.cost_usd), n: s.n + 1 })
      }
    }
    const days = [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 31)
    return { month, tokensIn, tokensOut, searches, fetches, byStep: [...byStep.entries()], days }
  }, [rows])

  if (loading) return <Spinner />
  const max = Math.max(0.01, ...stats.days.map(d => d[1]))

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Stat label="Costo del mese" value={usd(stats.month)} />
        <Stat label="Token in ingresso" value={(stats.tokensIn / 1000).toFixed(0) + 'k'} sub="mese corrente" />
        <Stat label="Token generati" value={(stats.tokensOut / 1000).toFixed(0) + 'k'} sub="mese corrente" />
        <Stat label="Ricerche / letture web" value={`${stats.searches} / ${stats.fetches}`} sub="10 $ ogni 1000 ricerche" />
      </div>
      <Notice>
        Costi stimati dal conteggio dei token restituito dall’API (prezzi Batch, metà del listino) più 0,01 $ per ogni ricerca web;
        la lettura delle pagine non ha costi aggiuntivi oltre ai token. La fattura reale resta quella della Console Anthropic.
      </Notice>
      <Card className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold mb-3" style={{ color: 'var(--ist-text)' }}>Per passo (mese corrente)</h3>
        {stats.byStep.length === 0 && <p className="text-sm" style={{ color: 'var(--ist-text-dim)' }}>Nessun costo registrato.</p>}
        {stats.byStep.map(([step, s]) => (
          <div key={step} className="flex items-center justify-between py-1.5 text-[13px]" style={{ borderBottom: '1px solid var(--ist-w6)' }}>
            <span style={{ color: 'var(--ist-text-muted)' }}>{STEP_LABELS[step] ?? step} · {s.n}</span>
            <span className="font-semibold" style={{ color: 'var(--ist-text)' }}>{usd(s.cost)}</span>
          </div>
        ))}
      </Card>
      <Card className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold mb-3" style={{ color: 'var(--ist-text)' }}>Per giorno</h3>
        {stats.days.length === 0 && <p className="text-sm" style={{ color: 'var(--ist-text-dim)' }}>Nessun costo registrato.</p>}
        <div className="space-y-1.5">
          {stats.days.map(([d, c]) => (
            <div key={d} className="flex items-center gap-3 text-[12px]">
              <span className="w-20 flex-shrink-0" style={{ color: 'var(--ist-text-muted)' }}>{d.slice(5)}</span>
              <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: 'var(--ist-w6)' }}>
                <div className="h-full rounded-full" style={{ width: `${(c / max) * 100}%`, background: 'linear-gradient(90deg, #286680, #5A9AB1)' }} />
              </div>
              <span className="w-16 text-right font-semibold" style={{ color: 'var(--ist-text)' }}>{usd(c)}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
