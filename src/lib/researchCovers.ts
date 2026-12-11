// Copertine di Institutional Research: grafici quantitativi GENERATI dall'app
// (SVG), nello stile delle copertine dei videocorsi (blu notte, linee luminose,
// schermi secondari sfocati come in una foto) ma vettoriali e quindi nitidi.
// Ogni meccanismo ha il suo grafico (ribilanciamento → flusso di fine seduta,
// roll → curva delle scadenze, fixing → picco delle 16:00, …); il seme è l'id
// della ricerca, quindi la stessa ricerca ha sempre la stessa copertina e due
// ricerche dello stesso meccanismo si somigliano senza essere uguali.
// Nessun file da caricare, nessun servizio esterno.

type Pt = [number, number]
interface Box { x: number; y: number; w: number; h: number }
type Rng = () => number

export type CoverMotif =
  | 'close_flow' | 'fix_spike' | 'gamma' | 'vwap' | 'depth' | 'heat' | 'quarter_end'
  | 'margin_steps' | 'dots' | 'drift' | 'vol_exposure' | 'open_interest' | 'term' | 'sessions'

const MOTIFS: CoverMotif[] = ['close_flow', 'fix_spike', 'gamma', 'vwap', 'depth', 'heat', 'quarter_end',
  'margin_steps', 'dots', 'drift', 'vol_exposure', 'open_interest', 'term', 'sessions']

const BY_MECHANISM: Record<string, CoverMotif> = {
  institutional_rebalancing: 'close_flow',
  currency_hedging: 'fix_spike',
  derivatives_hedging: 'gamma',
  execution_benchmarking: 'vwap',
  market_microstructure: 'depth',
  liquidity_inventory: 'heat',
  capital_constraints: 'quarter_end',
  margin_requirements: 'margin_steps',
  monetary_policy: 'dots',
  portfolio_allocation: 'drift',
  volatility_targeting: 'vol_exposure',
  derivatives_expiration: 'open_interest',
  settlement_rollover: 'term',
  market_structure: 'sessions',
}

const C = {
  bg: '#05070d', teal: '#7CBBD0', accent: '#5A9AB1', green: '#46D39A', red: '#FF6B7A',
  amber: '#F6C85F', blue: '#5AA7FF', white: '#E8F0F7', dim: '#8495A3',
}
const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif"

// ─── Utilità ─────────────────────────────────────────────────────────────────

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
function makeRng(seed: number): Rng {
  let a = seed || 1
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const f = (n: number) => Math.round(n * 10) / 10
const noise = (r: Rng) => (r() + r() + r() - 1.5) / 1.5
function walk(r: Rng, n: number, vol = 1, drift = 0): number[] {
  const out = [0]
  for (let i = 1; i < n; i++) out.push(out[i - 1] + drift + noise(r) * vol)
  return out
}
function scaler(vals: number[], top: number, bottom: number) {
  const min = Math.min(...vals), max = Math.max(...vals)
  const span = max - min || 1
  return (v: number) => bottom - ((v - min) / span) * (bottom - top)
}
function pts(vals: number[], box: Box, sy: (v: number) => number): Pt[] {
  return vals.map((v, i) => [box.x + (i / (vals.length - 1)) * box.w, sy(v)])
}
const path = (p: Pt[]) => 'M' + p.map(([x, y]) => `${f(x)},${f(y)}`).join('L')
const closed = (p: Pt[], base: number) => `${path(p)}L${f(p[p.length - 1][0])},${f(base)}L${f(p[0][0])},${f(base)}Z`
function mix(a: string, b: string, t: number) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16)
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t)
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`
}
function text(x: number, y: number, s: string, color: string, size: number, anchor = 'start', opacity = 0.85) {
  return `<text x="${f(x)}" y="${f(y)}" fill="${color}" fill-opacity="${opacity}" font-family="${FONT}" font-size="${size}" text-anchor="${anchor}" letter-spacing="0.5">${s}</text>`
}
const vline = (x: number, y1: number, y2: number, color: string, op = 0.7, dash = '4 4', w = 1) =>
  `<line x1="${f(x)}" y1="${f(y1)}" x2="${f(x)}" y2="${f(y2)}" stroke="${color}" stroke-opacity="${op}" stroke-width="${w}" stroke-dasharray="${dash}"/>`
const hline = (y: number, x1: number, x2: number, color: string, op = 0.5, dash = '', w = 1) =>
  `<line x1="${f(x1)}" y1="${f(y)}" x2="${f(x2)}" y2="${f(y)}" stroke="${color}" stroke-opacity="${op}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
const stroke = (d: string, color: string, w = 1.6, op = 1, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="${op}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"${extra}/>`
const fill = (d: string, color: string, op: number) => `<path d="${d}" fill="${color}" fill-opacity="${op}"/>`
const rect = (x: number, y: number, w: number, h: number, color: string, op: number, rx = 0) =>
  `<rect x="${f(x)}" y="${f(y)}" width="${f(Math.max(0, w))}" height="${f(Math.max(0, h))}" fill="${color}" fill-opacity="${op}"${rx ? ` rx="${rx}"` : ''}/>`
const dot = (x: number, y: number, rad: number, color: string, op = 1) => `<circle cx="${f(x)}" cy="${f(y)}" r="${rad}" fill="${color}" fill-opacity="${op}"/>`

interface Ctx { r: Rng; b: Box; detail: boolean; fs: number }
interface Drawn { body: string; xl?: string[] }

// ─── Grafici (uno per meccanismo) ────────────────────────────────────────────

// Ribilanciamento: prezzo intraday, finestra di chiusura evidenziata, flussi in fondo.
function closeFlow({ r, b, detail, fs }: Ctx): Drawn {
  const n = 140, k = Math.floor(n * 0.8)
  const v = walk(r, n, 1, noise(r) * 0.12)
  const dir = v[k] >= v[0] ? 1 : -1
  for (let i = k + 1; i < n; i++) v[i] = v[i - 1] + dir * 0.45 + noise(r) * 0.9
  const top = b.y, bottom = b.y + b.h * 0.7
  const p = pts(v, b, scaler(v, top, bottom))
  const x0 = b.x + b.w * 0.8
  let s = rect(x0, b.y, b.w * 0.2, b.h, C.accent, 0.1)
  s += vline(x0, b.y, b.y + b.h, C.amber, 0.65)
  const bars = 46, bw = b.w / bars
  for (let i = 0; i < bars; i++) {
    const inWin = i >= bars * 0.8
    const h = b.h * 0.22 * (inWin ? 0.45 + r() * 0.55 : 0.08 + r() * 0.22)
    s += rect(b.x + i * bw + bw * 0.18, b.y + b.h - h, bw * 0.64, h, dir > 0 ? C.green : C.red, inWin ? 0.85 : 0.4)
  }
  s += fill(closed(p, bottom), C.teal, 0.06)
  s += `<g filter="url(#glow)">${stroke(path(p), C.white, 1.7)}${dot(p[n - 1][0], p[n - 1][1], 3.2, C.amber)}</g>`
  if (detail) s += text(x0 + 8, b.y + fs + 6, 'MOC WINDOW', C.amber, fs)
  return { body: s, xl: ['09:30', '11:00', '12:30', '14:00', '15:30', '16:00'] }
}

// Coperture valutarie: cambio con il salto al fixing delle 16:00 e volumi.
function fixSpike({ r, b, detail, fs }: Ctx): Drawn {
  const n = 200, k = Math.floor(n * (0.68 + r() * 0.08))
  const v = walk(r, n, 0.8)
  const jump = (r() > 0.5 ? 1 : -1) * (7 + r() * 5)
  for (let i = k; i < n; i++) v[i] += jump * Math.min(1, (i - k) / 5)
  const p = pts(v, b, scaler(v, b.y, b.y + b.h * 0.72))
  const xf = b.x + (k / (n - 1)) * b.w
  let s = ''
  const bars = 56, bw = b.w / bars
  for (let i = 0; i < bars; i++) {
    const near = Math.abs(i - (k / n) * bars)
    const spike = near < 2.5 ? 1 - near / 3 : 0
    const h = b.h * 0.24 * (0.12 + r() * 0.2 + spike * 0.85)
    s += rect(b.x + i * bw + bw * 0.2, b.y + b.h - h, bw * 0.6, h, spike ? C.amber : C.blue, spike ? 0.9 : 0.45)
  }
  s += vline(xf, b.y, b.y + b.h, C.amber, 0.75)
  s += `<g filter="url(#glow)">${stroke(path(p), C.teal, 1.7)}</g>`
  if (detail) s += text(xf + 8, b.y + fs + 6, '16:00 FIX', C.amber, fs)
  return { body: s, xl: ['12:00', '13:00', '14:00', '15:00', '16:00', '17:00'] }
}

// Coperture in derivati: esposizione gamma per strike, zero gamma, spot.
function gamma({ r, b, detail, fs }: Ctx): Drawn {
  const n = 26, z = 9 + r() * 6, spot = z + 2 + r() * 5
  const mid = b.y + b.h * 0.5, bw = b.w / n
  let s = hline(mid, b.x, b.x + b.w, C.dim, 0.6)
  let g = ''
  for (let i = 0; i < n; i++) {
    const val = Math.tanh((i - z) / 3.5) * (0.55 + 0.45 * Math.exp(-(((i - spot) / 6) ** 2))) + noise(r) * 0.08
    const h = Math.abs(val) * b.h * 0.42
    g += rect(b.x + i * bw + bw * 0.16, val > 0 ? mid - h : mid, bw * 0.68, h, val > 0 ? C.green : C.red, 0.82)
  }
  s += `<g filter="url(#glow)">${g}</g>`
  const xz = b.x + z * bw, xs = b.x + spot * bw
  s += vline(xz, b.y, b.y + b.h, C.amber, 0.8, '2 4')
  s += vline(xs, b.y, b.y + b.h, C.white, 0.8)
  if (detail) { s += text(xz - 6, b.y + fs + 6, 'ZERO γ', C.amber, fs, 'end'); s += text(xs + 6, b.y + fs + 6, 'SPOT', C.white, fs) }
  return { body: s, xl: ['5800', '5900', '6000', '6100', '6200'] }
}

// Benchmark di esecuzione: prezzo, VWAP, volumi a U.
function vwap({ r, b, detail, fs }: Ctx): Drawn {
  const n = 160
  const v = walk(r, n, 0.9, noise(r) * 0.08)
  const vol = v.map((_, i) => { const t = i / (n - 1); return 1 + 1.8 * ((t - 0.5) * 2) ** 2 + r() * 0.4 })
  let pv = 0, vv = 0
  const w = v.map((x, i) => { pv += x * vol[i]; vv += vol[i]; return pv / vv })
  const sy = scaler([...v, ...w], b.y, b.y + b.h * 0.7)
  const p = pts(v, b, sy), q = pts(w, b, sy)
  let s = ''
  const bars = 40, bw = b.w / bars
  for (let i = 0; i < bars; i++) {
    const h = (vol[Math.floor((i / bars) * n)] / 3.2) * b.h * 0.24
    s += rect(b.x + i * bw + bw * 0.18, b.y + b.h - h, bw * 0.64, h, C.blue, 0.5)
  }
  s += `<g filter="url(#glow)">${stroke(path(p), C.white, 1.5)}${stroke(path(q), C.amber, 1.8, 0.95, ' stroke-dasharray="6 4"')}</g>`
  if (detail) s += text(q[n - 1][0] - 4, q[n - 1][1] - 8, 'VWAP', C.amber, fs, 'end')
  return { body: s, xl: ['09:30', '11:00', '12:30', '14:00', '15:30', '16:00'] }
}

// Microstruttura: profondità del book (bid/ask cumulati).
function depth({ r, b, detail, fs }: Ctx): Drawn {
  const levels = 28, mid = b.x + b.w / 2, step = (b.w / 2) / levels
  const side = () => { let acc = 0; return Array.from({ length: levels }, (_, i) => (acc += 0.4 + r() * 1.2 + (i % 7 === 6 ? 3 * r() : 0))) }
  const bid = side(), ask = side()
  const max = Math.max(bid[levels - 1], ask[levels - 1])
  const yOf = (v: number) => b.y + b.h - (v / max) * b.h * 0.9
  const stepPath = (vals: number[], dirn: number): Pt[] => {
    const out: Pt[] = [[mid, b.y + b.h]]
    vals.forEach((val, i) => { const x0 = mid + dirn * i * step, x1 = mid + dirn * (i + 1) * step; out.push([x0, yOf(val)], [x1, yOf(val)]) })
    return out
  }
  const pb = stepPath(bid, -1), pa = stepPath(ask, 1)
  let s = fill(closed(pb, b.y + b.h), C.green, 0.16) + fill(closed(pa, b.y + b.h), C.red, 0.16)
  s += `<g filter="url(#glow)">${stroke(path(pb), C.green, 1.6)}${stroke(path(pa), C.red, 1.6)}</g>`
  s += vline(mid, b.y, b.y + b.h, C.white, 0.6)
  if (detail) { s += text(b.x + 8, b.y + fs + 6, 'BID', C.green, fs); s += text(b.x + b.w - 8, b.y + fs + 6, 'ASK', C.red, fs, 'end') }
  return { body: s, xl: ['−0.50', '−0.25', 'MID', '+0.25', '+0.50'] }
}

// Liquidità: livelli di liquidità (stile heatmap del book) e prezzo.
function heat({ r, b }: Ctx): Drawn {
  const n = 220
  const v = walk(r, n, 1.1)
  const sy = scaler(v, b.y + b.h * 0.08, b.y + b.h * 0.92)
  const p = pts(v, b, sy)
  let s = ''
  for (let i = 0; i < 16; i++) {
    const y = b.y + b.h * (0.06 + r() * 0.86), x = b.x + r() * b.w * 0.7, w = b.w * (0.12 + r() * 0.5)
    const hot = r() > 0.8
    s += rect(x, y, Math.min(w, b.x + b.w - x), 3 + r() * 5, hot ? C.amber : C.blue, hot ? 0.8 : 0.25 + r() * 0.5, 1)
  }
  s = `<g filter="url(#glow)">${s}</g>`
  s += `<g filter="url(#glow)">${stroke(path(p), C.white, 1.5)}</g>`
  return { body: s, xl: ['0', '50', '100', '150', '200', '250'] }
}

// Vincoli di capitale: tassi repo con i picchi di fine trimestre.
function quarterEnd({ r, b, detail, fs }: Ctx): Drawn {
  const n = 240
  const v = Array.from({ length: n }, () => noise(r) * 0.25)
  const peaks = [0.22, 0.47, 0.72, 0.96].map(t => Math.floor(t * (n - 1)))
  for (const k of peaks) {
    const amp = 2.5 + r() * 2.5
    for (let i = Math.max(0, k - 3); i < Math.min(n, k + 6); i++) v[i] += amp * Math.exp(-(((i - k) / 2) ** 2))
  }
  const p = pts(v, b, scaler(v, b.y + b.h * 0.1, b.y + b.h * 0.9))
  let s = fill(closed(p, b.y + b.h), C.teal, 0.08)
  peaks.forEach((k, i) => {
    const [x, y] = p[k]
    s += vline(x, b.y, b.y + b.h, C.amber, 0.45, '2 4')
    s += dot(x, y, 3.4, C.amber)
    if (detail) s += text(x, b.y + fs + 4, `Q${i + 1}`, C.amber, fs, 'middle')
  })
  s += `<g filter="url(#glow)">${stroke(path(p), C.teal, 1.6)}</g>`
  return { body: s, xl: ['GEN', 'MAR', 'GIU', 'SET', 'DIC'] }
}

// Margini: margine iniziale a gradini e prezzo che scende dopo ogni aumento.
function marginSteps({ r, b, detail, fs }: Ctx): Drawn {
  const n = 180, steps = [0.28 + r() * 0.08, 0.55 + r() * 0.08, 0.8 + r() * 0.06].map(t => Math.floor(t * n))
  const m: number[] = [], v = walk(r, n, 0.7, 0.05)
  let lvl = 1
  for (let i = 0; i < n; i++) {
    if (steps.includes(i)) lvl += 0.8 + r() * 0.6
    m.push(lvl)
    if (steps.some(k => i >= k && i < k + 14)) v[i] -= (i - Math.max(...steps.filter(k => k <= i))) * 0.35
  }
  for (let i = 1; i < n; i++) if (v[i] > v[i - 1] + 2) v[i] = v[i - 1] + 1
  const pm = pts(m, { ...b, h: b.h * 0.42 }, scaler(m, b.y + b.h * 0.05, b.y + b.h * 0.38))
  const pp = pts(v, b, scaler(v, b.y + b.h * 0.46, b.y + b.h * 0.95))
  const stepped: Pt[] = []
  pm.forEach((q, i) => { if (i > 0) stepped.push([q[0], pm[i - 1][1]]); stepped.push(q) })
  let s = fill(closed(pp, b.y + b.h), C.red, 0.07)
  steps.forEach(k => { s += vline(b.x + (k / (n - 1)) * b.w, b.y, b.y + b.h, C.amber, 0.35, '2 4') })
  s += `<g filter="url(#glow)">${stroke(path(stepped), C.amber, 2)}${stroke(path(pp), C.white, 1.4)}</g>`
  if (detail) s += text(b.x + 8, b.y + fs + 6, 'INITIAL MARGIN', C.amber, fs)
  return { body: s, xl: ['T−30', 'T−20', 'T−10', 'T', 'T+10'] }
}

// Politica monetaria: tasso a gradini e "dot plot" delle aspettative.
function dots({ r, b, detail, fs }: Ctx): Drawn {
  const hist = 6, cols = 5
  let lvl = 3 + r() * 2
  const steps: Pt[] = []
  const xh = (i: number) => b.x + (i / (hist + cols)) * b.w
  const yOf = (rate: number) => b.y + b.h - (rate / 6.5) * b.h
  for (let i = 0; i <= hist; i++) {
    if (i > 0) steps.push([xh(i), yOf(lvl)])
    lvl += (r() - 0.6) * 0.75
    lvl = Math.max(0.5, Math.min(6, lvl))
    steps.push([xh(i), yOf(lvl)])
  }
  let s = `<g filter="url(#glow)">${stroke(path(steps), C.teal, 2)}</g>`
  const meds: Pt[] = []
  let med = lvl
  for (let c = 0; c < cols; c++) {
    const x = xh(hist + 0.6 + c)
    med = Math.max(0.5, med - 0.25 + noise(r) * 0.2)
    for (let d = 0; d < 16; d++) s += dot(x + noise(r) * 8, yOf(med + noise(r) * (0.4 + c * 0.18)), 2.6, C.white, 0.8)
    meds.push([x, yOf(med)])
  }
  s += `<g filter="url(#glow)">${stroke(path(meds), C.amber, 1.6, 0.9, ' stroke-dasharray="5 4"')}</g>`
  if (detail) s += text(meds[meds.length - 1][0], meds[meds.length - 1][1] - 12, 'MEDIANA', C.amber, fs, 'end')
  return { body: s, xl: ['2021', '2023', '2025', '2027', '2029'] }
}

// Allocazione: pesi che derivano e vengono ribilanciati a scadenze fisse.
function drift({ r, b, detail, fs }: Ctx): Drawn {
  const n = 96, every = 24
  const w: number[][] = []
  let cur = [0.5, 0.3, 0.2]
  for (let i = 0; i < n; i++) {
    if (i % every === 0) cur = [0.5, 0.3, 0.2]
    else {
      const g = [1 + noise(r) * 0.03 + 0.004, 1 + noise(r) * 0.03, 1 + noise(r) * 0.02 - 0.002]
      const raw = cur.map((x, j) => x * g[j]); const sum = raw.reduce((a, c) => a + c, 0)
      cur = raw.map(x => x / sum)
    }
    w.push(cur)
  }
  const xs = (i: number) => b.x + (i / (n - 1)) * b.w
  const yOf = (t: number) => b.y + b.h - t * b.h
  const layer = (lo: (i: number) => number, hi: (i: number) => number) => {
    const top: Pt[] = w.map((_, i) => [xs(i), yOf(hi(i))])
    const bot: Pt[] = w.map((_, i): Pt => [xs(i), yOf(lo(i))]).reverse()
    return path([...top, ...bot]) + 'Z'
  }
  let s = fill(layer(() => 0, i => w[i][0]), C.teal, 0.45)
  s += fill(layer(i => w[i][0], i => w[i][0] + w[i][1]), C.blue, 0.35)
  s += fill(layer(i => w[i][0] + w[i][1], () => 1), C.green, 0.22)
  s += `<g filter="url(#glow)">${stroke(path(w.map((x, i) => [xs(i), yOf(x[0])])), C.teal, 1.4)}${stroke(path(w.map((x, i) => [xs(i), yOf(x[0] + x[1])])), C.blue, 1.4)}</g>`
  for (let i = every; i < n; i += every) s += vline(xs(i), b.y, b.y + b.h, C.amber, 0.7)
  if (detail) s += text(xs(every) + 6, b.y + fs + 6, 'REBALANCE', C.amber, fs)
  return { body: s, xl: ['Q1', 'Q2', 'Q3', 'Q4'] }
}

// Volatilità target: volatilità realizzata e esposizione inversa.
function volExposure({ r, b, detail, fs }: Ctx): Drawn {
  const n = 180
  const vol: number[] = []
  let x = 1
  for (let i = 0; i < n; i++) {
    if (r() > 0.975) x += 1.5 + r() * 2
    x = 1 + (x - 1) * 0.94 + Math.abs(noise(r)) * 0.08
    vol.push(x)
  }
  const exp: number[] = []
  let e = 1
  for (let i = 0; i < n; i++) { e = e * 0.85 + (1 / vol[i]) * 0.15; exp.push(e) }
  const pv = pts(vol, b, scaler(vol, b.y + b.h * 0.04, b.y + b.h * 0.48))
  const pe = pts(exp, b, scaler(exp, b.y + b.h * 0.56, b.y + b.h * 0.96))
  let s = fill(closed(pe, b.y + b.h), C.teal, 0.12)
  s += hline(b.y + b.h * 0.52, b.x, b.x + b.w, C.dim, 0.35, '3 5')
  s += `<g filter="url(#glow)">${stroke(path(pv), C.red, 1.5)}${stroke(path(pe), C.teal, 1.8)}</g>`
  if (detail) { s += text(b.x + 8, b.y + fs + 4, 'REALIZED VOL', C.red, fs); s += text(b.x + 8, b.y + b.h * 0.56 + fs + 4, 'EXPOSURE', C.teal, fs) }
  return { body: s, xl: ['GEN', 'APR', 'LUG', 'OTT', 'DIC'] }
}

// Scadenze: open interest per strike (call sopra, put sotto) e pin.
function openInterest({ r, b, detail, fs }: Ctx): Drawn {
  const n = 24, pin = 9 + Math.floor(r() * 6), mid = b.y + b.h * 0.52, bw = b.w / n
  let g = ''
  for (let i = 0; i < n; i++) {
    const c = Math.exp(-(((i - pin - 2) / 4.5) ** 2)) * (0.6 + r() * 0.4) + (i % 5 === 0 ? 0.25 : 0)
    const p = Math.exp(-(((i - pin + 2) / 4.5) ** 2)) * (0.6 + r() * 0.4) + (i % 5 === 0 ? 0.25 : 0)
    g += rect(b.x + i * bw + bw * 0.16, mid - c * b.h * 0.44, bw * 0.68, c * b.h * 0.44, C.green, 0.8)
    g += rect(b.x + i * bw + bw * 0.16, mid, bw * 0.68, p * b.h * 0.44, C.red, 0.75)
  }
  let s = `<g filter="url(#glow)">${g}</g>` + hline(mid, b.x, b.x + b.w, C.dim, 0.6)
  const xp = b.x + (pin + 0.5) * bw
  s += vline(xp, b.y, b.y + b.h, C.white, 0.85)
  if (detail) { s += text(xp + 6, b.y + fs + 6, 'PIN', C.white, fs); s += text(b.x + 8, b.y + fs + 6, 'CALL OI', C.green, fs); s += text(b.x + 8, b.y + b.h - 8, 'PUT OI', C.red, fs) }
  return { body: s, xl: ['5800', '5900', '6000', '6100', '6200'] }
}

// Roll: curva delle scadenze (contango → backwardation) e finestra di roll.
function term({ r, b, detail, fs }: Ctx): Drawn {
  const mats = 12, curves = 7
  const x = (i: number) => b.x + (i / (mats - 1)) * b.w
  const all: number[][] = []
  for (let c = 0; c < curves; c++) {
    const slope = (1 - (2 * c) / (curves - 1)) * (0.9 + r() * 0.3)
    all.push(Array.from({ length: mats }, (_, i) => slope * Math.log1p(i * 1.4) * 3 + noise(r) * 0.15 * i ** 0.5))
  }
  const sy = scaler(all.flat(), b.y + b.h * 0.06, b.y + b.h * 0.94)
  let s = rect(x(0), b.y, x(1) - x(0), b.h, C.accent, 0.14)
  let g = ''
  all.forEach((vals, c) => {
    const t = c / (curves - 1)
    const color = t < 0.5 ? mix(C.green, '#E6D7B8', t * 2) : mix('#E6D7B8', C.red, (t - 0.5) * 2)
    const edge = c === 0 || c === curves - 1
    const p: Pt[] = vals.map((v, i) => [x(i), sy(v)])
    g += stroke(path(p), color, edge ? 2.4 : 1.1, edge ? 1 : 0.8)
    if (edge) p.forEach(([px, py]) => { g += dot(px, py, 2.4, color) })
  })
  s += `<g filter="url(#glow)">${g}</g>`
  if (detail) {
    s += text(x(mats - 1) - 6, sy(all[0][mats - 1]) - 10, 'contango', C.green, fs + 1, 'end')
    s += text(x(mats - 1) - 6, sy(all[curves - 1][mats - 1]) + fs + 8, 'backwardation', C.red, fs + 1, 'end')
    s += text(x(0) + 6, b.y + b.h - 8, 'ROLL', C.teal, fs)
  }
  return { body: s, xl: ['M1', 'M3', 'M5', 'M7', 'M9', 'M12'] }
}

// Struttura di mercato: sessioni (Asia, Londra, New York) e profilo dei volumi.
function sessions({ r, b, detail, fs }: Ctx): Drawn {
  const blocks: [number, number, string, string][] = [[0, 0.36, C.blue, 'ASIA'], [0.3, 0.68, C.teal, 'LONDON'], [0.55, 0.92, C.green, 'NEW YORK']]
  let s = ''
  blocks.forEach(([a, z, color, label], i) => {
    s += rect(b.x + a * b.w, b.y + 4 + i * 14, (z - a) * b.w, 9, color, 0.75, 2)
    if (detail) s += text(b.x + a * b.w + 6, b.y + 4 + i * 14 - 3, label, color, fs - 1)
  })
  const bars = 48, bw = b.w / bars
  for (let i = 0; i < bars; i++) {
    const t = i / bars
    const act = blocks.reduce((acc, [a, z]) => acc + (t >= a && t <= z ? 1 : 0), 0)
    const h = b.h * 0.5 * (0.08 + act * 0.22 + r() * 0.14)
    s += rect(b.x + i * bw + bw * 0.18, b.y + b.h - h, bw * 0.64, h, act >= 2 ? C.amber : C.blue, act >= 2 ? 0.85 : 0.45)
  }
  const v = walk(r, 160, 0.8)
  const p = pts(v, b, scaler(v, b.y + b.h * 0.28, b.y + b.h * 0.62))
  s += `<g filter="url(#glow)">${stroke(path(p), C.white, 1.4)}</g>`
  return { body: s, xl: ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'] }
}

const DRAW: Record<CoverMotif, (c: Ctx) => Drawn> = {
  close_flow: closeFlow, fix_spike: fixSpike, gamma, vwap, depth, heat, quarter_end: quarterEnd,
  margin_steps: marginSteps, dots, drift, vol_exposure: volExposure, open_interest: openInterest, term, sessions,
}

// Pannelli secondari: grafici minori, sfocati come fuori fuoco.
function minorPanel(r: Rng, box: Box, rx: number): string {
  const inner: Box = { x: box.x + box.w * 0.08, y: box.y + box.h * 0.14, w: box.w * 0.84, h: box.h * 0.72 }
  let s = `<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" rx="${rx}" fill="#0a1020" fill-opacity="0.9" stroke="#7CA0C8" stroke-opacity="0.12"/>`
  const kind = r()
  if (kind < 0.4) {
    const n = 22, bw = inner.w / n
    for (let i = 0; i < n; i++) { const h = inner.h * (0.15 + r() * 0.8); s += rect(inner.x + i * bw + bw * 0.15, inner.y + inner.h - h, bw * 0.7, h, C.blue, 0.55) }
  } else {
    const v = walk(r, 90, 1, noise(r) * 0.2)
    s += stroke(path(pts(v, inner, scaler(v, inner.y, inner.y + inner.h))), kind < 0.7 ? C.amber : C.green, 1.4, 0.7)
  }
  return s
}

export interface CoverOptions {
  seed: string
  mechanism?: string | null
  motif?: CoverMotif
  variant?: 'card' | 'hero'
}

export function motifFor(mechanism?: string | null, seed = ''): CoverMotif {
  if (mechanism && BY_MECHANISM[mechanism]) return BY_MECHANISM[mechanism]
  return MOTIFS[hash(mechanism || seed) % MOTIFS.length]
}

export function researchCoverSvg({ seed, mechanism, motif, variant = 'card' }: CoverOptions): string {
  const hero = variant === 'hero'
  const W = hero ? 1800 : 640, H = hero ? 800 : 360
  const kind = motif ?? motifFor(mechanism, seed)
  const r = makeRng(hash(`${seed}|${kind}`))
  const fs = hero ? 13 : 10
  const panel: Box = hero
    ? { x: W * 0.43, y: H * 0.12, w: W * 0.53, h: H * 0.72 }
    : { x: W * 0.09, y: H * 0.12, w: W * 0.86, h: H * 0.8 }
  const rx = hero ? 14 : 9
  const plot: Box = {
    x: panel.x + panel.w * (hero ? 0.07 : 0.05), y: panel.y + panel.h * 0.1,
    w: panel.w * (hero ? 0.89 : 0.9), h: panel.h * (hero ? 0.74 : 0.8),
  }

  // Sfondo con bagliore dietro il pannello principale.
  const cx = panel.x + panel.w * 0.55, cy = panel.y + panel.h * 0.45
  let s = `<rect width="${W}" height="${H}" fill="${C.bg}"/>`
  s += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(panel.w * 0.75)}" ry="${f(panel.h * 0.8)}" fill="url(#halo)"/>`

  // Schermi secondari, sfocati.
  const minors: Box[] = hero
    ? [{ x: W * 0.03, y: H * 0.06, w: W * 0.33, h: H * 0.38 }, { x: W * 0.05, y: H * 0.52, w: W * 0.3, h: H * 0.42 }, { x: W * 0.43, y: H * 0.88, w: W * 0.4, h: H * 0.3 }]
    : [{ x: -W * 0.12, y: -H * 0.2, w: W * 0.42, h: H * 0.42 }, { x: W * 0.62, y: -H * 0.3, w: W * 0.5, h: H * 0.38 }]
  s += `<g filter="url(#dof)" opacity="${hero ? 0.55 : 0.4}">${minors.map(m => minorPanel(r, m, rx)).join('')}</g>`

  // Pannello principale, nitido.
  s += `<rect x="${f(panel.x)}" y="${f(panel.y)}" width="${f(panel.w)}" height="${f(panel.h)}" rx="${rx}" fill="#0a1222" fill-opacity="0.92" stroke="#7CA0C8" stroke-opacity="0.2"/>`
  let grid = ''
  const vx = 12, hy = 6
  for (let i = 0; i <= vx; i++) grid += `<line x1="${f(plot.x + (i / vx) * plot.w)}" y1="${f(plot.y)}" x2="${f(plot.x + (i / vx) * plot.w)}" y2="${f(plot.y + plot.h)}"/>`
  for (let i = 0; i <= hy; i++) grid += `<line x1="${f(plot.x)}" y1="${f(plot.y + (i / hy) * plot.h)}" x2="${f(plot.x + plot.w)}" y2="${f(plot.y + (i / hy) * plot.h)}"/>`
  s += `<g stroke="#7CA0C8" stroke-opacity="0.1" stroke-width="1" shape-rendering="crispEdges">${grid}</g>`

  const drawn = DRAW[kind]({ r, b: plot, detail: hero, fs })
  s += drawn.body

  if (hero) {
    const xl = drawn.xl ?? []
    xl.forEach((l, i) => { s += text(plot.x + (xl.length > 1 ? (i / (xl.length - 1)) * plot.w : 0), plot.y + plot.h + fs + 10, l, C.dim, fs - 1, 'middle', 0.7) })
    for (let i = 0; i <= hy; i += 2) s += text(plot.x - 10, plot.y + (i / hy) * plot.h + 4, (100 - i * 8).toFixed(1), C.dim, fs - 2, 'end', 0.55)
  }

  // Vignettatura.
  s += `<rect width="${W}" height="${H}" fill="url(#vig)"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice">`
    + `<defs>`
    + `<radialGradient id="halo"><stop offset="0" stop-color="#2F6F9A" stop-opacity="0.32"/><stop offset="1" stop-color="#2F6F9A" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="vig" cx="0.55" cy="0.45" r="0.85"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.6"/></radialGradient>`
    + `<filter id="glow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${hero ? 3.2 : 2}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
    + `<filter id="dof"><feGaussianBlur stdDeviation="${hero ? 3 : 2.2}"/></filter>`
    + `</defs>${s}</svg>`
}

const cache = new Map<string, string>()

// Indirizzo dell'immagine (data URL), pronto per <img> e per MediaThumb.
export function researchCoverUrl(opts: CoverOptions): string {
  const key = `${opts.variant ?? 'card'}|${opts.motif ?? ''}|${opts.mechanism ?? ''}|${opts.seed}`
  let url = cache.get(key)
  if (!url) {
    url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(researchCoverSvg(opts))
    cache.set(key, url)
  }
  return url
}
