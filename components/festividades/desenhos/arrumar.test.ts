import { describe, expect, test } from 'bun:test'
import { arrumar } from './arrumar'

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
