// Analítica do modo Infinito (aba "Jogos" do painel de gestão).
// Lê as linhas de `endless_plays` (supabase-migration-modo-infinito.sql): uma por
// jogo + pessoa + dia do clube. À parte de game_plays, para não misturar as
// muitas rondas do Infinito com as médias do desafio diário. Sem React nem Supabase.

import { lisbonDateString } from '@/utils/vana-codigo/day'
import { lastDays } from '@/utils/game-analytics'
import { ENDLESS_READY_GAMES, type EndlessGameId } from '@/utils/endless'

export type EndlessPlay = {
  game_id: string
  user_id: string
  play_date: string // YYYY-MM-DD (Lisboa)
  rounds: number
  wins: number
  attempts_won: number
  best_streak: number
  xp: number
  hit_cap: boolean
}

export type EndlessTopPlayer = {
  userId: string
  /** Maior sequência no período. */
  bestStreak: number
  rounds: number
  wins: number
  days: number
}

export type EndlessGameStats = {
  gameId: EndlessGameId
  players: number
  prevPlayers: number
  rounds: number
  prevRounds: number
  wins: number
  /** Vitórias / rondas (0–1), null sem rondas. */
  winRate: number | null
  /** Tentativas por ronda ganha. */
  avgAttemptsPerWin: number | null
  /** Rondas por pessoa em cada dia em que jogou. */
  roundsPerPlayerDay: number | null
  /** XP dado no período (só XP: o Infinito nunca dá Gold). */
  xp: number
  /** Dias-pessoa em que alguém chegou ao máximo de XP do dia. */
  capDays: number
  /** Dias-pessoa com pelo menos uma ronda. */
  playerDays: number
  /** Pessoas que voltaram ao Infinito em 2 ou mais dias. */
  returning: number
  /** Rondas por dia (alinhado com `days`). */
  dailyRounds: number[]
  /** Jogadores por dia (alinhado com `days`). */
  dailyPlayers: number[]
  /** Maiores sequências do período (top 5). */
  top: EndlessTopPlayer[]
}

export type EndlessAnalytics = {
  periodDays: number
  days: string[]
  games: EndlessGameStats[]
}

function ratio(a: number, b: number): number | null {
  return b ? a / b : null
}

function sum(list: EndlessPlay[], key: 'rounds' | 'wins' | 'attempts_won' | 'xp'): number {
  return list.reduce((s, r) => s + (r[key] ?? 0), 0)
}

/** O período (7 ou 30 dias, com hoje), com os jogadores e as rondas do período anterior para comparar. */
export function buildEndlessAnalytics(rows: EndlessPlay[], now: Date = new Date(), periodDays: number = 7): EndlessAnalytics {
  const today = lisbonDateString(now)
  const days = lastDays(today, periodDays)
  const daySet = new Set(days)
  const prevDays = new Set(lastDays(today, periodDays, periodDays))

  const games = ENDLESS_READY_GAMES.map((gameId): EndlessGameStats => {
    const all = rows.filter((r) => r.game_id === gameId && r.rounds > 0)
    const week = all.filter((r) => daySet.has(r.play_date))
    const prev = all.filter((r) => prevDays.has(r.play_date))

    const rounds = sum(week, 'rounds')
    const wins = sum(week, 'wins')

    const byUser = new Map<string, EndlessPlay[]>()
    for (const r of week) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, [])
      byUser.get(r.user_id)!.push(r)
    }

    const top: EndlessTopPlayer[] = [...byUser.entries()]
      .map(([userId, list]) => ({
        userId,
        bestStreak: Math.max(0, ...list.map((r) => r.best_streak ?? 0)),
        rounds: sum(list, 'rounds'),
        wins: sum(list, 'wins'),
        days: new Set(list.map((r) => r.play_date)).size,
      }))
      .sort((a, b) => b.bestStreak - a.bestStreak || b.wins - a.wins || a.rounds - b.rounds)
      .slice(0, 5)

    return {
      gameId,
      players: byUser.size,
      prevPlayers: new Set(prev.map((r) => r.user_id)).size,
      rounds,
      prevRounds: sum(prev, 'rounds'),
      wins,
      winRate: ratio(wins, rounds),
      avgAttemptsPerWin: ratio(sum(week, 'attempts_won'), wins),
      roundsPerPlayerDay: ratio(rounds, week.length),
      xp: sum(week, 'xp'),
      capDays: week.filter((r) => r.hit_cap).length,
      playerDays: week.length,
      returning: [...byUser.values()].filter((list) => new Set(list.map((r) => r.play_date)).size >= 2).length,
      dailyRounds: days.map((d) => sum(week.filter((r) => r.play_date === d), 'rounds')),
      dailyPlayers: days.map((d) => new Set(week.filter((r) => r.play_date === d).map((r) => r.user_id)).size),
      top,
    }
  })

  return { periodDays, days, games }
}
