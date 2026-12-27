// Pontos do VanaDuelo recebidos do hub, resumidos por dia (Gestão → Hub Nacional).
// Cada duelo é um lote e podem ser muitos: uma linha por jogo enchia a página.
// Sem React nem Supabase: só contas.

import { lisbonDateString } from '@/utils/vana-codigo/day'

export type LoteDuelo = {
  jogado_em: string
  aplicados: number
  ignorados: { id: string; nome: string | null; motivo: string }[]
}

export type DiaDuelos = {
  /** Dia do clube, AAAA-MM-DD. */
  dia: string
  jogos: number
  /** Quantas vezes entraram pontos: quem jogou dois duelos conta duas vezes. */
  entradas: number
  /** Quem ficou de fora: uma linha por pessoa e motivo, com o número de jogos. */
  ignorados: { id: string; nome: string | null; motivo: string; vezes: number }[]
}

/** Dias mostrados na Gestão. */
export const DIAS_DUELOS = 30

/** Início desse período, para a consulta. */
export const inicioDuelos = (agora = Date.now()) => new Date(agora - DIAS_DUELOS * 86_400_000).toISOString()

/** Um resumo por dia do clube, do mais recente para o mais antigo. */
export function resumirDuelos(lotes: LoteDuelo[]): DiaDuelos[] {
  const dias = new Map<string, DiaDuelos>()
  for (const l of lotes) {
    const dia = lisbonDateString(new Date(l.jogado_em))
    let d = dias.get(dia)
    if (!d) dias.set(dia, (d = { dia, jogos: 0, entradas: 0, ignorados: [] }))
    d.jogos++
    d.entradas += l.aplicados
    for (const i of l.ignorados) {
      const igual = d.ignorados.find((x) => x.id === i.id && x.motivo === i.motivo)
      if (igual) igual.vezes++
      else d.ignorados.push({ id: i.id, nome: i.nome, motivo: i.motivo, vezes: 1 })
    }
  }
  return [...dias.values()].sort((a, b) => b.dia.localeCompare(a.dia))
}

/** Os pontos vieram do hub? Os jogos nacionais, os prémios, o VanaDuelo e as mudanças de clube não têm autor, só a descrição. */
export const vemDoHub = (descricao: string | null | undefined) =>
  /^(Vana\S+ nacional — |Prémio nacional — |VanaDuelo \(\d+\.º lugar\)|Transferência de clube: )/.test(descricao ?? '')
