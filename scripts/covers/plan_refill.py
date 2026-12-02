"""Rifornimento della scorta (cover_pool) con versioni NUOVE dei grafici già esistenti.

Prima la scorta aveva un grafico protagonista diverso per ogni voce: per
rifornirla bisognava disegnare grafici nuovi a mano, e a fine novembre 2026 si è
esaurita. Qui ogni grafico della libreria (charts.py) diventa una «famiglia» e
ogni versione usa un seme diverso: dati, forme e grafici di contorno cambiano,
lo stile resta identico (stesso disegno, stessa fotografia dello schermo).

Le funzioni claim_* del database (phase_cover_refill.sql) prendono prima le
famiglie usate meno volte, poi quelle con più parole del titolo nei tag: due
copertine della stessa famiglia arrivano solo dopo aver fatto il giro di tutte.

Uso:  python3 plan_refill.py OUT [versioni_trading] [versioni_mente]
      → OUT/{famiglia}-v{n}-dark.webp, -light.webp (copertine 3:2),
        -poster-dark.webp, -poster-light.webp (locandine 2:3, solo la prima
        versione di ogni famiglia) e OUT/refill.json con le righe per cover_pool.
Per rifornire ancora in futuro basta alzare il numero di versioni: i nomi già
usati (stesso famiglia e numero) danno sempre la stessa immagine, quindi si
caricano solo le righe nuove (il caricamento salta i nomi già presenti)."""
import json, os, sys, zlib
import numpy as np
from charts import render_cover, render_poster, set_theme, MENTAL_SECONDARY, TRADING_SECONDARY
from plan_pool import POOL

# Grafici che non cambiano col seme (sempre identici): niente versioni.
FIXED = {'surface', 'hypothesis', 'rings', 'waterfall', 'tree', 'odds', 'action_potential',
         'kelly', 'funnel', 'hypnogram', 'yerkes', 'focus_gauge', 'var_tail', 'circadian', 'memory_curve'}
# Deboli come protagonisti (solo numeri, blocchi piatti) o riservati (sfondo degli avvisi).
SKIP = {'table', 'coverage', 'spectrogram', 'broadcast'}

# Famiglie nuove nella scorta (protagonisti delle copertine di lezioni e live):
# tema e radici delle parole cercate in titolo e descrizione.
EXTRA = {
    'montecarlo': ('trading', ['monte carlo', 'montecarlo', 'simulaz', 'scenari', 'percors']),
    'hist': ('trading', ['distribuz', 'istogramm', 'rendiment', 'statistic']),
    'heatmap': ('trading', ['heatmap', 'parametr', 'ottimizz', 'griglia', 'stabilit']),
    'equity_dd': ('trading', ['equity', 'drawdown', 'performance', 'curva', 'capitale']),
    'scatter': ('trading', ['mae', 'mfe', 'stop', 'target', 'dispersion']),
    'candles': ('trading', ['candel', 'price action', 'grafic', 'prezzo', 'analisi tecnica']),
    'discr': ('trading', ['discrezional', 'quantitativ', 'metodo', 'sistematic']),
    'winrate': ('trading', ['win rate', 'winrate', 'payoff', 'rischio rendimento', 'edge', 'percentual']),
    'overfit': ('trading', ['overfit', 'curve fitting', 'validaz', 'sovraott']),
    'overfit_bars': ('trading', ['overfit', 'risultat', 'confronto', 'test']),
    'corr': ('trading', ['correlaz', 'matrice', 'portafogl', 'diversific']),
    'mc_expect': ('trading', ['aspettativ', 'monte carlo', 'previsione', 'realistic']),
    'walkforward': ('trading', ['walk forward', 'walk-forward', 'protocollo', 'finestr']),
    'cloud3d': ('trading', ['3d', 'ottimizz', 'spazio', 'parametr', 'nuvola']),
    'costs': ('trading', ['costi', 'commission', 'spread', 'slippage', 'broker']),
    'swap': ('trading', ['swap', 'overnight', 'rollover', 'interess']),
    'sessions': ('trading', ['sessione', 'sessioni', 'orari', 'londra', 'new york', 'asia', 'daily open']),
    'multiseries': ('trading', ['serie storiche', 'dataset', 'dati', 'mercati', 'storico']),
    'regression': ('trading', ['regression', 'paper', 'ricerca', 'ipotesi', 'statistic']),
    'tstat': ('trading', ['t-stat', 'significativ', 'test', 'statistic', 'p-value']),
    'cond_hist': ('trading', ['condizional', 'filtro', 'confronto', 'distribuz']),
    'random_vs_yours': ('trading', ['casual', 'random', 'fortuna', 'edge', 'strategia']),
    'percentiles': ('trading', ['percentil', 'banda', 'probabilit', 'scenari']),
    'table_heat': ('trading', ['tabella', 'report', 'metriche', 'statistich', 'risultat']),
    'pred_actual': ('trading', ['previs', 'modello', 'machine learning', 'predizion', 'reale']),
    'graph': ('trading', ['grafo', 'rete', 'collegament', 'knowledge', 'mappa']),
    'is_oos': ('trading', ['in sample', 'in-sample', 'out of sample', 'out-of-sample', 'validaz']),
    'breakout': ('trading', ['breakout', 'rottura', 'range', 'livell']),
    'prop': ('trading', ['prop', 'challenge', 'funded', 'conto', 'regole']),
    'cycle': ('trading', ['ciclo', 'cicli', 'giornalier', 'settimanal', 'stagional']),
    'underwater': ('trading', ['drawdown', 'recupero', 'perdite', 'underwater']),
    'bar3d': ('trading', ['3d', 'combinaz', 'matrice', 'parametr']),
    'radar': ('trading', ['profilo', 'valutaz', 'punteggio', 'confronto', 'metriche']),
    'contour': ('trading', ['contorn', 'superficie', 'mappa', 'ottimizz', 'livell']),
    'violin': ('trading', ['distribuz', 'variabilit', 'confronto', 'mercat']),
    'rmultiple': ('trading', ['r multiple', 'multipl', 'rischio', 'trade', 'risultat']),
    'hexbin': ('trading', ['densit', 'volatilit', 'dispersion', 'cluster']),
    'boxplot': ('trading', ['quartil', 'outlier', 'dispersion', 'statistic']),
    'calendar': ('trading', ['calendario', 'mensil', 'giorni', 'stagional', 'mese']),
    'ranges': ('trading', ['range', 'consolidament', 'accumulo', 'laterale', 'livell']),
    'polyfit': ('trading', ['overfitting', 'polinomi', 'modello', 'curve fitting', 'semplic']),
    'weekhour': ('trading', ['orari', 'giorno della settimana', 'settiman', 'timing', 'orario']),
    'sensitivity': ('trading', ['sensibilit', 'parametr', 'robust', 'stabilit']),
    'hour_dual': ('trading', ['orari', 'volume', 'volatilit', 'intraday']),
    'volprofile': ('trading', ['volume profile', 'volume', 'poc', 'liquidit', 'point of interest']),
    'parallel': ('trading', ['parametr', 'combinaz', 'ottimizz', 'multi']),
    'forest': ('trading', ['intervall', 'confidenza', 'stima', 'confronto']),
    'ecdf': ('trading', ['cumulativ', 'probabilit', 'distribuz', 'percentil']),
    'brain': ('mind', ['mente', 'cervello', 'mental', 'neuro']),
    'brain_top': ('mind', ['cervello', 'mente', 'pensier', 'consapevol']),
    'brain_lines': ('mind', ['cervello', 'struttura', 'mente', 'apprendiment']),
    'neuron_burst': ('mind', ['neuron', 'energia', 'attivaz', 'impuls', 'esplosiv']),
    'synapse': ('mind', ['sinaps', 'connession', 'rete', 'apprendiment']),
    'eeg': ('mind', ['onde cerebrali', 'eeg', 'attenzion', 'stato mentale']),
    'raster': ('mind', ['neuron', 'segnal', 'attivaz', 'risposta']),
    'bandpower': ('mind', ['frequenz', 'onde', 'alfa', 'beta', 'rilass']),
    'fmri': ('mind', ['risonanza', 'attivaz', 'cervello', 'emozion']),
    'chord': ('mind', ['connession', 'relazion', 'rete', 'comunicaz']),
    'tracto': ('mind', ['percorsi', 'connession', 'abitudin', 'cervello']),
    'cleft': ('mind', ['dopamin', 'neurotrasmett', 'ricompens', 'sinaps']),
    'wave_rings': ('mind', ['onde', 'calma', 'meditaz', 'presenza', 'respir']),
    'comfort': ('mind', ['comfort', 'zona di comfort', 'crescita', 'paura', 'cambiament']),
    'habit': ('mind', ['abitudin', 'routine', 'costanza', 'percorso', 'progress']),
    'attractor': ('mind', ['caos', 'incertezz', 'controllo', 'equilibri']),
    'calcium': ('mind', ['attivaz', 'neuron', 'sequenz', 'memoria']),
    'dendrite': ('mind', ['neuron', 'crescita', 'apprendiment', 'ramific']),
    'galaxy': ('mind', ['visione', 'obiettiv', 'prospettiv', 'universo', 'mindset']),
    'hrv': ('mind', ['cuore', 'battito', 'stress', 'respir', 'coerenza']),
    'molecule': ('mind', ['dopamin', 'chimica', 'ricompens', 'motivaz', 'dipendenz']),
}

FAMILIES = {**{k: v for k, v in POOL.items() if k not in FIXED},
            **{k: v for k, v in EXTRA.items() if k not in FIXED | SKIP}}


def versions(family, n):
    # Le famiglie della scorta di novembre hanno già la loro immagine (seme
    # seed_of in plan_pool.py): le versioni nuove partono da 2.
    first = 2 if family in POOL else 1
    return list(range(first, first + n))


def seed_of(family, k):
    return zlib.crc32(f'{family}#{k}'.encode()) % 10_000


def render(family, k, out, theme, poster):
    th = FAMILIES[family][0]; seed = seed_of(family, k); name = f'{family}-v{k}'
    if th == 'mind':
        pool = [s for s in MENTAL_SECONDARY if s != family]
        sec = list(np.random.default_rng(seed).choice(pool, 3, replace=False))
        render_cover(family, f'{out}/{name}-{theme}.webp', seed=seed, secondaries=sec)
    else:
        pool = [s for s in TRADING_SECONDARY if s != family]
        render_cover(family, f'{out}/{name}-{theme}.webp', seed=seed, pool=pool)
    if poster:
        render_poster(family, f'{out}/{name}-poster-{theme}.webp', seed=seed,
                      secondaries=list(np.random.default_rng(seed + 1).choice(pool, 4, replace=False)))


if __name__ == '__main__':
    out = sys.argv[1]
    n_trading = int(sys.argv[2]) if len(sys.argv) > 2 else 2
    n_mind = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    os.makedirs(out, exist_ok=True)
    rows = []
    for family, (th, tags) in FAMILIES.items():
        for i, k in enumerate(versions(family, n_mind if th == 'mind' else n_trading)):
            rows.append({'chart': f'{family}-v{k}', 'family': family, 'k': k, 'theme': th, 'tags': tags, 'poster': i == 0})
    for theme in ('dark', 'light'):
        set_theme(theme)
        for r in rows:
            render(r['family'], r['k'], out, theme, r['poster']); print(theme, r['chart'], flush=True)
    json.dump(rows, open(f'{out}/refill.json', 'w'), ensure_ascii=False, indent=1)
    print(len(rows), 'voci,', sum(r['poster'] for r in rows), 'con locandina')
