// App Vana Local: recalcular no servidor um jogo de VanaEspada ("Onde Está?") jogado sem
// internet. Regras puras, sem I/O. A app só manda as rondas (versículo + tempo) e cada
// palpite com o tempo; os pontos saem daqui, com o scoreLocate do jogo ao vivo e os
// versículos da BD (as referências certas nunca vêm da app).

import { randomUUID } from 'node:crypto'
import { getBook, isValidChapter } from '@/utils/bible-books'
import { isValidVerse, scoreLocate } from '@/utils/vana-espada'
import { shortDisplayName } from '@/utils/display-name'
import { vanaEspadaAwards } from '@/utils/vana-espada-awards'
import { lisbonShortDate, suggestMember, type Member } from '@/utils/app-local-vana-quest'
import type { AwardRow, UnassignedGuest } from '@/utils/vana-quest-awards'
import type { EspadaGuess, LocateBreakdown } from '@/types/vana-espada'

/** Lote enviado pela app (`buildResultBatch` do módulo vana-espada da app). */
export interface VanaEspadaBatch {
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
    rounds: { round_index: number; verse_id: string; time_seconds: number }[]
    answers: {
      participant_id: string
      round_index: number
      guess_book: number | null
      guess_chapter: number | null
      guess_verse: number | null
      elapsed_ms: number
      created_at: string
    }[]
  }]
}

/** Um versículo da BD (vanaespada_verses). */
export interface DbVerse {
  id: string
  book_id: number
  chapter: number
  verse_start: number
  verse_end: number
  excerpt: string | null
  translation: string | null
}

export interface RecomputedEspadaBatch {
  session: { total_rounds: number; current_round: number }
  rounds: {
    id: string
    round_index: number
    verse_id: string
    book_id: number
    chapter: number
    verse_start: number
    verse_end: number
    excerpt: string | null
    translation: string | null
    time_seconds: number
  }[]
  players: {
    id: string
    user_id: string | null
    is_guest: boolean
    display_name: string
    total_points: number
    last_round_points: number | null
    rewards_recipient_id: string | null
    rewards_skipped: boolean
  }[]
  answers: {
    round_id: string
    player_id: string
    guess_book: number
    guess_chapter: number | null
    guess_verse: number | null
    elapsed_ms: number
    is_correct: boolean
    points: number
    breakdown: LocateBreakdown
    answered_at: string
  }[]
  points: AwardRow[]
  unassigned: (UnassignedGuest & { suggested_user_id: string | null })[]
}

export type RecomputeEspadaResult = { ok: true; data: RecomputedEspadaBatch } | { ok: false; reason: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FUTURE_MARGIN_MS = 24 * 60 * 60 * 1000

/** O palpite tal como o sanitizeGuess do site (lib/actions/vana-espada.ts): estrutura real da Bíblia. */
function cleanGuess(book: unknown, chapter: unknown, verse: unknown): EspadaGuess | null {
  const b = getBook(Number(book))
  if (!b) return null
  if (chapter == null) return verse == null ? { bookId: b.id, chapter: null, verse: null } : null
  if (!isValidChapter(b.id, Number(chapter))) return null
  if (verse == null) return { bookId: b.id, chapter: Number(chapter), verse: null }
  if (!isValidVerse(Number(verse))) return null
  return { bookId: b.id, chapter: Number(chapter), verse: Number(verse) }
}

/**
 * Valida o lote e recalcula pontos e prémios.
 * `verses` = versículos da BD, por id; `members` = membros válidos do clube (as regras do pacote), por id.
 */
export function recomputeVanaEspadaBatch(batch: VanaEspadaBatch, verses: Map<string, DbVerse>, members: Map<string, Member>, nowMs: number): RecomputeEspadaResult {
  const fail = (reason: string): RecomputeEspadaResult => ({ ok: false, reason })
  if (!batch || batch.game_id !== 'vana-espada') return fail('Jogo desconhecido.')
  if (!UUID.test(batch.local_session_id ?? '')) return fail('Identificador do jogo inválido.')
  const played = Date.parse(batch.played_at)
  if (!Number.isFinite(played) || played > nowMs + FUTURE_MARGIN_MS) return fail('Data do jogo inválida.')
  const g = Array.isArray(batch.actions) ? batch.actions[0] : null
  if (!g || !Array.isArray(g.rounds) || !Array.isArray(g.answers) || !Array.isArray(batch.participants)) return fail('Lote incompleto.')
  if (batch.participants.length > 200) return fail('Demasiados jogadores.')

  // Rondas: 0..n-1, versículos que existem no site, tempo como no slider (20 s a 2 min)
  if (g.rounds.length < 1 || g.rounds.length > 30) return fail('Número de rondas inválido.')
  const rounds: RecomputedEspadaBatch['rounds'] = []
  const sortedRounds = [...g.rounds].sort((a, b) => a.round_index - b.round_index)
  for (const [i, r] of sortedRounds.entries()) {
    if (r.round_index !== i) return fail('Rondas inválidas.')
    if (!Number.isInteger(r.time_seconds) || r.time_seconds < 20 || r.time_seconds > 120) return fail('Tempo de ronda inválido.')
    const v = verses.get(r.verse_id)
    if (!v) return fail('Um versículo do jogo já não existe no site.')
    rounds.push({
      id: randomUUID(), round_index: i, verse_id: v.id, book_id: v.book_id, chapter: v.chapter,
      verse_start: v.verse_start, verse_end: v.verse_end, excerpt: v.excerpt, translation: v.translation, time_seconds: r.time_seconds,
    })
  }

  // Jogadores (as mesmas regras do VanaQuest)
  const seenLocal = new Set<string>()
  const seenUser = new Set<string>()
  for (const p of batch.participants) {
    if (!UUID.test(p.local_id ?? '') || seenLocal.has(p.local_id)) return fail('Jogadores repetidos ou inválidos.')
    seenLocal.add(p.local_id)
    if (p.user_id) {
      if (!members.has(p.user_id)) return fail('Há um jogador que não é membro do clube.')
      if (seenUser.has(p.user_id)) return fail('O mesmo membro aparece duas vezes.')
      seenUser.add(p.user_id)
    } else {
      const name = (p.guest_name ?? '').trim()
      if (name.length < 2 || name.length > 30) return fail('Convidado sem nome válido.')
    }
    if (p.rewards_recipient_id && !members.has(p.rewards_recipient_id)) return fail('Um convidado doou a alguém que não é membro.')
  }

  // Palpites: um por jogador e ronda; pontos recalculados com o scoreLocate do jogo ao vivo
  if (g.answers.length > batch.participants.length * rounds.length) return fail('Há mais respostas do que é possível.')
  const seenAnswer = new Set<string>()
  const answers: RecomputedEspadaBatch['answers'] = []
  const totals = new Map(batch.participants.map((p) => [p.local_id, 0]))
  const lastRound = rounds.length - 1
  const lastPoints = new Map<string, number>()
  for (const a of g.answers) {
    if (!seenLocal.has(a.participant_id)) return fail('Resposta de um jogador que não está no jogo.')
    const round = rounds[a.round_index]
    if (!Number.isInteger(a.round_index) || !round) return fail('Resposta a uma ronda que não existe.')
    const key = `${a.participant_id}:${a.round_index}`
    if (seenAnswer.has(key)) return fail('Respostas repetidas.')
    seenAnswer.add(key)
    const guess = cleanGuess(a.guess_book, a.guess_chapter, a.guess_verse)
    if (!guess) return fail('Palpite inválido.')
    if (typeof a.elapsed_ms !== 'number' || !Number.isFinite(a.elapsed_ms)) return fail('Tempo de resposta inválido.')
    const limitMs = round.time_seconds * 1000
    const elapsed = Math.round(Math.max(0, Math.min(a.elapsed_ms, limitMs)))
    const { points, breakdown } = scoreLocate(
      guess,
      { bookId: round.book_id, chapter: round.chapter, verseStart: round.verse_start, verseEnd: round.verse_end },
      elapsed,
      limitMs,
    )
    const isCorrect = guess.bookId === round.book_id && guess.chapter === round.chapter && guess.verse != null
      && guess.verse >= round.verse_start && guess.verse <= round.verse_end
    answers.push({
      round_id: round.id, player_id: a.participant_id,
      guess_book: guess.bookId, guess_chapter: guess.chapter, guess_verse: guess.verse,
      elapsed_ms: elapsed, is_correct: isCorrect, points, breakdown,
      answered_at: Number.isFinite(Date.parse(a.created_at)) ? new Date(Date.parse(a.created_at)).toISOString() : new Date(played).toISOString(),
    })
    totals.set(a.participant_id, (totals.get(a.participant_id) ?? 0) + points)
    if (a.round_index === lastRound) lastPoints.set(a.participant_id, points)
  }

  const players: RecomputedEspadaBatch['players'] = batch.participants.map((p) => {
    const member = p.user_id ? members.get(p.user_id)! : null
    return {
      id: p.local_id,
      user_id: member ? member.id : null,
      is_guest: !member,
      display_name: member ? shortDisplayName(member.full_name) : (p.guest_name ?? '').trim(),
      total_points: Math.max(0, totals.get(p.local_id) ?? 0),
      last_round_points: lastPoints.get(p.local_id) ?? 0,
      rewards_recipient_id: member ? null : p.rewards_recipient_id,
      rewards_skipped: member ? false : !!p.rewards_skipped,
    }
  })

  const { rows, unassigned } = vanaEspadaAwards(players, `VanaEspada (offline, ${lisbonShortDate(batch.played_at)})`)
  const memberList = [...members.values()]
  return {
    ok: true,
    data: {
      session: { total_rounds: rounds.length, current_round: lastRound },
      rounds,
      players,
      answers,
      points: rows,
      unassigned: unassigned.map((u) => ({ ...u, suggested_user_id: suggestMember(u.guest_name, memberList) })),
    },
  }
}
