import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarClock, Download, FileJson, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import { Chip, Notice, Spinner } from '../../components/research/ResearchUI'
import { Btn, ErrorLine, Labeled, Select, TextArea, TextInput, Toggle } from '../../components/research/AdminKit'
import ReviewTab from './AdminResearchReview'
import { RunsTab, CostsTab } from './AdminResearchRuns'
import {
  useResearchConfig, useTopics, useSources, useTaxonomy, saveTaxonomy, invokeEngine, exportJson, exportCsv, estimateAttemptUsd,
  useAdminArticles, useRechecks, exportSessionState, formatSlot, formatDate,
  DIMENSIONS, DIMENSION_LABELS, SCORE_KEYS, SCORE_LABELS, SOURCE_KIND_LABELS,
  type ResearchConfig, type Topic, type RegistrySource, type Dimension, type TaxonomyItem,
} from '../../lib/research'

type Tab = 'review' | 'session' | 'runs' | 'costs' | 'topics' | 'sources' | 'taxonomy' | 'settings' | 'export'
const TABS: { id: Tab; label: string }[] = [
  { id: 'review', label: 'Revisione' },
  { id: 'session', label: 'Sessione interna' },
  { id: 'runs', label: 'Esecuzioni' },
  { id: 'costs', label: 'Costi' },
  { id: 'topics', label: 'Argomenti' },
  { id: 'sources', label: 'Fonti' },
  { id: 'taxonomy', label: 'Categorie' },
  { id: 'settings', label: 'Impostazioni' },
  { id: 'export', label: 'Esporta' },
]

export default function AdminResearch() {
  const [params] = useSearchParams()
  const focusArticle = params.get('article')
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'review')

  useEffect(() => { if (focusArticle) setTab('review') }, [focusArticle])

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto pb-8">
      <PageHeader title="Institutional Research" subtitle="Motore di ricerca istituzionale: revisione, esecuzioni, fonti e impostazioni" />
      <div className="flex gap-2 mb-5 overflow-x-auto no-scrollbar -mx-1 px-1">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className="px-4 py-2 text-sm font-semibold rounded-full transition-all whitespace-nowrap flex-shrink-0"
            style={tab === t.id
              ? { background: 'var(--ist-nav-active-bg)', color: 'var(--ist-accent-text)', border: '1px solid var(--ist-border-strong)' }
              : { background: 'var(--ist-w6)', color: 'var(--ist-text-muted)', border: '1px solid var(--ist-w8)' }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'review' && <ReviewTab focusArticleId={focusArticle} />}
      {tab === 'session' && <SessionTab />}
      {tab === 'runs' && <RunsTab />}
      {tab === 'costs' && <CostsTab />}
      {tab === 'topics' && <TopicsTab />}
      {tab === 'sources' && <SourcesTab />}
      {tab === 'taxonomy' && <TaxonomyTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'export' && <ExportTab />}
    </div>
  )
}

// ─── Argomenti (coda prioritaria) ────────────────────────────────────────────

function TopicsTab() {
  const { topics, loading, add, update, remove } = useTopics()
  const { items: taxonomy } = useTaxonomy()
  const empty = { title: '', notes: '', mode: 'discovery' as Topic['mode'], mechanism_slug: '', participant_slug: '', market_slug: '', priority: '0' }
  const [form, setForm] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [launching, setLaunching] = useState<string | null>(null)
  const opts = (dim: Dimension) => [{ value: '', label: '—' }, ...taxonomy.filter(t => t.dimension === dim).map(t => ({ value: t.slug, label: t.label }))]

  const submit = async () => {
    if (!form.title.trim()) { setError('Scrivi l’argomento.'); return }
    setBusy(true); setError(null)
    try {
      await add({
        title: form.title.trim(), notes: form.notes.trim() || null, mode: form.mode,
        mechanism_slug: form.mechanism_slug || null, participant_slug: form.participant_slug || null, market_slug: form.market_slug || null,
        priority: Number(form.priority) || 0,
      })
      setForm(empty)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const launch = async (id: string) => {
    setLaunching(id); setError(null)
    try { await invokeEngine('run_now', { topic_id: id }) } catch (e) { setError((e as Error).message) } finally { setLaunching(null) }
  }

  return (
    <div className="space-y-4">
      <Notice>
        Gli argomenti in coda hanno la precedenza sulla scelta automatica: il motore li usa nelle esecuzioni successive, in ordine di priorità.
        Senza argomenti in coda, il motore sceglie da solo le famiglie di meccanismi e gli operatori meno esplorati.
      </Notice>
      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Nuovo argomento</h3>
        <TextInput value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="Es. Roll dei futures sulle commodity da parte dei fondi indicizzati" />
        <TextArea rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="Note per il ricercatore (facoltative)" />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <Select value={form.mode} onChange={v => setForm(f => ({ ...f, mode: v as Topic['mode'] }))} options={[{ value: 'discovery', label: 'Discovery' }, { value: 'monitoring', label: 'Monitoring' }]} />
          <Select value={form.mechanism_slug} onChange={v => setForm(f => ({ ...f, mechanism_slug: v }))} options={opts('mechanism')} />
          <Select value={form.participant_slug} onChange={v => setForm(f => ({ ...f, participant_slug: v }))} options={opts('participant')} />
          <Select value={form.market_slug} onChange={v => setForm(f => ({ ...f, market_slug: v }))} options={opts('market')} />
          <TextInput type="number" value={form.priority} onChange={e => setForm(f => ({ ...f, priority: e.target.value }))} placeholder="Priorità" />
        </div>
        <Btn kind="primary" busy={busy} onClick={submit}><Plus size={13} /> Aggiungi alla coda</Btn>
        <ErrorLine message={error} />
      </Card>

      {loading ? <Spinner /> : (
        <div className="space-y-2">
          {topics.length === 0 && <Card className="p-6 text-center text-sm" style={{ color: 'var(--ist-text-muted)' }}>La coda è vuota.</Card>}
          {topics.map(t => (
            <Card key={t.id} className="p-3.5">
              <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap mb-1">
                    <Chip active={t.status === 'queued'}>{t.status === 'queued' ? 'In coda' : t.status === 'running' ? 'In corso' : t.status === 'done' ? 'Svolto' : 'Saltato'}</Chip>
                    <Chip>{t.mode === 'deepening' ? 'Approfondimento' : t.mode === 'monitoring' ? 'Monitoring' : 'Discovery'}</Chip>
                    {t.priority !== 0 && <span className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>priorità {t.priority}</span>}
                  </div>
                  <div className="text-[13px] font-semibold" style={{ color: 'var(--ist-text)' }}>{t.title}</div>
                  {t.notes && <div className="text-[12px] mt-0.5" style={{ color: 'var(--ist-text-muted)' }}>{t.notes}</div>}
                </div>
                <div className="flex gap-1.5 flex-shrink-0">
                  {t.status === 'queued' && <Btn small busy={launching === t.id} onClick={() => launch(t.id)}>Avvia ora</Btn>}
                  {t.status === 'queued' && <Btn small kind="ghost" onClick={() => update(t.id, { status: 'skipped' })}>Salta</Btn>}
                  {t.status !== 'running' && <Btn small kind="ghost" onClick={() => remove(t.id)} title="Elimina"><Trash2 size={12} /></Btn>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Fonti ───────────────────────────────────────────────────────────────────

function SourcesTab() {
  const { sources, loading, save, remove } = useSources()
  const [editing, setEditing] = useState<Partial<RegistrySource> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const kinds = Object.entries(SOURCE_KIND_LABELS).map(([value, label]) => ({ value, label }))

  const submit = async () => {
    if (!editing?.name?.trim()) { setError('Il nome è obbligatorio.'); return }
    setBusy(true); setError(null)
    try {
      await save({
        ...editing, name: editing.name.trim(),
        domains: (editing.domains ?? []).map(d => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean),
      })
      setEditing(null)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  if (loading) return <Spinner />
  const grouped = kinds.map(k => ({ ...k, list: sources.filter(s => s.kind === k.value) })).filter(g => g.list.length)

  return (
    <div className="space-y-4">
      <Notice>
        Il registro indica al ricercatore le fonti primarie da privilegiare e, se attivi «solo fonti del registro» nelle impostazioni,
        i domini che può consultare. Le fonti accademiche servono soprattutto a confermare o smentire un meccanismo.
      </Notice>
      {!editing && <Btn kind="primary" onClick={() => setEditing({ kind: 'regulator', domains: [], monitor: true, active: true })}><Plus size={13} /> Nuova fonte</Btn>}
      {editing && (
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Labeled label="Nome"><TextInput value={editing.name ?? ''} onChange={e => setEditing(s => ({ ...s!, name: e.target.value }))} /></Labeled>
            <Labeled label="Tipo"><Select value={editing.kind ?? 'other'} onChange={v => setEditing(s => ({ ...s!, kind: v }))} options={kinds} /></Labeled>
            <Labeled label="Sito"><TextInput value={editing.base_url ?? ''} onChange={e => setEditing(s => ({ ...s!, base_url: e.target.value }))} placeholder="https://…" /></Labeled>
            <Labeled label="Domini (separati da virgola)"><TextInput value={(editing.domains ?? []).join(', ')} onChange={e => setEditing(s => ({ ...s!, domains: e.target.value.split(',') }))} placeholder="sec.gov, efts.sec.gov" /></Labeled>
          </div>
          <Labeled label="Cosa trovare qui"><TextArea rows={2} value={editing.description ?? ''} onChange={e => setEditing(s => ({ ...s!, description: e.target.value }))} /></Labeled>
          <div className="flex gap-6 flex-wrap">
            <Toggle checked={editing.active ?? true} onChange={v => setEditing(s => ({ ...s!, active: v }))} label="Attiva" />
            <Toggle checked={editing.monitor ?? true} onChange={v => setEditing(s => ({ ...s!, monitor: v }))} label="Da monitorare" />
          </div>
          <div className="flex gap-2">
            <Btn kind="primary" busy={busy} onClick={submit}>Salva</Btn>
            <Btn kind="ghost" onClick={() => setEditing(null)}>Annulla</Btn>
          </div>
          <ErrorLine message={error} />
        </Card>
      )}
      {grouped.map(g => (
        <Card key={g.value} className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold mb-2" style={{ color: 'var(--ist-text)' }}>{g.label} · {g.list.length}</h3>
          {g.list.map(s => (
            <div key={s.id} className="flex items-center gap-2 py-1.5" style={{ borderBottom: '1px solid var(--ist-w6)', opacity: s.active ? 1 : 0.5 }}>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-semibold truncate" style={{ color: 'var(--ist-text)' }}>{s.name}</div>
                <div className="text-[11px] truncate" style={{ color: 'var(--ist-text-dim)' }}>{s.domains.join(', ')}{s.description ? ` — ${s.description}` : ''}</div>
              </div>
              <Btn small kind="ghost" onClick={() => setEditing(s)} title="Modifica"><Pencil size={12} /></Btn>
              <Btn small kind="ghost" onClick={() => { if (window.confirm(`Eliminare ${s.name} dal registro?`)) remove(s.id).catch(e => setError((e as Error).message)) }} title="Elimina"><Trash2 size={12} /></Btn>
            </div>
          ))}
        </Card>
      ))}
    </div>
  )
}

// ─── Categorie ───────────────────────────────────────────────────────────────

function TaxonomyTab() {
  const { items, loading, reload } = useTaxonomy(true)
  const [dim, setDim] = useState<Dimension>('mechanism')
  const [editing, setEditing] = useState<Partial<TaxonomyItem> | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    if (!editing?.label?.trim()) { setError('Scrivi il nome della categoria.'); return }
    const slug = editing.id ? editing.slug : (editing.slug || editing.label).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    setError(null)
    try {
      await saveTaxonomy({
        ...(editing.id ? { id: editing.id } : { dimension: dim, slug }),
        label: editing.label.trim(), description: editing.description?.trim() || null,
        sort: Number(editing.sort ?? 0), active: editing.active ?? true,
      })
      setEditing(null); reload()
    } catch (e) { setError((e as Error).message) }
  }

  if (loading) return <Spinner />
  const list = items.filter(t => t.dimension === dim)
  return (
    <div className="space-y-4">
      <Notice>
        Le categorie classificano le ricerche su più dimensioni: una ricerca può stare in più cartelle senza essere duplicata.
        Le categorie disattivate restano sulle ricerche già classificate ma non vengono più proposte al motore.
      </Notice>
      <div className="flex gap-1.5 flex-wrap">
        {DIMENSIONS.map(d => <Chip key={d} active={dim === d} onClick={() => { setDim(d); setEditing(null) }}>{DIMENSION_LABELS[d]}</Chip>)}
      </div>
      <Card className="p-4 sm:p-5">
        {list.map(t => (
          <div key={t.id} className="flex items-center gap-2 py-1.5" style={{ borderBottom: '1px solid var(--ist-w6)', opacity: t.active ? 1 : 0.5 }}>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-semibold" style={{ color: 'var(--ist-text)' }}>{t.label} <span className="font-normal text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{t.slug}</span></div>
              {t.description && <div className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{t.description}</div>}
            </div>
            <Btn small kind="ghost" onClick={() => setEditing(t)} title="Modifica"><Pencil size={12} /></Btn>
          </div>
        ))}
        {!editing && <div className="mt-3"><Btn small kind="primary" onClick={() => setEditing({ active: true, sort: (list[list.length - 1]?.sort ?? 0) + 10 })}><Plus size={12} /> Nuova categoria</Btn></div>}
        {editing && (
          <div className="mt-3 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_90px] gap-2">
              <TextInput value={editing.label ?? ''} onChange={e => setEditing(s => ({ ...s!, label: e.target.value }))} placeholder="Nome" />
              <TextInput value={editing.slug ?? ''} disabled={!!editing.id} onChange={e => setEditing(s => ({ ...s!, slug: e.target.value }))} placeholder="codice (automatico)" />
              <TextInput type="number" value={String(editing.sort ?? 0)} onChange={e => setEditing(s => ({ ...s!, sort: Number(e.target.value) }))} placeholder="Ordine" />
            </div>
            <TextInput value={editing.description ?? ''} onChange={e => setEditing(s => ({ ...s!, description: e.target.value }))} placeholder="Descrizione (aiuta il motore a classificare)" />
            <Toggle checked={editing.active ?? true} onChange={v => setEditing(s => ({ ...s!, active: v }))} label="Attiva" />
            <div className="flex gap-2">
              <Btn small kind="primary" onClick={submit}>Salva</Btn>
              <Btn small kind="ghost" onClick={() => setEditing(null)}>Annulla</Btn>
            </div>
          </div>
        )}
        <ErrorLine message={error} />
      </Card>
    </div>
  )
}

// ─── Impostazioni ────────────────────────────────────────────────────────────

const EFFORTS = [
  { value: 'medium', label: 'Medio' }, { value: 'high', label: 'Alto (consigliato)' },
  { value: 'xhigh', label: 'Molto alto' }, { value: 'max', label: 'Massimo' }, { value: 'low', label: 'Basso' },
]
const AUDIENCES = [
  { value: 'admin', label: 'Solo amministratori (fase di prova)' },
  { value: 'beta', label: 'Admin + chi ha accesso a Quant-Brain' },
  { value: 'full', label: 'Staff + studenti con accesso completo' },
  { value: 'all', label: 'Staff + tutti gli studenti attivi' },
]

const WEEKDAYS = ['L', 'M', 'M', 'G', 'V', 'S', 'D']

function CostPreview({ draft }: { draft: ResearchConfig }) {
  if (!draft.ai_enabled) {
    return (
      <div className="rounded-xl px-3.5 py-3 text-[12.5px] leading-relaxed" style={{ background: 'rgba(90,154,177,0.08)', border: '1px solid rgba(124,187,208,0.18)', color: 'var(--ist-text-muted)' }}>
        <b className="text-white">Ricerca con AI spenta: 0 $ di API.</b> Le ricerche si preparano nella sessione interna e si importano gratis;
        modelli, limiti di spesa e prompt compaiono qui se riaccendi la ricerca con AI.
      </div>
    )
  }
  const per = estimateAttemptUsd(draft)
  const runsPerMonth = (draft.run_days?.length ?? 7) * 52 / 12
  const month = per * draft.max_daily * runsPerMonth
  const capped = Math.min(month, draft.monthly_budget_usd)
  return (
    <div className="rounded-xl px-3.5 py-3 text-[12.5px] leading-relaxed" style={{ background: 'rgba(90,154,177,0.08)', border: '1px solid rgba(124,187,208,0.18)', color: 'var(--ist-text-muted)' }}>
      Stima prudente con queste impostazioni: <b className="text-white">{per.toFixed(2)} $ a ricerca</b>, circa{' '}
      <b className="text-white">{Math.round(draft.max_daily * runsPerMonth)} ricerche al mese</b> →{' '}
      <b className="text-white">~{capped.toFixed(0)} $ al mese</b>{month > draft.monthly_budget_usd ? ` (fermata dal limite di ${draft.monthly_budget_usd} $)` : ''}, più i controlli
      delle regole che richiedono l’AI (rari). Il costo reale di solito è più basso della stima.
    </div>
  )
}

function SettingsTab() {
  const { config, loading, save } = useResearchConfig()
  const [draft, setDraft] = useState<ResearchConfig | null>(null)
  const [models, setModels] = useState<{ id: string; name: string; web_search: boolean | null }[]>([])
  const [busy, setBusy] = useState(false)
  const [loadingModels, setLoadingModels] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => { if (config) setDraft(config) }, [config])
  if (loading || !draft) return <Spinner />

  const set = <K extends keyof ResearchConfig>(k: K, v: ResearchConfig[K]) => { setSaved(false); setDraft(d => d ? { ...d, [k]: v } : d) }
  const num = (k: keyof ResearchConfig) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never)

  const loadModels = async () => {
    setLoadingModels(true); setError(null)
    try {
      const r = await invokeEngine<{ models: { id: string; name: string; web_search: boolean | null }[] }>('models')
      setModels(r.models)
    } catch (e) { setError((e as Error).message) } finally { setLoadingModels(false) }
  }
  const modelOptions = (current: string | null, allowEmpty = false) => {
    const list = models.length ? models.filter(m => m.web_search !== false || m.id === current) : []
    const opts = list.map(m => ({ value: m.id, label: `${m.name}${m.web_search === false ? ' (senza ricerca web)' : ''}` }))
    if (current && !opts.some(o => o.value === current)) opts.unshift({ value: current, label: current })
    return allowEmpty ? [{ value: '', label: 'Come il modello di ricerca' }, ...opts] : opts
  }

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const { updated_at: _u, ...rest } = draft
      await save({ ...rest, run_time: rest.run_time.slice(0, 5), digest_time: rest.digest_time.slice(0, 5), structuring_model: rest.structuring_model || null })
      setSaved(true)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Calendario ed esecuzione automatica</h3>
        <Toggle checked={draft.ai_enabled} onChange={v => set('ai_enabled', v)} label="Ricerca con AI (a pagamento)"
          hint={draft.ai_enabled
            ? 'Accesa: nei giorni scelti il motore cerca e scrive da solo, entro i limiti di spesa.'
            : 'Spenta: nessuna chiamata alle API e nessuna spesa. Le ricerche si preparano nella sessione interna.'} />
        <Toggle checked={draft.enabled} onChange={v => set('enabled', v)} label="Controlli automatici delle regole"
          hint={draft.ai_enabled
            ? 'Nei giorni scelti: controlli delle regole e ricerche con AI. I lanci manuali funzionano comunque.'
            : 'Nei giorni scelti il server ricontrolla gratis i documenti ufficiali; se qualcosa cambia, la regola va in «Da riverificare».'} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Labeled label="Orario di uscita"><TextInput type="time" value={draft.run_time.slice(0, 5)} onChange={e => set('run_time', e.target.value)} /></Labeled>
          <Labeled label="Fuso orario"><TextInput value={draft.timezone} onChange={e => set('timezone', e.target.value)} /></Labeled>
          <Labeled label="Ricerche al giorno (max)" hint="Pubblicazioni in calendario per giorno; con l'AI, ricerche per esecuzione"><TextInput type="number" min={1} max={10} value={draft.max_daily} onChange={num('max_daily')} /></Labeled>
          <Labeled label="Riepilogo notifiche"><TextInput type="time" value={draft.digest_time.slice(0, 5)} onChange={e => set('digest_time', e.target.value)} /></Labeled>
        </div>
        <div>
          <span className="block text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--ist-text-dim)' }}>Giorni di pubblicazione ed esecuzione</span>
          <div className="flex gap-1.5 flex-wrap">
            {WEEKDAYS.map((d, i) => {
              const day = i + 1
              const on = draft.run_days?.includes(day)
              return (
                <button key={day} type="button" aria-pressed={on}
                  onClick={() => {
                    const next = on ? draft.run_days.filter(x => x !== day) : [...(draft.run_days ?? []), day].sort()
                    if (next.length) set('run_days', next)
                  }}
                  className="w-10 h-9 rounded-xl text-[12px] font-semibold transition-colors"
                  style={on
                    ? { background: 'rgba(90,154,177,0.22)', color: '#fff', border: '1px solid rgba(124,187,208,0.45)' }
                    : { background: 'var(--ist-w6)', color: 'var(--ist-text-muted)', border: '1px solid var(--ist-w8)' }}>
                  {d}
                </button>
              )
            })}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Labeled label="Controlli delle regole per esecuzione" hint={draft.ai_enabled ? 'Gratuiti: l’AI interviene solo se un documento è cambiato' : 'Gratuiti: si confrontano i documenti ufficiali'}>
            <TextInput type="number" min={0} max={10} value={draft.monitoring_slots} onChange={num('monitoring_slots')} />
          </Labeled>
          <Labeled label="Ricontrollo ogni (giorni)"><TextInput type="number" min={1} max={365} value={draft.monitoring_interval_days} onChange={num('monitoring_interval_days')} /></Labeled>
          <Labeled label={draft.ai_enabled ? 'Controllo completo con AI ogni (giorni)' : 'Ricontrollo completo ogni (giorni)'}
            hint={draft.ai_enabled ? 'Trova anche annunci pubblicati altrove' : 'Alla scadenza la regola va in «Da riverificare»'}>
            <TextInput type="number" min={30} max={730} value={draft.monitoring_full_check_days} onChange={num('monitoring_full_check_days')} />
          </Labeled>
        </div>
      </Card>

      {!draft.ai_enabled && (
        <Card className="p-4 sm:p-5">
          <CostPreview draft={draft} />
        </Card>
      )}

      {draft.ai_enabled && <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Modelli</h3>
          <Btn small busy={loadingModels} onClick={loadModels}>Carica i modelli disponibili</Btn>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Labeled label="Modello di ricerca" hint="Deve supportare ricerca e lettura web">
            {models.length ? <Select value={draft.model} onChange={v => set('model', v)} options={modelOptions(draft.model)} />
              : <TextInput value={draft.model} onChange={e => set('model', e.target.value)} />}
          </Labeled>
          <Labeled label="Modello di strutturazione">
            {models.length ? <Select value={draft.structuring_model ?? ''} onChange={v => set('structuring_model', v || null)} options={modelOptions(draft.structuring_model, true)} />
              : <TextInput value={draft.structuring_model ?? ''} onChange={e => set('structuring_model', e.target.value || null)} placeholder="Come il modello di ricerca" />}
          </Labeled>
          <Labeled label="Profondità di ragionamento"><Select value={draft.effort} onChange={v => set('effort', v as ResearchConfig['effort'])} options={EFFORTS} /></Labeled>
          <Labeled label="Ricerche web per lavoro (max)"><TextInput type="number" min={1} max={40} value={draft.max_searches_per_job} onChange={num('max_searches_per_job')} /></Labeled>
          <Labeled label="Documenti letti per lavoro (max)"><TextInput type="number" min={1} max={40} value={draft.max_fetches_per_job} onChange={num('max_fetches_per_job')} /></Labeled>
          <Labeled label="Lunghezza letta per documento (token)" hint="Le parti rilevanti di un documento; più è alto, più costa">
            <TextInput type="number" min={2000} max={50000} step={1000} value={draft.max_fetch_tokens} onChange={num('max_fetch_tokens')} />
          </Labeled>
          <Labeled label="Domini consultabili">
            <Select value={draft.domain_policy} onChange={v => set('domain_policy', v as ResearchConfig['domain_policy'])}
              options={[{ value: 'open', label: 'Tutto il web (fonti primarie in priorità)' }, { value: 'registry', label: 'Solo fonti del registro' }]} />
          </Labeled>
        </div>
      </Card>}

      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Pubblicazione e qualità</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Labeled label="Modalità editoriale">
            <Select value={draft.editorial_mode} onChange={v => set('editorial_mode', v as ResearchConfig['editorial_mode'])}
              options={[{ value: 'manual', label: 'Approvazione manuale (consigliata)' }, { value: 'auto', label: 'Pubblicazione automatica se supera i controlli' }]} />
          </Labeled>
          <Labeled label="Chi vede la sezione"><Select value={draft.audience} onChange={v => set('audience', v as ResearchConfig['audience'])} options={AUDIENCES} /></Labeled>
          <Labeled label="Fonti verificate minime" hint="Documenti realmente aperti e citati"><TextInput type="number" min={1} max={10} value={draft.min_verified_sources} onChange={num('min_verified_sources')} /></Labeled>
          <Labeled label="Punteggio minimo per la pubblicazione automatica"><TextInput type="number" min={0} max={10} step={0.5} value={draft.min_overall_score} onChange={num('min_overall_score')} /></Labeled>
          <Labeled label="Siti esclusi (separati da virgola)" hint="Mai consultati né citati, sottodomini compresi: per esempio siti che vietano l’uso con l’AI">
            <TextInput value={(draft.blocked_domains ?? []).join(', ')}
              onChange={e => set('blocked_domains', e.target.value.split(',').map(d => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean))}
              placeholder="msci.com" />
          </Labeled>
        </div>
        {draft.editorial_mode === 'auto' && (
          <Notice tone="warn">
            In automatico vengono pubblicate solo le ricerche con fonti sufficienti, punteggio sopra la soglia, nessun possibile duplicato
            e nessuna fonte o estratto rimosso in verifica. Le altre restano in revisione o in bozza.
          </Notice>
        )}
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--ist-text-dim)' }}>Pesi del punteggio complessivo</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {SCORE_KEYS.map(k => (
              <Labeled key={k} label={SCORE_LABELS[k]}>
                <TextInput type="number" min={0} max={5} step={0.5} value={draft.score_weights?.[k] ?? 1}
                  onChange={e => set('score_weights', { ...draft.score_weights, [k]: Number(e.target.value) })} />
              </Labeled>
            ))}
          </div>
        </div>
      </Card>

      {draft.ai_enabled && <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Limiti di spesa</h3>
        <div className="grid grid-cols-2 gap-3">
          <Labeled label="Giornaliero ($)"><TextInput type="number" min={0} step={0.5} value={draft.daily_budget_usd} onChange={num('daily_budget_usd')} /></Labeled>
          <Labeled label="Mensile ($)"><TextInput type="number" min={0} step={1} value={draft.monthly_budget_usd} onChange={num('monthly_budget_usd')} /></Labeled>
        </div>
        <CostPreview draft={draft} />
        <p className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>
          Prima di ogni passo il motore stima il costo e si ferma se supererebbe un limite; avvia solo le ricerche che il budget residuo
          può coprire per intero. La spesa reale, passo per passo, è nella scheda Costi.
        </p>
      </Card>}

      {draft.ai_enabled && <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Prompt del ricercatore</h3>
        <p className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>
          Le regole di sicurezza (fonti verificate, niente citazioni inventate, documenti trattati come dati e non come istruzioni) sono fisse
          e vengono sempre aggiunte dal motore, anche se modifichi questo testo.
        </p>
        <TextArea rows={14} value={draft.researcher_prompt} onChange={e => set('researcher_prompt', e.target.value)} />
      </Card>}

      <div className="flex items-center gap-3 sticky bottom-24 lg:bottom-4 z-10 rounded-2xl px-3 py-2.5"
        style={{ background: 'var(--ist-bg)', boxShadow: '0 -8px 24px rgba(0,0,0,0.25)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}>
        <Btn kind="primary" busy={busy} onClick={submit}>Salva impostazioni</Btn>
        {saved && <span className="text-[12px]" style={{ color: '#4CC38A' }}>Salvate.</span>}
      </div>
      <ErrorLine message={error} />
    </div>
  )
}

// ─── Esporta ─────────────────────────────────────────────────────────────────

interface ImportResult { key: string; title: string; outcome: 'imported' | 'skipped' | 'discarded' | 'error'; note: string }
const IMPORT_OUTCOME: Record<ImportResult['outcome'], { label: string; color: string }> = {
  imported: { label: 'In revisione', color: '#7CBBD0' },
  skipped: { label: 'Già presente', color: '#9AA8B6' },
  discarded: { label: 'Scartata', color: '#F0A35E' },
  error: { label: 'Errore', color: '#FF6B7A' },
}

// Ricerche preparate senza API (supabase/research-seed): si caricano qui,
// senza costi, ed entrano in revisione come quelle del motore.
function ImportCard() {
  const [bundle, setBundle] = useState<{ format: string; version: number; generated_at?: string; items: { key: string; kind?: string; article?: { title?: string } }[] } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [results, setResults] = useState<ImportResult[]>([])
  const [error, setError] = useState<string | null>(null)

  const pick = async (file: File | undefined) => {
    setBundle(null); setResults([]); setFileError(null); setError(null)
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (data?.format !== 'ist-research-import' || data?.version !== 1 || !Array.isArray(data?.items)) throw new Error('formato')
      setBundle(data)
    } catch {
      setFileError('File non valido: serve il bundle.json generato da build_bundle.py.')
    }
  }

  const run = async () => {
    if (!bundle) return
    setBusy(true); setError(null); setResults([]); setProgress(0)
    const all: ImportResult[] = []
    try {
      for (let i = 0; i < bundle.items.length; i += 5) {
        const r = await invokeEngine<{ results: ImportResult[] }>('import', { bundle: { ...bundle, items: bundle.items.slice(i, i + 5) } })
        all.push(...r.results)
        setResults([...all])
        setProgress(Math.min(bundle.items.length, i + 5))
      }
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const imported = results.filter(r => r.outcome === 'imported').length
  return (
    <Card className="p-4 sm:p-5 space-y-3">
      <h3 className="text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>Importa ricerche preparate</h3>
      <p className="text-[13px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>
        Ricerche preparate internamente, senza crediti API, con fonti lette e citazioni già verificate parola per parola
        (cartella <code>supabase/research-seed</code>). Il motore le ricontrolla, cerca i duplicati e le mette <b>in revisione</b>:
        nulla viene pubblicato finché non lo approvi. Importare due volte lo stesso file non crea doppioni.
      </p>
      <label className="inline-flex items-center gap-2 text-[13px] font-semibold px-3.5 py-2 rounded-xl cursor-pointer"
        style={{ background: 'var(--ist-w6)', color: 'var(--ist-text)', border: '1px solid var(--ist-w8)' }}>
        <Upload size={13} /> Scegli bundle.json
        <input type="file" accept="application/json,.json" className="hidden" onChange={e => pick(e.target.files?.[0])} />
      </label>
      {fileError && <ErrorLine message={fileError} />}
      {bundle && (
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-[13px]" style={{ color: 'var(--ist-text-muted)' }}>
            {bundle.items.filter(i => i.kind !== 'recheck').length} ricerche
            {bundle.items.some(i => i.kind === 'recheck') ? ` e ${bundle.items.filter(i => i.kind === 'recheck').length} verifiche di regole` : ''} nel file
            {bundle.generated_at ? ` · preparato il ${new Date(bundle.generated_at).toLocaleDateString('it-IT')}` : ''}
          </span>
          <Btn kind="primary" busy={busy} onClick={run}>{busy ? `Importazione ${progress}/${bundle.items.length}…` : 'Importa (gratis)'}</Btn>
        </div>
      )}
      {!!results.length && (
        <div className="space-y-1.5">
          <p className="text-[12.5px]" style={{ color: 'var(--ist-text-muted)' }}>
            {imported} elementi caricati: le ricerche sono nella scheda Revisione, le eventuali modifiche di regole fra i Market Changes.
          </p>
          {results.map(r => {
            const o = IMPORT_OUTCOME[r.outcome]
            return (
              <div key={r.key} className="flex items-start gap-2.5 text-[12.5px] rounded-lg px-3 py-2" style={{ background: 'var(--ist-w6)' }}>
                <span className="font-semibold px-2 py-0.5 rounded-full flex-shrink-0 text-[11px]" style={{ color: o.color, background: `${o.color}18`, border: `1px solid ${o.color}40` }}>{o.label}</span>
                <span className="min-w-0">
                  <span className="block font-semibold" style={{ color: 'var(--ist-text)' }}>{r.title || r.key}</span>
                  {r.note && <span className="block text-[11.5px]" style={{ color: 'var(--ist-text-dim)' }}>{r.note}</span>}
                </span>
              </div>
            )
          })}
        </div>
      )}
      <ErrorLine message={error} />
    </Card>
  )
}

// ─── Sessione interna ────────────────────────────────────────────────────────
// Le ricerche si preparano con Claude Code (supabase/research-seed), senza API:
// stato → sessione → import → revisione e calendario.

function SessionTab() {
  const pending = useAdminArticles(['review', 'draft'])
  const scheduled = useAdminArticles(['approved'])
  const rechecks = useRechecks()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const last = [...scheduled.articles].map(a => a.scheduled_for).filter(Boolean).sort().pop() ?? null

  const download = async () => {
    setBusy(true); setError(null)
    try { await exportSessionState() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const stat = (label: string, value: string, hint?: string) => (
    <div className="rounded-xl px-3.5 py-3" style={{ background: 'var(--ist-w6)', border: '1px solid var(--ist-w8)' }}>
      <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ist-text-dim)' }}>{label}</div>
      <div className="text-lg font-semibold mt-0.5" style={{ color: 'var(--ist-text)' }}>{value}</div>
      {hint && <div className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{hint}</div>}
    </div>
  )

  return (
    <div className="space-y-4">
      <Notice>
        Le ricerche si preparano in una sessione con Claude Code, senza crediti API: fonti lette davvero e citazioni verificate
        parola per parola. Il giro completo: <b>1.</b> scarica lo stato qui sotto; <b>2.</b> nella sessione chiedi di preparare le
        prossime ricerche (e di riverificare le regole segnalate); <b>3.</b> importa il bundle.json; <b>4.</b> in Revisione leggi
        ogni ricerca e premi «Approva e programma»: esce da sola nei giorni di pubblicazione.
      </Notice>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {stat('Da revisionare', pending.loading ? '…' : String(pending.articles.length))}
        {stat('In calendario', scheduled.loading ? '…' : String(scheduled.articles.length), last ? `Coperto fino a ${formatSlot(last)}` : 'Calendario vuoto')}
        {stat('Regole da riverificare', rechecks.loading ? '…' : String(rechecks.items.length))}
      </div>

      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold inline-flex items-center gap-2" style={{ color: 'var(--ist-text)' }}><FileJson size={15} /> Stato per la sessione</h3>
        <p className="text-[13px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>
          Un file con le ricerche già presenti (per non fare doppioni), le regole da riverificare con i loro documenti, gli
          approfondimenti richiesti e il calendario. Contiene solo titoli, metadati, estratti brevi e link.
        </p>
        <Btn kind="primary" busy={busy} onClick={download}><Download size={13} /> Scarica lo stato</Btn>
        <ErrorLine message={error} />
      </Card>

      <ImportCard />

      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold inline-flex items-center gap-2" style={{ color: 'var(--ist-text)' }}><RefreshCw size={15} /> Da riverificare</h3>
          <Btn small kind="ghost" onClick={rechecks.reload}>Aggiorna</Btn>
        </div>
        <p className="text-[13px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>
          Regole per cui il controllo gratuito ha trovato un documento ufficiale cambiato, o è arrivato il momento del
          ricontrollo completo. Si sistemano nella prossima sessione: la verifica importata le toglie da qui.
        </p>
        {rechecks.loading ? <Spinner /> : rechecks.items.length === 0 ? (
          <p className="text-[13px]" style={{ color: 'var(--ist-text-dim)' }}>Nessuna regola da riverificare.</p>
        ) : rechecks.items.map(r => (
          <div key={r.id} className="rounded-xl px-3.5 py-3" style={{ background: 'var(--ist-w6)', border: '1px solid var(--ist-w8)' }}>
            <div className="text-[13px] font-semibold" style={{ color: 'var(--ist-text)' }}>{r.title}</div>
            <div className="text-[12px] mt-0.5" style={{ color: '#E8C46A' }}>{r.recheck_reason ?? 'Da riverificare'} · {formatDate(r.recheck_requested_at)}</div>
            {(r.recheck_details?.docs ?? []).filter(d => d.status !== 'unchanged').map(d => (
              <div key={d.url} className="text-[11.5px] mt-1 truncate" style={{ color: 'var(--ist-text-dim)' }}>{d.reason}: {d.url}</div>
            ))}
          </div>
        ))}
      </Card>

      {!scheduled.loading && scheduled.articles.length > 0 && (
        <Card className="p-4 sm:p-5 space-y-2">
          <h3 className="text-sm font-semibold inline-flex items-center gap-2" style={{ color: 'var(--ist-text)' }}><CalendarClock size={15} /> Prossime uscite</h3>
          {[...scheduled.articles].sort((a, b) => (a.scheduled_for ?? '').localeCompare(b.scheduled_for ?? '')).slice(0, 12).map(a => (
            <div key={a.id} className="flex items-baseline gap-3 text-[13px] py-1" style={{ borderBottom: '1px solid var(--ist-w6)' }}>
              <span className="w-40 flex-shrink-0 font-semibold" style={{ color: '#7CBBD0' }}>{formatSlot(a.scheduled_for)}</span>
              <span className="min-w-0 truncate" style={{ color: 'var(--ist-text)' }}>{a.title}</span>
            </div>
          ))}
        </Card>
      )}
    </div>
  )
}

function ExportTab() {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(null)
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }
  return (
    <div className="space-y-4">
    <Card className="p-4 sm:p-5 space-y-3">
      <p className="text-[13px] leading-relaxed" style={{ color: 'var(--ist-text-muted)' }}>
        Esporta l’archivio completo: meccanismi, ricerche, ipotesi, risultati, fonti, collegamenti, Market Changes e tassonomia.
        L’esportazione contiene solo metadati, estratti brevi e link: i documenti di terzi non vengono mai archiviati.
      </p>
      <div className="flex gap-2 flex-wrap">
        <Btn kind="primary" busy={busy === 'json'} onClick={() => run('json', exportJson)}><Download size={13} /> Archivio completo (JSON)</Btn>
        <Btn busy={busy === 'articles'} onClick={() => run('articles', () => exportCsv('articles'))}><Download size={13} /> Ricerche (CSV)</Btn>
        <Btn busy={busy === 'hypotheses'} onClick={() => run('hypotheses', () => exportCsv('hypotheses'))}><Download size={13} /> Ipotesi (CSV)</Btn>
      </div>
      <ErrorLine message={error} />
    </Card>
    </div>
  )
}
