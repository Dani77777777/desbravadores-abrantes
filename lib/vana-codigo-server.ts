// Ajudas do VanaCódigo só para o servidor (páginas e server actions).

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/utils/supabase/service'
import { lisbonDayStart } from '@/utils/vana-codigo/day'
import { getDailySecret, type VanaCodigoMode } from '@/utils/vana-codigo/word-bank'
import {
  VANA_CODIGO_DAILY_MODES,
  endlessUnlock,
  type EndlessRoundStatus,
  type EndlessSetting,
  type VanaCodigoEndlessCode,
} from '@/utils/endless'
import {
  EMPTY_ENDLESS_STATS,
  fetchEndlessSetting,
  fetchEndlessStats,
  fetchEndlessTodayXp,
  type EndlessStatsView,
} from '@/lib/endless-server'

export interface CodigoRoundView {
  id: string
  secretText: string
  codeType: VanaCodigoEndlessCode
  attempts: string[]
  revealedIndices: number[]
  status: EndlessRoundStatus
}

export interface VanaCodigoEndlessState {
  setting: EndlessSetting
  unlocked: boolean
  missing: string[]
  /** Segredos do desafio de hoje (nunca saem no Infinito). */
  dailySecrets: string[]
  activeRound: CodigoRoundView | null
  stats: EndlessStatsView
  todayXp: number
}

export const CODIGO_ROUND_COLUMNS = 'id, secret_text, code_type, attempts, revealed_indices, status'

export function toCodigoRoundView(row: {
  id: string
  secret_text: string
  code_type: string
  attempts: string[] | null
  revealed_indices: number[] | null
  status: string
}): CodigoRoundView {
  return {
    id: row.id,
    secretText: row.secret_text,
    codeType: row.code_type as VanaCodigoEndlessCode,
    attempts: row.attempts ?? [],
    revealedIndices: row.revealed_indices ?? [],
    status: (row.status as EndlessRoundStatus) ?? 'playing',
  }
}

/** Segredos dos três modos de hoje, sem espaços (iguais para todo o clube). */
export function todayDailySecrets(now: Date = new Date()): string[] {
  return (VANA_CODIGO_DAILY_MODES as readonly VanaCodigoMode[]).map((m) => getDailySecret(m, now).replace(/ /g, ''))
}

/**
 * Definições, desbloqueio (os três modos de hoje jogados, ganhos ou perdidos),
 * ronda em curso, sequência e XP de hoje. Sem migração, o Infinito fica desligado.
 */
export async function getVanaCodigoEndlessState(
  supabase: SupabaseClient,
  userId: string,
): Promise<VanaCodigoEndlessState> {
  const [{ setting, missing: migrationMissing }, sessionsRes, roundRes] = await Promise.all([
    fetchEndlessSetting(supabase, 'vana-codigo'),
    // Mesma janela da página do VanaCódigo (dia de Lisboa).
    supabase
      .from('vana_codigo_sessions')
      .select('mode, is_finished')
      .eq('user_id', userId)
      .gte('updated_at', lisbonDayStart().toISOString()),
    createServiceClient()
      .from('vana_codigo_endless_rounds')
      .select(CODIGO_ROUND_COLUMNS)
      .eq('user_id', userId)
      .eq('status', 'playing')
      .maybeSingle(),
  ])

  const missingTables = migrationMissing || !!roundRes.error
  if (missingTables) setting.enabled = false

  const played = (sessionsRes.data ?? []).filter((s) => s.is_finished).map((s) => s.mode as string)
  const { unlocked, missing } = endlessUnlock(played, VANA_CODIGO_DAILY_MODES)

  const [stats, todayXp] = missingTables
    ? [EMPTY_ENDLESS_STATS, 0]
    : await Promise.all([fetchEndlessStats(userId, 'vana-codigo'), fetchEndlessTodayXp(userId, 'vana-codigo')])

  return {
    setting,
    unlocked,
    missing,
    dailySecrets: todayDailySecrets(),
    activeRound: roundRes.data ? toCodigoRoundView(roundRes.data) : null,
    stats,
    todayXp,
  }
}
