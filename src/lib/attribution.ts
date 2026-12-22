// Attribuzione marketing — da dove arriva chi si registra (per il CRM Space Traders HQ).
//
// All'apertura dell'app leggiamo utm_source/medium/campaign/content dall'URL,
// più referrer e landing_url, e li salviamo in localStorage: così restano anche
// se la persona cambia pagina, conferma l'email o torna più tardi. Alla
// registrazione finiscono nei user_metadata → profiles_private → CRM.
//
// Regole:
// • arrivo CON UTM: il nuovo link SOSTITUISCE in blocco le UTM vecchie (così
//   un utm_content di un altro post non resta appeso), con data/ora di arrivo
//   (utm_arrived_at), landing_url e referrer;
// • arrivo SENZA UTM: non si cancella niente; landing_url/referrer si salvano
//   solo se non c'è ancora nulla (primo ingresso), come ripiego per il CRM;
// • dopo la registrazione riuscita i dati si tolgono dal browser (clearAttribution).
//
// Mai dati personali: di landing_url teniamo solo indirizzo + parametri utm_*
// (niente token dei link email, niente hash); del referrer solo dominio e percorso.

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const
const ALL_KEYS = [...UTM_KEYS, 'utm_arrived_at', 'referrer', 'landing_url'] as const
type Key = typeof ALL_KEYS[number]
export type Attribution = Partial<Record<Key, string>>

const STORAGE_KEY = 'ist_utm'
const MAX_LEN = 500

export function readStoredAttribution(): Attribution {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    const out: Attribution = {}
    for (const k of ALL_KEYS) {
      const v = parsed?.[k]
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, MAX_LEN)
    }
    return out
  } catch {
    return {}
  }
}

function cleanLandingUrl(href: string): string | undefined {
  try {
    const u = new URL(href)
    const keep = new URLSearchParams()
    for (const k of UTM_KEYS) {
      const v = u.searchParams.get(k)
      if (v) keep.set(k, v)
    }
    const qs = keep.toString()
    return `${u.origin}${u.pathname}${qs ? `?${qs}` : ''}`
  } catch {
    return undefined
  }
}

function cleanReferrer(ref: string): string | undefined {
  try {
    const u = new URL(ref)
    if (u.origin === window.location.origin) return undefined // navigazione interna
    return `${u.origin}${u.pathname}`
  } catch {
    return undefined
  }
}

/** Da chiamare all'avvio, prima del router (che coi redirect perde la query string). */
export function captureAttribution(): void {
  try {
    const params = new URLSearchParams(window.location.search)
    const utm: Attribution = {}
    for (const k of UTM_KEYS) {
      const v = params.get(k)?.trim()
      if (v) utm[k] = v.slice(0, MAX_LEN)
    }
    const stored = readStoredAttribution()
    const landing = cleanLandingUrl(window.location.href)
    const referrer = cleanReferrer(document.referrer)

    let next: Attribution
    if (Object.keys(utm).length > 0) {
      // Link nuovo: sostituisce le UTM vecchie in blocco.
      next = { ...utm, utm_arrived_at: new Date().toISOString() }
      if (landing) next.landing_url = landing.slice(0, MAX_LEN)
      next.referrer = referrer?.slice(0, MAX_LEN) ?? stored.referrer
      if (!next.referrer) delete next.referrer
    } else if (!stored.landing_url && landing) {
      // Primo ingresso senza UTM: solo il ripiego landing/referrer.
      next = { ...stored, landing_url: landing.slice(0, MAX_LEN) }
      if (referrer) next.referrer = referrer.slice(0, MAX_LEN)
    } else {
      return
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* localStorage non disponibile (es. navigazione privata restrittiva): pazienza */
  }
}

/** Dopo la registrazione riuscita: i dati sono già sul profilo, li togliamo dal browser. */
export function clearAttribution(): void {
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* pazienza */ }
}
