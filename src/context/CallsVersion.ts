import { createContext, useContext } from 'react'

// Numero che cresce a ogni modifica alle call: chi mostra dati sulle call lo
// osserva e si ricarica (vedi CallsContext).
export const CallsVersionContext = createContext(0)
export const useCallsVersion = () => useContext(CallsVersionContext)
