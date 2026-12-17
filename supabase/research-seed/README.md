# Ricerche interne (senza API)

Ricerche di Institutional Research preparate a mano (o con Claude Code), senza
usare crediti API. Passano dagli stessi controlli del motore: fonti realmente
lette, estratti verificati parola per parola, deduplica, regole editoriali.
È la modalità predefinita: con «Ricerca con AI» spenta (impostazioni) il motore
non chiama le API e fa solo i controlli gratuiti delle regole.

```
items/NN-slug.json      una ricerca per file (formato = scheda del motore)
rechecks/slug.json      verifica di una regola segnalata «da riverificare»
tools/fetch_text.py     scarica una fonte (HTML o PDF) e ne estrae il testo
tools/build_bundle.py   controlla tutto e crea bundle.json (generato, non in git)
bundle.json             file da caricare in Admin → Institutional Research → Sessione interna
```

## Sessione interna (il giro completo)

1. Admin → Institutional Research → Sessione interna → «Scarica lo stato»
   (`stato-ricerche-AAAA-MM-GG.json`): ricerche già presenti, regole da
   riverificare con i loro documenti, approfondimenti in coda, calendario.
2. In una sessione con Claude Code nella cartella dell'app: «prepara le
   prossime ricerche» passando il file di stato. Nuovi argomenti diversi da
   quelli già presenti; ogni regola segnalata va riletta (vedi Verifiche).
3. `python tools/build_bundle.py` → `bundle.json`; importalo dalla stessa
   scheda. Le ricerche entrano in revisione, le verifiche aggiornano le regole.
4. Revisione → leggi ogni ricerca («Apri») → «Approva e programma»: prende il
   primo giorno libero del calendario (giorni e orario nelle Impostazioni) e
   si pubblica da sola; le notifiche partono come sempre alla pubblicazione.

### Dal terminale, senza passare dal pannello

`tools/pubblica.py` fa import e calendario con la CLI Supabase (la chiave
segreta la legge al momento, non la stampa). `importa` e `programma` cambiano
la produzione: si lanciano solo col consenso del proprietario.

```
python tools/pubblica.py stato                 # quante in calendario e fino a quando
python tools/pubblica.py importa bundle.json   # entrano in revisione
python tools/pubblica.py programma 30-slug 31-slug …   # approva e mette in calendario in quest'ordine
```

Ritmo voluto (16/12/2026): una ricerca al giorno. Il pannello di revisione
avvisa quando in calendario resta meno di una settimana: è il momento di
chiedere un nuovo lotto.

## Procedura

1. Trova le fonti e leggile con `fetch_text.py` (serve `pypdf` per i PDF):
   ```
   python tools/fetch_text.py URL --find "parola"      # passaggi che la contengono
   python tools/fetch_text.py URL --quote "estratto"   # controlla una citazione
   ```
   Il testo scaricato resta nella cache locale (`RESEARCH_CACHE`), mai nel
   repository: i documenti di terzi non si archiviano né si ridistribuiscono.
2. Scrivi `items/NN-slug.json` nel formato sotto.
3. `python tools/build_bundle.py --only NN-slug` finché non risulta ✓.
4. `python tools/build_bundle.py` genera `bundle.json` (si ferma se anche una
   sola ricerca ha errori). Per un lotto nuovo basta
   `python tools/build_bundle.py --lotto --only 30-slug --only 31-slug …`: le
   ricerche già caricate non servono, e un import le salterebbe comunque.
5. Admin → Institutional Research → Sessione interna → «Importa ricerche
   preparate»: carica `bundle.json`. Le ricerche entrano **in revisione**:
   si approvano e programmano una per una dalla coda.

Siti esclusi (condizioni d'uso che vietano l'uso con l'AI o la diffusione):
msci.com. `build_bundle.py` li rifiuta (`BLOCKED`) e il motore non li apre né
li cita (`research_config.blocked_domains`): tieni allineati i due elenchi.

Siti che bloccano il download automatico (scegli altre fonti): spglobal.com,
cmegroup.com, papers.ssrn.com, bloomberg.com, imf.org, iosco.org, sec.gov e gli
editori accademici (OUP, Wiley, ScienceDirect). Per i paper accademici usa le
versioni gratuite: NBER, Federal Reserve, BIS, BCE, Bank of England, pagine
degli autori, arXiv.

## Verifiche delle regole (rechecks/)

Quando il controllo gratuito trova un documento ufficiale cambiato (o scade il
ricontrollo completo) la regola compare in «Da riverificare». Si rileggono i
documenti e si scrive `rechecks/slug.json` (minuscole e trattini):

```json
{
  "mechanism_id": "uuid dal file di stato",
  "outcome": "unchanged",
  "note": "Riletta la metodologia v3.2: soglie e date invariate.",
  "documents": [{"url": "https://…", "title": "…", "excerpt": "frase copiata identica (facoltativa)"}],
  "change": null
}
```

Con `"outcome": "change"` serve `change`: `title`, `summary`, `previous_rule`,
`new_rule`, `announced_on`, `effective_on`, `retest_required` (true/false),
`proposed_mechanism_status` (modified/inactive/unchanged), `severity`
(low/medium/high), `affected_hypothesis_ids` (id dal file di stato) e
`sources` con estratti verificabili. All'import: regola confermata → esce da
«Da riverificare» e i documenti attuali diventano il nuovo riferimento;
modifica → Market Change in revisione.

## Formato di una ricerca

Lo schema completo, con la descrizione di ogni campo, è `articleSchema` in
`functions/research-engine/schema.ts`. In sintesi:

- `decision`: sempre `"publish_candidate"`; `discard_reason`: `""`.
- `relation`: `{"type": "new_mechanism", "mechanism_id": "", "parent_article_id": "", "rationale": "…"}`.
  I collegamenti con l'archivio li calcola l'import.
- `title`, `subtitle`, `summary` (max 2 frasi), `executive_summary` (1-3 paragrafi), in italiano.
- `canonical_en`: UNA frase in inglese (chi, cosa è obbligato a fare, quando): serve alla deduplica.
- `keywords`: 4-8 parole chiave.
- `classification`: slug della tassonomia (elenco in `tools/build_bundle.py`, `TAX`).
- `mechanism`: operatore, obbligo/incentivo, perché esiste, condizioni, tempi,
  esposizione, pressione attesa, capitale (o «non documentato»), flussi opposti,
  `statements` con `nature` (obbligatorio/incentivato/osservato), `basis`
  (fatto_documentato/inferenza_teorica/ipotesi_sperimentale) e `source_ref`
  (S1, S2… obbligatorio per i fatti documentati).
- `evidence_summary`: `common_behaviors`, `conflicting_behaviors`, `notes`.
- `sources`: `ref` (S1…), `url` (esatto, letto con fetch_text), `publisher`,
  `title`, `published`, `version`, `section`, `excerpt` (≤ 300 caratteri,
  copiato identico dal testo scaricato, oppure `""`), `relevance`, `role`
  (supporting/contrary/context). Almeno 2 fonti leggibili.
- `hypotheses`: 1-3 ipotesi falsificabili, con `test_plan` e `spacequant_spec`.
- `hypotheses[].spacequant_spec.live` (obbligatorio): cosa serve per far girare
  l'ipotesi **in live su MT5**, non per verificarla. `level`: `mt5` (solo dati del
  broker e calendari), `free_data` (serve un dato esterno gratuito), `paid_data`
  (serve un dato a pagamento), `not_tradable` (lo strumento non si trada in prop).
  `inputs`: voci `{name, kind: calendar|mt5|free|paid, source, timing, optional}`;
  il livello deve coincidere con gli input non facoltativi. `note`: avvertenza breve.
  `group` (obbligatorio): il gruppo SpaceQuant, vedi «Cosa può fare SpaceQuant».
  `group_note`: cosa si riduce o cosa serve per stare nel gruppo. `csv_bridge`:
  `true` solo nel `g2` quando le date si possono importare come lista di eventi CSV.
- `data_requirements`, `limitations`, `scores` (8 punteggi 0-10 con motivazione),
  `scientific_status` (`documented` se l'obbligo è documentato da fonti primarie
  lette, altrimenti `hypothesis`).

## Regole

- Niente di inventato: URL, titoli, date, versioni, pagine, cifre e citazioni
  solo se letti nei documenti. Se un dato manca: «non documentato».
- Nessun risultato statistico proprio: si propongono test, non risultati. I
  risultati di un paper si riportano solo se letti, attribuendoli al paper.
- I punteggi indicano la priorità di approfondimento, non la redditività.
- Nessun segnale operativo, nessuna promessa di guadagno.

## Cosa può fare SpaceQuant (stato del 16/12/2026)

Le ricerche servono a essere testate in SpaceQuant e, se reggono, a girare in un
EA su MT5 in una prop. Si propongono ipotesi che stanno nel gruppo 1, o che ci
arrivano con una lista di date; il resto solo se il motivo è forte.

- **g1 — backtest oggi, MT5 dopo la prova di parità.** Un simbolo per EA, fino a
  H1 se legge un calendario. Nell'EA arrivano solo i calendari di eventi (FOMC,
  BCE, BoE, liste CSV con la data d'annuncio) e le regole di sole date e orari
  (n-esimo venerdì, gotobi, finestre nel fuso della città).
- **g2 — backtest oggi, MT5 più avanti:** calendari di borsa (festivi, primo e
  ultimo giorno di borsa, mezze giornate), calendario economico di MT5, due mercati.
  Se le date si sanno in anticipo, come lista CSV passano al g1 (`csv_bridge`).
- **g3 — solo studio:** dati di livello C (la curva del Tesoro: orario stimato) o
  valori per evento importati da file, che l'EA non riceve.
- **out — non testabile:** strumento non tradabile in prop o dati che SpaceQuant
  non ha.

Dati: candele M1 Dukascopy di forex, oro, argento e indici (US500, USTEC, US30,
US2000, GER40, EU50, UK100, JPN225 e altri indici europei e asiatici). Non ci sono:
petrolio, gas, USDCNH, azioni, obbligazioni, VIX, tick. Budget 0 €: niente dati a
pagamento. Serie esterne: FOMC (noto in anticipo dal 2000, con l'ora dal 2016),
BCE (nota solo a fine giornata), BoE solo 2026-2027, Treasury (livello C),
calendario MT5 (dal 2007, previsioni dal 2017, solo backtest). Gli orari di seduta
storici sono quelli di oggi: Tokyo chiude alle 15:30 solo dal 5/11/2024.

Da non proporre: misure che richiedono tick, tick volume o spread per fascia
oraria (i costi sono la mediana annua dello spread più la commissione), dati a
pagamento. Per le finestre fuori dalla sessione principale scrivere nel testo il
guadagno medio per operazione da confrontare con lo spread visto su MT5.
