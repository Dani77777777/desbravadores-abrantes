import { describe, expect, test } from 'bun:test'
import { recomputeVanaCampBatch, type VanaCampBatch } from './app-local-vana-camp'
import { vanaCampRewards } from './vana-camp-awards'

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ANA = u(1), BRUNO = u(2), CARLA = u(3), DINIS = u(4), EVA = u(5)
const members = new Map([
  ['m-ana', { id: 'm-ana', full_name: 'Ana Maria Costa' }],
  ['m-bruno', { id: 'm-bruno', full_name: 'Bruno Sá' }],
  ['m-carla', { id: 'm-carla', full_name: 'Carla Dias' }],
  ['m-dinis', { id: 'm-dinis', full_name: 'Dinis Rocha' }],
  ['m-eva', { id: 'm-eva', full_name: 'Eva Lopes' }],
])
const NOW = Date.parse('2026-12-20T12:00:00Z')
const at = (m: number) => new Date(Date.parse('2026-12-18T20:00:00Z') + m * 60_000).toISOString()

type G = VanaCampBatch['actions'][0]
const player = (id: string, user: string, role: string, extra: Partial<G['players'][number]> = {}) => ({
  id, user_id: user, display_name: user, role, is_mayor: false, is_alive: true, is_bot: false, eliminated_on_day: null, eliminated_by: null, joined_at: at(0), ...extra,
})

/**
 * Ana infiltrada; Bruno profeta; Carla conselheira; Dinis (Diretor) e Eva desbravadores.
 * Noite 1: Ana sabota a Eva, a Carla protege a Eva (salva), o Bruno descobre a Ana.
 * Dia 1: todos votam na Ana → vitória dos desbravadores.
 */
function batch(over: (g: G) => void = () => {}): VanaCampBatch {
  const g: G = {
    session: { chat_mode: 'presencial', mayor_mode: 'manual', role_assignment_mode: 'auto', day_number: 1, winner_side: 'desbravadores', ended_at: at(20), is_test_session: false },
    players: [
      player(ANA, 'm-ana', 'infiltrator', { is_alive: false, eliminated_on_day: 1, eliminated_by: 'vote' }),
      player(BRUNO, 'm-bruno', 'seer'),
      player(CARLA, 'm-carla', 'guardian'),
      player(DINIS, 'm-dinis', 'villager', { is_mayor: true }),
      player(EVA, 'm-eva', 'villager'),
    ],
    night_actions: [
      { day_number: 1, phase: 'infiltrators', actor_player_id: ANA, target_player_id: EVA, result: null, created_at: at(2) },
      { day_number: 1, phase: 'seer', actor_player_id: BRUNO, target_player_id: ANA, result: 'infiltrado', created_at: at(3) },
      { day_number: 1, phase: 'guardian', actor_player_id: CARLA, target_player_id: EVA, result: null, created_at: at(4) },
    ],
    votes: [BRUNO, CARLA, DINIS, EVA].map((v, i) => ({ day_number: 1, vote_type: 'day_expulsion', voter_player_id: v, target_player_id: ANA, created_at: at(10 + i) }))
      .concat([{ day_number: 1, vote_type: 'day_expulsion', voter_player_id: ANA, target_player_id: BRUNO, created_at: at(15) }]),
    events: [],
  }
  over(g)
  return { local_session_id: u(99), game_id: 'vana-camp', played_at: at(0), content_ids: [], participants: g.players.map((p) => ({ local_id: p.id, user_id: p.user_id })), actions: [g] }
}

const reason = (b: VanaCampBatch) => {
  const r = recomputeVanaCampBatch(b, members, NOW)
  return r.ok ? 'ok' : r.reason
}

describe('Vana Local: recalcular um VanaCamp jogado sem internet', () => {
  test('volta a jogar o jogo e dá os mesmos prémios do site', () => {
    const r = recomputeVanaCampBatch(batch(), members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const pts = Object.fromEntries(r.data.points.map((p) => [p.target_user_id, [p.amount_xp, p.amount_gold]]))
    expect(pts).toEqual({
      'm-bruno': [60, 30], // lado vencedor + sobreviveu + profecia certa
      'm-carla': [65, 30], // lado vencedor + sobreviveu + salvou
      'm-dinis': [50, 25],
      'm-eva': [50, 25],
    })
    expect(r.data.points.find((p) => p.target_user_id === 'm-carla')!.description).toBe(
      'VanaCamp — Lado vencedor (+30 XP, +15 gold) · Sobreviveu (+20 XP, +10 gold) · Salvou 1 desbravador(es) (+15 XP, +5 gold)',
    )
    // eventos refeitos pelo site
    expect(r.data.events.map((e) => e.event_type)).toEqual(['save', 'vote_tally', 'win'])
    expect(r.data.players.find((p) => p.id === ANA)).toMatchObject({ is_alive: false, eliminated_on_day: 1, eliminated_by: 'vote', display_name: 'Ana Costa' })
    expect(r.data.session).toMatchObject({ day_number: 1, winner_side: 'desbravadores' })
  })

  test('o cálculo partilhado é o mesmo do botão do site', () => {
    const r = recomputeVanaCampBatch(batch(), members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const direct = vanaCampRewards('desbravadores', r.data.players.map((p) => ({ ...p, is_bot: false })), r.data.night_actions, r.data.events)
    expect(direct.filter((x) => x.xp > 0).map((x) => x.xp).sort()).toEqual(r.data.points.map((p) => p.amount_xp).sort())
  })

  test('desempate do Diretor conta para o Diretor', () => {
    const b = batch((g) => {
      // 2 contra 2: Bruno e Dinis (Diretor) votam na Ana; Ana e Eva votam no Bruno; Carla não vota
      g.votes = [
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: BRUNO, target_player_id: ANA, created_at: at(10) },
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: DINIS, target_player_id: ANA, created_at: at(11) },
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: ANA, target_player_id: BRUNO, created_at: at(12) },
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: EVA, target_player_id: BRUNO, created_at: at(13) },
      ]
    })
    const r = recomputeVanaCampBatch(b, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    expect(r.data.points.find((p) => p.target_user_id === 'm-dinis')!.amount_xp).toBe(60)
  })

  test('rejeita o que não bate certo', () => {
    expect(reason(batch((g) => { g.session.winner_side = 'infiltrators' }))).toContain('vencedor')
    expect(reason(batch((g) => { g.players[4].is_alive = false }))).toContain('ficou em jogo')
    expect(reason(batch((g) => { g.night_actions[1].result = 'fiel' }))).toContain('profecia')
    expect(reason(batch((g) => { g.players[0].user_id = 'm-desconhecido' }))).toContain('membro')
    expect(reason(batch((g) => { g.players[1].user_id = 'm-ana' }))).toContain('duas vezes')
    expect(reason(batch((g) => { g.players[1].is_bot = true }))).toContain('bots')
    expect(reason(batch((g) => { g.session.is_test_session = true }))).toContain('teste')
    expect(reason(batch((g) => { g.players[3].is_mayor = false }))).toContain('Diretor')
    expect(reason(batch((g) => { g.players[1].role = 'infiltrator'; g.players[2].role = 'infiltrator' }))).toContain('Papéis')
    expect(reason(batch((g) => { g.night_actions[0].actor_player_id = DINIS }))).toContain('papel errado')
    expect(reason(batch((g) => { g.votes[0].target_player_id = g.votes[0].voter_player_id }))).toContain('si próprio')
    expect(reason(batch((g) => { g.votes.push({ day_number: 2, vote_type: 'day_expulsion', voter_player_id: BRUNO, target_player_id: CARLA, created_at: at(30) }) }))).toContain('depois do fim')
    expect(reason(batch((g) => { g.session.day_number = 2 }))).toContain('dias')
    expect(reason(batch((g) => { g.votes = [] }))).toContain('fim')
  })

  test('morte de noite e vitória dos infiltrados', () => {
    // 4 jogadores: Ana infiltrada sabota o Bruno (sem conselheiro) → 1 contra 2;
    // a assembleia expulsa a Carla → 1 contra 1 → vencem os infiltrados.
    const b = batch((g) => {
      g.session.mayor_mode = 'none'
      g.session.winner_side = 'infiltrators'
      g.players = [
        player(ANA, 'm-ana', 'infiltrator'),
        player(BRUNO, 'm-bruno', 'seer', { is_alive: false, eliminated_on_day: 1, eliminated_by: 'sabotage' }),
        player(CARLA, 'm-carla', 'villager', { is_alive: false, eliminated_on_day: 1, eliminated_by: 'vote' }),
        player(DINIS, 'm-dinis', 'villager'),
      ]
      g.night_actions = [{ day_number: 1, phase: 'infiltrators', actor_player_id: ANA, target_player_id: BRUNO, result: null, created_at: at(2) }]
      g.votes = [
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: ANA, target_player_id: CARLA, created_at: at(10) },
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: DINIS, target_player_id: CARLA, created_at: at(11) },
        { day_number: 1, vote_type: 'day_expulsion', voter_player_id: CARLA, target_player_id: ANA, created_at: at(12) },
      ]
    })
    const r = recomputeVanaCampBatch(b, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    expect(r.data.events.map((e) => e.event_type)).toEqual(['death', 'vote_tally', 'win'])
    expect(r.data.points.map((p) => [p.target_user_id, p.amount_xp])).toEqual([['m-ana', 50], ['m-dinis', 20]]) // o Dinis perdeu mas sobreviveu
  })

  test('eleição do Diretor: tem de bater certo com os votos (empate = sem Diretor)', () => {
    const vote = (v: string, t: string) => ({ day_number: 0, vote_type: 'mayor_election', voter_player_id: v, target_player_id: t, created_at: at(1) })
    const elected = batch((g) => {
      g.session.mayor_mode = 'vote_day1'
      g.votes.push(vote(BRUNO, DINIS), vote(CARLA, DINIS), vote(EVA, BRUNO))
    })
    expect(reason(elected)).toBe('ok')
    const tie = batch((g) => {
      g.session.mayor_mode = 'vote_day1'
      g.votes.push(vote(BRUNO, DINIS), vote(EVA, BRUNO))
    })
    expect(reason(tie)).toContain('Diretor eleito')
    tie.actions[0].players[3].is_mayor = false
    expect(reason(tie)).toBe('ok')
  })
})
