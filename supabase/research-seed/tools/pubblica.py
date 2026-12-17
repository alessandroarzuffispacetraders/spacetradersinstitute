"""Carica in produzione le ricerche interne e le mette in calendario.

  python tools/pubblica.py stato                  # sola lettura: stati, scorta in calendario, giorni di uscita
  python tools/pubblica.py importa [bundle.json]  # import tramite la funzione research-engine (entrano in revisione)
  python tools/pubblica.py programma [CHIAVE ...] # approva e mette in calendario, nell'ordine dato
                                                  # (senza chiavi: tutte quelle in revisione, in ordine di chiave)

Serve la CLI Supabase collegata al progetto (`npx supabase@latest`). La chiave
segreta del progetto si legge dalla CLI al momento e non si stampa mai.
«importa» e «programma» cambiano la produzione: si lanciano solo con il
consenso del proprietario. Un secondo import salta le ricerche già caricate;
«programma» prende i primi giorni liberi del calendario (giorni e orario delle
Impostazioni, una ricerca al giorno), come il pulsante «Approva e programma».
"""
import json
import os
import re
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
REF = os.environ.get('SUPABASE_PROJECT_REF', 'taoogdrhpcufacveikqw')
URL = f'https://{REF}.supabase.co/functions/v1/research-engine'
KEY_RE = re.compile(r'^[a-z0-9][a-z0-9-]{2,80}$')


def cli(args: list[str]) -> str:
    out = subprocess.run(['npx', 'supabase@latest', *args], cwd=REPO, capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit('Errore della CLI Supabase: ' + out.stderr.strip()[-400:])
    return out.stdout


def sql(query: str, write: bool = False) -> list[dict]:
    with tempfile.NamedTemporaryFile('w', suffix='.sql', delete=False) as f:
        f.write(query)
        path = f.name
    try:
        raw = cli(['db', 'query', '--remote', '--yes' if write else '--read-only', '--file', path])
    finally:
        os.unlink(path)
    return json.loads(raw[raw.index('{'):]).get('rows', [])


def secret_key() -> str:
    raw = cli(['projects', 'api-keys', '--project-ref', REF, '--reveal', '-o', 'json'])
    keys = json.loads(raw[raw.index('['):])
    for k in keys:
        if k.get('type') == 'secret' and k.get('api_key'):
            return k['api_key']
    sys.exit('Nessuna chiave di tipo secret nel progetto.')


def call(key: str, body: dict, timeout: int = 300) -> dict:
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), method='POST', headers={
        'Content-Type': 'application/json', 'Authorization': f'Bearer {key}', 'apikey': key,
    })
    # Certificati di sistema di macOS (il Python di python.org non li ha di suo).
    ca = '/etc/ssl/cert.pem'
    ctx = ssl.create_default_context(cafile=ca) if os.path.exists(ca) else ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return {'http': r.status, **json.loads(r.read().decode())}
    except urllib.error.HTTPError as e:
        return {'http': e.code, 'error': e.read().decode()[:500]}


def stato() -> None:
    rows = sql("""
      select editorial_status s, count(*) n from public.research_articles group by 1 order by 1;
    """)
    print('Ricerche per stato:', ', '.join(f"{r['s']} {r['n']}" for r in rows))
    cfg = sql('select run_days, run_time, timezone, max_daily from public.research_config where id = 1')[0]
    giorni = ['', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom']
    print(f"Uscite: {', '.join(giorni[d] for d in cfg['run_days'])} alle {cfg['run_time'][:5]} ({cfg['timezone']}), "
          f"{cfg['max_daily']} al giorno")
    cal = sql("""
      select count(*) n, max(scheduled_for at time zone c.timezone)::text ultima
        from public.research_articles a, public.research_config c
       where c.id = 1 and a.editorial_status = 'approved' and a.scheduled_for is not null
    """)[0]
    print(f"In calendario: {cal['n']}" + (f", l'ultima esce {cal['ultima'][:16]}" if cal['ultima'] else ''))


def importa(path: str, chunk: int = 3) -> None:
    bundle = json.load(open(path, encoding='utf-8'))
    items = bundle['items']
    key = secret_key()
    total: dict[str, int] = {}
    for i in range(0, len(items), chunk):
        part = {**bundle, 'items': items[i:i + chunk]}
        t0 = time.time()
        res = call(key, {'action': 'import', 'bundle': part})
        if res.get('http') != 200:
            sys.exit(f'Blocco {i // chunk + 1}: HTTP {res.get("http")} {res.get("error")}')
        for r in res.get('results', []):
            total[r['outcome']] = total.get(r['outcome'], 0) + 1
            print(f"{r['outcome']:9} {r['key']}: {r.get('note', '')[:160]}")
        print(f'  (blocco {i // chunk + 1} in {time.time() - t0:.0f} s)')
    print('Totale:', total)


def programma(keys: list[str]) -> None:
    for k in keys:
        if not KEY_RE.match(k):
            sys.exit(f'Chiave non valida: {k}')
    found = sql("""
      select j.focus->>'import_key' k, a.id::text id, a.editorial_status s
        from public.research_articles a join public.research_jobs j on j.id = a.job_id
       where j.focus ? 'import_key' order by 1
    """)
    by_key = {r['k']: r for r in found}
    if not keys:
        keys = [r['k'] for r in found if r['s'] == 'review']
    missing = [k for k in keys if k not in by_key]
    not_review = [k for k in keys if k in by_key and by_key[k]['s'] != 'review']
    if missing:
        sys.exit('Non trovate in produzione: ' + ', '.join(missing))
    if not_review:
        sys.exit('Non in revisione: ' + ', '.join(f"{k} ({by_key[k]['s']})" for k in not_review))
    if not keys:
        print('Nessuna ricerca in revisione da programmare.')
        return
    ids = ','.join(f"'{by_key[k]['id']}'" for k in keys)
    sql(f"""
      do $$
      declare v uuid; v_at timestamptz;
      begin
        perform pg_advisory_xact_lock(hashtext('research_schedule'));
        foreach v in array array[{ids}]::uuid[] loop
          v_at := public.research_next_slot(v);
          if v_at is null then raise exception 'Nessun giorno libero: controlla i giorni di uscita'; end if;
          update public.research_articles set editorial_status = 'approved', scheduled_for = v_at
           where id = v and editorial_status = 'review';
          if not found then raise exception 'Ricerca % non più in revisione', v; end if;
        end loop;
      end $$;
    """, write=True)
    rows = sql(f"""
      select a.id::text id, to_char(a.scheduled_for at time zone c.timezone, 'Dy DD/MM HH24:MI') quando
        from public.research_articles a, public.research_config c
       where c.id = 1 and a.id in ({ids}) order by a.scheduled_for
    """)
    names = {by_key[k]['id']: k for k in keys}
    for r in rows:
        print(f"{r['quando']}  {names[r['id']]}")
    stato()


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'stato':
        stato()
    elif cmd == 'importa':
        importa(sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', 'bundle.json'))
    elif cmd == 'programma':
        programma(sys.argv[2:])
    else:
        sys.exit(__doc__)
