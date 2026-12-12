'use server'

// VanaTrilha Infinita: pergunta atrás de pergunta, de estações que não sejam a
// do dia. Como no diário, a resposta certa nunca sai do servidor: as opções são
// baralhadas por ronda e o cliente só envia a posição escolhida.

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'
import { gameUnavailableError } from '@/utils/game-access'
import { stationOfDay } from '@/utils/vana-trilha'
import { evaluateTrilhaEndlessAnswer, pickTrilhaEndlessQuestion, randomPermutation } from '@/utils/endless'
import { cleanupOwnEndlessRounds, fetchEndlessStats, type EndlessStatsView } from '@/lib/endless-server'
import {
  TRILHA_ROUND_COLUMNS,
  fetchTrilhaQuestion,
  getVanaTrilhaEndlessState,
  toTrilhaRoundView,
  type TrilhaRoundView,
} from '@/lib/vana-trilha-server'

const TABLE = 'vanatrilha_endless_rounds'

async function currentUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
}

/** Ronda em curso, ou uma pergunta nova. Só depois de acabar a etapa de hoje. */
export async function startVanaTrilhaEndlessRound(): Promise<{ round?: TrilhaRoundView; error?: string }> {
  const { supabase, user } = await currentUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }

  const unavailable = await gameUnavailableError('vana-trilha')
  if (unavailable) return { error: unavailable }

  const state = await getVanaTrilhaEndlessState(supabase, user.id)
  if (!state.setting.enabled) return { error: 'O modo Infinito está desligado de momento.' }
  if (!state.unlocked) return { error: 'Joga primeiro a etapa de hoje.' }
  if (state.activeRound) return { round: state.activeRound }

  const service = createServiceClient()
  const [{ data: pool }, { data: recent }] = await Promise.all([
    service.from('vanatrilha_questions').select('id, station').eq('is_active', true),
    service
      .from(TABLE)
      .select('question_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(200),
  ])

  const questionId = pickTrilhaEndlessQuestion(
    (pool ?? []) as { id: string; station: number }[],
    stationOfDay(new Date()),
    (recent ?? []).map((r) => r.question_id as string),
    Math.random(),
  )
  if (!questionId) return { error: 'Ainda não há perguntas para o modo Infinito.' }

  const question = await fetchTrilhaQuestion(questionId)
  if (!question) return { error: 'Não foi possível escolher uma pergunta. Tenta outra vez.' }

  await cleanupOwnEndlessRounds(TABLE, user.id)

  const { data, error } = await service
    .from(TABLE)
    .insert({ user_id: user.id, question_id: questionId, option_order: randomPermutation(4, Math.random) })
    .select(TRILHA_ROUND_COLUMNS)
    .single()

  if (error) {
    // Dois pedidos ao mesmo tempo: o índice só deixa uma ronda em curso.
    const again = await getVanaTrilhaEndlessState(supabase, user.id)
    if (again.activeRound) return { round: again.activeRound }
    console.error('startVanaTrilhaEndlessRound:', error)
    return { error: 'Não foi possível começar a ronda. Tenta outra vez.' }
  }

  return { round: toTrilhaRoundView(data, question) }
}

export interface TrilhaAnswerResult {
  correct?: boolean
  /** Posição da resposta certa, na ordem mostrada. */
  correctIndex?: number
  correctAnswer?: string
  explanation?: string
  reference?: string | null
  stats?: EndlessStatsView
  reward?: { xp: number; todayXp: number; cap: number; capped: boolean }
  error?: string
}

/** Responde à pergunta da ronda (posição na ordem mostrada). Se acertar, paga o XP. */
export async function answerVanaTrilhaEndlessQuestion(roundId: string, chosenIndex: number): Promise<TrilhaAnswerResult> {
  const { supabase, user } = await currentUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }
  if (!Number.isInteger(chosenIndex) || chosenIndex < 0 || chosenIndex > 3) return { error: 'Resposta inválida.' }

  const service = createServiceClient()
  const { data: round } = await service
    .from(TABLE)
    .select(TRILHA_ROUND_COLUMNS)
    .eq('id', roundId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!round) return { error: 'Ronda não encontrada.' }
  if (round.status !== 'playing') return { error: 'Esta pergunta já foi respondida.' }

  const question = await fetchTrilhaQuestion(round.question_id)
  if (!question) return { error: 'Pergunta não encontrada.' }

  const { correct, correctDisplayIndex } = evaluateTrilhaEndlessAnswer(round.option_order, question.correct_index, chosenIndex)
  const { data: updated, error } = await service
    .from(TABLE)
    .update({ chosen_index: chosenIndex, status: correct ? 'won' : 'lost', finished_at: new Date().toISOString() })
    .eq('id', roundId)
    .eq('status', 'playing')
    .select('id')
    .maybeSingle()

  if (error || !updated) {
    if (error) console.error('answerVanaTrilhaEndlessQuestion:', error)
    return { error: 'Não foi possível guardar a resposta. Tenta outra vez.' }
  }

  let reward: TrilhaAnswerResult['reward']
  if (correct) {
    const { data, error: rpcError } = await supabase.rpc('award_endless_win', {
      p_game_id: 'vana-trilha',
      p_round_id: roundId,
    })
    if (rpcError) console.error('award_endless_win:', rpcError)
    if (data?.ok) {
      reward = { xp: data.xp ?? 0, todayXp: data.today_xp ?? 0, cap: data.cap ?? 0, capped: !!data.capped }
    }
  }

  return {
    correct,
    correctIndex: correctDisplayIndex,
    correctAnswer: question.options[question.correct_index],
    explanation: question.explanation,
    reference: question.reference,
    reward,
    stats: await fetchEndlessStats(user.id, 'vana-trilha'),
  }
}
