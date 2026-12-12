'use server'

// Modo Infinito do VanaCódigo. Como no VANTUR Infinito, cada palpite passa pelo
// servidor (as rondas só se escrevem com o service role) e o prémio é
// award_endless_win, chamado com a sessão do próprio jogador.

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'
import { gameUnavailableError } from '@/utils/game-access'
import {
  applyCodigoEndlessGuess,
  codigoLockedIndices,
  normalizeCodigoGuess,
  pickCodigoEndlessCode,
  pickCodigoEndlessSecret,
} from '@/utils/endless'
import { cleanupOwnEndlessRounds, fetchEndlessStats, type EndlessStatsView } from '@/lib/endless-server'
import {
  CODIGO_ROUND_COLUMNS,
  getVanaCodigoEndlessState,
  toCodigoRoundView,
  type CodigoRoundView,
} from '@/lib/vana-codigo-server'

const TABLE = 'vana_codigo_endless_rounds'

async function currentUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
}

/** Ronda em curso, ou uma nova. Só depois de jogar os três modos de hoje. */
export async function startVanaCodigoEndlessRound(): Promise<{ round?: CodigoRoundView; error?: string }> {
  const { supabase, user } = await currentUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }

  const unavailable = await gameUnavailableError('vana-codigo')
  if (unavailable) return { error: unavailable }

  const state = await getVanaCodigoEndlessState(supabase, user.id)
  if (!state.setting.enabled) return { error: 'O modo Infinito está desligado de momento.' }
  if (!state.unlocked) return { error: 'Joga primeiro os três desafios de hoje (Recruta, Explorador e Mestre).' }
  if (state.activeRound) return { round: state.activeRound }

  const service = createServiceClient()

  // Não repetir os segredos de hoje nem o da ronda anterior; o código também muda.
  const { data: last } = await service
    .from(TABLE)
    .select('secret_text, code_type')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const exclude = [...state.dailySecrets, ...(last?.secret_text ? [last.secret_text] : [])]

  await cleanupOwnEndlessRounds(TABLE, user.id)

  const { data: biblical } = await supabase.rpc('get_random_vantur_words', { count: 10 })
  let secret = pickCodigoEndlessSecret(((biblical ?? []) as { word: string }[]).map((w) => w.word), exclude)
  if (!secret) {
    const { data: general } = await supabase.rpc('get_random_general_words', { count: 10 })
    secret = pickCodigoEndlessSecret(((general ?? []) as { word_clean: string }[]).map((w) => w.word_clean), exclude)
  }
  if (!secret) return { error: 'Não foi possível sortear uma mensagem. Tenta outra vez.' }

  const { data, error } = await service
    .from(TABLE)
    .insert({ user_id: user.id, secret_text: secret, code_type: pickCodigoEndlessCode(last?.code_type, Math.random()) })
    .select(CODIGO_ROUND_COLUMNS)
    .single()

  if (error) {
    // Dois pedidos ao mesmo tempo: o índice só deixa uma ronda em curso.
    const { data: existing } = await service
      .from(TABLE)
      .select(CODIGO_ROUND_COLUMNS)
      .eq('user_id', user.id)
      .eq('status', 'playing')
      .maybeSingle()
    if (existing) return { round: toCodigoRoundView(existing) }
    console.error('startVanaCodigoEndlessRound:', error)
    return { error: 'Não foi possível começar a ronda. Tenta outra vez.' }
  }

  return { round: toCodigoRoundView(data) }
}

export interface CodigoGuessResult {
  round?: CodigoRoundView
  stats?: EndlessStatsView
  reward?: { xp: number; todayXp: number; cap: number; capped: boolean }
  error?: string
}

/** Valida e grava um palpite. Se a ronda for ganha, paga o XP. */
export async function submitVanaCodigoEndlessGuess(roundId: string, guess: string): Promise<CodigoGuessResult> {
  const { supabase, user } = await currentUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }

  const service = createServiceClient()
  const { data: row } = await service
    .from(TABLE)
    .select(CODIGO_ROUND_COLUMNS)
    .eq('id', roundId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!row) return { error: 'Ronda não encontrada.' }
  const round = toCodigoRoundView(row)
  if (round.status !== 'playing') return { round }

  const clean = normalizeCodigoGuess(round.secretText, guess)
  if (!clean) return { error: 'Mensagem incompleta.' }

  // As casas já certas e as pistas são sempre as do segredo, como no cliente.
  const fixed = codigoLockedIndices(round.secretText, round.attempts)
  for (const i of round.revealedIndices) fixed.add(i)
  const fullGuess = clean
    .split('')
    .map((c, i) => (fixed.has(i) ? round.secretText[i] : c))
    .join('')

  const next = applyCodigoEndlessGuess(round.secretText, round.attempts, round.revealedIndices, fullGuess, Math.random())
  const { data: updated, error } = await service
    .from(TABLE)
    .update({
      attempts: next.attempts,
      revealed_indices: next.revealed,
      status: next.status,
      finished_at: next.status === 'playing' ? null : new Date().toISOString(),
    })
    .eq('id', roundId)
    .eq('status', 'playing')
    .select(CODIGO_ROUND_COLUMNS)
    .maybeSingle()

  if (error || !updated) {
    if (error) console.error('submitVanaCodigoEndlessGuess:', error)
    return { error: 'Não foi possível guardar o palpite. Tenta outra vez.' }
  }

  const result = toCodigoRoundView(updated)
  if (result.status === 'playing') return { round: result }

  let reward: CodigoGuessResult['reward']
  if (result.status === 'won') {
    const { data, error: rpcError } = await supabase.rpc('award_endless_win', {
      p_game_id: 'vana-codigo',
      p_round_id: result.id,
    })
    if (rpcError) console.error('award_endless_win:', rpcError)
    if (data?.ok) {
      reward = { xp: data.xp ?? 0, todayXp: data.today_xp ?? 0, cap: data.cap ?? 0, capped: !!data.capped }
    }
  }

  return { round: result, reward, stats: await fetchEndlessStats(user.id, 'vana-codigo') }
}
