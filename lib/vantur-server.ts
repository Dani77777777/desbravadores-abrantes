// Ajudas do VANTUR só para o servidor (páginas e server actions).

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/utils/supabase/service'
import { normalizeText } from '@/utils/text-normalization'
import { WORD_LIST } from '@/utils/vantur-word-list'
import { lisbonDayStart } from '@/utils/vana-codigo/day'
import {
  VANTUR_DAILY_MODES,
  endlessUnlock,
  normalizeEndlessSetting,
  type EndlessRoundStatus,
  type EndlessSetting,
} from '@/utils/endless'

/**
 * Início do "hoje" do desafio diário do VANTUR. É a regra que a página sempre
 * usou (meia-noite na hora do servidor); o Infinito usa a mesma para saber se os
 * três modos de hoje já estão jogados, e assim bate com os cartões "Concluído hoje".
 */
export function vanturDailyStart(): Date {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  return start
}

// Palavras bíblicas que não estão na lista fixa de palpites (sobretudo nomes
// próprios). Sem isto só eram aceites no dia em que eram a palavra secreta.
// Os jogadores não leem vantur_dictionary (RLS), por isso vai pelo service role;
// só seguem para o cliente as que faltam na lista — não o dicionário inteiro.
export async function getExtraValidWords(): Promise<Record<string, string>> {
  const { data } = await createServiceClient().from('vantur_dictionary').select('word')
  const extra: Record<string, string> = {}
  for (const { word } of data ?? []) {
    const clean = normalizeText(word)
    if (/^[a-z]{5}$/.test(clean) && WORD_LIST[clean] === undefined) extra[clean] = word.toLowerCase()
  }
  return extra
}

// ── Modo Infinito ───────────────────────────────────────────────

/** Descrição no points_log (igual à de award_endless_win). */
export const VANTUR_ENDLESS_DESCRIPTION = 'Vantur (Infinito) - Vitória'

export interface EndlessRoundView {
  id: string
  secretWord: string
  attempts: string[]
  status: EndlessRoundStatus
}

export interface EndlessStatsView {
  currentStreak: number
  bestStreak: number
  rounds: number
  wins: number
}

export interface VanturEndlessState {
  setting: EndlessSetting
  unlocked: boolean
  /** Modos de hoje que ainda faltam jogar. */
  missing: string[]
  /** Palavras do desafio de hoje (para não saírem no Infinito). */
  dailyWords: string[]
  activeRound: EndlessRoundView | null
  stats: EndlessStatsView
  todayXp: number
}

export const EMPTY_ENDLESS_STATS: EndlessStatsView = { currentStreak: 0, bestStreak: 0, rounds: 0, wins: 0 }

export function toRoundView(row: {
  id: string
  secret_word: string
  attempts: string[] | null
  status: string
}): EndlessRoundView {
  return {
    id: row.id,
    secretWord: row.secret_word,
    attempts: row.attempts ?? [],
    status: (row.status as EndlessRoundStatus) ?? 'playing',
  }
}

export async function fetchEndlessStats(userId: string, gameId: string): Promise<EndlessStatsView> {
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

/** XP já ganho hoje (dia de Lisboa, como na BD) no Infinito do VANTUR. */
export async function fetchEndlessTodayXp(userId: string): Promise<number> {
  const { data } = await createServiceClient()
    .from('points_log')
    .select('amount_xp')
    .eq('target_user_id', userId)
    .eq('description', VANTUR_ENDLESS_DESCRIPTION)
    .gte('created_at', lisbonDayStart().toISOString())
  return (data ?? []).reduce((sum, r) => sum + (r.amount_xp ?? 0), 0)
}

/**
 * Tudo o que a página e as ações precisam: definições, desbloqueio (os três modos
 * de hoje jogados, ganhos ou perdidos), ronda em curso, sequência e XP de hoje.
 * Se faltar a migração, o Infinito fica desligado em vez de rebentar.
 */
export async function getVanturEndlessState(
  supabase: SupabaseClient,
  userId: string,
): Promise<VanturEndlessState> {
  const service = createServiceClient()

  const [settingRes, sessionsRes, roundRes] = await Promise.all([
    supabase.from('game_endless_settings').select('*').eq('game_id', 'vantur').maybeSingle(),
    supabase
      .from('vantur_sessions')
      .select('mode, secret_words, is_finished')
      .eq('user_id', userId)
      .gte('updated_at', vanturDailyStart().toISOString()),
    service
      .from('vantur_endless_rounds')
      .select('id, secret_word, attempts, status')
      .eq('user_id', userId)
      .eq('status', 'playing')
      .maybeSingle(),
  ])

  const migrationMissing = !!settingRes.error || !!roundRes.error
  const setting = normalizeEndlessSetting('vantur', settingRes.data)
  if (migrationMissing) setting.enabled = false

  const sessions = sessionsRes.data ?? []
  const played = sessions.filter((s) => s.is_finished).map((s) => s.mode as string)
  const { unlocked, missing } = endlessUnlock(played, VANTUR_DAILY_MODES)
  const dailyWords = sessions.flatMap((s) => (s.secret_words as string[] | null) ?? [])

  const [stats, todayXp] = migrationMissing
    ? [EMPTY_ENDLESS_STATS, 0]
    : await Promise.all([fetchEndlessStats(userId, 'vantur'), fetchEndlessTodayXp(userId)])

  return {
    setting,
    unlocked,
    missing,
    dailyWords,
    activeRound: roundRes.data ? toRoundView(roundRes.data) : null,
    stats,
    todayXp,
  }
}
