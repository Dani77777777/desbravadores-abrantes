// A hora a que o VANTUR muda de dia. O `bun test` corre em UTC, como o servidor:
// com a meia-noite do servidor em vez da do clube, estes testes falham.
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { CLUBE } from '@/clube.config'
import { vanturDailyStart } from './vantur-server'

// [agora, início do dia do clube], em UTC
const CASOS: Record<string, [string, string, string][]> = {
  'Europe/Lisbon': [
    ['verão, 23:30: ainda é o dia que acaba', '2026-07-15T22:30:00Z', '2026-07-14T23:00:00Z'],
    ['verão, 00:30: já é o dia novo', '2026-07-15T23:30:00Z', '2026-07-15T23:00:00Z'],
    ['inverno, 23:30', '2026-01-15T23:30:00Z', '2026-01-15T00:00:00Z'],
    ['inverno, 00:30', '2026-01-16T00:30:00Z', '2026-01-16T00:00:00Z'],
  ],
  'Atlantic/Azores': [
    ['verão, 23:30', '2026-07-15T23:30:00Z', '2026-07-15T00:00:00Z'],
    ['verão, 00:30', '2026-07-16T00:30:00Z', '2026-07-16T00:00:00Z'],
    ['inverno, 23:30: ainda é o dia que acaba', '2026-01-16T00:30:00Z', '2026-01-15T01:00:00Z'],
    ['inverno, 00:30: já é o dia novo', '2026-01-16T01:30:00Z', '2026-01-16T01:00:00Z'],
  ],
}

afterEach(() => {
  setSystemTime()
})

test.each(CASOS[CLUBE.fuso] ?? [])('VANTUR muda de dia à meia-noite do clube (%s)', (_, agora, inicio) => {
  setSystemTime(new Date(agora))
  expect(vanturDailyStart()).toEqual(new Date(inicio))
})
