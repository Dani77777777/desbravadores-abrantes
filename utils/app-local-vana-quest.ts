// App Vana Local: recalcular no servidor um jogo de VanaQuest jogado sem internet.
// Regras puras, sem I/O. Os totais que a app envia NÃO contam: tudo sai das
// respostas (opção escolhida e tempo) e das perguntas da BD, com as mesmas regras do
// jogo ao vivo (calcPoints, streaks recalculadas no fim de cada pergunta, teto por sessão).

import { calcPoints } from '@/utils/vana-quest'
import { shortDisplayName } from '@/utils/display-name'
import { normalizeText } from '@/utils/text-normalization'
import { levenshtein } from '@/utils/vana-coro/normalize'
import { vanaQuestAwards, type AwardRow, type UnassignedGuest } from '@/utils/vana-quest-awards'
import { CLUBE } from '@/clube.config'

/** Lote enviado pela app (`buildResultBatch` do módulo vana-quest da app). */
export interface VanaQuestBatch {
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
  actions: {
    participant_id: string
    question_id: string
    chosen_option: string
    elapsed_ms: number
    created_at: string
  }[]
}

export interface DbQuestion {
  id: string
  correct_option: string
  time_seconds: number
  points_multiplier: number
  question_order: number
}

export interface Member {
  id: string
  full_name: string
}

export interface RecomputedBatch {
  participants: {
    id: string
    user_id: string | null
    guest_name: string | null
    is_guest: boolean
    display_name: string
    total_points: number
    correct_answers: number
    current_streak: number
    max_streak: number
    rewards_recipient_id: string | null
    rewards_skipped: boolean
  }[]
  answers: {
    participant_id: string
    question_id: string
    chosen_option: string
    elapsed_ms: number
    is_correct: boolean
    speed_points: number
    streak_bonus: number
    final_points: number
    streak_at_answer: number
    answered_at: string
  }[]
  points: AwardRow[]
  unassigned: (UnassignedGuest & { suggested_user_id: string | null })[]
  lastQuestionIndex: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPTIONS = ['A', 'B', 'C', 'D']
/** Um jogo não pode ser registado para o futuro (margem para relógios desacertados). */
const FUTURE_MARGIN_MS = 24 * 60 * 60 * 1000

export type RecomputeResult = { ok: true; data: RecomputedBatch } | { ok: false; reason: string }

/** Data curta em Lisboa ("18/12/2026"), para a descrição dos pontos. */
export function lisbonShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-PT', { timeZone: CLUBE.fuso, day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** O membro de nome mais parecido com o do convidado (para sugerir em "Por atribuir"), ou null. */
export function suggestMember(guestName: string, members: Member[]): string | null {
  const g = normalizeText(guestName)
  if (g.length < 2) return null
  let best: { id: string; score: number } | null = null
  for (const m of members) {
    const full = normalizeText(m.full_name)
    const short = normalizeText(shortDisplayName(m.full_name, ''))
    const first = full.split(/\s+/)[0] ?? ''
    // Distância relativa ao nome mais parecido (completo, primeiro + último, ou só o primeiro).
    const score = Math.min(
      ...[full, short, first].filter(Boolean).map((n) => levenshtein(g, n) / Math.max(g.length, n.length)),
    )
    if (!best || score < best.score) best = { id: m.id, score }
  }
  return best && best.score <= 0.34 ? best.id : null
}

/**
 * Valida o lote e recalcula pontos, streaks e prémios.
 * `members` = membros válidos do clube (as regras do pacote), por id.
 */
export function recomputeVanaQuestBatch(batch: VanaQuestBatch, questions: DbQuestion[], members: Map<string, Member>, nowMs: number): RecomputeResult {
  if (!batch || batch.game_id !== 'vana-quest') return { ok: false, reason: 'Jogo desconhecido.' }
  if (!UUID.test(batch.local_session_id ?? '')) return { ok: false, reason: 'Identificador do jogo inválido.' }
  const played = Date.parse(batch.played_at)
  if (!Number.isFinite(played) || played > nowMs + FUTURE_MARGIN_MS) return { ok: false, reason: 'Data do jogo inválida.' }
  if (!Array.isArray(batch.participants) || !Array.isArray(batch.actions)) return { ok: false, reason: 'Lote incompleto.' }
  if (questions.length === 0) return { ok: false, reason: 'A quest já não existe no site (ou ficou sem perguntas).' }
  if (batch.participants.length > 200) return { ok: false, reason: 'Demasiados jogadores.' }

  // Participantes
  const seenLocal = new Set<string>()
  const seenUser = new Set<string>()
  for (const p of batch.participants) {
    if (!UUID.test(p.local_id ?? '') || seenLocal.has(p.local_id)) return { ok: false, reason: 'Jogadores repetidos ou inválidos.' }
    seenLocal.add(p.local_id)
    if (p.user_id) {
      if (!members.has(p.user_id)) return { ok: false, reason: 'Há um jogador que não é membro do clube.' }
      if (seenUser.has(p.user_id)) return { ok: false, reason: 'O mesmo membro aparece duas vezes.' }
      seenUser.add(p.user_id)
    } else {
      const name = (p.guest_name ?? '').trim()
      if (name.length < 2 || name.length > 30) return { ok: false, reason: 'Convidado sem nome válido.' }
    }
    if (p.rewards_recipient_id && !members.has(p.rewards_recipient_id)) return { ok: false, reason: 'Um convidado doou a alguém que não é membro.' }
  }

  // Respostas: uma por jogador e pergunta, só perguntas desta quest
  const ordered = [...questions].sort((a, b) => a.question_order - b.question_order)
  const qById = new Map(ordered.map((q) => [q.id, q]))
  if (batch.actions.length > batch.participants.length * ordered.length) return { ok: false, reason: 'Há mais respostas do que é possível.' }
  const seenAnswer = new Set<string>()
  for (const a of batch.actions) {
    if (!seenLocal.has(a.participant_id)) return { ok: false, reason: 'Resposta de um jogador que não está no jogo.' }
    if (!qById.has(a.question_id)) return { ok: false, reason: 'Resposta a uma pergunta que não é desta quest (a quest foi alterada?).' }
    if (!OPTIONS.includes(a.chosen_option)) return { ok: false, reason: 'Opção inválida.' }
    if (typeof a.elapsed_ms !== 'number' || !Number.isFinite(a.elapsed_ms)) return { ok: false, reason: 'Tempo de resposta inválido.' }
    const key = `${a.participant_id}:${a.question_id}`
    if (seenAnswer.has(key)) return { ok: false, reason: 'Respostas repetidas.' }
    seenAnswer.add(key)
  }

  // Recalcular, pergunta a pergunta, como no jogo ao vivo
  const stats = new Map(batch.participants.map((p) => [p.local_id, { total: 0, correct: 0, streak: 0, max: 0 }]))
  const answers: RecomputedBatch['answers'] = []
  let lastQuestionIndex = -1
  ordered.forEach((q, qi) => {
    const qa = batch.actions
      .filter((a) => a.question_id === q.id)
      .sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))
    if (qa.length > 0) lastQuestionIndex = qi
    const answered = new Set<string>()
    for (const a of qa) {
      const s = stats.get(a.participant_id)!
      answered.add(a.participant_id)
      const elapsed = Math.round(Math.min(q.time_seconds * 1000, Math.max(0, a.elapsed_ms)))
      const isCorrect = a.chosen_option === q.correct_option
      const newStreak = isCorrect ? s.streak + 1 : 0
      const pts = isCorrect ? calcPoints(q.time_seconds, elapsed, q.points_multiplier, newStreak) : { speedPoints: 0, streakBonus: 0, finalPoints: 0 }
      answers.push({
        participant_id: a.participant_id,
        question_id: q.id,
        chosen_option: a.chosen_option,
        elapsed_ms: elapsed,
        is_correct: isCorrect,
        speed_points: pts.speedPoints,
        streak_bonus: pts.streakBonus,
        final_points: pts.finalPoints,
        streak_at_answer: isCorrect ? newStreak : s.streak,
        answered_at: Number.isFinite(Date.parse(a.created_at)) ? a.created_at : batch.played_at,
      })
      s.total = Math.round((s.total + pts.finalPoints) * 1000) / 1000
      if (isCorrect) { s.correct += 1; s.streak = newStreak; s.max = Math.max(s.max, newStreak) } else { s.streak = 0 }
    }
    // Fim da pergunta: quem não respondeu perde a streak (recalcParticipantStats do site).
    for (const [id, s] of stats) if (!answered.has(id)) s.streak = 0
  })

  const participants: RecomputedBatch['participants'] = batch.participants.map((p) => {
    const s = stats.get(p.local_id)!
    const member = p.user_id ? members.get(p.user_id)! : null
    return {
      id: p.local_id,
      user_id: p.user_id,
      guest_name: member ? null : (p.guest_name ?? '').trim(),
      is_guest: !member,
      display_name: member ? shortDisplayName(member.full_name) : (p.guest_name ?? '').trim(),
      total_points: s.total,
      correct_answers: s.correct,
      current_streak: s.streak,
      max_streak: s.max,
      rewards_recipient_id: member ? null : p.rewards_recipient_id,
      rewards_skipped: member ? false : !!p.rewards_skipped,
    }
  })

  const { rows, unassigned } = vanaQuestAwards(participants, `VanaQuest (offline, ${lisbonShortDate(batch.played_at)})`)
  const memberList = [...members.values()]
  return {
    ok: true,
    data: {
      participants,
      answers,
      points: rows,
      unassigned: unassigned.map((u) => ({ ...u, suggested_user_id: suggestMember(u.guest_name, memberList) })),
      lastQuestionIndex,
    },
  }
}
