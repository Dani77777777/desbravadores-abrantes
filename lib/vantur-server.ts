// Ajudas do VANTUR só para o servidor (páginas e server actions).

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/utils/supabase/service'
import { normalizeText } from '@/utils/text-normalization'
import { lisbonDayStart } from '@/utils/vana-codigo/day'
import { WORD_LIST } from '@/utils/vantur-word-list'
import { VANTUR_DAILY_MODES, endlessUnlock, type EndlessRoundStatus, type EndlessSetting } from '@/utils/endless'
import {
  EMPTY_ENDLESS_STATS,
  fetchEndlessSetting,
  fetchEndlessStats,
  fetchEndlessTodayXp,
  type EndlessStatsView,
} from '@/lib/endless-server'

/**
 * Início do "hoje" do desafio diário do VANTUR: a meia-noite no fuso do clube, como
 * na página e no prémio (award_vantur_rewards). O Infinito usa-o para saber se os três
 * modos de hoje já estão jogados, e assim bate com os cartões "Concluído hoje".
 */
export function vanturDailyStart(): Date {
  return lisbonDayStart()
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

// Dicionário geral (portuguese_words): plurais e verbos conjugados que a lista
// fixa não tem. São milhares, por isso não vão para o cliente: consulta-se uma
// palavra de cada vez, só quando não está nem na lista fixa nem nas bíblicas.
// O admin guarda word_clean em maiúsculas; aceita-se também minúsculas.
export async function lookupGeneralWord(clean: string): Promise<string | undefined> {
  if (!/^[a-z]{5}$/.test(clean)) return undefined
  const { data } = await createServiceClient()
    .from('portuguese_words')
    .select('word_display')
    .in('word_clean', [clean.toUpperCase(), clean])
    .limit(1)
    .maybeSingle()
  return data?.word_display ? data.word_display.toLowerCase() : undefined
}

// ── Modo Infinito ───────────────────────────────────────────────

export interface EndlessRoundView {
  id: string
  secretWord: string
  attempts: string[]
  status: EndlessRoundStatus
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

/**
 * Tudo o que a página e as ações precisam: definições, desbloqueio (os três modos
 * de hoje jogados, ganhos ou perdidos), ronda em curso, sequência e XP de hoje.
 * Se faltar a migração, o Infinito fica desligado em vez de rebentar.
 */
export async function getVanturEndlessState(
  supabase: SupabaseClient,
  userId: string,
): Promise<VanturEndlessState> {
  const [{ setting, missing: migrationMissing }, sessionsRes, roundRes] = await Promise.all([
    fetchEndlessSetting(supabase, 'vantur'),
    supabase
      .from('vantur_sessions')
      .select('mode, secret_words, is_finished')
      .eq('user_id', userId)
      .gte('updated_at', vanturDailyStart().toISOString()),
    createServiceClient()
      .from('vantur_endless_rounds')
      .select('id, secret_word, attempts, status')
      .eq('user_id', userId)
      .eq('status', 'playing')
      .maybeSingle(),
  ])

  const missingTables = migrationMissing || !!roundRes.error
  if (missingTables) setting.enabled = false

  const sessions = sessionsRes.data ?? []
  const played = sessions.filter((s) => s.is_finished).map((s) => s.mode as string)
  const { unlocked, missing } = endlessUnlock(played, VANTUR_DAILY_MODES)
  const dailyWords = sessions.flatMap((s) => (s.secret_words as string[] | null) ?? [])

  const [stats, todayXp] = missingTables
    ? [EMPTY_ENDLESS_STATS, 0]
    : await Promise.all([fetchEndlessStats(userId, 'vantur'), fetchEndlessTodayXp(userId, 'vantur')])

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
