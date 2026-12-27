import { describe, expect, test } from 'bun:test'
import { resumirDuelos, vemDoHub, type LoteDuelo } from './hub-vanaduelo'

const lote = (jogado_em: string, aplicados: number, ignorados: LoteDuelo['ignorados'] = []): LoteDuelo => ({ jogado_em, aplicados, ignorados })
const carla = { id: 'c', nome: 'Carla E.', motivo: 'Já não é desbravador nem dirigente.' }

describe('resumirDuelos', () => {
  test('sem lotes não há dias', () => expect(resumirDuelos([])).toEqual([]))

  test('junta por dia, do mais recente para o mais antigo', () => {
    const r = resumirDuelos([lote('2026-12-20T10:00:00Z', 2), lote('2026-12-22T10:00:00Z', 1), lote('2026-12-20T18:00:00Z', 3)])
    expect(r.map((d) => [d.dia, d.jogos, d.entradas])).toEqual([['2026-12-22', 1, 1], ['2026-12-20', 2, 5]])
  })

  test('o dia é o do clube, não o de Londres nem o do servidor', () => {
    // No verão, 23:30 UTC já é o dia seguinte em Lisboa.
    expect(resumirDuelos([lote('2027-07-10T23:30:00Z', 1)])[0].dia).toBe('2027-07-11')
    expect(resumirDuelos([lote('2027-01-10T23:30:00Z', 1)])[0].dia).toBe('2027-01-10')
  })

  test('quem ficou de fora aparece uma vez por motivo, com o número de jogos', () => {
    const outro = { ...carla, motivo: 'A conta já não existe neste site.' }
    const r = resumirDuelos([lote('2026-12-20T10:00:00Z', 1, [carla]), lote('2026-12-20T11:00:00Z', 1, [carla, outro])])
    expect(r[0].ignorados).toEqual([{ ...carla, vezes: 2 }, { ...outro, vezes: 1 }])
  })
})

describe('vemDoHub', () => {
  test('jogos nacionais e VanaDuelo, com ou sem a data', () => {
    expect(vemDoHub('VanaQuest nacional — Camporee (1.º lugar)')).toBe(true)
    expect(vemDoHub('VanaDuelo (1.º lugar)')).toBe(true)
    expect(vemDoHub('VanaDuelo (12.º lugar) (jogado a 05/01/2026)')).toBe(true)
  })
  test('prémios nacionais', () => {
    expect(vemDoHub('Prémio nacional — Camporee 2027: Melhor espírito de equipa')).toBe(true)
    expect(vemDoHub('Prémio de participação')).toBe(false)
  })
  test('os jogos do clube e o vazio, não', () => {
    for (const d of ['VanaQuest — Quest (1.º lugar)', 'VanaArca: prémio', 'VanaDuelo', '', null, undefined]) expect(vemDoHub(d)).toBe(false)
  })
})
