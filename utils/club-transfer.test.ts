import { describe, expect, test } from 'bun:test'
import {
  activeMembers, canLeave, groupTransfers, historyLabel, joinNames, levelOf, needsAccountCheck, openToFormerMember, splitFormerMembers, totalAfter, waitsForClub, type ClubTransfer,
} from './club-transfer'
import { vemDoHub } from './hub-vanaduelo'

const pedido = (p: Partial<ClubTransfer> = {}): ClubTransfer => ({
  id: 'x', sentido: 'entrada', estado: 'por_decidir', nome: 'Ana C.', classe: 'exploradores', outro_clube: 'Clube X', motivo: null,
  criado_em: '2027-02-01T10:00:00Z', decidido_em: null, concluido_em: null, user_id: null, conta_nome: null, conta_confirmada: false,
  proprio: false, pendencias: [], valores: { xp_total: 12000, xp_epoca: 5000, gold: 500, gold_epoca: 200 }, xp_convertido: 4000, gold_eur: 5, ...p,
})

test('quem mudou de clube sai das listas', () => {
  const todos = [{ id: 1, role: 'desbravador' }, { id: 2, role: 'antigo' }, { id: 3, role: 'coordenador' }, { id: 4 }]
  expect(activeMembers(todos).map((m) => m.id)).toEqual([1, 3, 4])
  expect(splitFormerMembers(todos).former.map((m) => m.id)).toEqual([2])
  expect(activeMembers(null)).toEqual([])
})

test('a conta arquivada só abre o necessário', () => {
  for (const p of ['/mudou-de-clube', '/oauth/consent', '/login', '/login/reset-password', '/auth/callback', '/api/hub/clube']) expect(openToFormerMember(p)).toBe(true)
  for (const p of ['/', '/admin', '/profile', '/jogos/vantur', '/loginx', '/mudou-de-clube-2', '/api/family-accounts']) expect(openToFormerMember(p)).toBe(false)
})

describe('contas', () => {
  test('o nível nunca desce', () => {
    expect(levelOf(totalAfter(pedido()))).toBe(13)
    expect(totalAfter(pedido({ valores: { xp_total: 5000, xp_epoca: 5000, gold: 0, gold_epoca: 0 }, xp_convertido: 6250 }))).toBe(6250)
    expect(levelOf(0)).toBe(1)
    expect(levelOf(-5)).toBe(1)
  })
  test('só as pendências que impedem travam a saída', () => {
    const quotas = { tipo: 'quotas', impede: false, aba: 'quotas', texto: '' }
    expect(canLeave(pedido({ sentido: 'saida', pendencias: [quotas] }))).toBe(true)
    expect(canLeave(pedido({ sentido: 'saida', pendencias: [quotas, { ...quotas, impede: true }] }))).toBe(false)
  })
  test('conta com outro nome', () => {
    expect(needsAccountCheck(pedido({ estado: 'aceite', user_id: 'u' }))).toBe(true)
    expect(needsAccountCheck(pedido({ estado: 'aceite', user_id: 'u', conta_confirmada: true }))).toBe(false)
    expect(needsAccountCheck(pedido({ estado: 'aceite' }))).toBe(false)
  })
})

describe('família', () => {
  const mae = pedido({ id: '1', grupo: 'g', nome: 'Marta E.' })
  const rita = pedido({ id: '2', grupo: 'g', nome: 'Rita E.' })
  test('as pessoas do mesmo pedido ficam juntas', () => {
    const grupos = groupTransfers([mae, pedido({ id: '3', grupo: 'h' }), rita, pedido({ id: '4' })])
    expect(grupos.map((g) => g.map((t) => t.id))).toEqual([['1', '2'], ['3'], ['4']])
  })
  test('uma conta por confirmar põe o pedido à espera do clube', () => {
    const aceite = { estado: 'aceite' as const, user_id: 'u' }
    expect(waitsForClub([{ ...mae, ...aceite, conta_confirmada: true }, { ...rita, ...aceite }])).toBe(true)
    expect(waitsForClub([{ ...mae, ...aceite, conta_confirmada: true }])).toBe(false)
    expect(waitsForClub([mae])).toBe(true)
  })
  test('nomes', () => {
    expect(joinNames(['Ana'])).toBe('Ana')
    expect(joinNames(['Ana', 'Rui', 'Eva'])).toBe('Ana, Rui e Eva')
  })
})

test('histórico', () => {
  expect(historyLabel(pedido({ sentido: 'saida', estado: 'concluida' }))).toBe('Foi para Clube X')
  expect(historyLabel(pedido({ estado: 'recusada' }))).toBe('Não veio de Clube X: recusado')
})

test('a Auditoria mostra o Hub Nacional como autor das duas linhas', () => {
  expect(vemDoHub('Transferência de clube: foi para Clube X')).toBe(true)
  expect(vemDoHub('Transferência de clube: veio de Clube X (épocas anteriores)')).toBe(true)
  expect(vemDoHub('Transferência para Ana')).toBe(false)
})
