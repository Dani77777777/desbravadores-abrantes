'use server'

// Modo Infinito do VANTUR. Ao contrário do desafio diário, cada palpite passa
// pelo servidor: as rondas só se escrevem com o service role, por isso ninguém
// marca uma ronda como ganha à mão. O prémio (só XP, até ao máximo do dia) é
// award_endless_win, chamado com a sessão do próprio jogador.

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'
import { gameUnavailableError } from '@/utils/game-access'
import { normalizeText } from '@/utils/text-normalization'
import { WORD_LIST } from '@/utils/vantur-word-list'
import { applyVanturEndlessGuess, pickVanturEndlessWord } from '@/utils/endless'
import {
  fetchEndlessStats,
  getExtraValidWords,
  getVanturEndlessState,
  toRoundView,
  type EndlessRoundView,
  type EndlessStatsView,
} from '@/lib/vantur-server'

const ROUND_COLUMNS = 'id, secret_word, attempts, status'

/** Rondas acabadas guardadas (o mesmo prazo de cleanup_endless_rounds). */
const ENDLESS_ROUNDS_KEEP_MS = 2 * 24 * 3600_000

async function currentUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
}

/** Ronda em curso, ou uma nova. Só depois de jogar os três modos de hoje. */
export async function startVanturEndlessRound(): Promise<{ round?: EndlessRoundView; error?: string }> {
  const { supabase, user } = await currentUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }

  const unavailable = await gameUnavailableError('vantur')
  if (unavailable) return { error: unavailable }

  const state = await getVanturEndlessState(supabase, user.id)
  if (!state.setting.enabled) return { error: 'O modo Infinito está desligado de momento.' }
  if (!state.unlocked) return { error: 'Joga primeiro os três desafios de hoje (Solo, Mix e Plex).' }
  if (state.activeRound) return { round: state.activeRound }

  const service = createServiceClient()

  // Não repetir as palavras de hoje nem a da ronda anterior.
  const { data: last } = await service
    .from('vantur_endless_rounds')
    .select('secret_word')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const exclude = [...state.dailyWords, ...(last?.secret_word ? [last.secret_word] : [])]

  // Arrumação: as rondas acabadas há mais de 2 dias já não servem para nada (a
  // sequência está em endless_stats). O cron diário apanha quem deixou de jogar.
  const { error: cleanupError } = await service
    .from('vantur_endless_rounds')
    .delete()
    .eq('user_id', user.id)
    .neq('status', 'playing')
    .lt('created_at', new Date(Date.now() - ENDLESS_ROUNDS_KEEP_MS).toISOString())
  if (cleanupError) console.error('startVanturEndlessRound (limpeza):', cleanupError)

  const { data: biblical } = await supabase.rpc('get_random_vantur_words', { count: 10 })
  let word = pickVanturEndlessWord(((biblical ?? []) as { word: string }[]).map((w) => w.word), exclude)
  if (!word) {
    const { data: general } = await supabase.rpc('get_random_general_words', { count: 10 })
    word = pickVanturEndlessWord(((general ?? []) as { word_clean: string }[]).map((w) => w.word_clean), exclude)
  }
  if (!word) return { error: 'Não foi possível sortear uma palavra. Tenta outra vez.' }

  const { data, error } = await service
    .from('vantur_endless_rounds')
    .insert({ user_id: user.id, secret_word: word })
    .select(ROUND_COLUMNS)
    .single()

  if (error) {
    // Dois pedidos ao mesmo tempo: o índice só deixa uma ronda em curso.
    const { data: existing } = await service
      .from('vantur_endless_rounds')
      .select(ROUND_COLUMNS)
      .eq('user_id', user.id)
      .eq('status', 'playing')
      .maybeSingle()
    if (existing) return { round: toRoundView(existing) }
    console.error('startVanturEndlessRound:', error)
    return { error: 'Não foi possível começar a ronda. Tenta outra vez.' }
  }

  return { round: toRoundView(data) }
}

export interface EndlessGuessResult {
  round?: EndlessRoundView
  /** Só quando a ronda acabou. */
  stats?: EndlessStatsView
  /** Só nas rondas ganhas: XP desta vitória e XP de hoje. */
  reward?: { xp: number; todayXp: number; cap: number; capped: boolean }
  invalidWord?: boolean
  error?: string
}

/** Valida e grava um palpite. Se a ronda for ganha, paga o XP. */
export async function submitVanturEndlessGuess(roundId: string, guess: string): Promise<EndlessGuessResult> {
  const { supabase, user } = await currentUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }

  const service = createServiceClient()
  const { data: row } = await service
    .from('vantur_endless_rounds')
    .select(ROUND_COLUMNS)
    .eq('id', roundId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!row) return { error: 'Ronda não encontrada.' }
  if (row.status !== 'playing') return { round: toRoundView(row) }

  const clean = normalizeText(guess ?? '')
  if (!/^[a-z]{5}$/.test(clean)) return { invalidWord: true }

  const isSecret = clean === normalizeText(row.secret_word)
  let display = WORD_LIST[clean]
  if (display === undefined && !isSecret) display = (await getExtraValidWords())[clean]
  if (display === undefined && !isSecret) return { invalidWord: true }

  const next = applyVanturEndlessGuess(row.secret_word, row.attempts ?? [], display ?? clean)
  const { data: updated, error } = await service
    .from('vantur_endless_rounds')
    .update({
      attempts: next.attempts,
      status: next.status,
      finished_at: next.status === 'playing' ? null : new Date().toISOString(),
    })
    .eq('id', roundId)
    .eq('status', 'playing')
    .select(ROUND_COLUMNS)
    .maybeSingle()

  if (error || !updated) {
    if (error) console.error('submitVanturEndlessGuess:', error)
    return { error: 'Não foi possível guardar o palpite. Tenta outra vez.' }
  }

  const round = toRoundView(updated)
  if (round.status === 'playing') return { round }

  let reward: EndlessGuessResult['reward']
  if (round.status === 'won') {
    const { data, error: rpcError } = await supabase.rpc('award_endless_win', {
      p_game_id: 'vantur',
      p_round_id: round.id,
    })
    if (rpcError) console.error('award_endless_win:', rpcError)
    if (data?.ok) {
      reward = { xp: data.xp ?? 0, todayXp: data.today_xp ?? 0, cap: data.cap ?? 0, capped: !!data.capped }
    }
  }

  return { round, reward, stats: await fetchEndlessStats(user.id, 'vantur') }
}
