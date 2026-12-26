// =============================================
// Pré-vendas (artigos por encomenda) na gestão da Loja.
// Decisões de 2026-12-05 (supabase-migration-store-preorder-costs.sql):
//   - com custo e responsável, o custo de cada reserva paga fica para o
//     fornecedor e só a margem é do clube;
//   - "Encomendado" só depois do prazo e sem reservas por pagar;
//   - depois de encomendado o cartão passa a "A entregar X de Y" e desaparece
//     quando tudo estiver entregue.
// Valores em cêntimos inteiros (ver lib/cofre.ts).
// =============================================

import { deliveredUnits } from './store-gifts'

export interface PreorderProduct {
  id: string
  is_preorder?: boolean | null
  preorder_deadline?: string | null
  ordered_at?: string | null
}

export interface PreorderPurchase {
  product_id: string
  status: string
  paid_at?: string | null
  quantity?: number | null
  /** Para oferecer: pode ser entregue aos poucos (lib/store-gifts.ts). */
  is_gift?: boolean | null
  gift_delivered?: number | null
}

export type PreorderStage = 'open' | 'to_order' | 'ordered' | 'done'

export interface PreorderStatus {
  /** Unidades reservadas (sem as reembolsadas/canceladas). */
  total: number
  paid: number
  delivered: number
  /** Encomendas (não unidades) ainda por pagar. */
  unpaidOrders: number
  stage: PreorderStage
  /** O botão "Encomendado" aparece. */
  canMarkOrdered: boolean
  /** O cartão já não aparece na gestão (encomendado e tudo entregue). */
  hidden: boolean
}

const units = (orders: PreorderPurchase[]) => orders.reduce((acc, o) => acc + (o.quantity || 1), 0)

export function preorderStatus(product: PreorderProduct, purchases: PreorderPurchase[], now = Date.now()): PreorderStatus {
  const active = purchases.filter(o => o.product_id === product.id && o.status !== 'refunded')
  const total = units(active)
  const paid = units(active.filter(o => o.paid_at))
  const delivered = active.reduce((acc, o) => acc + deliveredUnits({ id: '', ...o }), 0)
  const unpaidOrders = active.filter(o => o.status === 'pending' && !o.paid_at).length
  const deadlinePassed = !product.preorder_deadline || new Date(product.preorder_deadline).getTime() <= now
  const ordered = !!product.ordered_at

  const stage: PreorderStage = ordered
    ? (delivered >= total ? 'done' : 'ordered')
    : deadlinePassed && product.preorder_deadline ? 'to_order' : 'open'

  return {
    total,
    paid,
    delivered,
    unpaidOrders,
    stage,
    canMarkOrdered: !ordered && deadlinePassed && unpaidOrders === 0 && total > 0,
    hidden: stage === 'done',
  }
}

/**
 * NÃO MUDAR sem mudar o SQL.
 * Parte de uma reserva paga que é para o fornecedor (igual a cofre_record_sale):
 * custo × quantidade, sem passar do que se pagou. O resto é margem do clube.
 */
export function supplierShareCents(costCents: number, quantity: number, amountDueCents: number): number {
  if (costCents <= 0 || amountDueCents <= 0) return 0
  return Math.min(costCents * Math.max(1, quantity), amountDueCents)
}

/** Diferença entre o que se pagou ao fornecedor e o que estava reservado. */
export function supplierDifference(reservedCents: number, paidCents: number): { toClubCents: number; ownerExtraCents: number } {
  return {
    toClubCents: Math.max(0, reservedCents - paidCents),
    ownerExtraCents: Math.max(0, paidCents - reservedCents),
  }
}
