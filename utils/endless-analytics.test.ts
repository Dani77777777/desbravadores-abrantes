// Testes da analítica do modo Infinito. Correr com `bun test`.

import { describe, expect, test } from 'bun:test'
import { buildEndlessAnalytics, type EndlessPlay } from './endless-analytics'

const NOW = new Date('2026-12-12T15:00:00Z')

function play(user: string, date: string, p: Partial<EndlessPlay> = {}): EndlessPlay {
  return {
    game_id: 'vantur',
    user_id: user,
    play_date: date,
    rounds: 4,
    wins: 3,
    attempts_won: 12,
    best_streak: 2,
    xp: 3,
    hit_cap: false,
    ...p,
  }
}

describe('analítica do Infinito', () => {
  const rows = [
    play('ana', '2026-12-12', { rounds: 12, wins: 10, attempts_won: 40, best_streak: 7, xp: 10, hit_cap: true }),
    play('ana', '2026-12-10'),
    play('rui', '2026-12-11', { rounds: 2, wins: 0, attempts_won: 0, best_streak: 0, xp: 0 }),
    play('eva', '2026-12-03'), // período anterior
    play('eva', '2026-12-12', { game_id: 'vana-codigo' }), // outro jogo
    play('eva', '2026-12-12', { game_id: 'vana-sentinela' }), // jogo ainda sem Infinito
  ]
  const a = buildEndlessAnalytics(rows, NOW, 7)
  const v = a.games.find((g) => g.gameId === 'vantur')!

  test('só os jogos que já têm Infinito', () => {
    expect(a.games.map((g) => g.gameId)).toEqual(['vantur', 'vana-codigo', 'vana-trilha'])
    expect(a.games[1].players).toBe(1)
    expect(a.days).toHaveLength(7)
    expect(a.days[6]).toBe('2026-12-12')
  })

  test('totais do período e do anterior', () => {
    expect(v.players).toBe(2)
    expect(v.prevPlayers).toBe(1)
    expect(v.rounds).toBe(18)
    expect(v.prevRounds).toBe(4)
    expect(v.wins).toBe(13)
    expect(v.winRate).toBeCloseTo(13 / 18)
    expect(v.avgAttemptsPerWin).toBeCloseTo(52 / 13)
    expect(v.roundsPerPlayerDay).toBeCloseTo(18 / 3)
    expect(v.xp).toBe(13)
    expect(v.capDays).toBe(1)
    expect(v.playerDays).toBe(3)
    expect(v.returning).toBe(1)
  })

  test('por dia', () => {
    expect(v.dailyRounds.slice(-3)).toEqual([4, 2, 12])
    expect(v.dailyPlayers.slice(-3)).toEqual([1, 1, 1])
  })

  test('top pela maior sequência', () => {
    expect(v.top.map((p) => [p.userId, p.bestStreak, p.days])).toEqual([
      ['ana', 7, 2],
      ['rui', 0, 1],
    ])
  })

  test('sem dados', () => {
    const empty = buildEndlessAnalytics([], NOW, 30).games[0]
    expect(empty.players).toBe(0)
    expect(empty.winRate).toBeNull()
    expect(empty.top).toEqual([])
    expect(empty.dailyRounds).toHaveLength(30)
  })
})
