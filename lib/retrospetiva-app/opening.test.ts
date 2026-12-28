import { describe, expect, test } from 'bun:test'
import { openingWait, watchOpening } from './opening'

describe('openingWait', () => {
  test('na primeira vez, conforme o PC', () => {
    expect(openingWait({ cores: 16, memoryGb: 16 })).toBe(15_000)
    expect(openingWait({ cores: 16, memoryGb: 8 })).toBe(25_000)
    expect(openingWait({ cores: 4, memoryGb: 16 })).toBe(25_000)
    expect(openingWait({ cores: 8 })).toBe(15_000)
  })
  test('depois, o dobro do que demorou, com limites', () => {
    expect(openingWait({ cores: 4, lastMs: 12_000 })).toBe(24_000)
    expect(openingWait({ cores: 4, lastMs: 900 })).toBe(10_000)
    expect(openingWait({ cores: 16, lastMs: 90_000 })).toBe(60_000)
  })
})

describe('watchOpening', () => {
  const run = async (events: [number, 'blur' | 'focus' | 'abort'][], waitMs = 200) => {
    const target = new EventTarget()
    const controller = new AbortController()
    const start = performance.now()
    for (const [at, type] of events) setTimeout(() => (type === 'abort' ? controller.abort() : target.dispatchEvent(new Event(type))), at)
    const result = await watchOpening(target, waitMs, controller.signal, 40)
    return { ...result, took: performance.now() - start }
  }

  test('sem app: só desiste ao fim do tempo', async () => {
    const r = await run([])
    expect(r.opened).toBe(false)
    expect(r.took).toBeGreaterThanOrEqual(190)
  })
  test('abre sem pergunta, devagar: mede o tempo', async () => {
    const r = await run([[100, 'blur']])
    expect(r.opened).toBe(true)
    expect(r.ms).toBeGreaterThanOrEqual(90)
    expect(r.took).toBeLessThan(180)
  })
  test('com pergunta: espera pela janela e só conta a partir da resposta', async () => {
    const r = await run([[5, 'blur'], [150, 'focus'], [300, 'blur']])
    expect(r.opened).toBe(true)
    expect(r.took).toBeGreaterThanOrEqual(290)
    expect(r.ms).toBeLessThan(220)
  })
  test('com pergunta mas sem se ver a janela: não diz que falta instalar', async () => {
    expect(await run([[5, 'blur'], [20, 'focus']])).toMatchObject({ opened: true, ms: null })
  })
  test('desistir acaba logo', async () => {
    expect((await run([[30, 'abort']])).took).toBeLessThan(150)
  })
})
