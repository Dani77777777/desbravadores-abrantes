import { expect, test } from 'bun:test'
import { ageAtNextBirthday, isBirthdayToday } from './birth-date'

const now = new Date(2026, 11, 17, 12)

test('idade que faz no próximo aniversário', () => {
  expect(ageAtNextBirthday('2014-12-17', now)).toBe(12) // é hoje
  expect(ageAtNextBirthday('2014-12-18', now)).toBe(12) // é amanhã
  expect(ageAtNextBirthday('2014-12-16', now)).toBe(13) // foi ontem: só para o ano
  expect(ageAtNextBirthday('2014-01-05', now)).toBe(13)
  expect(ageAtNextBirthday(null, now)).toBeNull()
})

test('só é hoje no próprio dia', () => {
  expect(isBirthdayToday('2014-12-17', now)).toBe(true)
  expect(isBirthdayToday('2014-12-18', now)).toBe(false)
  expect(isBirthdayToday('2014-11-17', now)).toBe(false)
  expect(isBirthdayToday(null, now)).toBe(false)
})
