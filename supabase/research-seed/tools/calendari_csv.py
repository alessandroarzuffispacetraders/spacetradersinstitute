#!/usr/bin/env python3
"""Liste di eventi CSV per SpaceQuant, ricavate dalle SUE tabelle dei calendari di borsa.

Perché: l'EA esportato da SpaceQuant legge i calendari di eventi importati da CSV, non
ancora i calendari di borsa. Le date che dipendono dai festivi (ultimo giorno di borsa del
mese, terzo venerdì se festivo, gotobi spostati, giorni senza asta IBA, chiusure della SGE)
si sanno in anticipo: importate come lista di eventi arrivano anche nell'EA. Le date
vengono dalle stesse tabelle del backtest (research/serie_esterne/calendari_borsa_dati.py),
quindi backtest ed EA vedono gli stessi giorni.

Colonne di ogni file (formato dell'import «Calendario da file» di SpaceQuant):
  giorno      AAAA-MM-GG, giorno locale dell'evento nel fuso del file
  ora         HH:MM locale, solo dove l'evento ha un orario (altrimenti vuota)
  annunciato  da quando la data si sapeva: SpaceQuant la legge come «dalla mezzanotte
              dopo questo giorno». 1990-01-01 = dipende solo da regole e fine settimana
              (nota da sempre). Vuota = la data si è saputa solo dopo l'evento.
  regola      come è stata ricavata la riga

Uso: python calendari_csv.py [--sq ~/Developer/spacequant-app] [--out ../calendari] [--dal 2005-01-01]
"""
from __future__ import annotations

import argparse
import calendar
import csv
import importlib.util
import os
from datetime import date, timedelta

DA_SEMPRE = '1990-01-01'
HERE = os.path.dirname(os.path.abspath(__file__))


def carica_tabelle(sq: str) -> dict:
    p = os.path.join(sq, 'research', 'serie_esterne', 'calendari_borsa_dati.py')
    spec = importlib.util.spec_from_file_location('calendari_borsa_dati', p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def d8(n: int) -> date:
    return date(n // 10000, n // 100 % 100, n % 100)


class Borsa:
    def __init__(self, t: dict):
        self.fuso = t['fuso']
        self.dal = d8(t['dal'])
        self.fino_al = d8(t['fino_al'])
        self.chiuse = {d8(g): n for g, n in t['chiusure']}            # giorno → noto_dal (0 = da sempre)
        self.anticipate = {d8(g): (m, n) for g, m, n in t.get('chiusure_anticipate', ())}

    def dentro(self, g: date) -> bool:
        return self.dal <= g <= self.fino_al

    def aperta(self, g: date) -> bool:
        return g.weekday() < 5 and g not in self.chiuse

    def noto(self, g: date) -> int:
        """noto_dal della chiusura di g (0 se g è fine settimana o festivo da regola)."""
        return 0 if g.weekday() >= 5 else self.chiuse.get(g, 0)

    def annuncio(self, evento: date, decisivi) -> str | None:
        """Da quando l'evento si sapeva, dato l'insieme dei giorni chiusi che lo determinano.
        Ritorna None se i giorni non sono tutti dentro la tabella."""
        decisivi = list(decisivi)
        if not all(self.dentro(g) for g in decisivi + [evento]):
            return None
        noti = [self.noto(g) for g in decisivi if not self.aperta(g)]
        n = max(noti, default=0)
        if n == 0:
            return DA_SEMPRE
        nd = d8(n)
        if nd > evento:
            return ''                                     # saputo solo dopo l'evento
        return (nd - timedelta(days=1)).isoformat()      # «dalla mezzanotte dopo» = dall'inizio di noto_dal

    def seduta_prima_o_uguale(self, g: date) -> date:
        while not self.aperta(g):
            g -= timedelta(days=1)
        return g

    def ultima_seduta_mese(self, y: int, m: int) -> tuple[date, list[date]]:
        fine = date(y, m, calendar.monthrange(y, m)[1])
        e = self.seduta_prima_o_uguale(fine)
        return e, giorni(e + timedelta(days=1), fine)

    def prima_seduta_mese(self, y: int, m: int) -> tuple[date, list[date]]:
        g = inizio = date(y, m, 1)
        while not self.aperta(g):
            g += timedelta(days=1)
        return g, giorni(inizio, g - timedelta(days=1))


def giorni(a: date, b: date) -> list[date]:
    out = []
    while a <= b:
        out.append(a)
        a += timedelta(days=1)
    return out


def nesimo_venerdi(y: int, m: int, n: int) -> date:
    g = date(y, m, 1)
    g += timedelta(days=(4 - g.weekday()) % 7)
    return g + timedelta(weeks=n - 1)


def mesi(dal: date, al: date):
    y, m = dal.year, dal.month
    while (y, m) <= (al.year, al.month):
        yield y, m
        m += 1
        if m == 13:
            y, m = y + 1, 1


def scrivi(out_dir: str, nome: str, righe: list[dict]) -> int:
    visti, pulite = set(), []
    for r in sorted(righe, key=lambda r: r['giorno']):
        if r['giorno'] in visti:                          # un evento al giorno per serie
            continue
        visti.add(r['giorno'])
        pulite.append(r)
    with open(os.path.join(out_dir, nome), 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=['giorno', 'ora', 'annunciato', 'regola'])
        w.writeheader()
        for r in pulite:
            w.writerow({'ora': '', **r})
    return len(pulite)


def riga(g: date, ann: str, regola: str, ora: str = '') -> dict:
    return {'giorno': g.isoformat(), 'ora': ora, 'annunciato': ann, 'regola': regola}


def ultime_sedute(b: Borsa, dal: date, solo_mesi=None) -> list[dict]:
    out = []
    for y, m in mesi(max(dal, b.dal), b.fino_al):
        if solo_mesi and m not in solo_mesi:
            continue
        e, dec = b.ultima_seduta_mese(y, m)
        ann = b.annuncio(e, dec)
        if ann is not None and e >= dal:
            out.append(riga(e, ann, f'ultima seduta di {y}-{m:02d}'))
    return out


def prime_sedute(b: Borsa, dal: date, solo_mesi) -> list[dict]:
    out = []
    for y, m in mesi(max(dal, b.dal), b.fino_al):
        if m not in solo_mesi:
            continue
        e, dec = b.prima_seduta_mese(y, m)
        ann = b.annuncio(e, dec)
        if ann is not None and e >= dal:
            out.append(riga(e, ann, f'prima seduta di {y}-{m:02d}'))
    return out


def venerdi(b: Borsa, dal: date, n: int, solo_mesi=None, nome='venerdì') -> list[dict]:
    out = []
    for y, m in mesi(max(dal, b.dal), b.fino_al):
        if solo_mesi and m not in solo_mesi:
            continue
        t = nesimo_venerdi(y, m, n)
        e = b.seduta_prima_o_uguale(t)
        ann = b.annuncio(e, giorni(e + timedelta(days=1), t))
        if ann is not None and e >= dal:
            nota = f'{nome} di {y}-{m:02d}' + ('' if e == t else f' ({t.isoformat()} chiuso: seduta precedente)')
            out.append(riga(e, ann, nota))
    return out


def gotobi(b: Borsa, dal: date) -> list[dict]:
    out = []
    for y, m in mesi(max(dal, b.dal), b.fino_al):
        last = calendar.monthrange(y, m)[1]
        for d in (5, 10, 15, 20, 25, 30):
            if d > last:
                continue
            t = date(y, m, d)
            e = b.seduta_prima_o_uguale(t)
            ann = b.annuncio(e, giorni(e + timedelta(days=1), t))
            if ann is not None and e >= dal:
                nota = f'gotobi del {t.isoformat()}' + ('' if e == t else ' (spostato al giorno lavorativo precedente)')
                out.append(riga(e, ann, nota, '09:55'))
    return out


def chiusure_feriali(b: Borsa, dal: date, nome: str) -> list[dict]:
    out = []
    for g, n in sorted(b.chiuse.items()):
        if g.weekday() >= 5 or g < max(dal, b.dal) or not b.dentro(g):
            continue
        ann = DA_SEMPRE if n == 0 else ('' if d8(n) > g else (d8(n) - timedelta(days=1)).isoformat())
        out.append(riga(g, ann, nome))
    return out


def anticipate(b: Borsa, dal: date) -> list[dict]:
    out = []
    for g, (minuti, n) in sorted(b.anticipate.items()):
        if g < max(dal, b.dal) or not b.dentro(g):
            continue
        ann = DA_SEMPRE if n == 0 else ('' if d8(n) > g else (d8(n) - timedelta(days=1)).isoformat())
        out.append(riga(g, ann, 'chiusura anticipata', f'{minuti // 60:02d}:{minuti % 60:02d}'))
    return out


def wmr_fine_mese(dal: date, al: date) -> list[dict]:
    """Regola WMR (ricerca 17): ultimo giorno da lunedì a venerdì del mese (25/12 e 1/1 esclusi)."""
    out = []
    for y, m in mesi(dal, al):
        g = date(y, m, calendar.monthrange(y, m)[1])
        while g.weekday() >= 5 or (g.month, g.day) in ((12, 25), (1, 1)):
            g -= timedelta(days=1)
        out.append(riga(g, DA_SEMPRE, f'fix WMR di fine mese {y}-{m:02d} (regola di sole date)', '16:00'))
    return out


TRIM = (3, 6, 9, 12)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--sq', default=os.path.expanduser('~/Developer/spacequant-app'))
    ap.add_argument('--out', default=os.path.join(HERE, '..', 'calendari'))
    ap.add_argument('--dal', default='2005-01-01')
    a = ap.parse_args()
    mod = carica_tabelle(a.sq)
    t = mod.CALENDARI
    dal = date.fromisoformat(a.dal)
    os.makedirs(a.out, exist_ok=True)
    ny, xe, lo, tk, sh = (Borsa(t[k]) for k in ('XNYS', 'XETR', 'XLON', 'XTKS', 'XSHG'))

    files = {
        # NYSE — America/New_York
        'nyse_ultima_seduta_mese.csv': ultime_sedute(ny, dal),
        'nyse_ultima_seduta_trimestre.csv': ultime_sedute(ny, dal, TRIM),
        'nyse_prima_seduta_trimestre.csv': prime_sedute(ny, dal, (1, 4, 7, 10)),
        'nyse_chiusure_anticipate.csv': anticipate(ny, dal),
        'nyse_terzo_venerdi.csv': venerdi(ny, dal, 3, nome='terzo venerdì'),
        'nyse_terzo_venerdi_trimestrale.csv': venerdi(ny, dal, 3, TRIM, nome='terzo venerdì'),
        'nasdaq100_ricostituzione_annuale.csv': venerdi(ny, dal, 3, (12,), nome='ricostituzione annuale Nasdaq-100, terzo venerdì'),
        'nyse_quarto_venerdi.csv': venerdi(ny, dal, 4, nome='quarto venerdì'),
        # Xetra / Eurex — Europe/Berlin
        'xetra_ultima_seduta_mese.csv': ultime_sedute(xe, dal),
        'eurex_scadenza_mensile.csv': venerdi(xe, dal, 3, nome='scadenza Eurex, terzo venerdì'),
        'eurex_scadenza_trimestrale.csv': venerdi(xe, dal, 3, TRIM, nome='scadenza Eurex, terzo venerdì'),
        # Londra — Europe/London
        'londra_giorni_senza_asta_iba.csv': chiusure_feriali(lo, dal, 'giorno feriale di chiusura a Londra (niente aste IBA)'),
        'wmr_fine_mese.csv': wmr_fine_mese(max(dal, lo.dal), lo.fino_al),
        # Tokyo — Asia/Tokyo
        'tokyo_gotobi.csv': gotobi(tk, dal),
        'tokyo_ultima_seduta_mese.csv': [dict(r, ora='09:55') for r in ultime_sedute(tk, dal)],
        'nikkei_sq_mensile.csv': venerdi(tk, dal, 2, nome='SQ del Nikkei 225, secondo venerdì'),
        'nikkei_sq_trimestrale.csv': venerdi(tk, dal, 2, TRIM, nome='SQ del Nikkei 225, secondo venerdì'),
        # Shanghai — Asia/Shanghai
        'shanghai_giorni_chiusi.csv': chiusure_feriali(sh, dal, 'giorno feriale di chiusura in Cina (SGE chiusa)'),
    }
    for nome, righe in files.items():
        n = scrivi(a.out, nome, righe)
        vuoti = sum(1 for r in righe if r['annunciato'] == '')
        print(f'{nome:42s} {n:5d} righe  {righe[0]["giorno"] if righe else "-"} → {righe[-1]["giorno"] if righe else "-"}'
              + (f'  ({vuoti} saputi solo dopo)' if vuoti else ''))
    print(f'Fonte: {mod.SORGENTE} (tabelle di SpaceQuant)')


if __name__ == '__main__':
    main()
