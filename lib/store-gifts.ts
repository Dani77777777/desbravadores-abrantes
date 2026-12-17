// =============================================
// Compras para oferecer (supabase-migration-store-gifts.sql, decisões de 2026-12-17).
//   - quem compra paga como sempre; a coordenação escolhe o desbravador;
//   - atribuir e entregar são passos separados, por unidade;
//   - quem ofereceu só sabe quantas unidades já foram entregues, nunca a quem.
// =============================================

/** Linha de store_gift_recipients: uma unidade atribuída (só a coordenação real as lê). */
export interface GiftRecipient {
  id: string
  purchase_id: string
  /** null: a conta de quem recebeu foi apagada. */
  recipient_id: string | null
  assigned_at: string
  delivered_at: string | null
}

export interface GiftOrder {
  id: string
  status?: string
  paid_at?: string | null
  quantity?: number | null
  is_gift?: boolean | null
  gift_delivered?: number | null
}

export interface GiftProgress {
  total: number
  /** Unidades sem ninguém escolhido. */
  toAssign: number
  /** Unidades com alguém escolhido, ainda por entregar. */
  toDeliver: number
  delivered: number
}

/** Em que ponto está uma oferta, para a gestão. */
export function giftProgress(order: GiftOrder, recipients: GiftRecipient[]): GiftProgress {
  const mine = recipients.filter(r => r.purchase_id === order.id)
  const total = order.quantity || 1
  const delivered = mine.filter(r => r.delivered_at).length
  return { total, delivered, toDeliver: mine.length - delivered, toAssign: Math.max(0, total - mine.length) }
}

/** Unidades já entregues de uma encomenda: as ofertas podem ser entregues aos poucos. */
export const deliveredUnits = (order: GiftOrder) =>
  order.status === 'delivered' ? order.quantity || 1 : order.is_gift ? order.gift_delivered || 0 : 0

/** O que quem ofereceu vê depois de pagar (sem nomes). */
export function giftBuyerLabel(order: GiftOrder): string {
  const total = order.quantity || 1
  const delivered = deliveredUnits(order)
  if (delivered >= total) return total === 1 ? 'Já entregue a um desbravador' : 'Já entregues a desbravadores'
  if (delivered > 0) return `Pago · ${delivered} de ${total} entregues`
  return 'Pago · a direção escolhe quem recebe'
}
