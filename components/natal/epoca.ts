// Quando é que o site se veste de Natal: de 1 de dezembro ao Dia de Reis (6 de
// janeiro), no fuso do clube. Liga e desliga sozinho todos os anos.

import { CLUBE } from '@/clube.config'

/** Ano do Natal que está a decorrer (6 jan 2027 ainda é o Natal de 2026), ou null fora da época. */
export function natalAtual(agora: Date = new Date()): number | null {
  const [ano, mes, dia] = new Intl.DateTimeFormat('en-CA', { timeZone: CLUBE.fuso, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(agora)
    .split('-')
    .map(Number)
  if (mes === 12) return ano
  if (mes === 1 && dia <= 6) return ano - 1
  return null
}
