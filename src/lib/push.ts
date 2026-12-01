import { supabase } from './supabase'

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string
const FUNCTIONS_URL = (import.meta.env.VITE_SUPABASE_URL as string) + '/functions/v1'

function urlBase64ToUint8Array(base64: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(b64)
  const arr = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
  return arr.buffer
}

export async function subscribeToPush(): Promise<boolean> {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false

    const reg = await navigator.serviceWorker.ready

    // Riusa la subscription esistente se c'è, altrimenti crea
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      })
    }

    const { endpoint, keys } = sub.toJSON() as { endpoint: string; keys: Record<string, string> }

    // L'endpoint identifica il browser, non l'utente: la RPC lo "rivendica" per
    // l'utente corrente rimuovendo registrazioni dello stesso endpoint fatte da
    // altri account (altrimenti il mittente riceverebbe le proprie notifiche).
    const { error } = await supabase.rpc('register_push_subscription', {
      p_endpoint: endpoint,
      p_keys: keys,
    })

    return !error
  } catch (err) {
    console.error('subscribeToPush:', err)
    return false
  }
}

export async function unsubscribeFromPush(userId: string): Promise<void> {
  try {
    if (!('serviceWorker' in navigator)) return
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (!sub) return
    const endpoint = sub.endpoint
    await sub.unsubscribe()
    await supabase.from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', endpoint)
  } catch (err) {
    console.error('unsubscribeFromPush:', err)
  }
}

// Logout: questo browser smette di ricevere le notifiche dell'account che esce.
// Cancella solo la riga dell'endpoint (la subscription del browser resta: al
// prossimo login AppPrompts la rivendica per il nuovo utente). Va chiamata
// PRIMA del signOut, finché la sessione permette la DELETE (RLS: solo le proprie).
export async function releaseWebPush(): Promise<void> {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    if (!sub) return
    await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  } catch (err) {
    console.warn('releaseWebPush:', err)
  }
}

// Chiamato dal client dopo ogni invio di messaggio — fire & forget.
// Destinatari e testo li decide il server dal messaggio salvato (`id`):
// author_name/content restano solo per compatibilità e vengono ignorati.
export function triggerPushNotifications(message: {
  id: string
  channel_id: string
  user_id: string
  author_name: string
  content: string
}) {
  supabase.auth.getSession().then(({ data }) => {
    const token = data.session?.access_token
    if (!token) return
    fetch(`${FUNCTIONS_URL}/send-push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message }),
    }).catch(() => {/* ignora errori di rete */})
  })
}

// Notifiche push per le segnalazioni. Il client passa solo un tipo + i dati minimi:
// destinatari e testo sono decisi server-side (con verifica del ruolo del chiamante),
// così non si possono inviare push arbitrarie.
function callNotify(body: Record<string, unknown>) {
  supabase.auth.getSession().then(({ data }) => {
    const token = data.session?.access_token
    if (!token) return
    fetch(`${FUNCTIONS_URL}/send-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ notify: body }),
    }).catch(() => {/* ignora errori di rete */})
  })
}

// Segnalazione creata da coach/mental → notifica gli admin.
export function notifyFlagToAdmin(authorName: string | null, studentName: string | null) {
  callNotify({ type: 'flag_to_admin', authorName, studentName })
}

// Segnalazione inviata dall'admin → notifica il destinatario (coach/mental).
export function notifyFlagToRecipient(recipientId: string, studentName: string | null) {
  callNotify({ type: 'flag_to_recipient', recipientId, studentName })
}

// Annuncio broadcast dell'admin → tutti gli studenti (o un segmento per tier).
// Awaitable: ritorna { sent, total } per mostrare il feedback (o null su errore).
export async function notifyBroadcast(
  title: string, body: string, url: string, tier: 'all' | 'full' | 'free',
): Promise<{ sent: number; total?: number } | null> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return null
  try {
    const res = await fetch(`${FUNCTIONS_URL}/send-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ notify: { type: 'broadcast', title, body, url, tier } }),
    })
    return await res.json().catch(() => null)
  } catch {
    return null
  }
}
