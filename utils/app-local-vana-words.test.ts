import { describe, expect, test } from 'bun:test'
import { recomputeVanaWordsBatch, type VanaWordsBatch } from './app-local-vana-words'
import { vanaWordsAwards, VANA_WORDS_REWARDS } from './vana-words-awards'

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ANA = u(1), BRUNO = u(2), CARLA = u(3), DINIS = u(4)
const members = new Map([
  ['m-ana', { id: 'm-ana', full_name: 'Ana Maria Costa' }],
  ['m-bruno', { id: 'm-bruno', full_name: 'Bruno Sá' }],
  ['m-carla', { id: 'm-carla', full_name: 'Carla Dias' }],
  ['m-dinis', { id: 'm-dinis', full_name: 'Dinis Rocha' }],
])
const NOW = Date.parse('2026-12-20T12:00:00Z')
const at = (m: number) => new Date(Date.parse('2026-12-18T20:00:00Z') + m * 60_000).toISOString()

type G = VanaWordsBatch['actions'][0]
// Grelha: 0–4 da equipa A, 5–9 da B, 10 a preta, 11–24 neutras.
const words: G['words'] = Array.from({ length: 25 }, (_, i) => ({
  word: `Palavra${i}`,
  team: i < 5 ? 'a' : i < 10 ? 'b' : i === 10 ? 'black' : 'neutral',
  grid_pos: i,
}))

/**
 * Ana (Arauta) e Bruno na A; Carla (Arauta) e Dinis na B.
 * Turno 1 (A, "RIO" 2): 0, 1 e depois uma neutra → acaba.
 * Turno 2 (B, "MAR" 1): 5 e 6 → esgotou as tentativas (2).
 * Turno 3 (A, "SOL" 3): 2, 3 e 4 → a A encontrou as 5 e ganha.
 */
function batch(over: (g: G) => void = () => {}): VanaWordsBatch {
  const g: G = {
    session: { winner_team: 'a', win_reason: 'all_found', is_test_session: false, started_at: at(1), ended_at: at(21) },
    players: [
      { id: ANA, user_id: 'm-ana', team: 'a', is_arauto: true, is_bot: false },
      { id: BRUNO, user_id: 'm-bruno', team: 'a', is_arauto: false, is_bot: false },
      { id: CARLA, user_id: 'm-carla', team: 'b', is_arauto: true, is_bot: false },
      { id: DINIS, user_id: 'm-dinis', team: 'b', is_arauto: false, is_bot: false },
    ],
    words: words.map((w) => ({ ...w })),
    turns: [
      { turn_order: 1, team: 'a', hint_word: 'RIO', hint_number: 2, end_reason: 'neutral', revealed: [0, 1, 11] },
      { turn_order: 2, team: 'b', hint_word: 'MAR', hint_number: 1, end_reason: 'limit', revealed: [5, 6] },
      { turn_order: 3, team: 'a', hint_word: 'SOL', hint_number: 3, end_reason: null, revealed: [2, 3, 4] },
    ],
  }
  over(g)
  return {
    local_session_id: u(99),
    game_id: 'vana-words',
    played_at: at(0),
    content_ids: [],
    participants: g.players.map((p) => ({ local_id: p.id, user_id: p.user_id, guest_name: null, rewards_recipient_id: null, rewards_skipped: false })),
    actions: [g],
  }
}
const reason = (b: VanaWordsBatch) => {
  const r = recomputeVanaWordsBatch(b, members, NOW)
  return r.ok ? null : r.reason
}

describe('VanaWords da app Vana Local: o site volta a jogar o jogo', () => {
  test('jogo válido: turnos, grelha revelada e prémios iguais aos do botão do site', () => {
    const r = recomputeVanaWordsBatch(batch(), members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const d = r.data
    expect(d.session).toMatchObject({ winner_team: 'a', win_reason: 'all_found', current_team: 'a', current_hint: 'SOL', current_hint_number: 3, guesses_remaining: 1 })
    expect(d.turns.map((t) => t.end_reason)).toEqual(['neutral', 'limit', null])
    expect(d.turns[0].words_revealed).toEqual([{ word: 'Palavra0', team: 'a' }, { word: 'Palavra1', team: 'a' }, { word: 'Palavra11', team: 'neutral' }])
    expect(d.words.filter((w) => w.is_revealed).map((w) => w.grid_pos)).toEqual([0, 1, 2, 3, 4, 5, 6, 11])
    expect(d.words.every((w) => w.is_revealed === (w.revealed_at !== null))).toBe(true)
    // As horas das palavras ficam entre o início e o fim, pela ordem do jogo
    expect(d.words[4].revealed_at).toBe(at(21))
    expect(d.turns[0].created_at).toBe(at(1))
    expect(d.players.map((p) => p.display_name)).toEqual(['Ana Maria Costa', 'Bruno Sá', 'Carla Dias', 'Dinis Rocha'])
    expect(d.points).toEqual([
      { target_user_id: 'm-ana', amount_xp: 100, amount_gold: 50, description: 'Vitória no VanaWords (offline, 18/12/2026)' },
      { target_user_id: 'm-bruno', amount_xp: 100, amount_gold: 50, description: 'Vitória no VanaWords (offline, 18/12/2026)' },
      { target_user_id: 'm-carla', amount_xp: 40, amount_gold: 20, description: 'Participação no VanaWords (offline, 18/12/2026)' },
      { target_user_id: 'm-dinis', amount_xp: 40, amount_gold: 20, description: 'Participação no VanaWords (offline, 18/12/2026)' },
    ])
  })

  test('palavra preta: ganha a outra equipa; passar a vez abre o turno seguinte', () => {
    expect(reason(batch((g) => {
      g.session.winner_team = 'b'
      g.session.win_reason = 'black_hit'
      g.turns = [
        { turn_order: 1, team: 'a', hint_word: 'RIO', hint_number: 2, end_reason: 'pass', revealed: [0] },
        { turn_order: 2, team: 'b', hint_word: 'MAR', hint_number: 2, end_reason: 'pass', revealed: [] },
        { turn_order: 3, team: 'a', hint_word: 'SOL', hint_number: 1, end_reason: 'black', revealed: [10] },
      ]
    }))).toBeNull()
  })

  test('revelar a última palavra da outra equipa dá-lhe a vitória', () => {
    expect(reason(batch((g) => {
      g.session.winner_team = 'b'
      g.turns = [
        { turn_order: 1, team: 'a', hint_word: 'RIO', hint_number: 1, end_reason: 'opponent', revealed: [5] },
        { turn_order: 2, team: 'b', hint_word: 'MAR', hint_number: 4, end_reason: null, revealed: [6, 7, 8, 9] },
      ]
    }))).toBeNull()
    expect(reason(batch((g) => {
      g.session.winner_team = 'b'
      g.turns = [
        { turn_order: 1, team: 'a', hint_word: 'RIO', hint_number: 1, end_reason: 'opponent', revealed: [5] },
        { turn_order: 2, team: 'b', hint_word: 'MAR', hint_number: 2, end_reason: 'limit', revealed: [6, 7, 8] },
        { turn_order: 3, team: 'a', hint_word: 'SOL', hint_number: 1, end_reason: 'opponent', revealed: [9] },
      ]
    }))).toBeNull()
  })

  test('o resultado tem de bater certo com os turnos', () => {
    expect(reason(batch((g) => { g.session.winner_team = 'b' }))).toBe('O vencedor não bate certo com os turnos.')
    expect(reason(batch((g) => { g.session.win_reason = 'black_hit' }))).toBe('O vencedor não bate certo com os turnos.')
    // Mais uma palavra depois de a neutra acabar o turno
    expect(reason(batch((g) => { g.turns[0].revealed = [0, 11, 1] }))).toContain('depois do fim do turno')
    // Mais palavras do que as tentativas (N + 1)
    expect(reason(batch((g) => { g.turns[1].revealed = [5, 6, 7]; g.turns[1].end_reason = 'limit' }))).toContain('depois do fim do turno')
    expect(reason(batch((g) => { g.turns[1].end_reason = 'pass' }))).toContain('o fim do turno não bate certo')
    expect(reason(batch((g) => { g.turns[2].revealed = [2, 3] }))).toContain('o fim do turno não bate certo')
    expect(reason(batch((g) => { g.turns[2].revealed = [2, 3]; g.turns[2].end_reason = 'pass' }))).toBe('O jogo não chegou ao fim com estes turnos.')
    expect(reason(batch((g) => { g.turns.push({ turn_order: 4, team: 'b', hint_word: 'LUZ', hint_number: 1, end_reason: 'pass', revealed: [] }) }))).toBe('Há turnos depois do fim do jogo.')
    expect(reason(batch((g) => { g.turns[1].revealed = [5, 1] }))).toContain('revelada duas vezes')
    expect(reason(batch((g) => { g.turns[1].team = 'a' }))).toBe('A ordem das equipas não bate certo.')
    expect(reason(batch((g) => { g.turns[1].turn_order = 5 }))).toBe('Turnos inválidos.')
  })

  test('dicas com as regras do site', () => {
    expect(reason(batch((g) => { g.turns[0].hint_word = 'palavra0' }))).toContain('a dica é uma palavra do quadro')
    expect(reason(batch((g) => { g.turns[0].hint_word = 'DUAS PALAVRAS' }))).toContain('dica inválida')
    expect(reason(batch((g) => { g.turns[0].hint_word = null }))).toContain('dica inválida')
    expect(reason(batch((g) => { g.turns[0].hint_number = 6 }))).toContain('número da dica inválido')
  })

  test('grelha, jogadores e sessão de teste', () => {
    expect(reason(batch((g) => { g.words[11].team = 'a' }))).toBe('A grelha não tem 5 palavras de cada equipa, 1 preta e 14 neutras.')
    expect(reason(batch((g) => { g.words.pop() }))).toBe('A grelha tem de ter 25 palavras.')
    expect(reason(batch((g) => { g.words[12].word = 'palavra11' }))).toBe('Grelha inválida.')
    expect(reason(batch((g) => { g.players[1].is_bot = true }))).toBe('Há bots no jogo (só em sessões de teste).')
    expect(reason(batch((g) => { g.players[1].user_id = 'm-zé' }))).toBe('Há um jogador que não é membro do clube.')
    expect(reason(batch((g) => { g.players[1].user_id = 'm-ana' }))).toBe('O mesmo membro aparece duas vezes.')
    expect(reason(batch((g) => { g.players[1].is_arauto = true }))).toBe('Cada equipa tem de ter um Arauto.')
    expect(reason(batch((g) => { g.players[1].team = 'b' }))).toBe('Cada equipa precisa de pelo menos 2 jogadores.')
    expect(reason(batch((g) => { g.session.is_test_session = true }))).toBe('Sessão de teste: não dá XP nem Gold.')
    expect(reason(batch((g) => { g.session.ended_at = null }))).toBe('O jogo não chegou ao fim.')
    const b = batch()
    b.participants.pop()
    expect(reason(b)).toBe('Os participantes não batem certo com os jogadores.')
  })

  test('prémios: o botão do site e a app dão o mesmo', () => {
    const rows = vanaWordsAwards([
      { user_id: 'u1', team: 'a' },
      { user_id: 'u2', team: 'b' },
      { user_id: null, team: 'a' }, // bot
      { user_id: 'u3', team: null }, // sem equipa
    ], 'a')
    expect(rows).toEqual([
      { target_user_id: 'u1', amount_xp: VANA_WORDS_REWARDS.win.xp, amount_gold: VANA_WORDS_REWARDS.win.gold, description: 'Vitória no VanaWords' },
      { target_user_id: 'u2', amount_xp: 40, amount_gold: 20, description: 'Participação no VanaWords' },
    ])
  })
})
