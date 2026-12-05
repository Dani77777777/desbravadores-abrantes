import { describe, expect, test } from 'bun:test'
import { preorderStatus, supplierDifference, supplierShareCents } from './preorders'
import { movementSign, summarize, supplierHoldings, type CashMovement } from './cofre'

const NOW = Date.parse('2026-12-05T12:00:00Z')
const past = '2026-12-01T23:59:59Z'
const future = '2026-12-20T23:59:59Z'
const o = (status: string, paid: boolean, quantity = 1, product_id = 'p') => ({ product_id, status, paid_at: paid ? '2026-11-30T10:00:00Z' : null, quantity })

describe('preorderStatus', () => {
  test('aberta: conta unidades e não deixa encomendar', () => {
    const s = preorderStatus({ id: 'p', preorder_deadline: future }, [o('pending', false, 2), o('pending', true), o('refunded', true, 3), o('pending', true, 1, 'outro')], NOW)
    expect(s).toMatchObject({ total: 3, paid: 1, delivered: 0, unpaidOrders: 1, stage: 'open', canMarkOrdered: false, hidden: false })
  })

  test('prazo passado com reservas por pagar: ainda não se encomenda', () => {
    const s = preorderStatus({ id: 'p', preorder_deadline: past }, [o('pending', true), o('pending', false)], NOW)
    expect(s.stage).toBe('to_order')
    expect(s.canMarkOrdered).toBe(false)
  })

  test('prazo passado e tudo pago: pode encomendar', () => {
    const s = preorderStatus({ id: 'p', preorder_deadline: past }, [o('pending', true, 2), o('delivered', true)], NOW)
    expect(s.canMarkOrdered).toBe(true)
  })

  test('sem reservas não há nada para encomendar', () => {
    expect(preorderStatus({ id: 'p', preorder_deadline: past }, [], NOW).canMarkOrdered).toBe(false)
  })

  test('encomendado: "a entregar" até à última entrega, depois desaparece', () => {
    const ordered = { id: 'p', preorder_deadline: past, ordered_at: '2026-12-03T10:00:00Z' }
    const a = preorderStatus(ordered, [o('delivered', true, 4), o('pending', true, 2)], NOW)
    expect(a).toMatchObject({ total: 6, delivered: 4, stage: 'ordered', hidden: false, canMarkOrdered: false })
    const b = preorderStatus(ordered, [o('delivered', true, 4), o('delivered', true, 2), o('refunded', true)], NOW)
    expect(b).toMatchObject({ stage: 'done', hidden: true })
  })

  test('sem prazo (antigas): pode arrumar-se', () => {
    const s = preorderStatus({ id: 'p', preorder_deadline: null }, [o('delivered', true)], NOW)
    expect(s.stage).toBe('open')
    expect(s.canMarkOrdered).toBe(true)
  })
})

describe('divisão custo / margem', () => {
  test('igual a cofre_record_sale', () => {
    expect(supplierShareCents(300, 2, 640)).toBe(600)
    expect(supplierShareCents(300, 1, 250)).toBe(250) // nunca mais do que se pagou
    expect(supplierShareCents(0, 1, 320)).toBe(0)
    expect(supplierShareCents(300, 1, 0)).toBe(0)
  })

  test('diferença ao pagar o fornecedor', () => {
    expect(supplierDifference(900, 850)).toEqual({ toClubCents: 50, ownerExtraCents: 0 })
    expect(supplierDifference(700, 750)).toEqual({ toClubCents: 0, ownerExtraCents: 50 })
    expect(supplierDifference(900, 900)).toEqual({ toClubCents: 0, ownerExtraCents: 0 })
  })
})

const mv = (id: string, kind: CashMovement['kind'], amount: number, extra: Partial<CashMovement> = {}): CashMovement => ({
  id, kind, amount_eur: amount, reverses_id: null, created_at: '2026-12-05T10:00:00Z', occurred_on: '2026-12-05',
  method: 'numerario', holder_id: 'd', purchase_id: null, description: 'x', receipt_path: null, created_by: 'd', ...extra,
})

describe('Cofre com pré-vendas e passagens', () => {
  test('sinais novos (iguais a cofre_sign)', () => {
    expect(movementSign('passagem_entrada')).toBe(1)
    expect(movementSign('passagem_saida')).toBe(-1)
    expect(movementSign('pagamento_fornecedor')).toBe(-1)
    expect(movementSign('sobra_fornecedor')).toBe(1)
    expect(movementSign('estorno', 'pagamento_fornecedor')).toBe(1)
  })

  test('os totais do clube ignoram o fornecedor e as passagens', () => {
    const list = [
      mv('1', 'venda', 6, { pool: 'fornecedor', product_id: 'p' }),
      mv('2', 'venda', 0.4),
      mv('3', 'passagem_saida', 0.4, { transfer_id: 't' }),
      mv('4', 'passagem_entrada', 0.4, { transfer_id: 't', holder_id: 'i' }),
      mv('5', 'sobra_fornecedor', 0.5, { product_id: 'p' }),
    ]
    const t = summarize(list, new Map(list.map(m => [m.id, m])))
    expect(t.inCents).toBe(90)
    expect(t.outCents).toBe(0)
    expect(t.byKind.venda).toBe(40)
    expect(t.byKind.passagem_saida).toBe(-40)
  })

  test('dinheiro para o fornecedor por artigo e pessoa', () => {
    const list = [
      mv('1', 'venda', 6, { pool: 'fornecedor', product_id: 'p', holder_id: 'i' }),
      mv('2', 'venda', 3, { pool: 'fornecedor', product_id: 'p', holder_id: 'd' }),
      mv('3', 'pagamento_fornecedor', 9, { pool: 'fornecedor', product_id: 'p', holder_id: 'd' }),
      mv('4', 'venda', 0.2),
    ]
    const h = supplierHoldings(list, new Map(list.map(m => [m.id, m])))
    expect(h.get('p')?.get('i')).toBe(600)
    expect(h.get('p')?.get('d')).toBe(-600)
    expect(h.size).toBe(1)
  })
})
