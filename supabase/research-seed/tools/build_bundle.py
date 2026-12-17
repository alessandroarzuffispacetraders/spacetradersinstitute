#!/usr/bin/env python3
"""Controlla le ricerche interne e prepara il file da importare dal pannello admin.

Per ogni ricerca in ../items/*.json (stesso formato della scheda prodotta dal
motore, vedi articleSchema in functions/research-engine/schema.ts):
  - controlla struttura, valori ammessi e riferimenti [S1], [S2]…;
  - scarica OGNI fonte (fetch_text.py) e la accetta solo se è leggibile;
  - accetta un estratto solo se si ritrova parola per parola nel documento;
  - rifiuta le fonti dei siti esclusi (BLOCKED, come nelle impostazioni).
Per ogni verifica di regola in ../rechecks/*.json (vedi README) fa gli stessi
controlli sui documenti riletti e sulle fonti della eventuale modifica.
Qualunque errore blocca la generazione del file: nessuna fonte o citazione
non verificata può arrivare all'import.

Uso: python build_bundle.py [--out ../bundle.json] [--only chiave]
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
import time
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_text import fetch, quote_found, read_text  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ITEMS = os.path.join(HERE, '..', 'items')
RECHECKS = os.path.join(HERE, '..', 'rechecks')

# Siti mai consultati né citati (condizioni d'uso che vietano l'uso con sistemi
# di AI o la ridistribuzione). Tenere allineato con research_config.blocked_domains.
BLOCKED = ['msci.com']
UUID_RE = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', re.I)


def blocked(url: str) -> bool:
    host = (urlparse(url).hostname or '').lower().removeprefix('www.')
    return any(host == d or host.endswith('.' + d) for d in BLOCKED)


def read_source(url: str, excerpt: str, label: str, errors: list, fetched: list, quotes: list, title: str = '') -> None:
    """Scarica la fonte, la aggiunge a fetched e verifica l'estratto (se c'è)."""
    if blocked(url):
        errors.append(f'{label}: sito escluso (condizioni d’uso): {url}')
        return
    meta = fetch(url)
    if not meta.get('ok'):
        errors.append(f'{label}: fonte non leggibile ({meta.get("error")}): {url}')
        return
    fetched.append({'url': url, 'title': title or meta.get('title') or '', 'retrieved_at': meta['retrieved_at'],
                    'is_pdf': bool(meta.get('is_pdf'))})
    ex = (excerpt or '').strip()
    if ex:
        r = quote_found(ex, read_text(meta))
        if r == 'verified':
            quotes.append({'url': url, 'quote': ex})
        else:
            errors.append(f'{label}: estratto {"troppo corto" if r == "too_short" else "NON trovato nel documento"}: «{ex[:100]}»')
        if len(ex) > 300:
            errors.append(f'{label}: estratto oltre 300 caratteri')

TAX = {
    'mechanism': ['institutional_rebalancing', 'currency_hedging', 'derivatives_hedging', 'execution_benchmarking',
                  'market_microstructure', 'liquidity_inventory', 'capital_constraints', 'margin_requirements',
                  'monetary_policy', 'portfolio_allocation', 'volatility_targeting', 'derivatives_expiration',
                  'settlement_rollover', 'market_structure'],
    'participant': ['central_banks', 'commercial_banks', 'investment_banks', 'asset_managers', 'pension_funds',
                    'sovereign_wealth_funds', 'index_funds', 'leveraged_etfs', 'hedge_funds', 'cta_systematic',
                    'options_dealers', 'market_makers', 'clearing_houses', 'insurance_companies',
                    'multinational_corporations', 'other_institutional'],
    'market': ['forex', 'equity_indices', 'equities', 'commodities', 'precious_metals', 'bonds', 'interest_rates',
               'volatility', 'derivatives', 'intermarket'],
    'constraint': ['contractual', 'regulatory', 'mathematical', 'economic', 'operational', 'discretionary'],
    'frequency': ['intraday', 'daily', 'weekly', 'monthly', 'quarterly', 'annual', 'event_driven'],
}
SCORE_KEYS = ['obligation', 'recurrence', 'economic_relevance', 'timing_predictability',
              'direction_predictability', 'evidence_quality', 'data_availability', 'automatability']
TOP_KEYS = ['decision', 'discard_reason', 'relation', 'title', 'subtitle', 'summary', 'executive_summary',
            'canonical_en', 'keywords', 'classification', 'mechanism', 'evidence_summary', 'sources', 'hypotheses',
            'data_requirements', 'limitations', 'scores', 'scientific_status']


LIVE_LEVELS = ('mt5', 'free_data', 'paid_data', 'not_tradable')
LIVE_KINDS = ('calendar', 'mt5', 'free', 'paid')
# Gruppo SpaceQuant (stato del 16/12/2026), obbligatorio per ogni ipotesi:
# g1 backtest e MT5 dopo la parità, g2 MT5 più avanti, g3 solo studio, out non testabile.
SQ_GROUPS = ('g1', 'g2', 'g3', 'out')


def check_live(lv) -> list[str]:
    """spacequant_spec.live: cosa serve per far girare l'ipotesi in live su MT5."""
    if not isinstance(lv, dict):
        return ['manca spacequant_spec.live (cosa serve per farla girare in live)']
    errs = []
    if lv.get('level') not in LIVE_LEVELS:
        errs.append(f'live.level non valido: {lv.get("level")}')
    inputs = lv.get('inputs') or []
    if not inputs:
        errs.append('live.inputs vuoto: elenca calendari e dati che servono in live')
    for x in inputs:
        if not str(x.get('name') or '').strip() or not str(x.get('source') or '').strip():
            errs.append('live.inputs: ogni voce vuole name e source')
        if x.get('kind') not in LIVE_KINDS:
            errs.append(f'live.inputs: kind non valido {x.get("kind")}')
    need = [x.get('kind') for x in inputs if not x.get('optional')]
    derived = 'paid_data' if 'paid' in need else 'free_data' if 'free' in need else 'mt5'
    if lv.get('level') in ('mt5', 'free_data', 'paid_data') and lv['level'] != derived:
        errs.append(f'live.level è {lv["level"]} ma gli input obbligatori indicano {derived}')
    group = lv.get('group')
    if group not in SQ_GROUPS:
        errs.append(f'live.group mancante o non valido ({group}): indica il gruppo SpaceQuant g1/g2/g3/out')
    elif lv.get('level') in ('not_tradable', 'paid_data') and group != 'out':
        errs.append(f'live.group è {group} ma il livello {lv["level"]} vuole «out»')
    if lv.get('csv_bridge') and group != 'g2':
        errs.append('live.csv_bridge vale solo per il gruppo g2')
    if 'group_note' in lv and not isinstance(lv['group_note'], str):
        errs.append('live.group_note deve essere un testo')
    return errs


def check_item(key: str, a: dict) -> tuple[list[str], list[str], dict]:
    errors: list[str] = []
    warns: list[str] = []
    missing = [k for k in TOP_KEYS if k not in a]
    if missing:
        errors.append(f'campi mancanti: {", ".join(missing)}')
        return errors, warns, {}
    if a['decision'] != 'publish_candidate':
        errors.append('decision deve essere "publish_candidate"')
    if a['scientific_status'] not in ('documented', 'hypothesis', 'insufficient_data'):
        errors.append(f'scientific_status non valido: {a["scientific_status"]}')
    if (a.get('relation') or {}).get('type') != 'new_mechanism':
        errors.append('relation.type deve essere "new_mechanism" (i collegamenti li calcola l’import)')
    for f in ('title', 'summary', 'executive_summary', 'canonical_en'):
        if not str(a.get(f) or '').strip():
            errors.append(f'{f} vuoto')

    c = a['classification']
    if c.get('primary_mechanism') not in TAX['mechanism']:
        errors.append(f'primary_mechanism non valido: {c.get("primary_mechanism")}')
    for dim, field in (('mechanism', 'mechanisms'), ('participant', 'participants'), ('market', 'markets'), ('constraint', 'constraints')):
        bad = [x for x in c.get(field) or [] if x not in TAX[dim]]
        if bad:
            errors.append(f'classification.{field}: valori non ammessi {bad}')
        if not c.get(field):
            errors.append(f'classification.{field} vuoto')
    if c.get('frequency') not in TAX['frequency']:
        errors.append(f'frequency non valida: {c.get("frequency")}')

    for k in SCORE_KEYS:
        sc = (a['scores'] or {}).get(k) or {}
        if not isinstance(sc.get('score'), int) or not 0 <= sc['score'] <= 10:
            errors.append(f'punteggio {k} non valido')
        if not str(sc.get('rationale') or '').strip():
            errors.append(f'motivazione del punteggio {k} mancante')

    hyps = a.get('hypotheses') or []
    if not hyps:
        errors.append('nessuna ipotesi')
    for h in hyps:
        for f in ('code', 'title', 'description', 'null_hypothesis', 'control_group'):
            if not str(h.get(f) or '').strip():
                errors.append(f'ipotesi {h.get("code")}: {f} vuoto')
        sq = h.get('spacequant_spec') or {}
        if not sq.get('events') or not sq.get('variables'):
            errors.append(f'ipotesi {h.get("code")}: spacequant_spec senza eventi o variabili')
        for v in sq.get('variables') or []:
            if v.get('role') not in ('independent', 'dependent', 'control', 'filter'):
                errors.append(f'ipotesi {h.get("code")}: ruolo variabile non valido {v.get("role")}')
        errors.extend(f'ipotesi {h.get("code")}: {e}' for e in check_live(sq.get('live')))

    # Fonti: ogni URL scaricato davvero, ogni estratto ritrovato nel testo.
    refs = set()
    fetched, quotes = [], []
    for s in a.get('sources') or []:
        ref, url = s.get('ref'), str(s.get('url') or '').strip()
        if not re.fullmatch(r'S\d{1,2}', str(ref or '')):
            errors.append(f'riferimento fonte non valido: {ref}')
        if ref in refs:
            errors.append(f'riferimento duplicato: {ref}')
        refs.add(ref)
        if s.get('role') not in ('supporting', 'contrary', 'context'):
            errors.append(f'{ref}: role non valido')
        read_source(url, str(s.get('excerpt') or ''), str(ref), errors, fetched, quotes, s.get('title') or '')
    if len(fetched) < 2:
        errors.append(f'fonti leggibili {len(fetched)}: ne servono almeno 2')
    if not quotes:
        warns.append('nessun estratto verificato')

    for st in (a.get('mechanism') or {}).get('statements') or []:
        if st.get('source_ref') and st['source_ref'] not in refs:
            errors.append(f'affermazione con riferimento inesistente {st["source_ref"]}: {st.get("text", "")[:60]}')
        if st.get('basis') == 'fatto_documentato' and not st.get('source_ref'):
            errors.append(f'fatto documentato senza fonte: {st.get("text", "")[:60]}')
    return errors, warns, {'fetched': fetched, 'verified_quotes': quotes}


def check_recheck(key: str, r: dict) -> tuple[list[str], dict]:
    """Verifica di una regola segnalata «da riverificare» (formato nel README)."""
    errors: list[str] = []
    fetched, quotes = [], []
    if not UUID_RE.fullmatch(str(r.get('mechanism_id') or '')):
        errors.append('mechanism_id mancante o non valido (si prende dal file di stato)')
    outcome = r.get('outcome')
    if outcome not in ('unchanged', 'change'):
        errors.append('outcome deve essere "unchanged" o "change"')
    if not str(r.get('note') or '').strip():
        errors.append('note vuota: scrivi cosa hai controllato')
    docs = r.get('documents') or []
    if not docs:
        errors.append('documents vuoto: elenca i documenti ufficiali riletti')
    for i, d in enumerate(docs, 1):
        read_source(str(d.get('url') or '').strip(), str(d.get('excerpt') or ''), f'documento {i}', errors, fetched, quotes, d.get('title') or '')
    if outcome == 'change':
        c = r.get('change') or {}
        for f in ('title', 'summary', 'previous_rule', 'new_rule'):
            if not str(c.get(f) or '').strip():
                errors.append(f'change.{f} vuoto')
        if c.get('severity') not in ('low', 'medium', 'high'):
            errors.append('change.severity deve essere low, medium o high')
        if c.get('proposed_mechanism_status') not in ('modified', 'inactive', 'unchanged'):
            errors.append('change.proposed_mechanism_status non valido')
        if not isinstance(c.get('retest_required'), bool):
            errors.append('change.retest_required deve essere true o false')
        for h in c.get('affected_hypothesis_ids') or []:
            if not UUID_RE.fullmatch(str(h)):
                errors.append(f'change.affected_hypothesis_ids: id non valido {h}')
        srcs = c.get('sources') or []
        if not srcs:
            errors.append('change.sources vuoto')
        for i, s in enumerate(srcs, 1):
            if not str(s.get('excerpt') or '').strip():
                errors.append(f'fonte della modifica {i}: serve un estratto verificabile')
            read_source(str(s.get('url') or '').strip(), str(s.get('excerpt') or ''), f'fonte della modifica {i}', errors, fetched, quotes, s.get('title') or '')
    seen, uniq = set(), []
    for f in fetched:
        if f['url'] not in seen:
            seen.add(f['url'])
            uniq.append(f)
    return errors, {'fetched': uniq, 'verified_quotes': quotes}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(HERE, '..', 'bundle.json'))
    ap.add_argument('--only', action='append', default=[])
    # Un lotto nuovo: le ricerche già in produzione non servono nel file di import
    # (e alcune fonti vecchie nel tempo cambiano o bloccano il download).
    ap.add_argument('--lotto', action='store_true', help='con --only scrive il file di import con le sole ricerche indicate')
    a = ap.parse_args()

    files = sorted(glob.glob(os.path.join(ITEMS, '*.json')))
    items, failed = [], 0
    for path in files:
        key = os.path.splitext(os.path.basename(path))[0]
        if a.only and key not in a.only:
            continue
        try:
            with open(path) as f:
                art = json.load(f)
        except Exception as e:
            print(f'✗ {key}: JSON non valido ({e})')
            failed += 1
            continue
        errors, warns, evidence = check_item(key, art)
        if errors:
            failed += 1
            print(f'✗ {key}')
            for e in errors:
                print(f'    - {e}')
        else:
            print(f'✓ {key}: {len(evidence["fetched"])} fonti lette, {len(evidence["verified_quotes"])} estratti verificati'
                  + (f' ({"; ".join(warns)})' if warns else ''))
            items.append({'key': key, 'article': art, 'evidence': evidence})

    for path in sorted(glob.glob(os.path.join(RECHECKS, '*.json'))):
        key = 'verifica-' + os.path.splitext(os.path.basename(path))[0]
        if a.only and key not in a.only:
            continue
        try:
            with open(path) as f:
                rc = json.load(f)
        except Exception as e:
            print(f'✗ {key}: JSON non valido ({e})')
            failed += 1
            continue
        errors, evidence = check_recheck(key, rc)
        if errors:
            failed += 1
            print(f'✗ {key}')
            for e in errors:
                print(f'    - {e}')
        else:
            print(f'✓ {key}: regola {"confermata" if rc["outcome"] == "unchanged" else "modificata"}, '
                  f'{len(evidence["fetched"])} documenti letti, {len(evidence["verified_quotes"])} estratti verificati')
            items.append({'key': key, 'kind': 'recheck', 'recheck': rc, 'evidence': evidence})

    if failed:
        print(f'\n{failed} ricerche con errori: file di import NON generato.')
        return 1
    if a.only and not a.lotto:
        print('\nControllo parziale superato (con --only il file di import non viene scritto; aggiungi --lotto per scriverlo).')
        return 0
    bundle = {'format': 'ist-research-import', 'version': 1,
              'generated_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'items': items}
    with open(a.out, 'w') as f:
        json.dump(bundle, f, ensure_ascii=False, indent=1)
    n_rc = sum(1 for i in items if i.get('kind') == 'recheck')
    print(f'\n{len(items) - n_rc} ricerche' + (f' e {n_rc} verifiche di regole' if n_rc else '') + f' pronte: {os.path.abspath(a.out)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
