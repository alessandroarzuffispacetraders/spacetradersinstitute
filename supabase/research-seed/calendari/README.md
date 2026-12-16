# Liste di eventi per SpaceQuant

Liste di date da importare in SpaceQuant come **calendario da file** («Dati esterni» →
importa un calendario). L'EA esportato legge i calendari di eventi importati, non
ancora i calendari di borsa: con queste liste le ipotesi che dipendono dai festivi
arrivano anche in MT5.

## Come si importano

Ogni file ha le colonne `giorno`, `ora`, `annunciato`, `regola`. Nell'import:

- **colonna del giorno:** `giorno`
- **colonna dell'ora:** `ora`, dove c'è
- **data d'annuncio:** dalla colonna `annunciato`
- **fuso:** quello indicato nella tabella sotto

`annunciato = 1990-01-01` vuol dire che la data dipende solo da regole e fine
settimana, quindi si sapeva da sempre. Una cella vuota vuol dire che la data si è
saputa solo dopo l'evento (succede una volta: Xetra, ottobre 2017). SpaceQuant legge
la data d'annuncio come «noto dalla mezzanotte dopo quel giorno».

## Da dove vengono

Le liste ricavate dai calendari di borsa vengono **dalle tabelle di SpaceQuant**:
`research/serie_esterne/calendari_borsa_dati.py` (exchange_calendars 4.13.4, più
l'avviso del Consiglio di Stato cinese per il 2027). Backtest ed EA vedono quindi gli
stessi giorni, comprese le date d'annuncio delle chiusure straordinarie. Per
rigenerarle dopo un aggiornamento delle tabelle:

    python3 tools/calendari_csv.py

Finiscono dove finiscono le tabelle (14 dicembre 2027; Shanghai 31 dicembre 2027).

| File | Fuso | Ricerche |
|---|---|---|
| `nyse_ultima_seduta_mese.csv` | America/New_York | 14 H1, H3 · 15 H1 (controllo) · 29 (giorni da escludere) |
| `nyse_ultima_seduta_trimestre.csv` | America/New_York | 15 H1, H2 |
| `nyse_prima_seduta_trimestre.csv` | America/New_York | 15 H2 |
| `nyse_chiusure_anticipate.csv` (con l'ora di chiusura) | America/New_York | filtro «seduta completa»: 01, 02, 05, 10, 12, 20, 24, 29 |
| `nyse_terzo_venerdi.csv` | America/New_York | 09 H2 |
| `nyse_terzo_venerdi_trimestrale.csv` | America/New_York | 20 H1 · 02 H1 (controllo) |
| `nasdaq100_ricostituzione_annuale.csv` | America/New_York | 02 H1 |
| `nyse_quarto_venerdi.csv` | America/New_York | 14 H3 |
| `xetra_ultima_seduta_mese.csv` | Europe/Berlin | 14 H2, H3 |
| `eurex_scadenza_mensile.csv` | Europe/Berlin | 27 H1, H2 · 04 H1 (controllo) |
| `eurex_scadenza_trimestrale.csv` | Europe/Berlin | 27 H1, H3 · 04 H1 |
| `londra_giorni_senza_asta_iba.csv` | Europe/London | 18 H1, H2 · 26 H1, H2 |
| `wmr_fine_mese.csv` (16:00) | Europe/London | 17 H1, H2 |
| `tokyo_gotobi.csv` (09:55) | Asia/Tokyo | 21 H1–H3 |
| `tokyo_ultima_seduta_mese.csv` (09:55) | Asia/Tokyo | 21 H1–H3 (fix di fine mese) |
| `nikkei_sq_mensile.csv` | Asia/Tokyo | 28 H1 |
| `nikkei_sq_trimestrale.csv` | Asia/Tokyo | 28 H1, H2 |
| `shanghai_giorni_chiusi.csv` | Asia/Shanghai | 25 H1, H2 |

## Approssimazioni da sapere

- **Aste IBA:** i giorni senza asta sono i festivi feriali di Londra, la stessa
  scelta di SpaceQuant. L'IBA Holiday Calendar ufficiale può differire nei giorni
  di mezza giornata (24 e 31 dicembre): va confrontato prima di un test sulla 18.
- **Gotobi e SQ:** i giorni lavorativi giapponesi sono quelli della Borsa di Tokyo
  (chiusa anche dal 31/12 al 3/1, come le banche).
- **WMR:** regola di sole date della ricerca 17 (ultimo giorno da lunedì a venerdì
  del mese); le eccezioni del calendario WMR non sono incluse.
- **Shanghai:** la data d'annuncio delle chiusure è quella prudente delle tabelle di
  SpaceQuant: di regola il 1° gennaio dell'anno, non la data dell'avviso; fanno
  eccezione le chiusure aggiunte durante l'anno (settembre 2015, 31 gennaio 2020).
- **Una serie, un evento al giorno:** se due regole cadono lo stesso giorno (un
  gotobi spostato sul giorno di un altro), la riga è una sola.
