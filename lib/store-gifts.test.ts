import { describe, expect, test } from 'bun:test'
import { deliveredUnits, giftBuyerLabel, giftProgress, type GiftRecipient } from './store-gifts'
import { canSelfCancel } from './store-economy'
import { preorderStatus } from './preorders'

const unit = (purchase_id: string, delivered = false): GiftRecipient => ({
  id: crypto.randomUUID(), purchase_id, recipient_id: 'x', assigned_at: '2026-12-17T10:00:00Z',
  delivered_at: delivered ? '2026-12-18T10:00:00Z' : null,
})

describe('giftProgress', () => {
  test('separa por atribuir, por entregar e entregues', () => {
    const rows = [unit('a', true), unit('a'), unit('a'), unit('b', true)]
    expect(giftProgress({ id: 'a', quantity: 5 }, rows)).toEqual({ total: 5, delivered: 1, toDeliver: 2, toAssign: 2 })
    expect(giftProgress({ id: 'c' }, rows)).toEqual({ total: 1, delivered: 0, toDeliver: 0, toAssign: 1 })
  })
})

describe('o que quem ofereceu vê', () => {
  const gift = { id: 'a', is_gift: true, paid_at: '2026-12-17T10:00:00Z', quantity: 3 }
  test('contagem, sem nomes', () => {
    expect(giftBuyerLabel({ ...gift, status: 'pending', gift_delivered: 0 })).toBe('Pago · a direção escolhe quem recebe')
    expect(giftBuyerLabel({ ...gift, status: 'pending', gift_delivered: 2 })).toBe('Pago · 2 de 3 entregues')
    expect(giftBuyerLabel({ ...gift, status: 'delivered', gift_delivered: 3 })).toBe('Já entregues a desbravadores')
    expect(giftBuyerLabel({ ...gift, quantity: 1, status: 'delivered', gift_delivered: 1 })).toBe('Já entregue a um desbravador')
  })
  test('paga com Gold: cancela-se só antes da primeira entrega (igual a cancel_my_purchase)', () => {
    const gold = { ...gift, status: 'pending', amount_due_eur: 0 }
    expect(canSelfCancel({ ...gold, gift_delivered: 0 })).toBe(true)
    expect(canSelfCancel({ ...gold, gift_delivered: 1 })).toBe(false)
  })
})

describe('unidades entregues', () => {
  test('uma oferta conta o que já saiu; uma compra normal só quando fecha', () => {
    expect(deliveredUnits({ id: 'a', status: 'pending', quantity: 4, is_gift: true, gift_delivered: 3 })).toBe(3)
    expect(deliveredUnits({ id: 'a', status: 'pending', quantity: 4 })).toBe(0)
    expect(deliveredUnits({ id: 'a', status: 'delivered', quantity: 4 })).toBe(4)
  })
  test('entra na pré-venda: "a entregar" desce com cada oferta', () => {
    const s = preorderStatus({ id: 'p', ordered_at: '2026-12-10T10:00:00Z' }, [
      { product_id: 'p', status: 'pending', paid_at: '2026-12-01T10:00:00Z', quantity: 4, is_gift: true, gift_delivered: 3 },
      { product_id: 'p', status: 'delivered', paid_at: '2026-12-01T10:00:00Z', quantity: 2 },
    ])
    expect(s).toMatchObject({ total: 6, delivered: 5, stage: 'ordered' })
  })
})
