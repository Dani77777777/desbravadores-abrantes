// Perguntas emprestadas ao encontro nacional (Hub Nacional). A tabela hub_perguntas é de
// supabase-migration-hub-perguntas.sql: sem ela, o VanaCoro funciona como sempre e o
// empréstimo nem aparece. Quem reserva é o hub; quem trava uma reservada é a base de dados.

import type { ServiceClient } from '@/lib/vana-coro/auth'
import type { VanaCoroLoan } from '@/types/vana-coro'

export const LOANS = 'hub_perguntas'
export const RESERVED_ERROR = 'Esta pergunta está reservada para o encontro nacional.'

/** O empréstimo de cada pergunta; null = a migração ainda não correu. */
export async function loadLoans(service: ServiceClient): Promise<Map<string, VanaCoroLoan> | null> {
  const { data, error } = await service.from(LOANS).select('question_id, reservada_em, evento_nome, jogada_em')
  if (error) return null
  return new Map(
    (data ?? []).map((l) => [
      l.question_id as string,
      { reserved: !!l.reservada_em && !l.jogada_em, played: !!l.jogada_em, event: (l.evento_nome as string | null) ?? null },
    ]),
  )
}

/** Perguntas que o clube não pode jogar por agora: estão reservadas para um encontro. */
export async function reservedQuestionIds(service: ServiceClient): Promise<Set<string>> {
  const loans = await loadLoans(service)
  return new Set([...(loans ?? [])].filter(([, l]) => l.reserved).map(([id]) => id))
}

export const isReservedError = (error: { message: string }) => error.message.includes('pergunta_reservada')
