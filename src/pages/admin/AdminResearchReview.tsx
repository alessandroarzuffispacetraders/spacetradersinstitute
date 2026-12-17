import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, CalendarClock, ExternalLink, ShieldCheck } from 'lucide-react'
import Card from '../../components/ui/Card'
import { Chip, EditorialBadge, Notice, ScoreRing, Spinner, StatusBadge } from '../../components/research/ResearchUI'
import { Btn, ErrorLine, Labeled, Select, TextArea, TextInput, Toggle } from '../../components/research/AdminKit'
import ChangeCard from '../../components/research/ChangeCard'
import {
  useAdminArticles, useArticle, useMarketChanges, useTaxonomy, updateArticle, updateMarketChange, updateHypothesis,
  addResult, setArticleTags, invokeEngine, formatDate, scheduleArticle, formatSlot, useScheduledStock, DIMENSIONS, DIMENSION_LABELS, SCIENTIFIC_LABELS,
  HYPOTHESIS_LABELS, RELATION_LABELS, SQ_GROUPS, SQ_GROUP_LABELS, SQ_GROUP_SHORT, SQ_GROUP_HINTS, SQ_GROUP_COLORS, liveOf, articleGroups,
  type AdminArticle, type EditorialStatus, type ScientificStatus,
  type Hypothesis, type ArticleTag, type HypothesisStatus, type SqGroup,
} from '../../lib/research'

type Filter = 'pending' | 'scheduled' | 'published' | 'archived'
const FILTER_STATUSES: Record<Filter, EditorialStatus[]> = {
  pending: ['review', 'draft'],
  scheduled: ['approved'],
  published: ['published'],
  archived: ['archived', 'discarded'],
}

export default function ReviewTab({ focusArticleId }: { focusArticleId: string | null }) {
  const [filter, setFilter] = useState<Filter>(focusArticleId ? 'published' : 'pending')
  const { articles, loading, reload } = useAdminArticles(FILTER_STATUSES[filter])
  const { changes, reload: reloadChanges } = useMarketChanges(filter === 'pending' ? ['review', 'draft', 'approved'] : filter === 'published' ? ['published'] : filter === 'scheduled' ? [] : ['archived', 'discarded'])
  // Filtro «SpaceQuant»: ricerche con almeno un'ipotesi in quel gruppo.
  const [group, setGroup] = useState<SqGroup | 'all'>('all')
  const groupCount = (g: SqGroup) => articles.filter(a => articleGroups(a).includes(g)).length
  const shown = group === 'all' ? articles : articles.filter(a => articleGroups(a).includes(group))
  // In calendario: in ordine di uscita.
  const list = filter === 'scheduled'
    ? [...shown].sort((a, b) => (a.scheduled_for ?? '').localeCompare(b.scheduled_for ?? ''))
    : shown
  const [openId, setOpenId] = useState<string | null>(focusArticleId)
  // Scorta: con meno di una settimana di uscite è ora di preparare un nuovo lotto.
  const stock = useScheduledStock(articles)

  useEffect(() => { if (focusArticleId) setOpenId(focusArticleId) }, [focusArticleId])

  // Se l'articolo richiesto da URL non è nella lista corrente, prova le altre.
  useEffect(() => {
    if (!focusArticleId || loading) return
    if (!articles.some(a => a.id === focusArticleId) && filter === 'published') setFilter('pending')
  }, [focusArticleId, loading, articles, filter])

  return (
    <div className="space-y-4">
      <div className="flex gap-1.5 flex-wrap">
        <Chip active={filter === 'pending'} onClick={() => setFilter('pending')}>Da revisionare</Chip>
        <Chip active={filter === 'scheduled'} onClick={() => setFilter('scheduled')}>In calendario</Chip>
        <Chip active={filter === 'published'} onClick={() => setFilter('published')}>Pubblicate</Chip>
        <Chip active={filter === 'archived'} onClick={() => setFilter('archived')}>Archiviate e scartate</Chip>
      </div>
      {stock && (
        <Notice tone={stock.count < 7 ? 'warn' : 'info'}>
          <CalendarClock size={12} className="inline -mt-0.5 mr-1" />
          {stock.count === 0
            ? 'Nessuna ricerca in calendario: è ora di preparare un nuovo lotto.'
            : <>In calendario <b>{stock.count}</b> {stock.count === 1 ? 'ricerca' : 'ricerche'}, l'ultima esce {formatSlot(stock.last)}.
                {stock.count < 7 && ' Meno di una settimana di uscite: è ora di preparare un nuovo lotto.'}</>}
        </Notice>
      )}
      <div className="flex gap-1.5 flex-wrap items-center">
        <span className="text-[11px] font-bold uppercase tracking-[0.12em] mr-1" style={{ color: 'var(--ist-text-dim)' }}>SpaceQuant</span>
        <Chip active={group === 'all'} onClick={() => setGroup('all')}>Tutte</Chip>
        {SQ_GROUPS.map(g => (
          <Chip key={g} active={group === g} onClick={() => setGroup(g)}>{SQ_GROUP_LABELS[g]} · {groupCount(g)}</Chip>
        ))}
      </div>
      {group !== 'all' && (
        <Notice>{SQ_GROUP_HINTS[group]} Sono elencate le ricerche con almeno un’ipotesi in questo gruppo.</Notice>
      )}

      {filter === 'pending' && (
        <Notice>
          Le ricerche arrivano qui già verificate: ogni fonte è stata aperta e ogni estratto confrontato parola per parola con il documento.
          Leggile con «Apri», poi <b>Approva e programma</b>: la ricerca prende il primo giorno libero del calendario e
          si pubblica da sola. Lo stato «Validata» o «Confutata» si assegna solo da qui, dopo un test reale.
        </Notice>
      )}
      {filter === 'scheduled' && (
        <Notice>
          Ricerche approvate in attesa di uscita, nell'ordine in cui verranno pubblicate (giorni e orario sono nelle Impostazioni).
          «Togli dal calendario» la riporta in revisione e libera il suo giorno.
        </Notice>
      )}

      {changes.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] px-1" style={{ color: 'var(--ist-text-dim)' }}>Market Changes</h3>
          {changes.map(c => (
            <ChangeCard key={c.id} change={c} footer={
              <ChangeActions status={c.editorial_status} onSet={async s => { await updateMarketChange(c.id, { editorial_status: s }); reloadChanges() }} quality={c.quality} />
            } />
          ))}
        </div>
      )}

      {loading ? <Spinner /> : list.length === 0 ? (
        <Card className="p-6 text-center text-sm" style={{ color: 'var(--ist-text-muted)' }}>Nessuna ricerca in questo elenco.</Card>
      ) : (
        <div className="space-y-3">
          {list.map(a => (
            <ArticleRow key={a.id} a={a} open={openId === a.id} onToggle={() => setOpenId(openId === a.id ? null : a.id)} onChanged={reload} />
          ))}
        </div>
      )}
    </div>
  )
}

// Per ogni gruppo SpaceQuant, le ipotesi che ci rientrano (es. «Gruppo 1: H1, H2»);
// nel gruppo 2 sono segnate quelle che passano al gruppo 1 con una lista CSV.
function LiveLine({ a }: { a: AdminArticle }) {
  const byGroup = new Map<SqGroup, string[]>()
  for (const h of a.research_hypotheses ?? []) {
    const l = liveOf(h.live)
    if (!l?.group) continue
    byGroup.set(l.group, [...(byGroup.get(l.group) ?? []), l.csv_bridge ? `${h.code} (→ 1 con CSV)` : h.code])
  }
  if (!byGroup.size) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {SQ_GROUPS.filter(g => byGroup.has(g)).map(g => (
        <span key={g} className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
          style={{ color: SQ_GROUP_COLORS[g], background: `${SQ_GROUP_COLORS[g]}1F`, border: `1px solid ${SQ_GROUP_COLORS[g]}40` }}>
          {SQ_GROUP_SHORT[g]}: {byGroup.get(g)!.sort().join(', ')}
        </span>
      ))}
    </div>
  )
}

function ChangeActions({ status, onSet, quality }: { status: EditorialStatus; onSet: (s: EditorialStatus) => Promise<void>; quality: Record<string, unknown> }) {
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (s: EditorialStatus) => { setBusy(s); try { await onSet(s) } finally { setBusy(null) } }
  const blocked = (quality?.blocked_auto_publish as string[] | undefined) ?? []
  return (
    <div className="mt-4 pt-3 space-y-2" style={{ borderTop: '1px solid var(--ist-w8)' }}>
      <div className="flex items-center gap-2 flex-wrap">
        <EditorialBadge status={status} />
        <span className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>Fonti verificate: {String(quality?.verified_sources ?? 0)}</span>
      </div>
      {blocked.length > 0 && <p className="text-[11px]" style={{ color: '#E8C46A' }}>Da controllare: {blocked.join('; ')}</p>}
      <div className="flex gap-2 flex-wrap">
        {status !== 'published' && <Btn kind="primary" small busy={busy === 'published'} onClick={() => run('published')}>Pubblica</Btn>}
        {status === 'published' && <Btn small busy={busy === 'archived'} onClick={() => run('archived')}>Archivia</Btn>}
        {status !== 'discarded' && status !== 'published' && <Btn kind="danger" small busy={busy === 'discarded'} onClick={() => run('discarded')}>Scarta</Btn>}
      </div>
    </div>
  )
}

function ArticleRow({ a, open, onToggle, onChanged }: { a: AdminArticle; open: boolean; onToggle: () => void; onChanged: () => void }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deepen, setDeepen] = useState(false)
  const q = a.quality ?? {}

  const setStatus = async (s: EditorialStatus) => {
    setBusy(s); setError(null)
    try { await updateArticle(a.id, { editorial_status: s }); onChanged() } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }
  const schedule = async () => {
    setBusy('schedule'); setError(null)
    try { await scheduleArticle(a.id); onChanged() } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
            <EditorialBadge status={a.editorial_status} />
            <StatusBadge status={a.scientific_status} small />
            <Chip>{RELATION_LABELS[a.relation_type]}</Chip>
            <span className="text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{formatDate(a.created_at)}{a.version > 1 ? ` · v${a.version}` : ''}</span>
          </div>
          <h3 className="text-[15px] font-semibold leading-snug" style={{ color: 'var(--ist-text)' }}>{a.title}</h3>
          {a.summary && <p className="mt-1 text-[13px] leading-relaxed line-clamp-2" style={{ color: 'var(--ist-text-muted)' }}>{a.summary}</p>}

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--ist-text-muted)' }}>
            <span className="inline-flex items-center gap-1"><ShieldCheck size={12} /> Fonti verificate: <b style={{ color: 'var(--ist-text)' }}>{q.verified_sources ?? '—'}</b></span>
            {(q.removed_sources_count ?? 0) > 0 && <span>Fonti rimosse in verifica: {q.removed_sources_count}</span>}
            {(q.removed_excerpts ?? 0) > 0 && <span>Estratti rimossi: {q.removed_excerpts}</span>}
            {a.model && <span>Modello: {a.model}</span>}
          </div>
          {q.flags?.includes('possible_duplicate') && (
            <p className="mt-1.5 text-[11px] inline-flex items-center gap-1" style={{ color: '#F0A35E' }}>
              <AlertTriangle size={12} /> Possibile duplicato di un meccanismo già presente
              {q.duplicate_candidate && <span className="opacity-70">({q.duplicate_candidate.slice(0, 8)})</span>}
            </p>
          )}
          {(q.blocked_auto_publish?.length ?? 0) > 0 && a.editorial_status !== 'published' && (
            <p className="mt-1 text-[11px]" style={{ color: '#E8C46A' }}>Non pubblicabile in automatico: {q.blocked_auto_publish!.join('; ')}</p>
          )}
          {(q.score_notes?.length ?? 0) > 0 && <p className="mt-1 text-[11px]" style={{ color: 'var(--ist-text-dim)' }}>{q.score_notes!.join(' ')}</p>}
          <LiveLine a={a} />
          {a.editorial_status === 'approved' && (
            <p className="mt-2 text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ color: '#7CBBD0' }}>
              <CalendarClock size={13} /> {a.scheduled_for ? `Esce ${formatSlot(a.scheduled_for)}` : 'Approvata, senza data di uscita'}
            </p>
          )}
        </div>
        <ScoreRing score={a.overall_score} />
      </div>

      <div className="mt-3 flex gap-2 flex-wrap">
        <Btn small onClick={() => navigate(`/student/research/r/${a.id}`)}><ExternalLink size={12} /> Apri</Btn>
        <Btn small onClick={onToggle}>{open ? 'Chiudi modifica' : 'Modifica'}</Btn>
        {(a.editorial_status === 'review' || a.editorial_status === 'draft') && <Btn small kind="primary" busy={busy === 'schedule'} onClick={schedule}><CalendarClock size={12} /> Approva e programma</Btn>}
        {a.editorial_status === 'approved' && !a.scheduled_for && <Btn small kind="primary" busy={busy === 'schedule'} onClick={schedule}><CalendarClock size={12} /> Programma</Btn>}
        {a.editorial_status !== 'published' && a.editorial_status !== 'archived' && a.editorial_status !== 'discarded' && <Btn small busy={busy === 'published'} onClick={() => { if (window.confirm('Pubblicare subito, fuori calendario?')) setStatus('published') }}>Pubblica ora</Btn>}
        {a.editorial_status === 'approved' && <Btn small busy={busy === 'review'} onClick={() => setStatus('review')}>Togli dal calendario</Btn>}
        {a.editorial_status === 'published' && <Btn small busy={busy === 'archived'} onClick={() => setStatus('archived')}>Archivia</Btn>}
        {(a.editorial_status === 'archived' || a.editorial_status === 'discarded') && <Btn small busy={busy === 'review'} onClick={() => setStatus('review')}>Riporta in revisione</Btn>}
        {a.editorial_status !== 'discarded' && a.editorial_status !== 'published' && <Btn small kind="danger" busy={busy === 'discarded'} onClick={() => setStatus('discarded')}>Scarta</Btn>}
        <Btn small kind="ghost" onClick={() => setDeepen(v => !v)}>Richiedi approfondimento</Btn>
      </div>
      <ErrorLine message={error} />
      {deepen && <DeepenForm articleId={a.id} onDone={() => setDeepen(false)} />}
      {open && <ArticleEditor id={a.id} onSaved={onChanged} />}
    </Card>
  )
}

function DeepenForm({ articleId, onDone }: { articleId: string; onDone: () => void }) {
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState<'now' | 'queue' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const go = async (queueOnly: boolean) => {
    setBusy(queueOnly ? 'queue' : 'now'); setError(null)
    try {
      const r = await invokeEngine<{ note?: string | null; queued?: boolean }>('deepen', { article_id: articleId, notes, queue_only: queueOnly })
      setMsg(queueOnly ? 'Messo in coda: sarà svolto alla prossima esecuzione o sessione interna.'
        : r.queued ? (r.note ?? 'Messo in coda.') : (r.note ? `Non avviato: ${r.note}` : 'Approfondimento avviato: lo trovi in Esecuzioni.'))
      setTimeout(onDone, 2500)
    } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }
  return (
    <div className="mt-3 p-3 rounded-2xl space-y-2" style={{ background: 'var(--ist-w6)' }}>
      <TextArea rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Cosa approfondire? (facoltativo: es. verificare se la regola è ancora in vigore, cercare dati sul capitale coinvolto…)" />
      <div className="flex gap-2">
        <Btn kind="primary" small busy={busy === 'now'} onClick={() => go(false)}>Avvia ora</Btn>
        <Btn small busy={busy === 'queue'} onClick={() => go(true)}>Metti in coda</Btn>
      </div>
      {msg && <p className="text-[11px]" style={{ color: '#4CC38A' }}>{msg}</p>}
      <ErrorLine message={error} />
    </div>
  )
}

// ─── Editor ──────────────────────────────────────────────────────────────────

const ALL_SCIENTIFIC: ScientificStatus[] = ['documented', 'hypothesis', 'testing', 'preliminary', 'validated', 'refuted', 'insufficient_data', 'modified', 'inactive']
const ALL_HYP: HypothesisStatus[] = ['proposed', 'testing', 'preliminary', 'validated', 'refuted', 'insufficient_data']

function ArticleEditor({ id, onSaved }: { id: string; onSaved: () => void }) {
  const { article, loading, reload } = useArticle(id)
  const { items: taxonomy } = useTaxonomy()
  const [draft, setDraft] = useState({ title: '', subtitle: '', summary: '', executive_summary: '', scientific_status: 'documented' as ScientificStatus })
  const [tags, setTags] = useState<ArticleTag[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!article) return
    setDraft({
      title: article.title, subtitle: article.subtitle ?? '', summary: article.summary,
      executive_summary: article.executive_summary, scientific_status: article.scientific_status,
    })
    setTags(article.tags ?? [])
  }, [article])

  if (loading || !article) return <Spinner />

  const toggleTag = (tid: string) => setTags(t => t.some(x => x.taxonomy_id === tid) ? t.filter(x => x.taxonomy_id !== tid) : [...t, { taxonomy_id: tid, is_primary: false }])
  const setPrimary = (tid: string) => setTags(t => {
    const base = t.some(x => x.taxonomy_id === tid) ? t : [...t, { taxonomy_id: tid, is_primary: false }]
    const mechIds = new Set(taxonomy.filter(x => x.dimension === 'mechanism').map(x => x.id))
    return base.map(x => ({ ...x, is_primary: mechIds.has(x.taxonomy_id) ? x.taxonomy_id === tid : false }))
  })
  const primaryId = tags.find(t => t.is_primary)?.taxonomy_id ?? ''

  const save = async () => {
    setBusy(true); setError(null); setSaved(false)
    try {
      await updateArticle(id, { ...draft, subtitle: draft.subtitle || null })
      await setArticleTags(id, tags)
      setSaved(true); onSaved(); reload()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="mt-4 pt-4 space-y-4" style={{ borderTop: '1px solid var(--ist-w8)' }}>
      <Labeled label="Titolo"><TextInput value={draft.title} onChange={e => setDraft(d => ({ ...d, title: e.target.value }))} /></Labeled>
      <Labeled label="Sottotitolo"><TextInput value={draft.subtitle} onChange={e => setDraft(d => ({ ...d, subtitle: e.target.value }))} /></Labeled>
      <Labeled label="Sintesi"><TextArea rows={2} value={draft.summary} onChange={e => setDraft(d => ({ ...d, summary: e.target.value }))} /></Labeled>
      <Labeled label="Executive summary (markdown)"><TextArea rows={6} value={draft.executive_summary} onChange={e => setDraft(d => ({ ...d, executive_summary: e.target.value }))} /></Labeled>
      <Labeled label="Stato scientifico" hint="«Validata» e «Confutata» vanno assegnati solo dopo un test reale (puoi allegare il risultato alle ipotesi qui sotto).">
        <Select value={draft.scientific_status} onChange={v => setDraft(d => ({ ...d, scientific_status: v as ScientificStatus }))}
          options={ALL_SCIENTIFIC.map(s => ({ value: s, label: SCIENTIFIC_LABELS[s] }))} />
      </Labeled>

      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--ist-text-dim)' }}>Classificazione</div>
        <Labeled label="Meccanismo principale">
          <Select value={primaryId} onChange={setPrimary}
            options={[{ value: '', label: '—' }, ...taxonomy.filter(t => t.dimension === 'mechanism').map(t => ({ value: t.id, label: t.label }))]} />
        </Labeled>
        <div className="mt-3 space-y-3">
          {DIMENSIONS.map(dim => (
            <div key={dim}>
              <div className="text-[11px] mb-1.5" style={{ color: 'var(--ist-text-muted)' }}>{DIMENSION_LABELS[dim]}</div>
              <div className="flex flex-wrap gap-1.5">
                {taxonomy.filter(t => t.dimension === dim).map(t => (
                  <Chip key={t.id} active={tags.some(x => x.taxonomy_id === t.id)} onClick={() => toggleTag(t.id)}>{t.label}</Chip>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Btn kind="primary" busy={busy} onClick={save}>Salva modifiche</Btn>
        {saved && <span className="text-[11px]" style={{ color: '#4CC38A' }}>Salvato. La versione precedente resta nello storico.</span>}
      </div>
      <ErrorLine message={error} />

      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--ist-text-dim)' }}>Ipotesi e risultati</div>
        <div className="space-y-3">
          {article.research_hypotheses.map(h => <HypothesisAdmin key={h.id} h={h} onChanged={reload} />)}
          {article.research_hypotheses.length === 0 && <p className="text-sm" style={{ color: 'var(--ist-text-dim)' }}>Nessuna ipotesi.</p>}
        </div>
      </div>
    </div>
  )
}

function HypothesisAdmin({ h, onChanged }: { h: Hypothesis; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [res, setRes] = useState({ verdict: 'inconclusive', summary: '', sample_size: '', period_from: '', period_to: '', instruments: '', external_ref: '' })
  const [busy, setBusy] = useState(false)

  const patch = async (p: Record<string, unknown>) => {
    setError(null)
    try { await updateHypothesis(h.id, p); onChanged() } catch (e) { setError((e as Error).message) }
  }
  const submit = async () => {
    if (!res.summary.trim()) { setError('Scrivi una sintesi del risultato.'); return }
    setBusy(true); setError(null)
    try {
      await addResult({
        hypothesis_id: h.id, verdict: res.verdict as 'supports' | 'refutes' | 'inconclusive', summary: res.summary.trim(),
        sample_size: res.sample_size ? Number(res.sample_size) : null, period_from: res.period_from || null, period_to: res.period_to || null,
        instruments: res.instruments.split(',').map(s => s.trim()).filter(Boolean), external_ref: res.external_ref || null,
      })
      setAdding(false); setRes({ verdict: 'inconclusive', summary: '', sample_size: '', period_from: '', period_to: '', instruments: '', external_ref: '' })
      onChanged()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="rounded-2xl p-3.5" style={{ background: 'var(--ist-w6)' }}>
      <div className="flex items-start gap-2 flex-wrap">
        <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md" style={{ background: 'rgba(90,154,177,0.15)', color: 'var(--ist-accent-text)' }}>{h.code}</span>
        <span className="flex-1 min-w-0 text-sm font-semibold" style={{ color: 'var(--ist-text)' }}>{h.title}</span>
      </div>
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
        <Select value={h.status} onChange={v => patch({ status: v })} options={ALL_HYP.map(s => ({ value: s, label: HYPOTHESIS_LABELS[s] }))} />
        <Toggle checked={h.needs_retest} onChange={v => patch({ needs_retest: v })} label="Da ritestare" />
      </div>
      {(h.research_results ?? []).length > 0 && (
        <ul className="mt-2 space-y-1">
          {(h.research_results ?? []).map(r => (
            <li key={r.id} className="text-[12px]" style={{ color: 'var(--ist-text-muted)' }}>
              <b style={{ color: r.verdict === 'supports' ? '#4CC38A' : r.verdict === 'refutes' ? '#FF6B7A' : 'var(--ist-text)' }}>
                {r.verdict === 'supports' ? 'A supporto' : r.verdict === 'refutes' ? 'Contro' : 'Non conclusivo'}
              </b> · {r.summary} <span style={{ color: 'var(--ist-text-dim)' }}>({formatDate(r.created_at)})</span>
            </li>
          ))}
        </ul>
      )}
      {!adding ? (
        <button type="button" onClick={() => setAdding(true)} className="mt-2 text-[11px] font-semibold" style={{ color: 'var(--ist-accent-text)' }}>+ Allega un risultato sperimentale</button>
      ) : (
        <div className="mt-3 space-y-2">
          <Select value={res.verdict} onChange={v => setRes(r => ({ ...r, verdict: v }))}
            options={[{ value: 'supports', label: 'A supporto dell’ipotesi' }, { value: 'refutes', label: 'Contro l’ipotesi' }, { value: 'inconclusive', label: 'Non conclusivo' }]} />
          <TextArea rows={2} value={res.summary} onChange={e => setRes(r => ({ ...r, summary: e.target.value }))} placeholder="Sintesi del risultato (cosa è stato testato, su quali dati, cosa è emerso)" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <TextInput value={res.sample_size} onChange={e => setRes(r => ({ ...r, sample_size: e.target.value.replace(/\D/g, '') }))} placeholder="Osservazioni" />
            <TextInput type="date" value={res.period_from} onChange={e => setRes(r => ({ ...r, period_from: e.target.value }))} />
            <TextInput type="date" value={res.period_to} onChange={e => setRes(r => ({ ...r, period_to: e.target.value }))} />
            <TextInput value={res.instruments} onChange={e => setRes(r => ({ ...r, instruments: e.target.value }))} placeholder="Strumenti (virgola)" />
          </div>
          <TextInput value={res.external_ref} onChange={e => setRes(r => ({ ...r, external_ref: e.target.value }))} placeholder="Riferimento (es. id del test in SpaceQuant)" />
          <div className="flex gap-2">
            <Btn kind="primary" small busy={busy} onClick={submit}>Allega</Btn>
            <Btn small kind="ghost" onClick={() => setAdding(false)}>Annulla</Btn>
          </div>
        </div>
      )}
      <ErrorLine message={error} />
    </div>
  )
}
