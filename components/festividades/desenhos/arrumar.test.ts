import { describe, expect, test } from 'bun:test'
import { arrumar, arrumarComDestaque } from './arrumar'

// Os espaços que o Mosaico usa: [formato, largura, altura, largura do título, altura do título, foto máxima]
const ESPACOS = [
  ['quadrado', 992, 762, 520, 345, 240],
  ['vertical', 1000, 1212, 640, 560, 330],
] as const

describe('arrumar', () => {
  for (const [nome, W, H, pw, ph, max] of ESPACOS) {
    test(`${nome}: de 1 a 150 pessoas, todas cabem sem se tocarem nem tapar o título`, () => {
      for (let n = 1; n <= 150; n++) {
        const r = arrumar(n, W, H, pw, ph, max)
        expect(r).not.toBeNull()
        const { d, pos, py } = r!
        expect(pos).toHaveLength(n)
        const erros = pos.filter(({ x, y }, i) => {
          const fora = x < -0.5 || y < -0.5 || x + d > W + 0.5 || y + d > H + 0.5
          const noTitulo = x + d > (W - pw) / 2 + 1 && x < (W + pw) / 2 - 1 && y + d > py + 1 && y < py + ph - 1
          const emCima = pos.slice(i + 1).some((q) => Math.abs(q.x - x) < d - 0.5 && Math.abs(q.y - y) < d - 0.5)
          return fora || noTitulo || emCima
        })
        expect({ n, erros }).toEqual({ n, erros: [] })
      }
    })
  }
})

describe('arrumarComDestaque', () => {
  for (const [nome, W, H, pw, ph, max] of ESPACOS) {
    test(`${nome}: todos cabem, por ordem e sem se tocarem, com a coordenação maior e em cima`, () => {
      for (const nc of [0, 1, 2, 3, 5, 8]) {
        for (const nd of [0, 1, 4, 9, 15]) {
          for (const nm of [0, 1, 2, 7, 20, 34, 60, 100]) {
            if (nc + nd === 0) continue
            const quem = { nc, nd, nm }
            const r = arrumarComDestaque(nc, nd, nm, W, H, pw, ph, max)
            expect({ ...quem, coube: r !== null }).toEqual({ ...quem, coube: true })
            const { pos, py } = r!
            expect({ ...quem, lugares: pos.length }).toEqual({ ...quem, lugares: nc + nd + nm })
            const erros = pos.filter(({ x, y, d }, i) => {
              const fora = x < -0.5 || y < -0.5 || x + d > W + 0.5 || y + d > H + 0.5
              const noTitulo = x + d > (W - pw) / 2 + 1 && x < (W + pw) / 2 - 1 && y + d > py + 1 && y < py + ph - 1
              const emCima = pos.slice(i + 1).some((q) => Math.hypot(q.x + q.d / 2 - x - d / 2, q.y + q.d / 2 - y - d / 2) < (q.d + d) / 2 - 0.5)
              return fora || noTitulo || emCima
            })
            expect({ ...quem, erros }).toEqual({ ...quem, erros: [] })
            const [c, dir, m] = [pos[0], pos[nc], pos[nc + nd]]
            if (nc && nd) expect(c.d >= dir.d && c.y < dir.y).toBe(true)
            if (nd && nm) expect(dir.d >= m.d && dir.y < m.y).toBe(true)
          }
        }
      }
    })
  }
})
