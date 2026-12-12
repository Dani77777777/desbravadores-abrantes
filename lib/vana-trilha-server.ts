// Ajudas da VanaTrilha Infinita só para o servidor (páginas e server actions).

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/utils/supabase/service'
import { lisbonDateString } from '@/utils/vana-trilha'
import { getStation, type VanaTrilhaCategory, type VanaTrilhaDifficulty, type VanaTrilhaQuestionPublic } from '@/types/vana-trilha'
import { endlessUnlock, type EndlessRoundStatus, type EndlessSetting } from '@/utils/endless'
import {
  EMPTY_ENDLESS_STATS,
  fetchEndlessSetting,
  fetchEndlessStats,
  fetchEndlessTodayXp,
  type EndlessStatsView,
} from '@/lib/endless-server'

/** O "desafio do dia" da VanaTrilha é a etapa diária (um só). */
export const VANATRILHA_DAILY_MODES = ['diario'] as const

export const TRILHA_ROUND_COLUMNS = 'id, question_id, option_order, chosen_index, status'

/** Ronda tal como o cliente a vê: a pergunta com as opções já baralhadas, sem a certa. */
export interface TrilhaRoundView {
  id: string
  status: EndlessRoundStatus
  question: VanaTrilhaQuestionPublic
  stationName: string
}

export interface VanaTrilhaEndlessState {
  setting: EndlessSetting
  unlocked: boolean
  missing: string[]
  activeRound: TrilhaRoundView | null
  stats: EndlessStatsView
  todayXp: number
}

interface RoundRow {
  id: string
  question_id: string
  option_order: number[]
  chosen_index: number | null
  status: string
}

export interface TrilhaQuestionRow {
  id: string
  station: number
  category: VanaTrilhaCategory
  difficulty: VanaTrilhaDifficulty
  prompt: string
  options: string[]
  correct_index: number
  reference: string | null
  explanation: string
}

export const TRILHA_QUESTION_COLUMNS = 'id, station, category, difficulty, prompt, options, correct_index, reference, explanation'

export async function fetchTrilhaQuestion(id: string): Promise<TrilhaQuestionRow | null> {
  const { data } = await createServiceClient()
    .from('vanatrilha_questions')
    .select(TRILHA_QUESTION_COLUMNS)
    .eq('id', id)
    .maybeSingle()
  return (data as TrilhaQuestionRow | null) ?? null
}

/** Junta a ronda e a pergunta, com as opções pela ordem da ronda e sem a resposta certa. */
export function toTrilhaRoundView(round: RoundRow, q: TrilhaQuestionRow): TrilhaRoundView {
  return {
    id: round.id,
    status: (round.status as EndlessRoundStatus) ?? 'playing',
    question: {
      id: q.id,
      station: q.station,
      category: q.category,
      difficulty: q.difficulty,
      prompt: q.prompt,
      options: round.option_order.map((i) => q.options[i]),
    },
    stationName: getStation(q.station).name,
  }
}

/**
 * Definições, desbloqueio (a etapa de hoje acabada, completa ou falhada), ronda
 * em curso, sequência e XP de hoje. Sem migração, o Infinito fica desligado.
 */
export async function getVanaTrilhaEndlessState(
  supabase: SupabaseClient,
  userId: string,
): Promise<VanaTrilhaEndlessState> {
  const [{ setting, missing: migrationMissing }, dailyRes, roundRes] = await Promise.all([
    fetchEndlessSetting(supabase, 'vana-trilha'),
    supabase
      .from('vanatrilha_daily_runs')
      .select('status')
      .eq('user_id', userId)
      .eq('run_date', lisbonDateString())
      .maybeSingle(),
    createServiceClient()
      .from('vanatrilha_endless_rounds')
      .select(TRILHA_ROUND_COLUMNS)
      .eq('user_id', userId)
      .eq('status', 'playing')
      .maybeSingle(),
  ])

  const missingTables = migrationMissing || !!roundRes.error
  if (missingTables) setting.enabled = false

  const dailyDone = dailyRes.data?.status === 'completed' || dailyRes.data?.status === 'failed'
  const { unlocked, missing } = endlessUnlock(dailyDone ? ['diario'] : [], VANATRILHA_DAILY_MODES)

  let activeRound: TrilhaRoundView | null = null
  if (roundRes.data) {
    const q = await fetchTrilhaQuestion(roundRes.data.question_id)
    if (q) activeRound = toTrilhaRoundView(roundRes.data as RoundRow, q)
  }

  const [stats, todayXp] = missingTables
    ? [EMPTY_ENDLESS_STATS, 0]
    : await Promise.all([fetchEndlessStats(userId, 'vana-trilha'), fetchEndlessTodayXp(userId, 'vana-trilha')])

  return { setting, unlocked, missing, activeRound, stats, todayXp }
}
