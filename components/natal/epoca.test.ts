import { describe, expect, test } from 'bun:test'
import { natalAtual } from './epoca'

describe('natalAtual', () => {
  test('liga à meia-noite de 1 de dezembro em Lisboa', () => {
    expect(natalAtual(new Date('2026-11-30T23:59:59Z'))).toBeNull()
    expect(natalAtual(new Date('2026-12-01T00:00:00Z'))).toBe(2026)
  })
  test('atravessa o ano novo como o mesmo Natal', () => {
    expect(natalAtual(new Date('2026-12-31T23:59:59Z'))).toBe(2026)
    expect(natalAtual(new Date('2027-01-06T23:59:59Z'))).toBe(2026)
  })
  test('desliga depois do Dia de Reis e volta no ano seguinte', () => {
    expect(natalAtual(new Date('2027-01-07T00:00:00Z'))).toBeNull()
    expect(natalAtual(new Date('2027-07-15T12:00:00Z'))).toBeNull()
    expect(natalAtual(new Date('2027-12-24T12:00:00Z'))).toBe(2027)
  })
})
