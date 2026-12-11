// Testes das regras puras do multiplicador de pontos. Correr com `bun test`.

import { describe, expect, test } from 'bun:test'
import {
  GAMES,
  defaultGameSetting,
  formatMultiplier,
  groupGamesByMode,
  multiplierStatus,
  normalizeGameSetting,
  normalizePointCampaign,
  resolveMultiplierWindow,
  type PointCampaign,
} from './games'

const NOW = new Date('2026-09-20T12:00:00Z')
const hours = (n: number) => new Date(NOW.getTime() + n * 3600_000).toISOString()

let seq = 0
function campaign(multiplier: number, from: number, to: number): PointCampaign {
  seq += 1
  return { id: `c${seq}`, game_id: 'vana-trilha', multiplier, starts_at: hours(from), ends_at: hours(to) }
}

describe('multiplierStatus', () => {
  test('sem campanhas os pontos são normais', () => {
    const s = multiplierStatus([], NOW)
    expect(s.state).toBe('off')
    expect(s.multiplier).toBe(1)
  })

  test('dentro da janela multiplica', () => {
    const s = multiplierStatus([campaign(2, -1, 5)], NOW)
    expect(s.state).toBe('active')
    expect(s.multiplier).toBe(2)
  })

  test('antes de começar ainda não multiplica', () => {
    const s = multiplierStatus([campaign(3, 2, 5)], NOW)
    expect(s.state).toBe('scheduled')
    expect(s.multiplier).toBe(1)
    expect(s.configured).toBe(3)
  })

  test('acabada a janela volta ao normal sem ninguém desligar', () => {
    const s = multiplierStatus([campaign(2, -5, -1)], NOW)
    expect(s.state).toBe('off')
    expect(s.multiplier).toBe(1)
  })

  test('em fila: a que decorre vale e as seguintes esperam', () => {
    const now = campaign(2, -1, 5)
    const next = campaign(3, 5, 10)
    const later = campaign(5, 20, 30)
    const s = multiplierStatus([later, now, next], NOW)
    expect(s.multiplier).toBe(2)
    expect(s.current?.id).toBe(now.id)
    expect(s.upcoming.map((c) => c.id)).toEqual([next.id, later.id])
    // Quando a primeira acaba, entra a seguinte.
    const after = multiplierStatus([later, now, next], new Date(hours(6)))
    expect(after.multiplier).toBe(3)
  })

  test('sobrepostas: vale a maior, não se somam', () => {
    const s = multiplierStatus([campaign(2, -1, 48), campaign(3, -0.5, 2)], NOW)
    expect(s.multiplier).toBe(3)
    expect(multiplierStatus([campaign(2, -1, 48), campaign(3, -0.5, 2)], new Date(hours(3))).multiplier).toBe(2)
  })

  test('sem campanhas carregadas (migração por correr) não rebenta', () => {
    expect(multiplierStatus(undefined, NOW).multiplier).toBe(1)
    expect(multiplierStatus(null, NOW).state).toBe('off')
  })
})

describe('normalizePointCampaign', () => {
  test('numeric da BD chega como texto', () => {
    const c = normalizePointCampaign({ id: 'x', game_id: 'vantur', multiplier: '1.50', starts_at: hours(0), ends_at: hours(1) })
    expect(c?.multiplier).toBe(1.5)
  })

  test('linhas inválidas são ignoradas e o teto é ×10', () => {
    expect(normalizePointCampaign({ id: 'x', game_id: 'vantur', multiplier: 1, starts_at: hours(0), ends_at: hours(1) })).toBeNull()
    expect(normalizePointCampaign({ id: 'x', game_id: 'vantur', multiplier: 99, starts_at: hours(0), ends_at: hours(1) })?.multiplier).toBe(10)
  })
})

describe('resolveMultiplierWindow', () => {
  test('sem data de início arranca agora', () => {
    const w = resolveMultiplierWindow(null, hours(24), NOW)
    expect('error' in w).toBe(false)
    if (!('error' in w)) expect(w.startsAt.getTime()).toBe(NOW.getTime())
  })

  test('data de início futura fica programada', () => {
    const w = resolveMultiplierWindow(hours(48), hours(72), NOW)
    if ('error' in w) throw new Error(w.error)
    expect(w.startsAt.toISOString()).toBe(hours(48))
    expect(w.endsAt.toISOString()).toBe(hours(72))
  })

  test('data de início que já passou conta como agora', () => {
    const w = resolveMultiplierWindow(hours(-3), hours(5), NOW)
    if ('error' in w) throw new Error(w.error)
    expect(w.startsAt.getTime()).toBe(NOW.getTime())
  })

  test('fim antes do início ou já passado é recusado', () => {
    expect('error' in resolveMultiplierWindow(hours(10), hours(5), NOW)).toBe(true)
    expect('error' in resolveMultiplierWindow(hours(10), hours(10), NOW)).toBe(true)
    expect('error' in resolveMultiplierWindow(null, hours(-1), NOW)).toBe(true)
    expect('error' in resolveMultiplierWindow(null, null, NOW)).toBe(true)
    expect('error' in resolveMultiplierWindow('lixo', hours(5), NOW)).toBe(true)
  })
})

describe('registo dos jogos', () => {
  test('formatMultiplier escreve como em português', () => {
    expect(formatMultiplier(2)).toBe('2')
    expect(formatMultiplier(1.5)).toBe('1,5')
  })

  test('os jogos ao vivo não contam como de um jogador', () => {
    const live = ['vana-quest', 'vana-words', 'vana-camp', 'vana-espada', 'vana-sketch', 'vana-coro']
    for (const id of live) {
      expect(GAMES.find((g) => g.id === id)?.singlePlayer).toBe(false)
    }
  })
})

describe('jogos-surpresa sem linha na BD', () => {
  test('o VanaCoro nasce escondido e só para a coordenação', () => {
    const s = defaultGameSetting('vana-coro')
    expect(s.allowed_roles).toEqual(['coordenador'])
    expect(s.hidden).toBe(true)
    expect(normalizeGameSetting('vana-coro', null).hidden).toBe(true)
  })

  test('os outros jogos continuam abertos a todos', () => {
    expect(defaultGameSetting('vantur').allowed_roles).toEqual(['desbravador', 'dirigente', 'coordenador'])
    expect(defaultGameSetting('vantur').hidden).toBe(false)
  })
})

describe('groupGamesByMode', () => {
  test('ao vivo primeiro, depois a solo, e cada jogo no grupo certo', () => {
    const groups = groupGamesByMode(GAMES)
    expect(groups.map((g) => g.mode.id)).toEqual(['ao-vivo', 'a-solo'])
    const solo = groups.find((g) => g.mode.id === 'a-solo')!.games.map((g) => g.id)
    const live = groups.find((g) => g.mode.id === 'ao-vivo')!.games.map((g) => g.id)
    expect(solo).toEqual(expect.arrayContaining(['vantur', 'vana-trilha', 'vana-codigo', 'vana-sentinela', 'vana-arca']))
    expect(live).toEqual(expect.arrayContaining(['vana-quest', 'vana-espada', 'vana-words', 'vana-sketch', 'vana-camp', 'vana-coro']))
    expect(solo.length + live.length).toBe(GAMES.length)
  })

  test('grupos vazios não aparecem e a ordem dentro do grupo mantém-se', () => {
    const only = groupGamesByMode([{ id: 'b', singlePlayer: true }, { id: 'a', singlePlayer: true }])
    expect(only.length).toBe(1)
    expect(only[0].games.map((g) => g.id)).toEqual(['b', 'a'])
  })
})
