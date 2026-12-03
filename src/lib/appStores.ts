// Link agli store dell'app nativa e riconoscimento del telefono, per gli inviti
// a scaricare l'app mostrati sul sito aperto dal browser (AppDownloadPrompt,
// AppPrompts).

// App Store: usa VITE_IOS_APP_URL se è un link reale, altrimenti il link noto
// (così funziona in produzione anche senza env impostata).
const REAL_APP_STORE_URL = 'https://apps.apple.com/it/app/space-traders-institute/id6787509791'
const CONFIGURED = (import.meta.env.VITE_IOS_APP_URL as string | undefined)?.trim()
export const APP_STORE_URL = CONFIGURED && !/id0+$/.test(CONFIGURED) ? CONFIGURED : REAL_APP_STORE_URL

// Google Play (stesso id dell'app in capacitor.config.ts).
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.spacetradersinstitute.app'

export type PhoneOS = 'ios' | 'android'

// Solo smartphone: iPhone, o Android con «Mobile» nello user agent (i tablet
// Android non lo hanno). Su desktop e tablet null: lì l'invito non compare.
export function phoneOS(): PhoneOS | null {
  const ua = navigator.userAgent
  if (/iphone|ipod/i.test(ua)) return 'ios'
  if (/android/i.test(ua) && /mobile/i.test(ua)) return 'android'
  return null
}
