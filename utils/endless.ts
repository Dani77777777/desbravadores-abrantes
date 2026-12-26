// =============================================
// Modo Infinito dos jogos diários — regras puras
// =============================================
// Um modo novo, ao lado dos diários (que não mudam). Só abre depois de jogar os
// desafios do dia desse jogo ("Só para experts") e paga pouco: só XP, sem Gold,
// até um máximo por dia. As mesmas contas estão em award_endless_win
// (supabase-migration-modo-infinito.sql): manter iguais.

import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeText } from './text-normalization'

/** Jogos que podem ter modo Infinito (o CHECK de game_endless_settings). */
export const ENDLESS_GAME_IDS = ['vantur', 'vana-codigo', 'vana-trilha', 'vana-sentinela'] as const
export type EndlessGameId = (typeof ENDLESS_GAME_IDS)[number]

/** Jogos em que o modo Infinito já está feito (os outros vêm por fases). */
export const ENDLESS_READY_GAMES: readonly EndlessGameId[] = ['vantur', 'vana-codigo', 'vana-trilha']

export function isEndlessReady(gameId: string): gameId is EndlessGameId {
  return (ENDLESS_READY_GAMES as readonly string[]).includes(gameId)
}

/** NÃO MUDAR sem mudar o SQL: descrição no points_log de cada vitória, igual à de award_endless_win. */
export const ENDLESS_DESCRIPTIONS: Partial<Record<EndlessGameId, string>> = {
  vantur: 'Vantur (Infinito) - Vitória',
  'vana-codigo': 'VanaCódigo (Infinito) - Vitória',
  'vana-trilha': 'VanaTrilha (Infinito) - Vitória',
}

export interface EndlessSetting {
  game_id: string
  enabled: boolean
  xp_per_win: number
  daily_cap_xp: number
}

export const ENDLESS_DEFAULTS = { enabled: true, xp_per_win: 1, daily_cap_xp: 10 } as const
export const ENDLESS_LIMITS = { xp_per_win: { min: 0, max: 20 }, daily_cap_xp: { min: 0, max: 200 } } as const

export function defaultEndlessSetting(gameId: string): EndlessSetting {
  return { game_id: gameId, ...ENDLESS_DEFAULTS }
}

function intOr(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isInteger(n) ? n : fallback
}

/** Sem linha (ou sem tabela) conta como os valores por omissão. */
export function normalizeEndlessSetting(
  gameId: string,
  row: Partial<EndlessSetting> | null | undefined,
): EndlessSetting {
  if (!row) return defaultEndlessSetting(gameId)
  return {
    game_id: gameId,
    enabled: row.enabled !== false,
    xp_per_win: intOr(row.xp_per_win, ENDLESS_DEFAULTS.xp_per_win),
    daily_cap_xp: intOr(row.daily_cap_xp, ENDLESS_DEFAULTS.daily_cap_xp),
  }
}

export function buildEndlessSettingsMap(
  rows: Partial<EndlessSetting>[] | null | undefined,
): Record<string, EndlessSetting> {
  const map: Record<string, EndlessSetting> = {}
  for (const id of ENDLESS_READY_GAMES) map[id] = defaultEndlessSetting(id)
  for (const row of rows ?? []) {
    if (row.game_id && isEndlessReady(row.game_id)) map[row.game_id] = normalizeEndlessSetting(row.game_id, row)
  }
  return map
}

/** Definições de todos os jogos com Infinito. Sem tabela (migração por correr) = valores por omissão. */
export async function fetchEndlessSettings(supabase: SupabaseClient): Promise<Record<string, EndlessSetting>> {
  const { data } = await supabase.from('game_endless_settings').select('*')
  return buildEndlessSettingsMap(data as Partial<EndlessSetting>[] | null)
}

/** Valida o que vem do formulário da Gestão. */
export function validateEndlessInput(input: {
  enabled: boolean
  xp_per_win: number
  daily_cap_xp: number
}): { value?: Omit<EndlessSetting, 'game_id'>; error?: string } {
  const { xp_per_win: xp, daily_cap_xp: cap } = input
  if (!Number.isInteger(xp) || xp < ENDLESS_LIMITS.xp_per_win.min || xp > ENDLESS_LIMITS.xp_per_win.max) {
    return { error: `O XP por vitória tem de ser um número inteiro entre ${ENDLESS_LIMITS.xp_per_win.min} e ${ENDLESS_LIMITS.xp_per_win.max}.` }
  }
  if (!Number.isInteger(cap) || cap < ENDLESS_LIMITS.daily_cap_xp.min || cap > ENDLESS_LIMITS.daily_cap_xp.max) {
    return { error: `O máximo por dia tem de ser um número inteiro entre ${ENDLESS_LIMITS.daily_cap_xp.min} e ${ENDLESS_LIMITS.daily_cap_xp.max}.` }
  }
  return { value: { enabled: !!input.enabled, xp_per_win: xp, daily_cap_xp: cap } }
}

/** XP que a próxima vitória vale, dado o XP já ganho hoje no Infinito desse jogo. */
export function endlessXpForWin(todayXp: number, setting: EndlessSetting): number {
  if (!setting.enabled) return 0
  return Math.min(setting.xp_per_win, Math.max(setting.daily_cap_xp - todayXp, 0))
}

/** Texto curto do prémio, para cartões e para a Gestão. */
export function endlessRewardLabel(setting: EndlessSetting): string {
  if (setting.xp_per_win <= 0 || setting.daily_cap_xp <= 0) return 'Sem pontos, só pelo recorde'
  return `${setting.xp_per_win} XP por vitória · máx. ${setting.daily_cap_xp} XP por dia`
}

/**
 * O Infinito abre quando todos os desafios do dia desse jogo estão jogados
 * (ganhos ou perdidos). Devolve também os que faltam, para o cartão.
 */
export function endlessUnlock(
  playedToday: readonly string[],
  required: readonly string[],
): { unlocked: boolean; missing: string[] } {
  const played = new Set(playedToday)
  const missing = required.filter((m) => !played.has(m))
  return { unlocked: missing.length === 0, missing }
}

// ── VANTUR ──────────────────────────────────────────────────────

/** Os desafios do dia do VANTUR que abrem o Infinito. */
export const VANTUR_DAILY_MODES = ['solo', 'mix', 'plex'] as const
export const VANTUR_ENDLESS_MAX_ATTEMPTS = 6

export type EndlessRoundStatus = 'playing' | 'won' | 'lost'

/**
 * Escolhe a palavra da ronda entre as sorteadas: 5 letras (sem contar acentos),
 * sem repetir as palavras do dia da pessoa nem a da ronda anterior.
 */
export function pickVanturEndlessWord(
  candidates: readonly string[],
  exclude: readonly string[],
): string | null {
  const excluded = new Set(exclude.map((w) => normalizeText(w)))
  for (const word of candidates) {
    const clean = normalizeText(word ?? '')
    if (/^[a-z]{5}$/.test(clean) && !excluded.has(clean)) return word
  }
  return null
}

/** Aplica um palpite já validado. A ronda acaba ao acertar ou ao fim de 6 tentativas. */
export function applyVanturEndlessGuess(
  secretWord: string,
  attempts: readonly string[],
  guessDisplay: string,
): { attempts: string[]; status: EndlessRoundStatus } {
  const next = [...attempts, guessDisplay.toUpperCase()]
  if (normalizeText(guessDisplay) === normalizeText(secretWord)) return { attempts: next, status: 'won' }
  if (next.length >= VANTUR_ENDLESS_MAX_ATTEMPTS) return { attempts: next, status: 'lost' }
  return { attempts: next, status: 'playing' }
}

// ── VanaCódigo ──────────────────────────────────────────────────

/** Os desafios do dia do VanaCódigo que abrem o Infinito. */
export const VANA_CODIGO_DAILY_MODES = ['recruta', 'explorador', 'mestre'] as const
export const VANA_CODIGO_ENDLESS_MAX_ATTEMPTS = 5
export const VANA_CODIGO_CODES = ['morse', 'semaforo', 'cesar', 'numeros', 'atbash'] as const
export type VanaCodigoEndlessCode = (typeof VANA_CODIGO_CODES)[number]

/** Palavra em maiúsculas A–Z, sem acentos (o teclado do VanaCódigo não tem acentos). */
export function toCodigoSecret(word: string): string {
  return normalizeText(word ?? '').toUpperCase()
}

/**
 * Escolhe o segredo da ronda entre palavras bíblicas sorteadas: só letras A–Z
 * (depois de tirar os acentos), sem repetir os segredos de hoje nem o anterior.
 */
export function pickCodigoEndlessSecret(candidates: readonly string[], exclude: readonly string[]): string | null {
  const excluded = new Set(exclude.map(toCodigoSecret))
  for (const word of candidates) {
    const secret = toCodigoSecret(word)
    if (/^[A-Z]{4,12}$/.test(secret) && !excluded.has(secret)) return secret
  }
  return null
}

/** Código ao acaso, nunca o mesmo da ronda anterior. `rnd` ∈ [0, 1). */
export function pickCodigoEndlessCode(previous: string | null | undefined, rnd: number): VanaCodigoEndlessCode {
  const options = VANA_CODIGO_CODES.filter((c) => c !== previous)
  return options[Math.min(options.length - 1, Math.floor(rnd * options.length))]
}

/** Casas já certas em alguma tentativa anterior. */
export function codigoLockedIndices(secret: string, attempts: readonly string[]): Set<number> {
  const locked = new Set<number>()
  for (const attempt of attempts) {
    for (let i = 0; i < secret.length; i++) if (attempt[i] === secret[i]) locked.add(i)
  }
  return locked
}

/**
 * Aplica um palpite (já em maiúsculas, com as casas certas e as pistas preenchidas).
 * Como no desafio diário: acertar ganha; cada falha que não acabe a ronda revela uma
 * letra por resolver (nunca a última); à 5.ª falha perde.
 */
export function applyCodigoEndlessGuess(
  secret: string,
  attempts: readonly string[],
  revealed: readonly number[],
  guess: string,
  rnd: number,
): { attempts: string[]; revealed: number[]; status: EndlessRoundStatus } {
  const nextAttempts = [...attempts, guess]
  if (guess === secret) return { attempts: nextAttempts, revealed: [...revealed], status: 'won' }
  if (nextAttempts.length >= VANA_CODIGO_ENDLESS_MAX_ATTEMPTS) {
    return { attempts: nextAttempts, revealed: [...revealed], status: 'lost' }
  }

  const locked = codigoLockedIndices(secret, nextAttempts)
  const revealedSet = new Set(revealed)
  const candidates: number[] = []
  for (let i = 0; i < secret.length; i++) if (!locked.has(i) && !revealedSet.has(i)) candidates.push(i)

  const nextRevealed = [...revealed]
  if (candidates.length > 1) nextRevealed.push(candidates[Math.min(candidates.length - 1, Math.floor(rnd * candidates.length))])
  return { attempts: nextAttempts, revealed: nextRevealed, status: 'playing' }
}

/**
 * Junta o que o jogador escreveu às casas que já estão certas ou reveladas, como o
 * cliente faz. Devolve null se o palpite não tiver o tamanho certo ou não for A–Z.
 */
export function normalizeCodigoGuess(secret: string, guess: string): string | null {
  const clean = (guess ?? '').toUpperCase()
  if (clean.length !== secret.length || !/^[A-Z]+$/.test(clean)) return null
  return clean
}

// ── VanaTrilha ──────────────────────────────────────────────────
// Cada ronda é UMA pergunta de uma estação que não seja a do dia; a sequência
// conta respostas certas seguidas.

/** Quantas perguntas recentes não se repetem, quando o banco ainda chega. */
export const TRILHA_ENDLESS_SOFT_RECENT = 20

/** Permutação aleatória de 0..size-1 (Fisher–Yates). `rnd` devolve [0, 1). */
export function randomPermutation(size: number, rnd: () => number): number[] {
  const perm = Array.from({ length: size }, (_, i) => i)
  for (let i = size - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rnd() * (i + 1)))
    ;[perm[i], perm[j]] = [perm[j], perm[i]]
  }
  return perm
}

/**
 * Pergunta da próxima ronda: nunca da estação do dia (para não estragar o desafio
 * diário) e, se possível, nenhuma das já feitas recentemente (`recentIds`, da mais
 * recente para a mais antiga). Se o banco acabar, deixa repetir as mais antigas.
 */
export function pickTrilhaEndlessQuestion(
  pool: readonly { id: string; station: number }[],
  todayStation: number,
  recentIds: readonly string[],
  rnd: number,
): string | null {
  const eligible = pool.filter((q) => q.station !== todayStation)
  const pick = (list: readonly { id: string }[]) =>
    list.length ? list[Math.min(list.length - 1, Math.floor(rnd * list.length))].id : null

  const allRecent = new Set(recentIds)
  const fresh = eligible.filter((q) => !allRecent.has(q.id))
  if (fresh.length) return pick(fresh)

  const softRecent = new Set(recentIds.slice(0, TRILHA_ENDLESS_SOFT_RECENT))
  const older = eligible.filter((q) => !softRecent.has(q.id))
  if (older.length) return pick(older)

  return pick(eligible)
}

/** Resposta na ordem mostrada → certa ou errada, e onde estava a certa (na ordem mostrada). */
export function evaluateTrilhaEndlessAnswer(
  optionOrder: readonly number[],
  correctIndex: number,
  chosenDisplayIndex: number,
): { correct: boolean; correctDisplayIndex: number } {
  return {
    correct: optionOrder[chosenDisplayIndex] === correctIndex,
    correctDisplayIndex: optionOrder.indexOf(correctIndex),
  }
}
