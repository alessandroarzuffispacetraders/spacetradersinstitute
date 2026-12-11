-- ============================================================================
-- phase_institutional_research.sql — Institutional Research
--
-- Biblioteca di ricerca istituzionale alimentata ogni giorno dal motore AI
-- (funzione research-engine). Solo tabelle e funzioni NUOVE (prefisso
-- research_): nessuna tabella esistente viene modificata.
--
-- Modello logico
--   research_taxonomy        categorie estensibili (meccanismo, attore,
--                            mercato, natura del vincolo, frequenza)
--   research_sources         registro delle fonti da monitorare
--   research_documents       documenti consultati (URL verificati, metadati;
--                            MAI il testo integrale dei documenti di terzi)
--   research_mechanisms      meccanismi istituzionali (entità canonica, con
--                            embedding per la deduplicazione semantica)
--   research_articles        le ricerche pubblicate (N per meccanismo)
--   research_article_tags    classificazione multidimensionale (N:N)
--   research_article_sources evidenze documentali di ogni ricerca
--   research_hypotheses      ipotesi quantitative (+ schema SpaceQuant JSON)
--   research_results         risultati sperimentali (SpaceQuant o manuali)
--   research_versions        cronologia delle versioni (articoli e ipotesi)
--   research_links           collegamenti fra ricerche
--   research_market_changes  modifiche normative/metodologiche/contrattuali
--   research_topics          coda degli argomenti (gestita dall'admin)
--   research_runs / _jobs    esecuzioni giornaliere e singoli lavori
--   research_usage           token e costi di ogni chiamata API
--   research_bookmarks       ricerche salvate dagli utenti
--   research_notify_*        preferenze e coda delle notifiche
--   research_config          impostazioni (singola riga, solo admin)
--
-- Sicurezza
--   • i contenuti si leggono solo se PUBBLICATI e se l'utente rientra nel
--     pubblico scelto dall'admin (research_config.audience, default 'admin');
--   • bozze, esecuzioni, costi, impostazioni: solo admin;
--   • il motore scrive con la service role; l'AI non può mai assegnare gli
--     stati scientifici «In fase di verifica», «Evidenza preliminare»,
--     «Validata», «Confutata» (trigger research_guard_status);
--   • il cron chiama la funzione con un codice monouso (research_ticks), senza
--     segreti salvati nel database.
--
-- Richiede: pg_cron, pg_net (già attive), pg_trgm e vector (le attiva qui).
-- Ri-eseguibile.
-- ============================================================================

begin;

create extension if not exists pg_trgm with schema extensions;
create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------
-- Impostazioni (una riga)
-- ---------------------------------------------------------------------------
create table if not exists public.research_config (
  id                       smallint primary key default 1 check (id = 1),
  enabled                  boolean not null default false,  -- motore attivo: controlli gratuiti delle regole (e ricerca AI se ai_enabled)
  -- Ricerca con le API (a pagamento). Spenta: le ricerche si preparano nella
  -- sessione interna (supabase/research-seed) e si importano senza costi; il
  -- motore fa solo i controlli gratuiti e segnala le regole da riverificare.
  ai_enabled               boolean not null default false,
  run_time                 time not null default '07:00',
  timezone                 text not null default 'Europe/Malta',
  digest_time              time not null default '18:00',
  -- Configurazione economica (circa 7-9 $ al mese): 1 ricerca nei giorni di
  -- esecuzione (lun/mer/ven), seconda passata con Sonnet, letture contenute.
  max_daily                int not null default 1 check (max_daily between 0 and 10),
  run_days                 int[] not null default '{1,3,5}' check (run_days <@ '{1,2,3,4,5,6,7}'::int[] and cardinality(run_days) between 1 and 7),
  -- Il controllo delle regole è prima gratuito (documenti scaricati e
  -- confrontati dal server); l'AI interviene solo se qualcosa è cambiato o
  -- per il controllo completo periodico.
  monitoring_slots         int not null default 3 check (monitoring_slots between 0 and 10),
  monitoring_interval_days int not null default 30 check (monitoring_interval_days between 1 and 365),
  monitoring_full_check_days int not null default 180 check (monitoring_full_check_days between 30 and 730),
  model                    text not null default 'claude-opus-5-5',
  structuring_model        text default 'claude-sonnet-5-5',
  effort                   text not null default 'medium' check (effort in ('low','medium','high','xhigh','max')),
  editorial_mode           text not null default 'manual' check (editorial_mode in ('manual','auto')),
  min_verified_sources     int not null default 2 check (min_verified_sources between 1 and 10),
  min_overall_score        numeric not null default 6 check (min_overall_score between 0 and 10),
  daily_budget_usd         numeric not null default 2 check (daily_budget_usd >= 0),
  monthly_budget_usd       numeric not null default 10 check (monthly_budget_usd >= 0),
  max_searches_per_job     int not null default 6 check (max_searches_per_job between 1 and 40),
  max_fetches_per_job      int not null default 5 check (max_fetches_per_job between 1 and 40),
  max_fetch_tokens         int not null default 12000 check (max_fetch_tokens between 2000 and 50000),
  domain_policy            text not null default 'open' check (domain_policy in ('open','registry')),
  -- Siti mai consultati né citati (condizioni d'uso che vietano l'uso con
  -- sistemi di AI o la ridistribuzione): vale anche per i sottodomini.
  blocked_domains          text[] not null default '{msci.com}',
  audience                 text not null default 'admin' check (audience in ('admin','beta','full','all')),
  score_weights            jsonb not null default '{"obligation":1,"recurrence":1,"economic_relevance":1,"timing_predictability":1,"direction_predictability":1,"evidence_quality":1,"data_availability":1,"automatability":1}'::jsonb,
  researcher_prompt        text not null default $prompt$Agisci come ricercatore quantitativo specializzato in microstruttura finanziaria, comportamento istituzionale e meccanismi strutturali dei mercati.

Il tuo obiettivo non è trovare strategie di trading già esistenti, ma individuare le cause economiche, contrattuali, regolamentari e matematiche che possono generare comportamenti ricorrenti nei mercati finanziari.

Cerca principalmente situazioni nelle quali un operatore è obbligato, incentivato o economicamente costretto a modificare la propria esposizione, eseguire ordini, effettuare coperture o ribilanciare un portafoglio.

Dai priorità alle dinamiche:
- ricorrenti nel tempo;
- supportate da documentazione verificabile;
- economicamente rilevanti;
- misurabili attraverso dati storici;
- falsificabili statisticamente;
- programmabili;
- potenzialmente automatizzabili tramite Expert Advisor;
- applicabili, direttamente o indirettamente, ai mercati CFD.

Non proporre eventi isolati, segnali operativi giornalieri o pattern grafici privi di una spiegazione economica.

Distingui sempre tra fatti documentati, inferenze teoriche e ipotesi sperimentali.

Non assumere che un obbligo istituzionale generi automaticamente un vantaggio statistico.

Considera anche gli operatori che potrebbero generare flussi opposti, l'anticipazione del fenomeno e l'impatto dei costi di esecuzione.

Consulta l'archivio delle ricerche esistenti prima di produrre nuovi contenuti.

Se un meccanismo è già presente, valuta se aggiornare la ricerca, aggiungere nuove evidenze o generare una nuova ipotesi collegata.

Non duplicare la ricerca semplicemente modificandone il titolo o la formulazione.$prompt$,
  updated_at               timestamptz not null default now(),
  updated_by               uuid references auth.users(id) on delete set null
);
insert into public.research_config (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Tassonomia estensibile
-- ---------------------------------------------------------------------------
create table if not exists public.research_taxonomy (
  id          uuid primary key default gen_random_uuid(),
  dimension   text not null check (dimension in ('mechanism','participant','market','constraint','frequency')),
  slug        text not null check (slug ~ '^[a-z0-9_]+$'),
  label       text not null,
  description text,
  sort        int not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (dimension, slug)
);

insert into public.research_taxonomy (dimension, slug, label, sort) values
  ('mechanism','institutional_rebalancing','Institutional Rebalancing',1),
  ('mechanism','currency_hedging','Currency Hedging',2),
  ('mechanism','derivatives_hedging','Derivatives Hedging',3),
  ('mechanism','execution_benchmarking','Execution & Benchmarking',4),
  ('mechanism','market_microstructure','Market Microstructure',5),
  ('mechanism','liquidity_inventory','Liquidity & Inventory',6),
  ('mechanism','capital_constraints','Capital Constraints',7),
  ('mechanism','margin_requirements','Margin Requirements',8),
  ('mechanism','monetary_policy','Monetary Policy',9),
  ('mechanism','portfolio_allocation','Portfolio Allocation',10),
  ('mechanism','volatility_targeting','Volatility Targeting',11),
  ('mechanism','derivatives_expiration','Derivatives Expiration',12),
  ('mechanism','settlement_rollover','Settlement & Rollover',13),
  ('mechanism','market_structure','Market Structure',14),
  ('participant','central_banks','Central Banks',1),
  ('participant','commercial_banks','Commercial Banks',2),
  ('participant','investment_banks','Investment Banks',3),
  ('participant','asset_managers','Asset Managers',4),
  ('participant','pension_funds','Pension Funds',5),
  ('participant','sovereign_wealth_funds','Sovereign Wealth Funds',6),
  ('participant','index_funds','Index Funds',7),
  ('participant','leveraged_etfs','Leveraged ETFs',8),
  ('participant','hedge_funds','Hedge Funds',9),
  ('participant','cta_systematic','CTA & Systematic Funds',10),
  ('participant','options_dealers','Options Dealers',11),
  ('participant','market_makers','Market Makers',12),
  ('participant','clearing_houses','Clearing Houses',13),
  ('participant','insurance_companies','Insurance Companies',14),
  ('participant','multinational_corporations','Multinational Corporations',15),
  ('participant','other_institutional','Other Institutional Participants',16),
  ('market','forex','Forex',1),
  ('market','equity_indices','Equity Indices',2),
  ('market','equities','Equities',3),
  ('market','commodities','Commodities',4),
  ('market','precious_metals','Precious Metals',5),
  ('market','bonds','Bonds',6),
  ('market','interest_rates','Interest Rates',7),
  ('market','volatility','Volatility',8),
  ('market','derivatives','Derivatives',9),
  ('market','intermarket','Intermarket',10),
  ('constraint','contractual','Contrattuale',1),
  ('constraint','regulatory','Regolamentare',2),
  ('constraint','mathematical','Matematico',3),
  ('constraint','economic','Economico',4),
  ('constraint','operational','Operativo',5),
  ('constraint','discretionary','Discrezionale',6),
  ('frequency','intraday','Intraday',1),
  ('frequency','daily','Giornaliera',2),
  ('frequency','weekly','Settimanale',3),
  ('frequency','monthly','Mensile',4),
  ('frequency','quarterly','Trimestrale',5),
  ('frequency','annual','Annuale',6),
  ('frequency','event_driven','Condizionata a un evento ricorrente',7)
on conflict (dimension, slug) do nothing;

-- ---------------------------------------------------------------------------
-- Registro delle fonti
-- ---------------------------------------------------------------------------
create table if not exists public.research_sources (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  kind        text not null check (kind in ('regulator','exchange','clearing','index_provider','central_bank','interbank','fund_issuer','academic','other')),
  base_url    text,
  domains     text[] not null default '{}',
  description text,
  monitor     boolean not null default true,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

insert into public.research_sources (name, kind, base_url, domains, description) values
  ('SEC EDGAR','regulator','https://www.sec.gov/edgar',array['sec.gov'],'Prospetti, N-1A, 485BPOS, regolamenti SEC'),
  ('CFTC','regulator','https://www.cftc.gov',array['cftc.gov'],'Regolamenti derivati USA, COT report'),
  ('ESMA','regulator','https://www.esma.europa.eu',array['esma.europa.eu'],'Regolamentazione mercati UE (MiFID II, EMIR, UCITS)'),
  ('EBA','regulator','https://www.eba.europa.eu',array['eba.europa.eu'],'Requisiti patrimoniali e prudenziali bancari UE'),
  ('FCA','regulator','https://www.fca.org.uk',array['fca.org.uk'],'Regolamentazione UK'),
  ('FINRA','regulator','https://www.finra.org',array['finra.org'],'Regole broker-dealer USA, margini'),
  ('OCC (Comptroller of the Currency)','regulator','https://www.occ.gov',array['occ.gov','occ.treas.gov'],'Vigilanza bancaria USA'),
  ('CME Group','exchange','https://www.cmegroup.com',array['cmegroup.com'],'Specifiche contratti, scadenze, margini, settlement'),
  ('ICE','exchange','https://www.ice.com',array['ice.com','theice.com'],'Futures, benchmark, clearing'),
  ('Eurex','exchange','https://www.eurex.com',array['eurex.com'],'Derivati europei, scadenze, margini'),
  ('Cboe','exchange','https://www.cboe.com',array['cboe.com'],'Opzioni, VIX, settlement'),
  ('NYSE','exchange','https://www.nyse.com',array['nyse.com'],'Regole di negoziazione, aste di chiusura'),
  ('Nasdaq','exchange','https://www.nasdaq.com',array['nasdaq.com','nasdaqtrader.com'],'Regole di negoziazione, cross di chiusura'),
  ('LCH','clearing','https://www.lch.com',array['lch.com'],'Clearing house, margini'),
  ('DTCC','clearing','https://www.dtcc.com',array['dtcc.com'],'Settlement e post-trading'),
  ('The Options Clearing Corporation','clearing','https://www.theocc.com',array['theocc.com'],'Clearing delle opzioni USA, margini, esercizio'),
  ('MSCI','index_provider','https://www.msci.com',array['msci.com'],'Metodologie indici, ribilanciamenti'),
  ('FTSE Russell','index_provider','https://www.lseg.com/en/ftse-russell',array['lseg.com','ftserussell.com'],'Metodologie indici, ricostituzioni'),
  ('S&P Dow Jones Indices','index_provider','https://www.spglobal.com/spdji',array['spglobal.com'],'Metodologie indici, ribilanciamenti'),
  ('LSEG / WMR','index_provider','https://www.lseg.com',array['lseg.com'],'WM/Reuters FX benchmark (fixing)'),
  ('STOXX','index_provider','https://www.stoxx.com',array['stoxx.com'],'Metodologie indici europei'),
  ('LBMA','index_provider','https://www.lbma.org.uk',array['lbma.org.uk'],'Benchmark metalli preziosi'),
  ('BIS','central_bank','https://www.bis.org',array['bis.org'],'Ricerca, Triennial Survey, standard Basilea'),
  ('Federal Reserve','central_bank','https://www.federalreserve.gov',array['federalreserve.gov','newyorkfed.org'],'Politica monetaria, operazioni di mercato'),
  ('ECB','central_bank','https://www.ecb.europa.eu',array['ecb.europa.eu'],'Politica monetaria, operazioni, working paper'),
  ('Bank of England','central_bank','https://www.bankofengland.co.uk',array['bankofengland.co.uk'],'Politica monetaria, operazioni'),
  ('Bank of Japan','central_bank','https://www.boj.or.jp',array['boj.or.jp'],'Politica monetaria, acquisti di asset'),
  ('Swiss National Bank','central_bank','https://www.snb.ch',array['snb.ch'],'Politica monetaria e valutaria'),
  ('IMF','central_bank','https://www.imf.org',array['imf.org'],'Ricerca e dati macro-finanziari'),
  ('CLS Group','interbank','https://www.cls-group.com',array['cls-group.com'],'Settlement FX, dati di volume'),
  ('Global Foreign Exchange Committee','interbank','https://www.globalfxc.org',array['globalfxc.org'],'FX Global Code'),
  ('ProShares','fund_issuer','https://www.proshares.com',array['proshares.com'],'Prospetti ETF a leva e inversi'),
  ('Direxion','fund_issuer','https://www.direxion.com',array['direxion.com'],'Prospetti ETF a leva'),
  ('BlackRock / iShares','fund_issuer','https://www.blackrock.com',array['blackrock.com','ishares.com'],'Prospetti, metodologie di replica'),
  ('Vanguard','fund_issuer','https://investor.vanguard.com',array['vanguard.com'],'Prospetti, politiche di ribilanciamento'),
  ('State Street Global Advisors','fund_issuer','https://www.ssga.com',array['ssga.com'],'Prospetti SPDR, metodologie'),
  ('SSRN','academic','https://www.ssrn.com',array['ssrn.com'],'Working paper'),
  ('NBER','academic','https://www.nber.org',array['nber.org'],'Working paper'),
  ('RePEc','academic','https://ideas.repec.org',array['repec.org'],'Indice working paper economia'),
  ('OpenAlex','academic','https://openalex.org',array['openalex.org'],'Catalogo aperto pubblicazioni'),
  ('Crossref','academic','https://www.crossref.org',array['crossref.org','doi.org'],'Metadati DOI'),
  ('arXiv q-fin','academic','https://arxiv.org/archive/q-fin',array['arxiv.org'],'Preprint finanza quantitativa')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------------
-- Documenti consultati (solo metadati e URL: mai il testo integrale)
-- ---------------------------------------------------------------------------
create table if not exists public.research_documents (
  id              uuid primary key default gen_random_uuid(),
  url             text not null,
  url_key         text not null unique,
  source_id       uuid references public.research_sources(id) on delete set null,
  title           text,
  publisher       text,
  published_on    text,
  version         text,
  doc_type        text,
  retrieved_via   text check (retrieved_via in ('web_fetch','web_search','http_check','manual')),
  first_seen_at   timestamptz not null default now(),
  last_checked_at timestamptz,
  last_http_status int,
  content_hash    text
);

-- ---------------------------------------------------------------------------
-- Meccanismi (entità canonica) e ricerche
-- ---------------------------------------------------------------------------
create table if not exists public.research_mechanisms (
  id                uuid primary key default gen_random_uuid(),
  title             text not null,
  canonical_en      text not null,
  summary           text,
  scientific_status text not null default 'documented' check (scientific_status in
    ('documented','hypothesis','testing','preliminary','validated','refuted','insufficient_data','modified','inactive')),
  embedding         extensions.vector(384),
  last_monitored_at timestamptz,
  last_full_check_at timestamptz default now(),   -- ultimo controllo completo (AI o sessione interna)
  -- Con la ricerca AI spenta: il controllo gratuito ha trovato documenti
  -- cambiati (o è il momento del controllo completo) e la regola va
  -- riverificata nella sessione interna. Si azzera con l'import della verifica.
  recheck_requested_at timestamptz,
  recheck_reason    text,
  recheck_details   jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists research_mechanisms_trgm_idx on public.research_mechanisms using gin (canonical_en extensions.gin_trgm_ops);

create table if not exists public.research_articles (
  id                uuid primary key default gen_random_uuid(),
  mechanism_id      uuid references public.research_mechanisms(id) on delete set null,
  parent_article_id uuid references public.research_articles(id) on delete set null,
  job_id            uuid unique,
  relation_type     text not null default 'new_mechanism' check (relation_type in
    ('new_mechanism','deepening','new_hypothesis','new_evidence','counter_evidence','regulatory_update')),
  title             text not null,
  subtitle          text,
  summary           text not null default '',
  executive_summary text not null default '',
  mechanism         jsonb not null default '{}'::jsonb,
  evidence_summary  jsonb not null default '{}'::jsonb,
  data_requirements jsonb not null default '{}'::jsonb,
  limitations       jsonb not null default '{}'::jsonb,
  scores            jsonb not null default '{}'::jsonb,
  overall_score     numeric,
  keywords          text[] not null default '{}',
  frequency_slug    text,
  scientific_status text not null default 'documented' check (scientific_status in
    ('documented','hypothesis','testing','preliminary','validated','refuted','insufficient_data','modified','inactive')),
  editorial_status  text not null default 'draft' check (editorial_status in
    ('draft','review','approved','published','archived','discarded')),
  quality           jsonb not null default '{}'::jsonb,
  duplicate_of      uuid references public.research_articles(id) on delete set null,
  model             text,
  version           int not null default 1,
  fts               tsvector,
  published_at      timestamptz,
  scheduled_for     timestamptz,   -- approvata e in calendario: esce da sola a quest'ora
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists research_articles_sched_idx on public.research_articles (scheduled_for) where editorial_status = 'approved';
create index if not exists research_articles_pub_idx on public.research_articles (published_at desc) where editorial_status = 'published';
create index if not exists research_articles_status_idx on public.research_articles (editorial_status, created_at desc);
create index if not exists research_articles_mech_idx on public.research_articles (mechanism_id);
create index if not exists research_articles_fts_idx on public.research_articles using gin (fts);
create index if not exists research_articles_title_trgm_idx on public.research_articles using gin (title extensions.gin_trgm_ops);

create table if not exists public.research_article_tags (
  article_id  uuid not null references public.research_articles(id) on delete cascade,
  taxonomy_id uuid not null references public.research_taxonomy(id) on delete cascade,
  is_primary  boolean not null default false,
  primary key (article_id, taxonomy_id)
);
create index if not exists research_article_tags_tax_idx on public.research_article_tags (taxonomy_id);

create table if not exists public.research_article_sources (
  id               uuid primary key default gen_random_uuid(),
  article_id       uuid not null references public.research_articles(id) on delete cascade,
  document_id      uuid not null references public.research_documents(id) on delete restrict,
  ref_code         text,
  role             text not null default 'supporting' check (role in ('supporting','contrary','context')),
  publisher        text,
  title            text,
  published_on     text,
  version          text,
  section_ref      text,
  excerpt          text check (excerpt is null or char_length(excerpt) <= 400),
  excerpt_verified boolean not null default false,
  relevance        text,
  verification     text not null default 'fetched' check (verification in ('fetched','search_result','http_ok','manual')),
  accessed_at      timestamptz,
  sort             int not null default 0,
  unique (article_id, document_id)
);
create index if not exists research_article_sources_doc_idx on public.research_article_sources (document_id);

create table if not exists public.research_hypotheses (
  id              uuid primary key default gen_random_uuid(),
  article_id      uuid not null references public.research_articles(id) on delete cascade,
  mechanism_id    uuid references public.research_mechanisms(id) on delete set null,
  code            text not null default 'H1',
  title           text not null,
  description     text not null default '',
  rationale       text not null default '',
  details         jsonb not null default '{}'::jsonb,
  test_plan       jsonb not null default '{}'::jsonb,
  spacequant_spec jsonb not null default '{}'::jsonb,
  status          text not null default 'proposed' check (status in
    ('proposed','testing','preliminary','validated','refuted','insufficient_data')),
  needs_retest    boolean not null default false,
  sort            int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists research_hypotheses_article_idx on public.research_hypotheses (article_id);
create index if not exists research_hypotheses_mech_idx on public.research_hypotheses (mechanism_id);

create table if not exists public.research_results (
  id            uuid primary key default gen_random_uuid(),
  hypothesis_id uuid not null references public.research_hypotheses(id) on delete cascade,
  source        text not null default 'manual' check (source in ('manual','spacequant')),
  verdict       text not null check (verdict in ('supports','refutes','inconclusive')),
  summary       text not null,
  metrics       jsonb not null default '{}'::jsonb,
  sample_size   int,
  period_from   date,
  period_to     date,
  instruments   text[] not null default '{}',
  external_ref  text,
  recorded_by   uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists research_results_hyp_idx on public.research_results (hypothesis_id);

create table if not exists public.research_versions (
  id         uuid primary key default gen_random_uuid(),
  entity     text not null check (entity in ('article','hypothesis')),
  entity_id  uuid not null,
  article_id uuid references public.research_articles(id) on delete cascade,
  version    int not null,
  snapshot   jsonb not null,
  changed_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists research_versions_entity_idx on public.research_versions (entity, entity_id, version desc);

create table if not exists public.research_links (
  from_article_id uuid not null references public.research_articles(id) on delete cascade,
  to_article_id   uuid not null references public.research_articles(id) on delete cascade,
  kind            text not null default 'related' check (kind in ('related','updates','contradicts','extends','duplicate')),
  score           numeric,
  created_at      timestamptz not null default now(),
  primary key (from_article_id, to_article_id, kind),
  check (from_article_id <> to_article_id)
);

create table if not exists public.research_market_changes (
  id                        uuid primary key default gen_random_uuid(),
  mechanism_id              uuid references public.research_mechanisms(id) on delete set null,
  job_id                    uuid unique,
  title                     text not null,
  summary                   text not null default '',
  previous_rule             text not null default '',
  new_rule                  text not null default '',
  announced_on              text,
  effective_on              text,
  affected_mechanism_ids    uuid[] not null default '{}',
  affected_hypothesis_ids   uuid[] not null default '{}',
  retest_required           boolean not null default false,
  proposed_mechanism_status text check (proposed_mechanism_status in ('modified','inactive','unchanged')),
  severity                  text not null default 'medium' check (severity in ('low','medium','high')),
  sources                   jsonb not null default '[]'::jsonb,
  editorial_status          text not null default 'review' check (editorial_status in
    ('draft','review','approved','published','archived','discarded')),
  quality                   jsonb not null default '{}'::jsonb,
  published_at              timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index if not exists research_market_changes_pub_idx on public.research_market_changes (published_at desc) where editorial_status = 'published';

-- ---------------------------------------------------------------------------
-- Coda argomenti, esecuzioni, lavori, costi
-- ---------------------------------------------------------------------------
create table if not exists public.research_topics (
  id                  uuid primary key default gen_random_uuid(),
  title               text not null,
  notes               text,
  mode                text not null default 'discovery' check (mode in ('discovery','deepening','monitoring')),
  mechanism_slug      text,
  participant_slug    text,
  market_slug         text,
  target_article_id   uuid references public.research_articles(id) on delete set null,
  target_mechanism_id uuid references public.research_mechanisms(id) on delete set null,
  priority            int not null default 0,
  status              text not null default 'queued' check (status in ('queued','running','done','skipped')),
  requested_by        uuid references auth.users(id) on delete set null,
  job_id              uuid,
  created_at          timestamptz not null default now(),
  used_at             timestamptz
);
create index if not exists research_topics_queue_idx on public.research_topics (status, priority desc, created_at);

create table if not exists public.research_runs (
  id           uuid primary key default gen_random_uuid(),
  run_date     date not null,
  trigger      text not null check (trigger in ('schedule','manual','import')),
  triggered_by uuid references auth.users(id) on delete set null,
  status       text not null default 'running' check (status in ('running','done','skipped','failed')),
  note         text,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
-- Una sola esecuzione PIANIFICATA al giorno, anche se il cron o la funzione
-- vengono riavviati o chiamati due volte.
create unique index if not exists research_runs_one_scheduled_per_day on public.research_runs (run_date) where trigger = 'schedule';

create table if not exists public.research_jobs (
  id                 uuid primary key default gen_random_uuid(),
  run_id             uuid references public.research_runs(id) on delete set null,
  topic_id           uuid references public.research_topics(id) on delete set null,
  mode               text not null check (mode in ('discovery','deepening','monitoring')),
  focus              jsonb not null default '{}'::jsonb,
  state              text not null default 'queued' check (state in
    ('queued','researching','structuring','done','discarded','failed','cancelled')),
  batch_id           text,
  batch_submitted_at timestamptz,
  submit_started_at  timestamptz,
  turns              int not null default 0,
  attempts           int not null default 0,
  has_conversation   boolean not null default false,
  container_id       text,
  batch_ids          text[] not null default '{}',
  context            jsonb,
  dossier            text,
  evidence           jsonb,
  structured         jsonb,
  verification       jsonb,
  outcome            text check (outcome in ('article','market_change','no_change','recheck','insufficient','duplicate','error','cancelled')),
  outcome_note       text,
  article_id         uuid references public.research_articles(id) on delete set null,
  market_change_id   uuid references public.research_market_changes(id) on delete set null,
  model              text,
  error              text,
  lease_until        timestamptz,
  cost_usd           numeric not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  finished_at        timestamptz
);
create index if not exists research_jobs_active_idx on public.research_jobs (state, created_at) where state in ('queued','researching','structuring');
create index if not exists research_jobs_run_idx on public.research_jobs (run_id);

do $$ begin
  alter table public.research_articles
    add constraint research_articles_job_fk foreign key (job_id) references public.research_jobs(id) on delete set null;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.research_market_changes
    add constraint research_market_changes_job_fk foreign key (job_id) references public.research_jobs(id) on delete set null;
exception when duplicate_object then null; end $$;

create table if not exists public.research_usage (
  id                 uuid primary key default gen_random_uuid(),
  job_id             uuid references public.research_jobs(id) on delete set null,
  step               text not null,
  batch_id           text unique,
  model              text not null,
  input_tokens       bigint not null default 0,
  output_tokens      bigint not null default 0,
  cache_read_tokens  bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  web_searches       int not null default 0,
  web_fetches        int not null default 0,
  cost_usd           numeric not null default 0,
  created_at         timestamptz not null default now()
);
create index if not exists research_usage_created_idx on public.research_usage (created_at);

-- ---------------------------------------------------------------------------
-- Utenti: salvati e notifiche
-- ---------------------------------------------------------------------------
create table if not exists public.research_bookmarks (
  user_id    uuid not null references auth.users(id) on delete cascade,
  article_id uuid not null references public.research_articles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, article_id)
);

-- Default: SOLO il riepilogo giornaliero (niente notifiche eccessive).
create table if not exists public.research_notify_prefs (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  digest         boolean not null default true,
  high_relevance boolean not null default false,
  saved_updates  boolean not null default false,
  market_changes boolean not null default false,
  new_evidence   boolean not null default false,
  updated_at     timestamptz not null default now()
);

create table if not exists public.research_notify_queue (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('high_relevance','saved_update','market_change','new_evidence')),
  ref_id     uuid not null,
  created_at timestamptz not null default now(),
  attempts   int not null default 0,
  sent_at    timestamptz,
  unique (kind, ref_id)
);

create table if not exists public.research_digest_log (
  digest_date date primary key,
  claimed_at  timestamptz not null default now(),
  sent_at     timestamptz,
  articles    int not null default 0,
  sent        int not null default 0
);

create table if not exists public.research_ticks (
  nonce      uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  used_at    timestamptz
);

-- ---------------------------------------------------------------------------
-- Funzioni di accesso
-- ---------------------------------------------------------------------------
-- Chi può leggere le ricerche pubblicate: dipende da research_config.audience.
--   admin → solo admin;  beta → admin + abilitati a Quant-Brain (spacequant_access);
--   full  → staff + studenti attivi paganti;  all → staff + studenti attivi.
create or replace function public.research_can_read(p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_aud    text;
  v_roles  text[];
  v_status text;
  v_tier   text;
begin
  if p_user is null then return false; end if;
  -- Un utente può chiedere solo per sé stesso (l'admin e il service role per chiunque).
  if auth.uid() is not null and p_user <> auth.uid() and not public.is_admin() then return false; end if;
  v_roles := public.roles_of(p_user);
  if v_roles = '{}'::text[] then return false; end if;
  if 'admin' = any(v_roles) then return true; end if;

  select audience into v_aud from public.research_config where id = 1;
  v_aud := coalesce(v_aud, 'admin');
  if v_aud = 'admin' then return false; end if;
  if v_aud = 'beta' then
    return exists (select 1 from public.spacequant_access a where a.user_id = p_user);
  end if;

  if v_roles && array['coach','mental_coach']::text[] then return true; end if;
  select p.status, p.tier into v_status, v_tier from public.profiles p where p.id = p_user;
  if v_status is distinct from 'active' then return false; end if;
  if v_aud = 'full' then return coalesce(v_tier, 'full') <> 'free'; end if;
  return v_aud = 'all';
end;
$$;
revoke all on function public.research_can_read(uuid) from public, anon;
grant execute on function public.research_can_read(uuid) to authenticated, service_role;

create or replace function public.research_has_access()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select public.research_can_read(auth.uid()); $$;
revoke all on function public.research_has_access() from public, anon;
grant execute on function public.research_has_access() to authenticated;

-- ---------------------------------------------------------------------------
-- Trigger: testo di ricerca, date, versioni, protezione degli stati scientifici
-- ---------------------------------------------------------------------------
create or replace function public.research_guard_status()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_new text;
  v_old text;
begin
  if tg_table_name = 'research_hypotheses' then
    v_new := new.status;
    v_old := case when tg_op = 'UPDATE' then old.status else null end;
  else
    v_new := new.scientific_status;
    v_old := case when tg_op = 'UPDATE' then old.scientific_status else null end;
  end if;
  -- Solo una PERSONA (admin dall'app) può assegnare gli stati che richiedono
  -- una verifica sperimentale. Il motore AI scrive con la service role
  -- (auth.uid() nullo) e viene bloccato.
  if v_new in ('testing','preliminary','validated','refuted')
     and v_new is distinct from v_old
     and auth.uid() is null
     and coalesce(current_setting('research.allow_status', true), '') <> 'on' then
    raise exception 'Stato scientifico "%" assegnabile solo dall''amministratore', v_new;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_research_articles_guard on public.research_articles;
create trigger trg_research_articles_guard before insert or update on public.research_articles
  for each row execute function public.research_guard_status();
drop trigger if exists trg_research_mechanisms_guard on public.research_mechanisms;
create trigger trg_research_mechanisms_guard before insert or update on public.research_mechanisms
  for each row execute function public.research_guard_status();
drop trigger if exists trg_research_hypotheses_guard on public.research_hypotheses;
create trigger trg_research_hypotheses_guard before insert or update on public.research_hypotheses
  for each row execute function public.research_guard_status();

create or replace function public.research_articles_before()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  new.fts :=
    setweight(to_tsvector('italian', coalesce(new.title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(array_to_string(new.keywords, ' '), '')), 'A') ||
    setweight(to_tsvector('italian', coalesce(new.subtitle, '') || ' ' || coalesce(new.summary, '')), 'B') ||
    setweight(to_tsvector('italian', coalesce(new.executive_summary, '')), 'C');
  new.updated_at := now();
  if new.editorial_status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  -- Il calendario vale solo per le ricerche approvate in attesa di uscita.
  if new.editorial_status <> 'approved' then
    new.scheduled_for := null;
  end if;

  if tg_op = 'UPDATE' and (
       new.title is distinct from old.title or new.subtitle is distinct from old.subtitle
    or new.summary is distinct from old.summary or new.executive_summary is distinct from old.executive_summary
    or new.mechanism is distinct from old.mechanism or new.evidence_summary is distinct from old.evidence_summary
    or new.data_requirements is distinct from old.data_requirements or new.limitations is distinct from old.limitations
    or new.scores is distinct from old.scores or new.scientific_status is distinct from old.scientific_status
  ) then
    insert into public.research_versions (entity, entity_id, article_id, version, snapshot, changed_by)
    values ('article', old.id, old.id, old.version, to_jsonb(old) - 'fts', auth.uid());
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_research_articles_before on public.research_articles;
create trigger trg_research_articles_before before insert or update on public.research_articles
  for each row execute function public.research_articles_before();

create or replace function public.research_hypotheses_before()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and (
       new.title is distinct from old.title or new.description is distinct from old.description
    or new.rationale is distinct from old.rationale or new.details is distinct from old.details
    or new.test_plan is distinct from old.test_plan or new.spacequant_spec is distinct from old.spacequant_spec
    or new.status is distinct from old.status
  ) then
    insert into public.research_versions (entity, entity_id, article_id, version, snapshot, changed_by)
    values ('hypothesis', old.id, old.article_id,
            coalesce((select max(v.version) from public.research_versions v where v.entity = 'hypothesis' and v.entity_id = old.id), 0) + 1,
            to_jsonb(old), auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists trg_research_hypotheses_before on public.research_hypotheses;
create trigger trg_research_hypotheses_before before insert or update on public.research_hypotheses
  for each row execute function public.research_hypotheses_before();

-- Alla pubblicazione: notifiche in coda (inviate dal motore, una sola volta).
create or replace function public.research_articles_after()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.editorial_status = 'published'
     and (tg_op = 'INSERT' or old.editorial_status is distinct from 'published') then
    if coalesce(new.overall_score, 0) >= 8 then
      insert into public.research_notify_queue (kind, ref_id) values ('high_relevance', new.id) on conflict do nothing;
    end if;
    if new.relation_type in ('new_evidence','counter_evidence','new_hypothesis','deepening') then
      insert into public.research_notify_queue (kind, ref_id) values ('new_evidence', new.id) on conflict do nothing;
    end if;
    if new.parent_article_id is not null or exists (
      select 1 from public.research_articles a
      where a.mechanism_id = new.mechanism_id and a.id <> new.id and a.editorial_status = 'published'
    ) then
      insert into public.research_notify_queue (kind, ref_id) values ('saved_update', new.id) on conflict do nothing;
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_research_articles_after on public.research_articles;
create trigger trg_research_articles_after after insert or update of editorial_status on public.research_articles
  for each row execute function public.research_articles_after();

-- Pubblicazione di un cambiamento di mercato: ipotesi da ritestare, stato del
-- meccanismo, notifica (solo per i cambiamenti importanti).
create or replace function public.research_market_changes_after()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.editorial_status = 'published'
     and (tg_op = 'INSERT' or old.editorial_status is distinct from 'published') then
    if new.retest_required and cardinality(new.affected_hypothesis_ids) > 0 then
      update public.research_hypotheses set needs_retest = true where id = any(new.affected_hypothesis_ids);
    end if;
    if new.proposed_mechanism_status in ('modified','inactive') and new.mechanism_id is not null then
      update public.research_mechanisms set scientific_status = new.proposed_mechanism_status, updated_at = now()
      where id = new.mechanism_id;
    end if;
    if new.severity = 'high' then
      insert into public.research_notify_queue (kind, ref_id) values ('market_change', new.id) on conflict do nothing;
    end if;
  end if;
  return null;
end;
$$;

create or replace function public.research_market_changes_before()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  if new.editorial_status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_research_mc_before on public.research_market_changes;
create trigger trg_research_mc_before before insert or update on public.research_market_changes
  for each row execute function public.research_market_changes_before();
drop trigger if exists trg_research_mc_after on public.research_market_changes;
create trigger trg_research_mc_after after insert or update of editorial_status on public.research_market_changes
  for each row execute function public.research_market_changes_after();

-- ---------------------------------------------------------------------------
-- Ricerca testuale + filtri combinabili (RLS applicata: security invoker)
--   p_tags: stessa dimensione = OR, dimensioni diverse = AND.
-- ---------------------------------------------------------------------------
create or replace function public.research_search(
  p_q text default null,
  p_tags uuid[] default '{}',
  p_scientific text[] default '{}',
  p_editorial text[] default array['published'],
  p_limit int default 30,
  p_offset int default 0
)
returns table (
  id uuid, title text, subtitle text, summary text, relation_type text,
  scientific_status text, editorial_status text, overall_score numeric,
  frequency_slug text, published_at timestamptz, created_at timestamptz,
  updated_at timestamptz, parent_article_id uuid, mechanism_id uuid, version int,
  rank real, total bigint
)
language sql stable security invoker set search_path = public, extensions, pg_temp
as $$
  with q as (
    select case when nullif(btrim(coalesce(p_q, '')), '') is null then null
                else websearch_to_tsquery('italian', p_q) end as tsq,
           nullif(btrim(coalesce(p_q, '')), '') as raw
  ),
  dims as (
    select distinct t.dimension from public.research_taxonomy t where t.id = any(coalesce(p_tags, '{}'))
  ),
  hits as (
    select a.*,
           case when q.tsq is null then 0::real else ts_rank(a.fts, q.tsq) end
             + case when q.raw is null then 0::real else similarity(a.title, q.raw) end as rnk
    from public.research_articles a, q
    where a.editorial_status = any(coalesce(p_editorial, array['published']))
      and (q.raw is null or a.fts @@ q.tsq or a.title ilike '%' || q.raw || '%'
           or exists (select 1 from unnest(a.keywords) k where k ilike '%' || q.raw || '%'))
      and (cardinality(coalesce(p_scientific, '{}')) = 0 or a.scientific_status = any(p_scientific))
      and not exists (
        select 1 from dims d
        where not exists (
          select 1 from public.research_article_tags at
          join public.research_taxonomy tx on tx.id = at.taxonomy_id
          where at.article_id = a.id and tx.dimension = d.dimension and at.taxonomy_id = any(p_tags)
        )
      )
  )
  select h.id, h.title, h.subtitle, h.summary, h.relation_type, h.scientific_status, h.editorial_status,
         h.overall_score, h.frequency_slug, h.published_at, h.created_at, h.updated_at,
         h.parent_article_id, h.mechanism_id, h.version, h.rnk, count(*) over ()
  from hits h
  order by h.rnk desc, coalesce(h.published_at, h.created_at) desc
  limit least(greatest(coalesce(p_limit, 30), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
$$;
grant execute on function public.research_search(text, uuid[], text[], text[], int, int) to authenticated;

-- Conteggi per cartella (taxonomy) sulle ricerche visibili all'utente.
create or replace function public.research_folder_counts()
returns table (taxonomy_id uuid, n bigint)
language sql stable security invoker set search_path = public, pg_temp
as $$
  select at.taxonomy_id, count(*)
  from public.research_article_tags at
  join public.research_articles a on a.id = at.article_id
  where a.editorial_status = 'published'
  group by at.taxonomy_id;
$$;
grant execute on function public.research_folder_counts() to authenticated;

-- ---------------------------------------------------------------------------
-- Funzioni per il motore (solo service_role)
-- ---------------------------------------------------------------------------
-- Meccanismi simili: similarità semantica (embedding gte-small) + trigrammi.
create or replace function public.research_similar_mechanisms(p_embedding text, p_text text, p_limit int default 8)
returns table (id uuid, title text, canonical_en text, scientific_status text, sim_vec double precision, sim_text double precision)
language sql stable security definer set search_path = public, extensions, pg_temp
as $$
  select s.id, s.title, s.canonical_en, s.scientific_status, s.sim_vec, s.sim_text
  from (
    select m.id, m.title, m.canonical_en, m.scientific_status,
           case when p_embedding is null or m.embedding is null then null
                else 1 - (m.embedding <=> p_embedding::extensions.vector) end as sim_vec,
           greatest(similarity(m.canonical_en, coalesce(p_text, '')), similarity(m.title, coalesce(p_text, '')))::double precision as sim_text
    from public.research_mechanisms m
  ) s
  order by greatest(coalesce(s.sim_vec, 0), s.sim_text) desc
  limit least(greatest(coalesce(p_limit, 8), 1), 30);
$$;
revoke all on function public.research_similar_mechanisms(text, text, int) from public, anon, authenticated;
grant execute on function public.research_similar_mechanisms(text, text, int) to service_role;

-- Copertura dell'archivio per dimensione: per scegliere le aree meno esplorate.
create or replace function public.research_coverage()
returns table (dimension text, slug text, label text, n bigint, last_at timestamptz, last_focus_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.dimension, t.slug, t.label,
         count(distinct a.id) filter (where a.editorial_status not in ('discarded')),
         max(a.created_at),
         (select max(j.created_at) from public.research_jobs j
           where j.focus ->> (t.dimension || '_slug') = t.slug)
  from public.research_taxonomy t
  left join public.research_article_tags at on at.taxonomy_id = t.id
  left join public.research_articles a on a.id = at.article_id
  where t.active
  group by t.dimension, t.slug, t.label;
$$;
revoke all on function public.research_coverage() from public, anon, authenticated;
grant execute on function public.research_coverage() to service_role;

-- Spesa di oggi e del mese, nel fuso orario configurato.
create or replace function public.research_spend()
returns table (today_usd numeric, month_usd numeric, tz text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with c as (select coalesce(timezone, 'Europe/Malta') as tz from public.research_config where id = 1)
  select
    coalesce(sum(u.cost_usd) filter (where (u.created_at at time zone c.tz)::date = (now() at time zone c.tz)::date), 0),
    coalesce(sum(u.cost_usd) filter (where date_trunc('month', u.created_at at time zone c.tz) = date_trunc('month', now() at time zone c.tz)), 0),
    c.tz
  from c left join public.research_usage u on u.created_at > now() - interval '32 days'
  group by c.tz;
$$;
revoke all on function public.research_spend() from public, anon, authenticated;
grant execute on function public.research_spend() to service_role;

-- Destinatari push per tipo di notifica. Rispetta pubblico, stato dello
-- studente (research_can_read) e preferenze; un utente senza preferenze
-- salvate riceve solo il riepilogo giornaliero.
create or replace function public.research_push_targets(p_kind text, p_ref uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_subs jsonb;
begin
  with users as (
    select p.id as user_id from public.profiles p
    left join public.research_notify_prefs np on np.user_id = p.id
    where public.research_can_read(p.id)
      and case p_kind
        when 'digest'         then coalesce(np.digest, true)
        when 'high_relevance' then coalesce(np.high_relevance, false)
        when 'market_change'  then coalesce(np.market_changes, false)
        when 'new_evidence'   then coalesce(np.new_evidence, false)
        when 'saved_update'   then coalesce(np.saved_updates, false) and exists (
          select 1 from public.research_bookmarks b
          join public.research_articles a on a.id = b.article_id
          join public.research_articles n on n.id = p_ref
          where b.user_id = p.id and b.article_id <> n.id
            and (a.id = n.parent_article_id or (n.mechanism_id is not null and a.mechanism_id = n.mechanism_id))
        )
        else false end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'endpoint', s.endpoint, 'keys', s.keys, 'platform', s.platform, 'native_token', s.native_token)), '[]'::jsonb)
    into v_subs
  from public.push_subscriptions s
  join users u on u.user_id = s.user_id;
  return v_subs;
end;
$$;
revoke all on function public.research_push_targets(text, uuid) from public, anon, authenticated;
grant execute on function public.research_push_targets(text, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Salvataggio atomico e idempotente di una ricerca prodotta da un lavoro.
-- Tutto in una transazione: meccanismo, ricerca, classificazione, documenti,
-- fonti, ipotesi, collegamenti. Se il lavoro ha già prodotto una ricerca
-- (riavvio, chiamata ripetuta) restituisce quella senza crearne un'altra.
-- ---------------------------------------------------------------------------
create or replace function public.research_save_article(p jsonb)
returns uuid
language plpgsql volatile security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_job     uuid := (p ->> 'job_id')::uuid;
  v_article uuid;
  v_mech    uuid;
  v_doc     uuid;
  v_tax     uuid;
  v_to      uuid;
  e         jsonb;
  a         jsonb := p -> 'article';
  m         jsonb := p -> 'mechanism';
  i         int := 0;
begin
  if v_job is null then raise exception 'job_id mancante'; end if;
  perform pg_advisory_xact_lock(hashtext('research_save_' || v_job::text));

  select id into v_article from public.research_articles where job_id = v_job;
  if v_article is not null then return v_article; end if;

  v_mech := nullif(m ->> 'id', '')::uuid;
  if v_mech is not null and not exists (select 1 from public.research_mechanisms where id = v_mech) then
    v_mech := null;
  end if;
  if v_mech is null then
    insert into public.research_mechanisms (title, canonical_en, summary, scientific_status, embedding)
    values (m ->> 'title', m ->> 'canonical_en', m ->> 'summary',
            coalesce(m ->> 'scientific_status', 'documented'),
            case when nullif(m ->> 'embedding', '') is null then null else (m ->> 'embedding')::extensions.vector end)
    returning id into v_mech;
  else
    update public.research_mechanisms set updated_at = now() where id = v_mech;
  end if;

  insert into public.research_articles (
    mechanism_id, parent_article_id, job_id, relation_type, title, subtitle, summary, executive_summary,
    mechanism, evidence_summary, data_requirements, limitations, scores, overall_score, keywords,
    frequency_slug, scientific_status, editorial_status, quality, duplicate_of, model)
  values (
    v_mech,
    case when exists (select 1 from public.research_articles x where x.id = nullif(a ->> 'parent_article_id', '')::uuid)
         then nullif(a ->> 'parent_article_id', '')::uuid else null end,
    v_job,
    a ->> 'relation_type', a ->> 'title', nullif(a ->> 'subtitle', ''), coalesce(a ->> 'summary', ''),
    coalesce(a ->> 'executive_summary', ''),
    coalesce(a -> 'mechanism', '{}'::jsonb), coalesce(a -> 'evidence_summary', '{}'::jsonb),
    coalesce(a -> 'data_requirements', '{}'::jsonb), coalesce(a -> 'limitations', '{}'::jsonb),
    coalesce(a -> 'scores', '{}'::jsonb), nullif(a ->> 'overall_score', '')::numeric,
    coalesce(array(select jsonb_array_elements_text(coalesce(a -> 'keywords', '[]'::jsonb))), '{}'),
    nullif(a ->> 'frequency_slug', ''), coalesce(a ->> 'scientific_status', 'documented'),
    coalesce(a ->> 'editorial_status', 'review'), coalesce(a -> 'quality', '{}'::jsonb),
    case when exists (select 1 from public.research_articles x where x.id = nullif(a ->> 'duplicate_of', '')::uuid)
         then nullif(a ->> 'duplicate_of', '')::uuid else null end,
    p ->> 'model')
  returning id into v_article;

  for e in select value from jsonb_array_elements(coalesce(p -> 'tags', '[]'::jsonb)) loop
    select id into v_tax from public.research_taxonomy where dimension = e ->> 'dimension' and slug = e ->> 'slug';
    if v_tax is not null then
      insert into public.research_article_tags (article_id, taxonomy_id, is_primary)
      values (v_article, v_tax, coalesce((e ->> 'is_primary')::boolean, false))
      on conflict (article_id, taxonomy_id) do update set is_primary = research_article_tags.is_primary or excluded.is_primary;
    end if;
  end loop;

  i := 0;
  for e in select value from jsonb_array_elements(coalesce(p -> 'sources', '[]'::jsonb)) loop
    i := i + 1;
    insert into public.research_documents (url, url_key, source_id, title, publisher, published_on, version, retrieved_via, last_checked_at, last_http_status)
    values (e ->> 'url', e ->> 'url_key', nullif(e ->> 'source_id', '')::uuid, nullif(e ->> 'title', ''),
            nullif(e ->> 'publisher', ''), nullif(e ->> 'published_on', ''), nullif(e ->> 'version', ''),
            coalesce(e ->> 'retrieved_via', 'web_fetch'), now(), nullif(e ->> 'http_status', '')::int)
    on conflict (url_key) do update set
      last_checked_at  = now(),
      title            = coalesce(research_documents.title, excluded.title),
      publisher        = coalesce(research_documents.publisher, excluded.publisher),
      published_on     = coalesce(excluded.published_on, research_documents.published_on),
      version          = coalesce(excluded.version, research_documents.version),
      source_id        = coalesce(research_documents.source_id, excluded.source_id),
      retrieved_via    = case when excluded.retrieved_via = 'web_fetch' then 'web_fetch' else research_documents.retrieved_via end,
      last_http_status = coalesce(excluded.last_http_status, research_documents.last_http_status)
    returning id into v_doc;

    insert into public.research_article_sources (
      article_id, document_id, ref_code, role, publisher, title, published_on, version, section_ref,
      excerpt, excerpt_verified, relevance, verification, accessed_at, sort)
    values (
      v_article, v_doc, nullif(e ->> 'ref_code', ''), coalesce(e ->> 'role', 'supporting'),
      nullif(e ->> 'publisher', ''), nullif(e ->> 'title', ''), nullif(e ->> 'published_on', ''),
      nullif(e ->> 'version', ''), nullif(e ->> 'section_ref', ''),
      nullif(left(e ->> 'excerpt', 400), ''), coalesce((e ->> 'excerpt_verified')::boolean, false),
      nullif(e ->> 'relevance', ''), coalesce(e ->> 'verification', 'fetched'),
      coalesce(nullif(e ->> 'accessed_at', '')::timestamptz, now()), i)
    on conflict (article_id, document_id) do nothing;
  end loop;

  i := 0;
  for e in select value from jsonb_array_elements(coalesce(p -> 'hypotheses', '[]'::jsonb)) loop
    i := i + 1;
    insert into public.research_hypotheses (article_id, mechanism_id, code, title, description, rationale, details, test_plan, spacequant_spec, status, sort)
    values (v_article, v_mech, coalesce(nullif(e ->> 'code', ''), 'H' || i), e ->> 'title',
            coalesce(e ->> 'description', ''), coalesce(e ->> 'rationale', ''),
            coalesce(e -> 'details', '{}'::jsonb), coalesce(e -> 'test_plan', '{}'::jsonb),
            coalesce(e -> 'spacequant_spec', '{}'::jsonb), 'proposed', i);
  end loop;

  for e in select value from jsonb_array_elements(coalesce(p -> 'links', '[]'::jsonb)) loop
    v_to := nullif(e ->> 'to_article_id', '')::uuid;
    if v_to is not null and v_to <> v_article and exists (select 1 from public.research_articles where id = v_to) then
      insert into public.research_links (from_article_id, to_article_id, kind, score)
      values (v_article, v_to, coalesce(e ->> 'kind', 'related'), nullif(e ->> 'score', '')::numeric)
      on conflict do nothing;
    end if;
  end loop;

  update public.research_jobs set article_id = v_article, updated_at = now() where id = v_job;
  return v_article;
end;
$$;
revoke all on function public.research_save_article(jsonb) from public, anon, authenticated;
grant execute on function public.research_save_article(jsonb) to service_role;

create or replace function public.research_save_market_change(p jsonb)
returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_job uuid := (p ->> 'job_id')::uuid;
  v_id  uuid;
begin
  if v_job is null then raise exception 'job_id mancante'; end if;
  perform pg_advisory_xact_lock(hashtext('research_save_' || v_job::text));
  select id into v_id from public.research_market_changes where job_id = v_job;
  if v_id is not null then return v_id; end if;

  insert into public.research_market_changes (
    mechanism_id, job_id, title, summary, previous_rule, new_rule, announced_on, effective_on,
    affected_mechanism_ids, affected_hypothesis_ids, retest_required, proposed_mechanism_status,
    severity, sources, editorial_status, quality)
  values (
    nullif(p ->> 'mechanism_id', '')::uuid, v_job, p ->> 'title', coalesce(p ->> 'summary', ''),
    coalesce(p ->> 'previous_rule', ''), coalesce(p ->> 'new_rule', ''),
    nullif(p ->> 'announced_on', ''), nullif(p ->> 'effective_on', ''),
    coalesce(array(select (x)::uuid from jsonb_array_elements_text(coalesce(p -> 'affected_mechanism_ids', '[]'::jsonb)) x), '{}'),
    coalesce(array(select (x)::uuid from jsonb_array_elements_text(coalesce(p -> 'affected_hypothesis_ids', '[]'::jsonb)) x
                   where exists (select 1 from public.research_hypotheses h where h.id = (x)::uuid)), '{}'),
    coalesce((p ->> 'retest_required')::boolean, false), nullif(p ->> 'proposed_mechanism_status', ''),
    coalesce(p ->> 'severity', 'medium'), coalesce(p -> 'sources', '[]'::jsonb),
    coalesce(p ->> 'editorial_status', 'review'), coalesce(p -> 'quality', '{}'::jsonb))
  returning id into v_id;

  update public.research_jobs set market_change_id = v_id, updated_at = now() where id = v_job;
  return v_id;
end;
$$;
revoke all on function public.research_save_market_change(jsonb) from public, anon, authenticated;
grant execute on function public.research_save_market_change(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Pubblicazione programmata: l'admin approva una ricerca e questa prende il
-- primo giorno libero del calendario (giorni e orario delle impostazioni, al
-- massimo «ricerche al giorno» per data, contando anche quelle già uscite
-- quel giorno). La pubblica il cron all'orario previsto, anche con il motore
-- spento: le notifiche partono dal trigger di pubblicazione, come sempre.
-- ---------------------------------------------------------------------------
create or replace function public.research_next_slot(p_exclude uuid default null)
returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  c record;
  d date;
  v_slot timestamptz;
  v_taken int;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'Riservato agli amministratori';
  end if;
  select run_days, run_time, timezone, greatest(max_daily, 1) as per_day into c
  from public.research_config where id = 1;
  if not found then return null; end if;
  for i in 0..730 loop
    d := (now() at time zone c.timezone)::date + i;
    continue when not (extract(isodow from d)::int = any(c.run_days));
    v_slot := (d + c.run_time) at time zone c.timezone;
    continue when v_slot <= now() + interval '10 minutes';
    select count(*) into v_taken from public.research_articles a
    where (p_exclude is null or a.id <> p_exclude)
      and ((a.editorial_status = 'approved' and a.scheduled_for is not null
            and (a.scheduled_for at time zone c.timezone)::date = d)
        or (a.editorial_status = 'published' and a.published_at is not null
            and (a.published_at at time zone c.timezone)::date = d));
    if v_taken < c.per_day then return v_slot; end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.research_next_slot(uuid) from public, anon;
grant execute on function public.research_next_slot(uuid) to authenticated, service_role;

create or replace function public.research_schedule_article(p_id uuid, p_at timestamptz default null)
returns timestamptz
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_at timestamptz;
begin
  if not public.is_admin() then raise exception 'Riservato agli amministratori'; end if;
  -- Due approvazioni contemporanee non prendono lo stesso posto in calendario.
  perform pg_advisory_xact_lock(hashtext('research_schedule'));
  select editorial_status into v_status from public.research_articles where id = p_id for update;
  if not found then raise exception 'Ricerca non trovata'; end if;
  if v_status not in ('draft', 'review', 'approved') then
    raise exception 'Si possono programmare solo ricerche in revisione o già in calendario';
  end if;
  v_at := coalesce(p_at, public.research_next_slot(p_id));
  if v_at is null then raise exception 'Nessun giorno libero: controlla i giorni di pubblicazione nelle impostazioni'; end if;
  if v_at <= now() then raise exception 'La data di uscita deve essere nel futuro'; end if;
  update public.research_articles set editorial_status = 'approved', scheduled_for = v_at where id = p_id;
  return v_at;
end;
$$;
revoke all on function public.research_schedule_article(uuid, timestamptz) from public, anon;
grant execute on function public.research_schedule_article(uuid, timestamptz) to authenticated;

create or replace function public.research_publish_due()
returns int
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare n int;
begin
  update public.research_articles
     set editorial_status = 'published', published_at = scheduled_for
   where editorial_status = 'approved' and scheduled_for is not null and scheduled_for <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.research_publish_due() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Cron: ogni 5 minuti pubblica le ricerche programmate e chiama il motore con
-- un codice monouso
-- ---------------------------------------------------------------------------
create or replace function public.research_tick()
returns void
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_nonce uuid;
begin
  begin
    perform public.research_publish_due();
  exception when others then
    raise warning 'research_publish_due: %', sqlerrm;
  end;
  delete from public.research_ticks where created_at < now() - interval '1 day';
  insert into public.research_ticks default values returning nonce into v_nonce;
  perform net.http_post(
    url                  := 'https://taoogdrhpcufacveikqw.supabase.co/functions/v1/research-engine',
    body                 := jsonb_build_object('tick', v_nonce),
    params               := '{}'::jsonb,
    headers              := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 60000
  );
end;
$$;
revoke all on function public.research_tick() from public, anon, authenticated;

create or replace function public.research_claim_tick(p_nonce uuid)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  update public.research_ticks set used_at = now()
  where nonce = p_nonce and used_at is null and created_at > now() - interval '10 minutes';
  return found;
end;
$$;
revoke all on function public.research_claim_tick(uuid) from public, anon, authenticated;
grant execute on function public.research_claim_tick(uuid) to service_role;

select cron.schedule('research-engine-tick', '*/5 * * * *', $cron$ select public.research_tick() $cron$);

-- ---------------------------------------------------------------------------
-- Bucket privato per lo stato temporaneo dei lavori (conversazioni lunghe
-- interrotte da pause_turn). Nessuna policy per i client; i file si
-- cancellano a fine lavoro.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('research-jobs', 'research-jobs', false)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.research_config          enable row level security;
alter table public.research_taxonomy        enable row level security;
alter table public.research_sources         enable row level security;
alter table public.research_documents       enable row level security;
alter table public.research_mechanisms      enable row level security;
alter table public.research_articles        enable row level security;
alter table public.research_article_tags    enable row level security;
alter table public.research_article_sources enable row level security;
alter table public.research_hypotheses      enable row level security;
alter table public.research_results         enable row level security;
alter table public.research_versions        enable row level security;
alter table public.research_links           enable row level security;
alter table public.research_market_changes  enable row level security;
alter table public.research_topics          enable row level security;
alter table public.research_runs            enable row level security;
alter table public.research_jobs            enable row level security;
alter table public.research_usage           enable row level security;
alter table public.research_bookmarks       enable row level security;
alter table public.research_notify_prefs    enable row level security;
alter table public.research_notify_queue    enable row level security;
alter table public.research_digest_log      enable row level security;
alter table public.research_ticks           enable row level security;

revoke all on public.research_ticks, public.research_notify_queue, public.research_digest_log from anon, authenticated;

-- Solo admin (lettura e scrittura)
do $$
declare t text;
begin
  foreach t in array array['research_config','research_sources','research_versions','research_topics',
                           'research_runs','research_jobs','research_usage']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())', t || '_admin_all', t);
  end loop;
end $$;

-- Scrittura solo admin; la lettura è definita sotto, tabella per tabella.
do $$
declare t text;
begin
  foreach t in array array['research_taxonomy','research_documents','research_mechanisms','research_links']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_write', t);
    execute format('create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())', t || '_admin_write', t);
  end loop;
end $$;

-- Categorie: visibili a chi ha accesso.
create policy research_taxonomy_read on public.research_taxonomy for select
  using (public.is_admin() or public.research_can_read(auth.uid()));

-- Meccanismi: solo quelli legati a una ricerca o a un cambiamento pubblicati
-- (bozze, ricerche scartate e argomenti ancora in lavorazione restano privati).
create policy research_mechanisms_read on public.research_mechanisms for select using (
  public.is_admin() or (public.research_can_read(auth.uid()) and (
    exists (select 1 from public.research_articles a
            where a.mechanism_id = research_mechanisms.id and a.editorial_status = 'published')
    or exists (select 1 from public.research_market_changes c
               where c.editorial_status = 'published'
                 and (c.mechanism_id = research_mechanisms.id or research_mechanisms.id = any(c.affected_mechanism_ids))))));

-- Documenti: solo quelli citati da una ricerca pubblicata.
create policy research_documents_read on public.research_documents for select using (
  public.is_admin() or (public.research_can_read(auth.uid()) and exists (
    select 1 from public.research_article_sources s
    join public.research_articles a on a.id = s.article_id
    where s.document_id = research_documents.id and a.editorial_status = 'published')));

-- Collegamenti: solo se entrambe le ricerche sono pubblicate.
create policy research_links_read on public.research_links for select using (
  public.is_admin() or (public.research_can_read(auth.uid())
    and exists (select 1 from public.research_articles a where a.id = from_article_id and a.editorial_status = 'published')
    and exists (select 1 from public.research_articles b where b.id = to_article_id and b.editorial_status = 'published')));

drop policy if exists research_articles_read on public.research_articles;
create policy research_articles_read on public.research_articles for select
  using (public.is_admin() or (editorial_status = 'published' and public.research_can_read(auth.uid())));
drop policy if exists research_articles_admin_write on public.research_articles;
create policy research_articles_admin_write on public.research_articles for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists research_market_changes_read on public.research_market_changes;
create policy research_market_changes_read on public.research_market_changes for select
  using (public.is_admin() or (editorial_status = 'published' and public.research_can_read(auth.uid())));
drop policy if exists research_market_changes_admin_write on public.research_market_changes;
create policy research_market_changes_admin_write on public.research_market_changes for all
  using (public.is_admin()) with check (public.is_admin());

do $$
declare t text;
begin
  foreach t in array array['research_article_tags','research_article_sources','research_hypotheses']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format($p$create policy %I on public.%I for select using (
      public.is_admin() or exists (
        select 1 from public.research_articles a
        where a.id = article_id and a.editorial_status = 'published' and public.research_can_read(auth.uid())))$p$,
      t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_write', t);
    execute format('create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())', t || '_admin_write', t);
  end loop;
end $$;

drop policy if exists research_results_read on public.research_results;
create policy research_results_read on public.research_results for select using (
  public.is_admin() or exists (
    select 1 from public.research_hypotheses h
    join public.research_articles a on a.id = h.article_id
    where h.id = hypothesis_id and a.editorial_status = 'published' and public.research_can_read(auth.uid())));
drop policy if exists research_results_admin_write on public.research_results;
create policy research_results_admin_write on public.research_results for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists research_bookmarks_own on public.research_bookmarks;
create policy research_bookmarks_own on public.research_bookmarks for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.research_can_read(auth.uid()));

drop policy if exists research_notify_prefs_own on public.research_notify_prefs;
create policy research_notify_prefs_own on public.research_notify_prefs for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

commit;
