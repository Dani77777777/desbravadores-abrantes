import { describe, expect, test } from 'bun:test'
import { calcPoints, calcSessionRewards } from './vana-quest'
import { vanaQuestAwards } from './vana-quest-awards'
import { recomputeVanaQuestBatch, suggestMember, type VanaQuestBatch } from './app-local-vana-quest'

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ANA = u(1), RUI = u(2), VISITA = u(3), JOAO = u(4)
const members = new Map([
  ['m-ana', { id: 'm-ana', full_name: 'Ana Maria Costa' }],
  ['m-rui', { id: 'm-rui', full_name: 'Rui Sá' }],
  ['m-joana', { id: 'm-joana', full_name: 'Joana Pereira' }],
])
const questions = [
  { id: 'q2', correct_option: 'B', time_seconds: 20, points_multiplier: 2, question_order: 1 },
  { id: 'q1', correct_option: 'A', time_seconds: 20, points_multiplier: 1, question_order: 0 },
]
const NOW = Date.parse('2026-12-20T12:00:00Z')

function batch(over: Partial<VanaQuestBatch> = {}): VanaQuestBatch {
  return {
    local_session_id: u(99),
    game_id: 'vana-quest',
    played_at: '2026-12-18T20:00:00Z',
    content_ids: ['quest-1'],
    participants: [
      { local_id: ANA, user_id: 'm-ana', guest_name: null, rewards_recipient_id: null, rewards_skipped: false },
      { local_id: RUI, user_id: 'm-rui', guest_name: null, rewards_recipient_id: null, rewards_skipped: false },
      { local_id: VISITA, user_id: null, guest_name: 'Visita', rewards_recipient_id: 'm-rui', rewards_skipped: false },
      { local_id: JOAO, user_id: null, guest_name: 'Joana P', rewards_recipient_id: null, rewards_skipped: false },
    ],
    actions: [
      { participant_id: ANA, question_id: 'q1', chosen_option: 'A', elapsed_ms: 2000, created_at: '2026-12-18T20:00:02Z' },
      { participant_id: RUI, question_id: 'q1', chosen_option: 'C', elapsed_ms: 1000, created_at: '2026-12-18T20:00:01Z' },
      { participant_id: VISITA, question_id: 'q1', chosen_option: 'A', elapsed_ms: 5000, created_at: '2026-12-18T20:00:05Z' },
      { participant_id: JOAO, question_id: 'q1', chosen_option: 'A', elapsed_ms: 9000, created_at: '2026-12-18T20:00:09Z' },
      { participant_id: ANA, question_id: 'q2', chosen_option: 'B', elapsed_ms: 3000, created_at: '2026-12-18T20:01:03Z' },
      // a Visita não responde à 2.ª → perde a streak
      { participant_id: RUI, question_id: 'q2', chosen_option: 'B', elapsed_ms: 99_999, created_at: '2026-12-18T20:01:20Z' },
    ],
    ...over,
  }
}

describe('recalcular um jogo do VanaQuest feito sem internet', () => {
  test('pontos iguais aos do jogo ao vivo, a partir das respostas (os totais da app não contam)', () => {
    const r = recomputeVanaQuestBatch(batch(), questions, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const p = (id: string) => r.data.participants.find((x) => x.id === id)!
    const ana = calcPoints(20, 2000, 1, 1).finalPoints + calcPoints(20, 3000, 2, 2).finalPoints
    expect(p(ANA).total_points).toBeCloseTo(ana, 3)
    expect(p(ANA)).toMatchObject({ correct_answers: 2, max_streak: 2, current_streak: 2, display_name: 'Ana Costa', is_guest: false })
    // tempo acima do limite conta como o limite (0 pontos de rapidez, mas certa)
    expect(r.data.answers.find((a) => a.participant_id === RUI && a.question_id === 'q2')!.elapsed_ms).toBe(20_000)
    expect(p(RUI).correct_answers).toBe(1)
    expect(p(VISITA).current_streak).toBe(0) // não respondeu à última
    expect(r.data.lastQuestionIndex).toBe(1)
  })

  test('prémios: membros ao próprio, convidado ao escolhido, convidado sem decisão fica por atribuir (com sugestão)', () => {
    const r = recomputeVanaQuestBatch(batch(), questions, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const targets = r.data.points.map((x) => x.target_user_id).sort()
    expect(targets).toEqual(['m-ana', 'm-rui']) // a Visita doou ao Rui (o Rui sozinho tem 0 pts de rapidez na q2)
    expect(r.data.points.find((x) => x.description.includes('doado por Visita'))?.target_user_id).toBe('m-rui')
    expect(r.data.points[0].description).toMatch(/^VanaQuest \(offline, 18\/12\/2026\) — /)
    expect(r.data.unassigned).toHaveLength(1)
    expect(r.data.unassigned[0]).toMatchObject({ guest_name: 'Joana P', suggested_user_id: 'm-joana' })
  })

  test('o teto por sessão aplica-se como no site', () => {
    const r = recomputeVanaQuestBatch(batch(), questions, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const top = Math.max(...r.data.participants.map((x) => x.total_points))
    const ana = r.data.participants.find((x) => x.id === ANA)!
    expect(r.data.points.find((x) => x.target_user_id === 'm-ana')).toMatchObject(
      (() => { const { gold, xp } = calcSessionRewards(ana.total_points, top); return { amount_gold: gold, amount_xp: xp } })(),
    )
  })

  test('lotes inválidos são rejeitados com o motivo', () => {
    const bad = (over: Partial<VanaQuestBatch>) => recomputeVanaQuestBatch(batch(over), questions, members, NOW)
    expect(bad({ local_session_id: 'x' })).toMatchObject({ ok: false })
    expect(bad({ played_at: '2027-06-01T00:00:00Z' })).toMatchObject({ ok: false, reason: 'Data do jogo inválida.' })
    expect(bad({ participants: [{ local_id: ANA, user_id: 'm-intruso', guest_name: null, rewards_recipient_id: null, rewards_skipped: false }], actions: [] }))
      .toMatchObject({ ok: false, reason: 'Há um jogador que não é membro do clube.' })
    const b = batch()
    expect(bad({ actions: [...b.actions, { ...b.actions[0] }] })).toMatchObject({ ok: false, reason: 'Respostas repetidas.' })
    expect(bad({ actions: [{ ...b.actions[0], question_id: 'outra' }] })).toMatchObject({ ok: false })
    expect(bad({ actions: [{ ...b.actions[0], chosen_option: 'E' }] })).toMatchObject({ ok: false, reason: 'Opção inválida.' })
    expect(recomputeVanaQuestBatch(batch(), [], members, NOW)).toMatchObject({ ok: false })
    const dupMember = batch()
    dupMember.participants[1] = { ...dupMember.participants[1], user_id: 'm-ana' }
    expect(recomputeVanaQuestBatch(dupMember, questions, members, NOW)).toMatchObject({ ok: false, reason: 'O mesmo membro aparece duas vezes.' })
  })
})

describe('prémios do VanaQuest (função partilhada com o botão do site)', () => {
  test('igual ao que o botão fazia: teto, "doado por", convidados sem decisão não recebem', () => {
    const { rows, unassigned } = vanaQuestAwards([
      { total_points: 300, is_guest: false, user_id: 'a', rewards_recipient_id: null, display_name: 'Ana' },
      { total_points: '150.5', is_guest: true, user_id: null, rewards_recipient_id: 'b', display_name: 'Visita' },
      { total_points: 30, is_guest: true, user_id: null, rewards_recipient_id: null, rewards_skipped: true, display_name: 'Dispensou' },
      { total_points: 30, is_guest: true, user_id: null, rewards_recipient_id: null, display_name: 'Indecisa' },
      { total_points: 0, is_guest: false, user_id: 'c', rewards_recipient_id: null, display_name: 'Zero' },
    ])
    expect(rows).toEqual([
      { target_user_id: 'a', amount_xp: 300, amount_gold: 150, description: 'VanaQuest — 300.000 pts' },
      { target_user_id: 'b', amount_xp: 150, amount_gold: 75, description: 'VanaQuest — 150.500 pts (doado por Visita)' },
    ])
    expect(unassigned).toEqual([{ guest_name: 'Indecisa', xp: 30, gold: 15, description: 'VanaQuest — 30.000 pts' }])
  })

  test('sugestão de membro: acentos e maiúsculas não contam; nome nada parecido = sem sugestão', () => {
    const list = [...members.values()]
    expect(suggestMember('ana costa', list)).toBe('m-ana')
    expect(suggestMember('RUI', list)).toBe('m-rui')
    expect(suggestMember('Bartolomeu', list)).toBeNull()
  })
})
