'use client'

import { useSyncExternalStore } from 'react'
import { FESTIVIDADES, anoDaFestividade, festividadeAtual, type Festividade } from './epoca'

// Guarda-se QUAL a época que a pessoa fechou (festividade e ano), como no ambiente de
// Natal: vale até ao fim dessa época e na seguinte o cartão volta a aparecer.
const CHAVE = 'festividade-fechada'
const EVENTO = 'festividade-mudou'
let memoria: string | null = null // para browsers que bloqueiam o localStorage

function epocaFechada() {
  try {
    return localStorage.getItem(CHAVE)
  } catch {
    return memoria
  }
}

const epocaAtual = () => {
  const f = festividadeAtual()
  return f ? `${f.id}:${anoDaFestividade(f)}` : ''
}

export function fecharFestividade() {
  memoria = epocaAtual()
  try {
    localStorage.setItem(CHAVE, memoria)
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

function ler() {
  const epoca = epocaAtual()
  return epoca && epoca !== epocaFechada() ? epoca : ''
}

/** Festividade a mostrar no Painel, ou null. No servidor é sempre null: a data e a escolha só se sabem no browser. */
export function useFestividade(): { festividade: Festividade; ano: number } | null {
  const epoca = useSyncExternalStore(subscrever, ler, () => '')
  const [id, ano] = epoca.split(':')
  const festividade = FESTIVIDADES.find((f) => f.id === id)
  return festividade ? { festividade, ano: Number(ano) } : null
}
