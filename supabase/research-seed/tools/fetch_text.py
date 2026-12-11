#!/usr/bin/env python3
"""Scarica una fonte (HTML o PDF) e ne estrae il testo, senza API a pagamento.

Serve a preparare le ricerche interne: le citazioni vanno copiate da questo
testo, così il controllo di build_bundle.py le ritrova parola per parola.
Il testo resta solo nella cache locale (fuori dal repository): i documenti di
terzi non vengono archiviati né ridistribuiti.

Uso:
  python fetch_text.py URL                  scarica (o usa la cache) e riassume
  python fetch_text.py URL --quote "testo"  controlla una citazione
  python fetch_text.py URL --find "parola"  mostra i passaggi che la contengono
  python fetch_text.py URL --print          stampa tutto il testo estratto

Richiede pypdf per i PDF. Cache: variabile RESEARCH_CACHE (default: cartella
temporanea di sistema).
"""
from __future__ import annotations

import argparse
import hashlib
import html
import io
import json
import os
import re
import sys
import tempfile
import time
import unicodedata
import subprocess

UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
MAX_BYTES = 40 * 1024 * 1024
CACHE = os.environ.get('RESEARCH_CACHE') or os.path.join(tempfile.gettempdir(), 'ist-research-cache')


def norm_text(s: str) -> str:
    """Stessa normalizzazione di normText() in research-engine/evidence.ts."""
    s = unicodedata.normalize('NFKC', s)
    s = s.replace('­', '')
    s = re.sub('[‘’‚‛′"“”„‟″«»]', "'", s)
    s = re.sub('[‐-―−]', '-', s)
    s = re.sub(r'\s+', ' ', s)
    return s.strip().lower()


def quote_pieces(quote: str) -> list[str] | None:
    """Stessa regola di checkQuote(): None se la citazione è troppo corta."""
    q = norm_text(re.sub(r'^["\'«“]+|["\'»”]+$', '', quote))
    if len(q) < 20:
        return None
    pieces = [p.strip() for p in re.split(r'\s*(?:\.\.\.|…|\[\.\.\.\])\s*', q) if p.strip()]
    if not pieces or all(len(p) < 12 for p in pieces):
        return None
    return pieces


def quote_found(quote: str, text: str) -> str:
    pieces = quote_pieces(quote)
    if pieces is None:
        return 'too_short'
    hay = norm_text(text)
    return 'verified' if all(p in hay for p in pieces) else 'not_found'


def html_to_text(raw: str) -> tuple[str, str]:
    title_m = re.search(r'<title[^>]*>(.*?)</title>', raw, re.I | re.S)
    title = html.unescape(re.sub(r'\s+', ' ', title_m.group(1))).strip() if title_m else ''
    t = re.sub(r'<!--.*?-->', ' ', raw, flags=re.S)
    t = re.sub(r'<(script|style|noscript|svg|template)\b.*?</\1\s*>', ' ', t, flags=re.S | re.I)
    t = re.sub(r'<br\s*/?>', '\n', t, flags=re.I)
    t = re.sub(r'</(p|div|li|tr|h[1-6]|section|article|table|ul|ol|dd|dt|blockquote)\s*>', '\n', t, flags=re.I)
    t = re.sub(r'<[^>]+>', ' ', t)
    t = html.unescape(t)
    t = re.sub(r'[ \t\r\f\v]+', ' ', t)
    t = re.sub(r'\n\s*\n+', '\n\n', t)
    return t.strip(), title


def pdf_to_text(data: bytes) -> tuple[str, str]:
    from pypdf import PdfReader  # noqa: import locale, serve solo per i PDF
    reader = PdfReader(io.BytesIO(data))
    pages = []
    for i, page in enumerate(reader.pages):
        try:
            pages.append(f'[pagina {i + 1}]\n' + (page.extract_text() or ''))
        except Exception as e:  # pagina illeggibile: si va avanti
            pages.append(f'[pagina {i + 1}: testo non estraibile ({e})]')
    title = ''
    try:
        title = str((reader.metadata or {}).get('/Title') or '')
    except Exception:
        pass
    return '\n'.join(pages), title


def cache_paths(url: str) -> tuple[str, str]:
    h = hashlib.sha1(url.encode()).hexdigest()[:20]
    os.makedirs(CACHE, exist_ok=True)
    return os.path.join(CACHE, h + '.txt'), os.path.join(CACHE, h + '.json')


def fetch(url: str, refresh: bool = False) -> dict:
    """Restituisce i metadati del documento (con 'text_path'); usa la cache."""
    txt_path, meta_path = cache_paths(url)
    if not refresh and os.path.exists(meta_path):
        with open(meta_path) as f:
            meta = json.load(f)
        if meta.get('ok') or time.time() - meta.get('ts', 0) < 600:
            return meta
    meta: dict = {'url': url, 'ts': time.time(), 'ok': False, 'text_path': txt_path}
    # Download con curl: usa i certificati di sistema (Python su macOS non li ha).
    body = txt_path + '.download'
    try:
        out = subprocess.run([
            'curl', '-sSL', '--compressed', '--max-time', '60', '--max-filesize', str(MAX_BYTES),
            '-A', UA, '-H', 'Accept: text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
            '-H', 'Accept-Language: en-US,en;q=0.8',
            '-o', body, '-w', '%{http_code}\t%{content_type}\t%{url_effective}', url,
        ], capture_output=True, text=True, timeout=90)
        code, ctype, final = (out.stdout.split('\t') + ['', '', ''])[:3]
        meta['status'] = int(code) if code.isdigit() else None
        meta['final_url'] = final
        meta['content_type'] = ctype
        if out.returncode != 0:
            meta['error'] = f'curl: {out.stderr.strip()[:200]}'
        elif not meta['status'] or meta['status'] >= 400:
            meta['error'] = f'HTTP {meta["status"]}'
        with open(body, 'rb') as f:
            data = f.read()
    except Exception as e:
        meta['error'] = f'{type(e).__name__}: {e}'
        data = b''
    finally:
        if os.path.exists(body):
            os.remove(body)
    if meta.get('error'):
        pass
    else:
        is_pdf = data[:5] == b'%PDF-' or 'pdf' in meta['content_type'].lower()
        meta['is_pdf'] = is_pdf
        try:
            if is_pdf:
                text, title = pdf_to_text(data)
            else:
                charset = 'utf-8'
                m = re.search(r'charset=([\w-]+)', meta['content_type'], re.I)
                if m:
                    charset = m.group(1)
                text, title = html_to_text(data.decode(charset, errors='replace'))
            meta['title'] = title
            meta['chars'] = len(text)
            meta['ok'] = meta['status'] < 400 and len(text) >= 200
            if not meta['ok'] and not meta.get('error'):
                meta['error'] = 'testo troppo corto (pagina vuota, bloccata o generata via JavaScript)'
            with open(txt_path, 'w') as f:
                f.write(text)
        except Exception as e:
            meta['error'] = f'estrazione testo non riuscita: {type(e).__name__}: {e}'
    meta['retrieved_at'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(meta['ts']))
    with open(meta_path, 'w') as f:
        json.dump(meta, f)
    return meta


def read_text(meta: dict) -> str:
    try:
        with open(meta['text_path']) as f:
            return f.read()
    except OSError:
        return ''


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('url')
    ap.add_argument('--quote', action='append', default=[])
    ap.add_argument('--find', action='append', default=[])
    ap.add_argument('--print', action='store_true')
    ap.add_argument('--refresh', action='store_true')
    a = ap.parse_args()

    meta = fetch(a.url, refresh=a.refresh)
    if not meta.get('ok'):
        print(f"NON LEGGIBILE: {meta.get('error') or 'errore sconosciuto'} (HTTP {meta.get('status')})")
        return 2
    text = read_text(meta)
    print(f"OK · HTTP {meta['status']} · {'PDF' if meta.get('is_pdf') else 'HTML'} · {meta['chars']} caratteri · titolo: {meta.get('title') or '-'}")
    if meta.get('final_url') and meta['final_url'] != a.url:
        print(f"redirect → {meta['final_url']}")
    print(f"testo: {meta['text_path']}")
    rc = 0
    for q in a.quote:
        r = quote_found(q, text)
        print(f'citazione {r.upper()}: {q[:90]}')
        if r != 'verified':
            rc = 1
    for w in a.find:
        flat = re.sub(r'\s+', ' ', text)
        hits = [m.start() for m in re.finditer(re.escape(w), flat, re.I)][:8]
        print(f'"{w}": {len(hits)} passaggi')
        for h in hits:
            print('  …' + flat[max(0, h - 220):h + 280] + '…')
    if a.print:
        print(text)
    return rc


if __name__ == '__main__':
    sys.exit(main())
