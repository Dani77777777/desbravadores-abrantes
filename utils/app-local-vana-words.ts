// App Vana Local: recalcular no servidor um jogo de VanaWords jogado sem internet.
// Regras puras, sem I/O. O site não confia no resultado que a app diz: volta a jogar o
// jogo turno a turno e palavra a palavra (as mesmas regras do submitHint, confirmWord e
// passTurn do jogo ao vivo), confirma que chega ao mesmo fim, e só então calcula os
// prémios (vanaWordsAwards, o mesmo cálculo do botão "Atribuir XP e Gold").

import { lisbonShortDate, type Member } from '@/utils/app-local-vana-quest'
import { vanaWordsAwards } from '@/utils/vana-words-awards'
import type { AwardRow } from '@/utils/vana-quest-awards'
import type { TeamId, WordTeam } from '@/types/vana-words'

/** Lote enviado pela app (`buildResultBatch` do módulo vana-words da app). */
export interface VanaWordsBatch {
  local_session_id: string
  game_id: string
  played_at: string
  content_ids: string[]
  participants: {
    local_id: string
    user_id: string | null
    guest_name: string | null
    rewards_recipient_id: string | null
    rewards_skipped: boolean
  }[]
  actions: [{
    session: {
      winner_team: string | null
      win_reason: string | null
      is_test_session: boolean
      started_at: string | null
      ended_at: string | null
    }
    players: { id: string; user_id: string | null; team: string | null; is_arauto: boolean; is_bot: boolean }[]
    words: { word: string; team: string; grid_pos: number }[]
    /** `revealed` = posições na grelha (grid_pos), pela ordem em que o anfitrião as confirmou. */
    turns: { turn_order: number; team: string; hint_word: string | null; hint_number: number | null; end_reason: string | null; revealed: number[] }[]
  }]
}

export type TurnEndReason = 'pass' | 'neutral' | 'opponent' | 'black' | 'limit'

export interface RecomputedWordsBatch {
  session: {
    winner_team: TeamId
    win_reason: 'all_found' | 'black_hit'
    current_team: TeamId
    current_phase: 'guessing'
    current_hint: string
    current_hint_number: number
    guesses_remaining: number
    board_version: number
    started_at: string
    ended_at: string
  }
  players: { id: string; user_id: string; display_name: string; team: TeamId; is_arauto: boolean; joined_at: string }[]
  words: { word: string; team: WordTeam; grid_pos: number; is_revealed: boolean; revealed_at: string | null }[]
  turns: {
    turn_order: number
    team: TeamId
    hint_word: string
    hint_number: number
    words_revealed: { word: string; team: WordTeam }[]
    end_reason: TurnEndReason | null
    created_at: string
  }[]
  points: AwardRow[]
}

export type RecomputeWordsResult = { ok: true; data: RecomputedWordsBatch } | { ok: false; reason: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FUTURE_MARGIN_MS = 24 * 60 * 60 * 1000
/** A grelha do generateWordGrid: 5 de cada equipa, 1 preta e 14 neutras. */
const GRID: Record<WordTeam, number> = { a: 5, b: 5, black: 1, neutral: 14 }
const validDate = (s: unknown): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s))
const other = (t: TeamId): TeamId => (t === 'a' ? 'b' : 'a')
/** Como o submitHint do site: sem acentos, minúsculas. */
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/**
 * Valida o lote e volta a jogar o jogo. `members` = membros válidos do clube (as regras do pacote), por id.
 */
export function recomputeVanaWordsBatch(batch: VanaWordsBatch, members: Map<string, Member>, nowMs: number): RecomputeWordsResult {
  const fail = (reason: string): RecomputeWordsResult => ({ ok: false, reason })
  if (!batch || batch.game_id !== 'vana-words') return fail('Jogo desconhecido.')
  if (!UUID.test(batch.local_session_id ?? '')) return fail('Identificador do jogo inválido.')
  const played = Date.parse(batch.played_at)
  if (!Number.isFinite(played) || played > nowMs + FUTURE_MARGIN_MS) return fail('Data do jogo inválida.')
  const g = Array.isArray(batch.actions) ? batch.actions[0] : null
  if (!g || !g.session || !Array.isArray(g.players) || !Array.isArray(g.words) || !Array.isArray(g.turns) || !Array.isArray(batch.participants)) {
    return fail('Lote incompleto.')
  }
  const s = g.session
  if (s.is_test_session) return fail('Sessão de teste: não dá XP nem Gold.')
  if (!validDate(s.started_at) || !validDate(s.ended_at)) return fail('O jogo não chegou ao fim.')
  const started = Date.parse(s.started_at)
  const ended = Date.parse(s.ended_at)
  if (started < played || ended < started || ended > nowMs + FUTURE_MARGIN_MS) return fail('Datas do jogo inválidas.')
  if (g.players.length < 4 || g.players.length > 60) return fail('Número de jogadores inválido.')
  if (g.turns.length < 1 || g.turns.length > 100) return fail('Número de turnos inválido.')

  // ── Jogadores: só membros (como no site, onde é preciso login) ──
  const seenId = new Set<string>()
  const seenUser = new Set<string>()
  for (const p of g.players) {
    if (!UUID.test(p.id ?? '') || seenId.has(p.id)) return fail('Jogadores repetidos ou inválidos.')
    if (p.is_bot) return fail('Há bots no jogo (só em sessões de teste).')
    if (!p.user_id || !members.has(p.user_id)) return fail('Há um jogador que não é membro do clube.')
    if (seenUser.has(p.user_id)) return fail('O mesmo membro aparece duas vezes.')
    if (p.team !== 'a' && p.team !== 'b') return fail('Há um jogador sem equipa.')
    seenId.add(p.id)
    seenUser.add(p.user_id)
  }
  for (const t of ['a', 'b'] as const) {
    const team = g.players.filter((p) => p.team === t)
    if (team.length < 2) return fail('Cada equipa precisa de pelo menos 2 jogadores.')
    if (team.filter((p) => p.is_arauto).length !== 1) return fail('Cada equipa tem de ter um Arauto.')
  }
  // Os participantes (quem conta para o lote) são os mesmos jogadores.
  if (batch.participants.length !== g.players.length) return fail('Os participantes não batem certo com os jogadores.')
  for (const pt of batch.participants) {
    const p = g.players.find((x) => x.id === pt.local_id)
    if (!p || p.user_id !== pt.user_id || pt.guest_name) return fail('Os participantes não batem certo com os jogadores.')
  }

  // ── Grelha ──
  if (g.words.length !== 25) return fail('A grelha tem de ter 25 palavras.')
  const byPos = new Map<number, { word: string; team: WordTeam }>()
  const seenWord = new Set<string>()
  const count: Record<string, number> = {}
  for (const w of g.words) {
    if (!Number.isInteger(w.grid_pos) || w.grid_pos < 0 || w.grid_pos > 24 || byPos.has(w.grid_pos)) return fail('Grelha inválida.')
    if (!(w.team in GRID)) return fail('Grelha inválida.')
    const word = typeof w.word === 'string' ? w.word.trim() : ''
    if (!word || word.length > 40 || seenWord.has(normalize(word))) return fail('Grelha inválida.')
    seenWord.add(normalize(word))
    count[w.team] = (count[w.team] ?? 0) + 1
    byPos.set(w.grid_pos, { word, team: w.team as WordTeam })
  }
  if (Object.entries(GRID).some(([t, n]) => count[t] !== n)) return fail('A grelha não tem 5 palavras de cada equipa, 1 preta e 14 neutras.')

  // ── Voltar a jogar, turno a turno e palavra a palavra ──
  const revealed = new Set<number>()
  const order: number[] = []
  const turns: RecomputedWordsBatch['turns'] = []
  let team: TeamId = 'a'
  let winner: TeamId | null = null
  let winReason: 'all_found' | 'black_hit' | null = null
  let guessesLeft = 0
  const allFound = (t: TeamId) => [...byPos.entries()].every(([pos, w]) => w.team !== t || revealed.has(pos))

  const sorted = [...g.turns].sort((x, y) => x.turn_order - y.turn_order)
  for (const [i, t] of sorted.entries()) {
    if (t.turn_order !== i + 1) return fail('Turnos inválidos.')
    if (winner) return fail('Há turnos depois do fim do jogo.')
    if (t.team !== team) return fail('A ordem das equipas não bate certo.')
    // A dica, com as regras do submitHint
    const hint = typeof t.hint_word === 'string' ? t.hint_word.trim() : ''
    if (!hint || hint.length > 40 || /[\s-]/.test(hint)) return fail(`Turno ${t.turn_order}: dica inválida.`)
    if ([...byPos.values()].some((w) => normalize(w.word) === normalize(hint))) return fail(`Turno ${t.turn_order}: a dica é uma palavra do quadro.`)
    if (!Number.isInteger(t.hint_number) || (t.hint_number as number) < 1 || (t.hint_number as number) > 5) return fail(`Turno ${t.turn_order}: número da dica inválido.`)
    if (!Array.isArray(t.revealed) || t.revealed.length > 6) return fail(`Turno ${t.turn_order}: palavras reveladas inválidas.`)

    // As palavras confirmadas, com as regras do confirmWord
    let guesses = (t.hint_number as number) + 1
    let end: TurnEndReason | null = null
    const wordsRevealed: { word: string; team: WordTeam }[] = []
    for (const pos of t.revealed) {
      if (end || winner) return fail(`Turno ${t.turn_order}: palavras reveladas depois do fim do turno.`)
      const w = byPos.get(pos)
      if (!w) return fail(`Turno ${t.turn_order}: palavra inválida.`)
      if (revealed.has(pos)) return fail(`Turno ${t.turn_order}: a mesma palavra revelada duas vezes.`)
      revealed.add(pos)
      order.push(pos)
      wordsRevealed.push({ word: w.word, team: w.team })
      guesses -= 1
      if (w.team === 'black') {
        end = 'black'
        winner = other(team)
        winReason = 'black_hit'
      } else if (w.team === other(team)) {
        end = 'opponent'
        guesses = 0
      } else if (w.team === 'neutral') {
        end = 'neutral'
        guesses = 0
      } else if (guesses <= 0) {
        end = 'limit'
        guesses = 0
      }
      if (!winner) {
        if (allFound('a')) { winner = 'a'; winReason = 'all_found' }
        else if (allFound('b')) { winner = 'b'; winReason = 'all_found' }
      }
    }
    // Sem fim pelas palavras, o turno só acaba quando o anfitrião passa a vez (passTurn).
    const expected = winner ? end : end ?? 'pass'
    if ((t.end_reason ?? null) !== expected) return fail(`Turno ${t.turn_order}: o fim do turno não bate certo com as palavras reveladas.`)
    guessesLeft = guesses
    turns.push({ turn_order: t.turn_order, team, hint_word: hint.toUpperCase(), hint_number: t.hint_number as number, words_revealed: wordsRevealed, end_reason: expected, created_at: '' })
    if (!winner) team = other(team)
  }

  if (!winner || !winReason) return fail('O jogo não chegou ao fim com estes turnos.')
  if (winner !== s.winner_team || winReason !== s.win_reason) return fail('O vencedor não bate certo com os turnos.')

  // ── Horas: a app não manda a hora de cada palavra; repartem-se entre o início e o fim ──
  const timeAt = (k: number) => new Date(started + Math.round(((ended - started) * k) / Math.max(1, order.length))).toISOString()
  const revealedAt = new Map(order.map((pos, k) => [pos, timeAt(k + 1)]))
  let k = 0
  for (const t of turns) {
    t.created_at = timeAt(k)
    k += t.words_revealed.length
  }

  const last = turns[turns.length - 1]
  const startedIso = new Date(started).toISOString()
  const players: RecomputedWordsBatch['players'] = g.players.map((p) => ({
    id: p.id,
    user_id: p.user_id as string,
    // Como quando se entra no site: o nome completo do perfil (não o que a app diz).
    display_name: members.get(p.user_id as string)!.full_name || 'Jogador',
    team: p.team as TeamId,
    is_arauto: !!p.is_arauto,
    joined_at: new Date(played).toISOString(),
  }))

  return {
    ok: true,
    data: {
      session: {
        winner_team: winner,
        win_reason: winReason,
        current_team: last.team,
        current_phase: 'guessing',
        current_hint: last.hint_word,
        current_hint_number: last.hint_number,
        guesses_remaining: guessesLeft,
        board_version: 1 + order.length,
        started_at: startedIso,
        ended_at: new Date(ended).toISOString(),
      },
      players,
      words: [...byPos.entries()].sort(([x], [y]) => x - y).map(([pos, w]) => ({
        word: w.word, team: w.team, grid_pos: pos, is_revealed: revealed.has(pos), revealed_at: revealedAt.get(pos) ?? null,
      })),
      turns,
      points: vanaWordsAwards(players, winner, ` (offline, ${lisbonShortDate(batch.played_at)})`),
    },
  }
}
