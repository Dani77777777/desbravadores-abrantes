// Testes das regras puras do modo Infinito. Correr com `bun test`.

import { describe, expect, test } from 'bun:test'
import {
  VANTUR_DAILY_MODES,
  VANA_CODIGO_DAILY_MODES,
  applyCodigoEndlessGuess,
  normalizeCodigoGuess,
  pickCodigoEndlessCode,
  pickCodigoEndlessSecret,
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
      { game_id: 'vana-trilha', enabled: true, xp_per_win: 1, daily_cap_xp: 10 },
    ])
    expect(Object.keys(map)).toEqual(['vantur', 'vana-codigo'])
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

describe('VanaCódigo', () => {
  test('desbloqueio pelos três modos de hoje', () => {
    expect(endlessUnlock(['recruta', 'mestre'], VANA_CODIGO_DAILY_MODES).missing).toEqual(['explorador'])
  })

  test('segredo sem acentos, sem repetir', () => {
    expect(pickCodigoEndlessSecret(['Moisés', 'Jonas'], ['MOISES'])).toBe('JONAS')
    expect(pickCodigoEndlessSecret(['Sarça'], [])).toBe('SARCA')
    expect(pickCodigoEndlessSecret(['Noé', 'A-B'], [])).toBeNull()
  })

  test('código ao acaso, nunca o anterior', () => {
    for (let i = 0; i < 20; i++) expect(pickCodigoEndlessCode('morse', i / 20)).not.toBe('morse')
    expect(pickCodigoEndlessCode(null, 0)).toBe('morse')
    expect(pickCodigoEndlessCode(null, 0.9999)).toBe('atbash')
  })

  test('acertar ganha', () => {
    expect(applyCodigoEndlessGuess('JONAS', [], [], 'JONAS', 0).status).toBe('won')
  })

  test('falhar revela uma letra por resolver, nunca a última', () => {
    const r = applyCodigoEndlessGuess('JONAS', [], [], 'JOXXX', 0)
    expect(r.status).toBe('playing')
    expect(r.revealed).toEqual([2]) // J e O já estão certos
    const last = applyCodigoEndlessGuess('JONAS', ['JONAX'], [], 'JONAX', 0)
    expect(last.revealed).toEqual([]) // só falta uma letra
  })

  test('à 5.ª falha perde', () => {
    const four = ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD']
    expect(applyCodigoEndlessGuess('JONAS', four, [], 'EEEEE', 0.5).status).toBe('lost')
  })

  test('palpite tem de ter o tamanho certo', () => {
    expect(normalizeCodigoGuess('JONAS', 'jonas')).toBe('JONAS')
    expect(normalizeCodigoGuess('JONAS', 'JONA')).toBeNull()
    expect(normalizeCodigoGuess('JONAS', 'JON4S')).toBeNull()
  })
})
