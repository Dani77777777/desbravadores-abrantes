// Testes das regras puras do modo Infinito. Correr com `bun test`.

import { describe, expect, test } from 'bun:test'
import {
  VANTUR_DAILY_MODES,
  applyVanturEndlessGuess,
  buildEndlessSettingsMap,
  defaultEndlessSetting,
  endlessRewardLabel,
  endlessUnlock,
  endlessXpForWin,
  normalizeEndlessSetting,
  pickVanturEndlessWord,
  validateEndlessInput,
} from './endless'

describe('definições', () => {
  test('sem linha: ligado, 1 XP, máximo 10', () => {
    expect(normalizeEndlessSetting('vantur', null)).toEqual({
      game_id: 'vantur',
      enabled: true,
      xp_per_win: 1,
      daily_cap_xp: 10,
    })
  })

  test('mapa só com os jogos já feitos', () => {
    const map = buildEndlessSettingsMap([
      { game_id: 'vantur', enabled: false, xp_per_win: 2, daily_cap_xp: 6 },
      { game_id: 'vana-codigo', enabled: true, xp_per_win: 1, daily_cap_xp: 10 },
    ])
    expect(Object.keys(map)).toEqual(['vantur'])
    expect(map.vantur).toEqual({ game_id: 'vantur', enabled: false, xp_per_win: 2, daily_cap_xp: 6 })
  })

  test('valida os números do formulário', () => {
    expect(validateEndlessInput({ enabled: true, xp_per_win: 1, daily_cap_xp: 10 }).value).toEqual({
      enabled: true,
      xp_per_win: 1,
      daily_cap_xp: 10,
    })
    expect(validateEndlessInput({ enabled: true, xp_per_win: 1.5, daily_cap_xp: 10 }).error).toBeDefined()
    expect(validateEndlessInput({ enabled: true, xp_per_win: 21, daily_cap_xp: 10 }).error).toBeDefined()
    expect(validateEndlessInput({ enabled: true, xp_per_win: 1, daily_cap_xp: -1 }).error).toBeDefined()
  })

  test('texto do prémio', () => {
    expect(endlessRewardLabel(defaultEndlessSetting('vantur'))).toBe('1 XP por vitória · máx. 10 XP por dia')
    expect(endlessRewardLabel({ ...defaultEndlessSetting('vantur'), xp_per_win: 0 })).toBe('Sem pontos, só pelo recorde')
  })
})

describe('XP por vitória', () => {
  const s = defaultEndlessSetting('vantur')

  test('1 XP até ao máximo do dia', () => {
    expect(endlessXpForWin(0, s)).toBe(1)
    expect(endlessXpForWin(9, s)).toBe(1)
    expect(endlessXpForWin(10, s)).toBe(0)
    expect(endlessXpForWin(15, s)).toBe(0)
  })

  test('nunca passa do máximo', () => {
    expect(endlessXpForWin(9, { ...s, xp_per_win: 3 })).toBe(1)
  })

  test('desligado não paga', () => {
    expect(endlessXpForWin(0, { ...s, enabled: false })).toBe(0)
  })
})

describe('desbloqueio', () => {
  test('só depois dos três desafios do dia', () => {
    expect(endlessUnlock(['solo', 'mix'], VANTUR_DAILY_MODES)).toEqual({ unlocked: false, missing: ['plex'] })
    expect(endlessUnlock(['plex', 'solo', 'mix'], VANTUR_DAILY_MODES)).toEqual({ unlocked: true, missing: [] })
    expect(endlessUnlock([], VANTUR_DAILY_MODES).missing).toEqual(['solo', 'mix', 'plex'])
  })
})

describe('VANTUR', () => {
  test('escolhe uma palavra de 5 letras que não seja do dia', () => {
    expect(pickVanturEndlessWord(['Jesus', 'Moisés', 'Jonas'], ['JESUS'])).toBe('Jonas')
    expect(pickVanturEndlessWord(['Abel', 'Noé'], [])).toBeNull()
    expect(pickVanturEndlessWord(['ARCA!', 'Sarça'], [])).toBe('Sarça')
  })

  test('acertar ganha a ronda', () => {
    expect(applyVanturEndlessGuess('Moisés', ['PEDRO'], 'moises')).toEqual({
      attempts: ['PEDRO', 'MOISES'],
      status: 'won',
    })
  })

  test('à 6.ª tentativa errada perde', () => {
    const five = ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD', 'EEEEE']
    expect(applyVanturEndlessGuess('JESUS', five.slice(0, 4), 'PEDRO').status).toBe('playing')
    expect(applyVanturEndlessGuess('JESUS', five, 'PEDRO').status).toBe('lost')
    expect(applyVanturEndlessGuess('JESUS', five, 'JESUS').status).toBe('won')
  })
})
