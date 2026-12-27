'use client'

import { useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { CheckCircle2, RotateCcw, Clock, Check, Banknote, Key, UserX, Coins, CalendarClock, Trash2, HandCoins, Pencil, Truck, PackageCheck, Undo2, Gift, Globe2, X } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { formatEur, formatDeadline } from '@/lib/store-economy'
import { METHOD_LABELS, formatCents, supplierHoldings, type CashMovement, type PaymentMethod } from '@/lib/cofre'
import { preorderStatus } from '@/lib/preorders'
import { PurchaseMoneyDialog, type MoneyAction } from './cofre/PurchaseMoneyDialog'
import { PreorderOrderedDialog } from './cofre/PreorderOrderedDialog'
import { coordinatorName, type Coordinator } from './cofre/fields'
import { GiftAssignDialog, type GiftMember } from './GiftAssignDialog'
import { GiftUnits } from './GiftUnits'
import { giftProgress, type GiftRecipient } from '@/lib/store-gifts'

interface OrderManagementProps {
  initialPurchases: any[]
  profile: any
  products: any[]
  // Cofre: quem pode ter recebido o dinheiro (coordenadores reais) e quem está a usar.
  coordinators: Coordinator[]
  currentUserId: string
  // Cofre: dinheiro para o fornecedor das pré-vendas (pool 'fornecedor').
  supplierMovements: CashMovement[]
  // Compras para oferecer: quem pode receber e quem já foi escolhido.
  members: GiftMember[]
  // Quem mudou de clube: já não pode receber, mas o nome continua a aparecer.
  formerMembers?: GiftMember[]
  giftRecipients: GiftRecipient[]
}

const SECTION_LABELS: Record<string, string> = {
  rebentos: 'Rebentos', ticoes: 'Tições', exploradores: 'Exploradores',
  companheiros: 'Companheiros', embaixadores: 'Embaixadores', lideres: 'Líderes',
}

export function OrderManagement({ initialPurchases, profile, products, coordinators, currentUserId, supplierMovements, members, formerMembers = [], giftRecipients }: OrderManagementProps) {
  const supabase = createClient()
  const router = useRouter()
  const [loading, setLoading] = useState<string | null>(null)
  const [moneyAction, setMoneyAction] = useState<MoneyAction | null>(null)
  const [assigning, setAssigning] = useState<any | null>(null)
  const [ordering, setOrdering] = useState<{ product: any; units: number } | null>(null)

  const productById = new Map<string, any>(products.map(p => [p.id, p]))
  const holdings = supplierHoldings(supplierMovements, new Map(supplierMovements.map(m => [m.id, m])))
  const holdingsOf = (productId: string) => holdings.get(productId) ?? new Map<string, number>()

  const runAction = async (purchaseId: string, action: () => PromiseLike<{ error: any }>, successMsg: string) => {
    setLoading(purchaseId)
    try {
      const { error } = await action()
      if (error) throw error
      toast.success(successMsg)
      router.refresh()
    } catch (error: any) {
      toast.error(error.message || 'Erro ao atualizar a encomenda.')
    } finally {
      setLoading(null)
    }
  }

  // "Pago" e "Pago + Entregue" perguntam como foi pago e quem recebeu (vai para o Cofre).
  const handleMarkPaid = (order: any, deliver: boolean) => setMoneyAction({ mode: 'pay', order, deliver })

  const handleDeliver = (purchaseId: string) =>
    runAction(
      purchaseId,
      () => supabase.rpc('mark_purchase_delivered', { p_purchase_id: purchaseId }),
      'Artigo marcado como entregue!'
    )

  // Compra paga em dinheiro: o diálogo pergunta como foi devolvido (sai do "em mão" no Cofre).
  const handleRefund = (order: any) => {
    const isPaid = !!order.paid_at
    if (isPaid && Number(order.amount_due_eur) > 0) {
      // Já encomendado ao fornecedor: o custo já foi gasto, por isso o clube devolve tudo.
      if (order.store_products?.ordered_at && !confirm(`«${order.store_products?.name}» já foi encomendado ao fornecedor. Se reembolsares, o valor todo (${formatEur(Number(order.amount_due_eur))}) sai do dinheiro do clube. Continuar?`)) return
      return setMoneyAction({ mode: 'refund', order })
    }
    const restock = order.store_products?.is_preorder ? '' : ' e as unidades voltam ao stock'
    const msg = isPaid
      ? `Reembolsar esta compra (paga com Gold)? O Gold será devolvido${restock}.`
      : `Cancelar este pedido? O Gold do desconto será devolvido${restock}.`
    if (!confirm(msg)) return
    runAction(
      order.id,
      () => supabase.rpc('refund_purchase', { p_purchase_id: order.id }),
      isPaid ? 'Compra reembolsada!' : 'Pedido cancelado!'
    )
  }

  // Encomendas pagas em dinheiro antes do Cofre, sem registo de quem recebeu.
  const needsReceiver = (o: any) => !!o.paid_at && o.status !== 'refunded' && Number(o.amount_due_eur) > 0 && !o.received_by
  const receivedLabel = (o: any) =>
    o.received_by
      ? `Recebido por ${coordinatorName(coordinators, o.received_by)}${o.payment_method ? ` · ${METHOD_LABELS[o.payment_method as PaymentMethod]}` : ''}`
      : null

  // Limpar enganos: só registos cancelados que nunca foram pagos (o Gold já foi devolvido).
  // Uma compra que chegou a ser paga fica sempre no histórico.
  const handleDelete = (purchaseId: string) => {
    if (!confirm('Apagar este registo do histórico? Usa isto só para enganos — não dá para desfazer.')) return
    runAction(
      purchaseId,
      () => supabase.rpc('delete_purchase_record', { p_purchase_id: purchaseId }),
      'Registo apagado!'
    )
  }

  // Reservas do Hub Nacional (supabase-migration-hub-loja.sql): a direção aceita ou recusa primeiro.
  const hubToDecide = initialPurchases.filter(p => p.status === 'pending' && p.hub_estado === 'por_aceitar')
  const handleHubDecision = (order: any, accept: boolean) => {
    let reason: string | null = null
    if (!accept) {
      reason = prompt(`Recusar a reserva de ${order.buyer_name} (${order.hub_clube})? ${order.store_products?.is_preorder ? '' : 'As unidades voltam ao stock. '}Podes escrever o motivo (aparece a quem reservou):`)
      if (reason === null) return
    }
    runAction(
      order.id,
      () => supabase.rpc('hub_loja_decidir', { p_purchase_id: order.id, p_aceitar: accept, p_motivo: reason?.trim() || null }),
      accept ? 'Reserva aceite. Fica por pagar até ao encontro.' : 'Reserva recusada.'
    )
  }

  const awaitingPayment = initialPurchases.filter(p => p.status === 'pending' && !p.paid_at && p.hub_estado !== 'por_aceitar')
  const awaitingDelivery = initialPurchases.filter(p => p.status === 'pending' && p.paid_at && !p.is_gift)
  const openGifts = initialPurchases.filter(p => p.status === 'pending' && p.paid_at && p.is_gift)
  const giftTotals = openGifts.reduce((acc, o) => {
    const g = giftProgress(o, giftRecipients)
    return { toAssign: acc.toAssign + g.toAssign, toDeliver: acc.toDeliver + g.toDeliver }
  }, { toAssign: 0, toDeliver: 0 })
  const completedOrders = initialPurchases.filter(p => p.status !== 'pending')
  const unregisteredDelivered = completedOrders.filter(needsReceiver)

  // Artigos por encomenda: quantas unidades pedir, "Encomendado" e depois "a entregar".
  // Encomendados e todos entregues já não aparecem.
  const STAGE_ORDER = { open: 0, to_order: 1, ordered: 2, done: 3 } as const
  const preorders = products
    .filter(p => p.is_preorder)
    .map(p => ({ product: p, status: preorderStatus(p, initialPurchases) }))
    .filter(({ status }) => !status.hidden)
    .sort((a, b) => STAGE_ORDER[a.status.stage] - STAGE_ORDER[b.status.stage])

  const handleUndoOrdered = (product: any) => {
    const reason = prompt(`Anular «Encomendado» em ${product.name}? O pagamento ao fornecedor fica estornado no Cofre. Escreve o motivo:`)
    if (reason === null) return
    if (!reason.trim()) return toast.error('Escreve o motivo.')
    runAction(
      product.id,
      () => supabase.rpc('store_preorder_undo_ordered', { p_product_id: product.id, p_reason: reason.trim() }),
      'Encomendado anulado.'
    )
  }

  const buyerName = (order: any) => order.profiles?.full_name || order.buyer_name || 'Desconhecido'

  const memberById = new Map([...members, ...formerMembers].map(m => [m.id, m]))
  const recipientName = (id: string | null) => (id && memberById.get(id)?.full_name) || 'Conta apagada'

  const giftUnits = (order: any) => (
    <GiftUnits
      order={order}
      recipients={giftRecipients}
      nameOf={recipientName}
      busy={loading === order.id}
      onAssign={() => setAssigning(order)}
      onDeliver={ids => runAction(
        order.id,
        () => supabase.rpc('store_gift_deliver', { p_purchase_id: order.id, p_gift_ids: ids }),
        ids.length > 1 ? 'Ofertas entregues!' : 'Oferta entregue!'
      )}
      onUnassign={unit => runAction(
        order.id,
        () => supabase.rpc('store_gift_unassign', { p_purchase_id: order.id, p_gift_id: unit.id }),
        'Podes escolher outra pessoa.'
      )}
      onUndo={unit => {
        if (!confirm(`Anular a entrega a ${recipientName(unit.recipient_id)}? A oferta volta a ficar por entregar.`)) return
        runAction(
          order.id,
          () => supabase.rpc('store_gift_undo_delivery', { p_purchase_id: order.id, p_gift_id: unit.id }),
          'Entrega anulada.'
        )
      }}
    />
  )

  // Há quantos dias a encomenda espera pagamento (as físicas por pagar caducam ao fim de
  // store_settings.unpaid_expiry_days; as reservas não).
  const daysWaiting = (order: { created_at: string }) => Math.max(0, Math.floor((Date.now() - new Date(order.created_at).getTime()) / 86_400_000))
  const waitingLabel = (days: number) => (days === 0 ? 'hoje' : days === 1 ? 'há 1 dia' : `há ${days} dias`)

  // "Recebido por X · MB Way" + Corrigir, ou o botão "Quem recebeu?" (pagas antes do Cofre).
  const ReceivedLine = ({ order }: { order: any }) =>
    needsReceiver(order) ? (
      <button
        type="button"
        onClick={() => setMoneyAction({ mode: 'register', order })}
        className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold text-amber-800 hover:bg-amber-200"
      >
        <HandCoins className="h-3.5 w-3.5" /> Quem recebeu o dinheiro?
      </button>
    ) : order.received_by ? (
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] font-bold text-gray-500">
        <span className="inline-flex items-center gap-1"><HandCoins className="h-3 w-3" /> {receivedLabel(order)}</span>
        {Number(order.extra_eur) > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-1.5 text-emerald-700 ring-1 ring-inset ring-emerald-200">
            <Gift className="h-3 w-3" /> +{formatEur(Number(order.extra_eur))} a mais
          </span>
        )}
        {order.status !== 'refunded' && (
          <>
            <button type="button" onClick={() => setMoneyAction({ mode: 'correct', order })} className="inline-flex items-center gap-0.5 text-blue-700 hover:underline">
              <Pencil className="h-3 w-3" /> Corrigir
            </button>
            <button type="button" onClick={() => setMoneyAction({ mode: 'extra', order })} className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline">
              <Gift className="h-3 w-3" /> Deu a mais
            </button>
          </>
        )}
      </div>
    ) : null

  const OrderCard = ({ order, tone }: { order: any; tone: 'orange' | 'blue' }) => {
    const isGuest = !order.user_id
    const isPaid = !!order.paid_at
    const isDigital = order.store_products?.type === 'digital'
    const isPreorder = !!order.store_products?.is_preorder
    const busy = loading === order.id
    const hubPending = order.hub_estado === 'por_aceitar'

    return (
      <Card className={tone === 'orange' ? 'border-orange-100 bg-orange-50/10' : 'border-blue-100 bg-blue-50/10'}>
        <CardContent className="p-4">
          <div className="flex flex-col lg:flex-row lg:items-center gap-4">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <Avatar className={`h-10 w-10 border-2 shadow-sm shrink-0 ${tone === 'orange' ? 'border-orange-100' : 'border-blue-100'}`}>
                <AvatarImage src={order.profiles?.avatar_url || undefined} alt={buyerName(order)} className="object-cover" />
                <AvatarFallback className={`font-bold uppercase ${tone === 'orange' ? 'bg-orange-100 text-orange-700' : 'bg-blue-100 text-blue-700'}`}>
                  {buyerName(order).charAt(0)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-bold text-gray-900 truncate">{buyerName(order)}</h4>
                  {order.hub_reserva_id ? (
                    <Badge variant="outline" className="text-[9px] font-black uppercase text-indigo-700 border-indigo-200 bg-indigo-50 gap-1">
                      <Globe2 className="w-3 h-3" /> Hub · {order.hub_clube}
                    </Badge>
                  ) : isGuest && (
                    <Badge variant="outline" className="text-[9px] font-black uppercase text-gray-500 border-gray-200 gap-1">
                      <UserX className="w-3 h-3" /> Convidado
                    </Badge>
                  )}
                  {order.is_gift && (
                    <Badge variant="outline" className="text-[9px] font-black uppercase text-pink-700 border-pink-200 bg-pink-50 gap-1">
                      <Gift className="w-3 h-3" /> Para oferecer
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-gray-500 font-medium">
                  {order.payment_ref && <span className="font-mono font-bold text-gray-600">{order.payment_ref} • </span>}
                  {order.hub_reserva_id
                    ? 'Reserva no Hub Nacional'
                    : isGuest
                      ? 'Compra sem conta'
                      : SECTION_LABELS[order.profiles?.section] || order.profiles?.section}
                  {' • '}{new Date(order.created_at).toLocaleDateString('pt-PT')}
                </p>
              </div>
            </div>

            <div className={`flex-1 px-4 py-2 rounded-lg border bg-white/60 ${tone === 'orange' ? 'border-orange-100/50' : 'border-blue-100/50'}`}>
              <p className={`text-[10px] font-black uppercase mb-0.5 ${tone === 'orange' ? 'text-orange-600' : 'text-blue-600'}`}>
                {hubPending
                  ? `Reserva do hub por aceitar · ${waitingLabel(daysWaiting(order))}`
                  : isPaid ? (order.is_gift ? 'Pago — para oferecer' : 'Pago — por entregar') : `Aguarda pagamento ${waitingLabel(daysWaiting(order))}`}
                {isPreorder && <span className="ml-1.5 text-teal-600">· Reserva</span>}
              </p>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-bold text-gray-800">
                  {order.store_products?.name}
                  {(order.quantity || 1) > 1 && <span className="ml-1.5 text-blue-700">× {order.quantity}</span>}
                </span>
                <div className="flex items-center gap-2 text-xs">
                  {Number(order.volume_discount_eur) > 0 && (
                    <span className="font-bold text-emerald-700" title="Desconto por quantidade">
                      −{formatEur(Number(order.volume_discount_eur))} qtd. ({Number(order.volume_discount_percent)}%)
                    </span>
                  )}
                  {Number(order.discount_eur) > 0 && (
                    <span className="font-bold text-yellow-700 flex items-center gap-1">
                      <Coins className="w-3 h-3" /> −{formatEur(Number(order.discount_eur))} ({order.gold_spent} 🪙)
                    </span>
                  )}
                  <span className="font-black text-green-800 bg-green-50 px-2 py-0.5 rounded flex items-center gap-1">
                    <Banknote className="w-3 h-3" /> {formatEur(Number(order.amount_due_eur))}
                  </span>
                </div>
              </div>
              {isPaid && Number(order.amount_due_eur) > 0 && (
                <ReceivedLine order={order} />
              )}
              {isDigital && isPaid && order.digital_key_delivered && (
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-purple-700 font-mono font-bold">
                  <Key className="w-3 h-3 shrink-0" />
                  <span className="break-all">{order.digital_key_delivered}</span>
                </div>
              )}
              {order.hub_nota && (
                <p className="mt-1.5 text-[11px] text-indigo-800">«{order.hub_nota}»</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {hubPending ? (
                <>
                  <Button size="sm" className="bg-indigo-600 hover:bg-indigo-700 gap-1.5 h-9" onClick={() => handleHubDecision(order, true)} disabled={busy}>
                    <Check className="w-4 h-4" /> Aceitar
                  </Button>
                  <Button variant="outline" size="sm" className="text-red-600 border-red-100 hover:bg-red-50 gap-1.5 h-9" onClick={() => handleHubDecision(order, false)} disabled={busy}>
                    <X className="w-4 h-4" /> Recusar
                  </Button>
                </>
              ) : !isPaid ? (
                <>
                  <Button
                    size="sm"
                    className="bg-green-600 hover:bg-green-700 gap-1.5 h-9"
                    onClick={() => handleMarkPaid(order, false)}
                    disabled={busy}
                  >
                    <Banknote className="w-4 h-4" /> Pago
                  </Button>
                  {/* Uma oferta só se entrega depois de se escolher quem recebe. */}
                  {!order.is_gift && (
                    <Button
                      size="sm"
                      className="bg-blue-800 hover:bg-blue-900 gap-1.5 h-9"
                      onClick={() => handleMarkPaid(order, true)}
                      disabled={busy}
                    >
                      <Check className="w-4 h-4" /> Pago + Entregue
                    </Button>
                  )}
                </>
              ) : !order.is_gift && (
                <Button
                  size="sm"
                  className="bg-green-600 hover:bg-green-700 gap-1.5 h-9"
                  onClick={() => handleDeliver(order.id)}
                  disabled={busy}
                >
                  <Check className="w-4 h-4" /> Entregar
                </Button>
              )}
              {!hubPending && !(order.gift_delivered > 0) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 border-red-100 hover:bg-red-50 gap-1.5 h-9"
                  onClick={() => handleRefund(order)}
                  disabled={busy}
                >
                  <RotateCcw className="w-4 h-4" /> {isPaid ? 'Reembolsar' : 'Cancelar'}
                </Button>
              )}
            </div>
          </div>
          {order.is_gift && isPaid && giftUnits(order)}
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      {/* Por encomenda: total a pedir ao fornecedor */}
      {preorders.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider flex items-center gap-2">
            <CalendarClock className="w-4 h-4" /> Reservas por Encomenda
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {preorders.map(({ product, status }) => {
              const { total, paid, delivered, unpaidOrders, stage, canMarkOrdered } = status
              const ordered = stage === 'ordered'
              const owner = product.preorder_owner_id as string | null
              const held = holdingsOf(product.id)
              const heldCents = Array.from(held.values()).reduce((a, b) => a + b, 0)
              // Depois de encomendado: quem ainda tem de passar dinheiro do fornecedor ao responsável.
              const toPass = Array.from(held.entries()).filter(([id, c]) => id !== owner && c > 0)
              return (
                <Card key={product.id} className={`min-w-0 ${ordered ? 'border-blue-100 bg-blue-50/30' : 'border-teal-100 bg-teal-50/30'}`}>
                  <CardContent className="p-4 flex items-center gap-4">
                    <div className="text-center shrink-0 w-16">
                      {ordered ? (
                        <>
                          <p className="text-3xl font-black text-blue-800 leading-none">{total - delivered}</p>
                          <p className="text-[9px] font-black uppercase text-blue-600 mt-1">a entregar</p>
                        </>
                      ) : (
                        <>
                          <p className="text-3xl font-black text-teal-800 leading-none">{total}</p>
                          <p className="text-[9px] font-black uppercase text-teal-600 mt-1">a pedir</p>
                        </>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-gray-900 truncate">{product.name}</p>
                      <p className="text-[11px] font-bold text-gray-500">
                        {ordered
                          ? <span className="text-blue-700">Encomendado a {new Date(product.ordered_at).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })} · {delivered} de {total} entregues</span>
                          : product.preorder_deadline
                            ? stage === 'open'
                              ? <span className="text-teal-700">Aberta até {formatDeadline(product.preorder_deadline)}</span>
                              : <span>Fechou a {formatDeadline(product.preorder_deadline)}</span>
                            : <span className="text-teal-700">Sem prazo</span>}
                      </p>
                      {!ordered && (
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          {paid} pagas · {total - paid} por pagar{delivered > 0 && ` · ${delivered} entregues`}
                        </p>
                      )}
                      {owner && !ordered && heldCents > 0 && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-emerald-700" title="Custo das reservas pagas, à parte no Cofre">
                          <Truck className="h-3 w-3 shrink-0" /> {formatCents(heldCents)} para o fornecedor · {coordinatorName(coordinators, owner)}
                        </p>
                      )}
                      {ordered && toPass.length > 0 && (
                        <p className="mt-0.5 text-[11px] font-bold text-amber-700">
                          Por passar a {coordinatorName(coordinators, owner)}: {toPass.map(([id, c]) => `${coordinatorName(coordinators, id)} ${formatCents(c)}`).join(' · ')}
                        </p>
                      )}
                      {stage === 'to_order' && unpaidOrders > 0 && (
                        <p className="mt-0.5 text-[11px] font-bold text-orange-700">
                          Encomenda-se quando estiver tudo pago ({unpaidOrders} {unpaidOrders === 1 ? 'reserva' : 'reservas'} por pagar).
                        </p>
                      )}
                      {canMarkOrdered && (
                        <Button
                          size="sm"
                          className="mt-2 h-8 gap-1.5 bg-teal-700 hover:bg-teal-800"
                          onClick={() => setOrdering({ product, units: total })}
                        >
                          <PackageCheck className="h-4 w-4" /> Encomendado
                        </Button>
                      )}
                      {ordered && (
                        <button
                          type="button"
                          onClick={() => handleUndoOrdered(product)}
                          disabled={loading === product.id}
                          className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-gray-400 hover:text-red-600"
                        >
                          <Undo2 className="h-3 w-3" /> Anular «Encomendado»
                        </button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </div>
      )}

      {/* Reservas do Hub Nacional por aceitar */}
      {hubToDecide.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-indigo-600 uppercase tracking-wider flex items-center gap-2">
            <Globe2 className="w-4 h-4" /> Reservas do Hub Nacional ({hubToDecide.length})
          </h3>
          <p className="text-xs text-gray-500 -mt-1">
            Membros de outros clubes reservaram no hub. As unidades já estão guardadas. Aceita se conseguires entregar
            (o pagamento e a entrega combinam-se entre os clubes); recusa e as unidades voltam ao stock.
          </p>
          {hubToDecide.map(order => <OrderCard key={order.id} order={order} tone="orange" />)}
        </div>
      )}

      {/* Awaiting payment */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider flex items-center gap-2">
          <Banknote className="w-4 h-4" /> Por Pagar ({awaitingPayment.length})
        </h3>

        {awaitingPayment.length === 0 ? (
          <div className="text-center py-8 border rounded-xl bg-gray-50/50">
            <CheckCircle2 className="w-8 h-8 text-green-500 mx-auto mb-2 opacity-20" />
            <p className="text-gray-400 text-sm">Não há pagamentos pendentes.</p>
          </div>
        ) : (
          awaitingPayment.map(order => <OrderCard key={order.id} order={order} tone="orange" />)
        )}
      </div>

      {/* Compras para oferecer: escolher quem recebe e entregar */}
      {openGifts.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-pink-600 uppercase tracking-wider flex flex-wrap items-center gap-2">
            <Gift className="w-4 h-4" /> Ofertas
            <span className="text-xs normal-case tracking-normal">
              {[giftTotals.toAssign && `${giftTotals.toAssign} por atribuir`, giftTotals.toDeliver && `${giftTotals.toDeliver} por entregar`].filter(Boolean).join(' · ')}
            </span>
          </h3>
          <p className="text-xs text-gray-500 -mt-1">
            Já estão pagas. Escolhe quem recebe e entrega quando quiseres. Quem ofereceu não vê a quem foi.
          </p>
          {openGifts.map(order => <OrderCard key={order.id} order={order} tone="blue" />)}
        </div>
      )}

      {/* Paid, awaiting delivery */}
      {awaitingDelivery.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider flex items-center gap-2">
            <Clock className="w-4 h-4" /> Pagas — Por Entregar ({awaitingDelivery.length})
          </h3>
          {awaitingDelivery.map(order => <OrderCard key={order.id} order={order} tone="blue" />)}
        </div>
      )}

      {/* Pagas antes do Cofre, já entregues, sem registo de quem recebeu o dinheiro */}
      {unregisteredDelivered.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-amber-600 uppercase tracking-wider flex items-center gap-2">
            <HandCoins className="w-4 h-4" /> Pagas sem registo de quem recebeu ({unregisteredDelivered.length})
          </h3>
          <p className="text-xs text-gray-500 -mt-1">
            Foram pagas antes de haver Cofre. Diz quem recebeu o dinheiro e se ainda o tem, para o Cofre ficar certo.
          </p>
          <div className="space-y-2">
            {unregisteredDelivered.map(order => (
              <div key={order.id} className="flex flex-wrap items-center justify-between gap-2 p-3 bg-amber-50/40 border border-amber-100 rounded-lg text-sm">
                <div className="min-w-0">
                  <p className="truncate">
                    <span className="font-bold text-gray-800">{buyerName(order)}</span>
                    <span className="mx-2 text-gray-300">•</span>
                    <span className="text-gray-600">{order.store_products?.name}{(order.quantity || 1) > 1 && ` × ${order.quantity}`}</span>
                  </p>
                  <p className="text-[11px] text-gray-500">
                    <span className="font-mono font-bold">{order.payment_ref}</span> • pago a {new Date(order.paid_at).toLocaleDateString('pt-PT')}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-black text-green-800">{formatEur(Number(order.amount_due_eur))}</span>
                  <Button size="sm" className="h-8 gap-1.5 bg-amber-500 hover:bg-amber-600" onClick={() => setMoneyAction({ mode: 'register', order })}>
                    <HandCoins className="w-4 h-4" /> Quem recebeu?
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* History Section */}
      {completedOrders.length > 0 && (
        <div className="space-y-3 pt-4 border-t">
          <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" /> Histórico Recente
          </h3>
          <div className="space-y-2">
            {completedOrders.slice(0, 8).map(order => (
              <div key={order.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-white border rounded-lg text-sm transition-opacity hover:opacity-100 opacity-80">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-2 h-2 rounded-full shrink-0 ${order.status === 'delivered' ? 'bg-green-500' : 'bg-red-500'}`} />
                  <div className="min-w-0">
                    <div className="truncate">
                      <span className="font-bold text-gray-700">{buyerName(order)}</span>
                      {order.hub_reserva_id
                        ? <span className="ml-1 text-[9px] font-black text-indigo-400 uppercase">(hub · {order.hub_clube})</span>
                        : !order.user_id && <span className="ml-1 text-[9px] font-black text-gray-400 uppercase">(convidado)</span>}
                      <span className="mx-2 text-gray-300">•</span>
                      <span className="text-gray-500">
                        {order.store_products?.name}{(order.quantity || 1) > 1 && ` × ${order.quantity}`}
                      </span>
                      {order.payment_ref && <span className="ml-2 font-mono text-[10px] font-bold text-gray-400">{order.payment_ref}</span>}
                    </div>
                    {order.paid_at && Number(order.amount_due_eur) > 0 && <ReceivedLine order={order} />}
                    {order.is_gift && order.status === 'delivered' && giftUnits(order)}
                    {order.store_products?.type === 'digital' && order.status === 'delivered' && order.digital_key_delivered && (
                      <div className="flex items-center gap-1 text-[10px] text-purple-600 font-mono font-bold">
                        <Key className="w-3 h-3 shrink-0" />
                        <span className="break-all">{order.digital_key_delivered}</span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs font-bold text-gray-500">{formatEur(Number(order.amount_due_eur))}</span>
                  <Badge variant="outline" className={`text-[10px] font-black ${order.status === 'delivered' ? 'bg-green-50 text-green-700 border-green-100' : 'bg-red-50 text-red-700 border-red-100'}`}>
                    {order.status === 'delivered' ? 'ENTREGUE' : order.hub_estado === 'recusada' ? 'RECUSADA' : 'REEMBOLSADO'}
                  </Badge>
                  {order.status === 'delivered' ? !order.is_gift && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-[10px] text-gray-400 hover:text-red-600 hover:bg-red-50 font-bold"
                      onClick={() => handleRefund(order)}
                      disabled={loading === order.id}
                    >
                      Reembolsar
                    </Button>
                  ) : !order.paid_at && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Apagar registo"
                      title="Apagar registo (engano)"
                      className="h-7 w-7 text-gray-400 hover:text-red-600 hover:bg-red-50"
                      onClick={() => handleDelete(order.id)}
                      disabled={loading === order.id}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {moneyAction && (
        <PurchaseMoneyDialog
          key={`${moneyAction.mode}-${moneyAction.order.id}`}
          action={moneyAction}
          onClose={() => setMoneyAction(null)}
          coordinators={coordinators}
          currentUserId={currentUserId}
          product={productById.get(moneyAction.order.product_id) ?? null}
        />
      )}

      {assigning && (
        <GiftAssignDialog
          key={assigning.id}
          order={assigning}
          giverName={buyerName(assigning)}
          left={giftProgress(assigning, giftRecipients).toAssign}
          members={members}
          sectionLabels={SECTION_LABELS}
          onClose={() => setAssigning(null)}
        />
      )}

      {ordering && (
        <PreorderOrderedDialog
          key={ordering.product.id}
          product={ordering.product}
          units={ordering.units}
          holdings={holdingsOf(ordering.product.id)}
          coordinators={coordinators}
          onClose={() => setOrdering(null)}
        />
      )}
    </div>
  )
}
