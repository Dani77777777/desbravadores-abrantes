import { expect, test } from 'bun:test'
import {
  buildAwards,
  buildGameAwards,
  buildRetroSlides,
  isoToLisbonLocal,
  lisbonLocalToIso,
  retroFileName,
  shortName,
  type SeasonHighlights,
} from './ranking-seasons'

test('hora de Lisboa → UTC (inverno e verão)', () => {
  expect(lisbonLocalToIso('2027-01-01', '00:00')).toBe('2027-01-01T00:00:00.000Z')
  expect(lisbonLocalToIso('2027-07-01', '00:00')).toBe('2027-06-30T23:00:00.000Z')
  // Dia da mudança para a hora de verão (29/03/2026, 01:00 → 02:00)
  expect(lisbonLocalToIso('2026-03-29', '03:00')).toBe('2026-03-29T02:00:00.000Z')
  expect(lisbonLocalToIso('2026-03-29', '00:30')).toBe('2026-03-29T00:30:00.000Z')
})

test('UTC → hora de Lisboa', () => {
  expect(isoToLisbonLocal('2027-01-01T00:00:00.000Z')).toEqual({ date: '2027-01-01', time: '00:00' })
  expect(isoToLisbonLocal('2027-06-30T23:00:00.000Z')).toEqual({ date: '2027-07-01', time: '00:00' })
})

test('datas inválidas', () => {
  expect(lisbonLocalToIso('2027-13-01', '00:00')).toBeNull()
  expect(lisbonLocalToIso('2027-01-01', '24:00')).toBeNull()
  expect(lisbonLocalToIso('', '')).toBeNull()
})

const p = (name: string) => ({ user_id: name, name, avatar_url: null })
const top = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ ...p(`M${i + 1}`), season_xp: 100 - i, gold: 0, score: 100 - i, rank: i + 1 }))

test('sem dados: só a capa', () => {
  expect(buildRetroSlides({}, 'post').map((s) => s.kind)).toEqual(['cover'])
})

test('destaques sem dados não aparecem', () => {
  const h: SeasonHighlights = {
    most_plays: { ...p('Ana'), count: 0 },
    daily_streak: { ...p('Ana'), days: 1, from: '2026-01-01', to: '2026-01-01' },
    weekly_questions: null,
    attendance: { ...p('Bruno'), count: 12 },
  }
  expect(buildAwards(h).map((a) => a.key)).toEqual(['attendance'])
})

test('carrossel: divide os cartões pelo formato', () => {
  const games = ['vantur', 'vana-codigo', 'vana-trilha', 'vana-sentinela', 'vana-arca', 'vana-quest', 'vana-words'].map((g, i) => ({
    game_id: g, label: g, kind: 'solo' as const, plays: 50 - i, players: 3, top: { ...p('Ana'), count: 10 },
  }))
  const h: SeasonHighlights = {
    top: top(10),
    games,
    club: { members: 10, xp_earned: 5000, gold_earned: 0, plays: 300, purchases: 0, items: 0, attendances: 40, events: 8 },
    family: { family_id: 'f', name: 'Silva', average: 80, total: 160, members_count: 2, members: [] },
    best_by_section: [{ ...p('Ana'), section: 'rebentos', score: 90, season_xp: 90 }],
  }
  const post = buildRetroSlides(h, 'post')
  expect(post.map((s) => s.kind)).toEqual(['cover', 'top10', 'club', 'awards', 'awards', 'family', 'sections'])
  const story = buildRetroSlides(h, 'story')
  expect(story.map((s) => s.kind)).toEqual(['cover', 'top10', 'club', 'awards', 'awards', 'family', 'sections'])
  const storyGames = story.filter((s) => s.kind === 'awards')
  expect(storyGames.map((s) => (s.kind === 'awards' ? s.awards.length : 0))).toEqual([6, 1])
  const club = post.find((s) => s.kind === 'club')
  expect(club && club.kind === 'club' ? club.stats.map((x) => x.label) : []).toEqual([
    'XP ganho', 'Partidas jogadas', 'Presenças em eventos', 'Membros no ranking',
  ])
})

test('jogos: só com 5 ou mais partidas de quem jogou mais', () => {
  const h: SeasonHighlights = {
    games: [
      { game_id: 'a', label: 'A', kind: 'solo', plays: 9, players: 2, top: { ...p('Ana'), count: 5 } },
      { game_id: 'b', label: 'B', kind: 'live', plays: 0, players: 0, top: { ...p('Ana'), count: 0 } },
      { game_id: 'camp', label: 'VanaCamp', kind: 'live', plays: 1, players: 1, top: { ...p('Ana'), count: 1 } },
      { game_id: 'espada', label: 'VanaEspada', kind: 'live', plays: 12, players: 6, top: { ...p('Rui'), count: 4 } },
    ],
  }
  expect(buildGameAwards(h).map((a) => a.title)).toEqual(['A'])
})

test('nomes e ficheiros', () => {
  expect(shortName('Ana Maria Silva Costa')).toBe('Ana Costa')
  expect(shortName('Ana')).toBe('Ana')
  expect(shortName(null)).toBe('Membro')
  expect(retroFileName(2026, 'story', 0)).toBe('retrospetiva-2026-story-01.png')
})
