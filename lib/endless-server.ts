// Modo Infinito: ajudas comuns a todos os jogos, só para o servidor.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/utils/supabase/service'
import { lisbonDayStart } from '@/utils/vana-codigo/day'
import { ENDLESS_DESCRIPTIONS, normalizeEndlessSetting, type EndlessGameId, type EndlessSetting } from '@/utils/endless'

export interface EndlessStatsView {
  currentStreak: number
  bestStreak: number
  rounds: number
  wins: number
}

export const EMPTY_ENDLESS_STATS: EndlessStatsView = { currentStreak: 0, bestStreak: 0, rounds: 0, wins: 0 }

/** Rondas acabadas guardadas (o mesmo prazo de cleanup_endless_rounds). */
export const ENDLESS_ROUNDS_KEEP_MS = 2 * 24 * 3600_000

export async function fetchEndlessStats(userId: string, gameId: EndlessGameId): Promise<EndlessStatsView> {
  const { data } = await createServiceClient()
    .from('endless_stats')
    .select('current_streak, best_streak, rounds, wins')
    .eq('user_id', userId)
    .eq('game_id', gameId)
    .maybeSingle()
  if (!data) return EMPTY_ENDLESS_STATS
  return {
    currentStreak: data.current_streak ?? 0,
    bestStreak: data.best_streak ?? 0,
    rounds: data.rounds ?? 0,
    wins: data.wins ?? 0,
  }
}

/** XP já ganho hoje (dia de Lisboa, como na BD) no Infinito de um jogo. */
export async function fetchEndlessTodayXp(userId: string, gameId: EndlessGameId): Promise<number> {
  const description = ENDLESS_DESCRIPTIONS[gameId]
  if (!description) return 0
  const { data } = await createServiceClient()
    .from('points_log')
    .select('amount_xp')
    .eq('target_user_id', userId)
    .eq('description', description)
    .gte('created_at', lisbonDayStart().toISOString())
  return (data ?? []).reduce((sum, r) => sum + (r.amount_xp ?? 0), 0)
}

/** Definições do Infinito do jogo. `missing` = a migração ainda não correu. */
export async function fetchEndlessSetting(
  supabase: SupabaseClient,
  gameId: EndlessGameId,
): Promise<{ setting: EndlessSetting; missing: boolean }> {
  const { data, error } = await supabase.from('game_endless_settings').select('*').eq('game_id', gameId).maybeSingle()
  const setting = normalizeEndlessSetting(gameId, data)
  if (error) setting.enabled = false
  return { setting, missing: !!error }
}

/** Apaga as rondas acabadas há mais de 2 dias de uma pessoa (o cron apanha o resto). */
export async function cleanupOwnEndlessRounds(table: string, userId: string): Promise<void> {
  const { error } = await createServiceClient()
    .from(table)
    .delete()
    .eq('user_id', userId)
    .neq('status', 'playing')
    .lt('created_at', new Date(Date.now() - ENDLESS_ROUNDS_KEEP_MS).toISOString())
  if (error) console.error(`cleanupOwnEndlessRounds(${table}):`, error)
}
