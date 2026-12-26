import { describe, expect, test } from 'bun:test'
import { FESTIVIDADES, anoDaFestividade, assinaturaDoClube, festividadeAtual, festividadeSeguinte, festividadesEm, mensagemPadrao, nomeDaFamilia, saudacao } from './epoca'
import { CLUBE } from '@/clube.config'

const natal = FESTIVIDADES.find((f) => f.id === 'natal')!
const anoNovo = FESTIVIDADES.find((f) => f.id === 'ano-novo')!
const atual = (iso: string) => festividadeAtual(new Date(iso))?.id ?? null

describe('festividadeAtual', () => {
  test('o Natal vai de 20 a 26 de dezembro, à meia-noite de Lisboa', () => {
    expect(atual('2026-12-19T23:59:59Z')).toBeNull()
    expect(atual('2026-12-20T00:00:00Z')).toBe('natal')
    expect(atual('2026-12-26T23:59:59Z')).toBe('natal')
    expect(atual('2026-12-27T00:00:00Z')).toBeNull()
  })
  test('o Ano Novo vai de 28 de dezembro a 3 de janeiro, e atravessa a passagem de ano', () => {
    expect(atual('2026-12-27T23:59:59Z')).toBeNull()
    expect(atual('2026-12-28T00:00:00Z')).toBe('ano-novo')
    expect(atual('2026-12-31T23:59:59Z')).toBe('ano-novo')
    expect(atual('2027-01-01T00:00:00Z')).toBe('ano-novo')
    expect(atual('2027-01-03T23:59:59Z')).toBe('ano-novo')
    expect(atual('2027-01-04T00:00:00Z')).toBeNull()
  })
  test('no resto do ano não há nada', () => {
    expect(atual('2027-07-15T12:00:00Z')).toBeNull()
  })
  test('os períodos nunca se sobrepõem nos próximos 10 anos', () => {
    for (let d = Date.UTC(2026, 11, 1, 12); d < Date.UTC(2037, 0, 31); d += 86400000) {
      expect(festividadesEm(new Date(d)).length).toBeLessThanOrEqual(1)
    }
  })
})

describe('anoDaFestividade', () => {
  const ano = (iso: string) => anoDaFestividade(anoNovo, new Date(iso))
  test('no Ano Novo é sempre o ano que entra', () => {
    expect(ano('2026-12-24T12:00:00Z')).toBe(2027)
    expect(ano('2026-12-28T00:00:00Z')).toBe(2027)
    expect(ano('2026-12-31T23:59:59Z')).toBe(2027)
    expect(ano('2027-01-01T00:00:00Z')).toBe(2027)
    expect(ano('2027-01-03T23:59:59Z')).toBe(2027)
  })
  test('a partir de 4 de janeiro passa para o seguinte', () => {
    expect(ano('2027-01-04T00:00:00Z')).toBe(2028)
    expect(ano('2027-07-15T12:00:00Z')).toBe(2028)
  })
  test('no Natal é o ano do próprio Natal', () => {
    expect(anoDaFestividade(natal, new Date('2026-12-26T12:00:00Z'))).toBe(2026)
    expect(anoDaFestividade(natal, new Date('2026-12-27T12:00:00Z'))).toBe(2027)
  })
})

test('a Gestão abre na que está em curso ou na próxima', () => {
  expect(festividadeSeguinte(new Date('2026-12-24T12:00:00Z')).id).toBe('natal')
  expect(festividadeSeguinte(new Date('2026-12-27T12:00:00Z')).id).toBe('ano-novo')
  expect(festividadeSeguinte(new Date('2027-01-02T12:00:00Z')).id).toBe('ano-novo')
  expect(festividadeSeguinte(new Date('2027-01-04T12:00:00Z')).id).toBe('natal')
})

test('textos', () => {
  expect(saudacao(natal, 2026)).toBe('Feliz Natal!')
  expect(saudacao(anoNovo, 2027)).toBe('Feliz 2027!')
  expect(assinaturaDoClube(anoNovo, 2027)).toBe(`Os ${CLUBE.nome} desejam-te um feliz 2027!`)
  expect(mensagemPadrao(anoNovo, 2027, anoNovo.frases[0], 'Rita Sousa')).toBe('🎆 Feliz 2027!\n\n«O Senhor te abençoe e te guarde.» (Números 6:24)\n\nRita Sousa')
})

test('nomeDaFamilia não repete «Família»', () => {
  expect(nomeDaFamilia('Família Pereira')).toBe('Família Pereira')
  expect(nomeDaFamilia('familia Pereira')).toBe('familia Pereira')
  expect(nomeDaFamilia(' Pereira ')).toBe('Família Pereira')
  expect(nomeDaFamilia('Os Pereiras')).toBe('Os Pereiras')
})
