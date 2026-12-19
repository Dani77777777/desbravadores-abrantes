import { describe, expect, test } from 'bun:test'
import {
  clampSuggestionXp,
  questsFromVanaFile,
  sanitizeSuggestedQuest,
  suggestionRefusal,
  SUGGESTION_MAX_QUESTIONS,
} from './vana-quest-suggestions'

const q = { question_text: ' Quem construiu a arca? ', option_a: 'Noé', option_b: 'Moisés', option_c: 'David', option_d: 'Paulo', correct_option: 'a' }

describe('sugestões de VanaQuests', () => {
  test('só coordenação, dirigentes e desbravadores investidos', () => {
    expect(suggestionRefusal({ role: 'coordenador', is_invested: false })).toBeNull()
    expect(suggestionRefusal({ role: 'dirigente', is_invested: false })).toBeNull()
    expect(suggestionRefusal({ role: 'desbravador', is_invested: true })).toBeNull()
    expect(suggestionRefusal({ role: 'desbravador', is_invested: false })).toContain('investidos')
    expect(suggestionRefusal({ role: 'pais', is_invested: true })).not.toBeNull()
    expect(suggestionRefusal(null)).not.toBeNull()
  })

  test('normaliza a quest e as perguntas (como a app)', () => {
    const s = sanitizeSuggestedQuest({ title: '  A Arca  ', theme: 'tema-que-nao-existe', questions: [{ ...q, time_seconds: '500', points_multiplier: '9' }] })
    expect(s.title).toBe('A Arca')
    expect(s.theme).toBe('normal')
    expect(s.description).toBeNull()
    expect(s.questions[0]).toMatchObject({ question_text: 'Quem construiu a arca?', correct_option: 'A', time_seconds: 120, points_multiplier: 3, explanation: null })
  })

  test('recusa o que está incompleto, com a pergunta certa na mensagem', () => {
    expect(() => sanitizeSuggestedQuest({ title: ' ', questions: [q] })).toThrow('título')
    expect(() => sanitizeSuggestedQuest({ title: 'X', questions: [] })).toThrow('pelo menos uma')
    expect(() => sanitizeSuggestedQuest({ title: 'X', questions: [q, { ...q, option_c: '' }] })).toThrow('Pergunta 2')
    expect(() => sanitizeSuggestedQuest({ title: 'X', questions: [{ ...q, correct_option: 'E' }] })).toThrow('opção certa')
    expect(() => sanitizeSuggestedQuest({ title: 'X', questions: Array(SUGGESTION_MAX_QUESTIONS + 1).fill(q) })).toThrow('No máximo')
  })

  test('lê o .vana exportado pela app', () => {
    const raw = JSON.stringify({ formato: 'vana-local', versao: 1, tipo: 'quests', conteudo: [{ title: 'Natal', description: null, theme: 'natal', questions: [q] }] })
    const [quest] = questsFromVanaFile(raw)
    expect(quest).toMatchObject({ title: 'Natal', theme: 'natal' })
    expect(() => questsFromVanaFile('não é json')).toThrow('.vana')
    expect(() => questsFromVanaFile(JSON.stringify({ formato: 'vana-local', tipo: 'verses', conteudo: [] }))).toThrow('não tem VanaQuests')
  })

  test('XP escolhido por quem aprova fica entre 0 e 500', () => {
    expect(clampSuggestionXp('80')).toBe(80)
    expect(clampSuggestionXp(-5)).toBe(0)
    expect(clampSuggestionXp(9999)).toBe(500)
    expect(clampSuggestionXp('x')).toBe(50)
  })
})
