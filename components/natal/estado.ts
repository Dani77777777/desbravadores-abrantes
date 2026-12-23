'use client'

import { useSyncExternalStore } from 'react'
import { natalAtual } from './epoca'

// Guarda-se o ANO em que a pessoa desligou, e não um simples "desligado": assim a
// escolha vale até ao fim desta época e no Natal seguinte o ambiente volta a aparecer.
const CHAVE = 'natal-desligado'
const EVENTO = 'natal-mudou'
let memoria: string | null = null // para browsers que bloqueiam o localStorage

function anoDesligado() {
  try {
    return localStorage.getItem(CHAVE)
  } catch {
    return memoria
  }
}

export function mudarNatal(ligar: boolean) {
  memoria = ligar ? null : String(natalAtual())
  try {
    if (memoria) localStorage.setItem(CHAVE, memoria)
    else localStorage.removeItem(CHAVE)
  } catch {}
  window.dispatchEvent(new Event(EVENTO))
}

function subscrever(avisar: () => void) {
  window.addEventListener(EVENTO, avisar)
  window.addEventListener('storage', avisar) // outro separador
  document.addEventListener('visibilitychange', avisar) // separador aberto de um dia para o outro
  return () => {
    window.removeEventListener(EVENTO, avisar)
    window.removeEventListener('storage', avisar)
    document.removeEventListener('visibilitychange', avisar)
  }
}

type EstadoNatal = 'fora-da-epoca' | 'ligado' | 'desligado'

function ler(): EstadoNatal {
  const natal = natalAtual()
  if (natal === null) return 'fora-da-epoca'
  return anoDesligado() === String(natal) ? 'desligado' : 'ligado'
}

/** No servidor conta como fora da época: a data e a escolha só se sabem no browser. */
export const useNatal = () => useSyncExternalStore(subscrever, ler, () => 'fora-da-epoca' as EstadoNatal)
