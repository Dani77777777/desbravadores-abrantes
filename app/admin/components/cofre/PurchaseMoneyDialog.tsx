'use client'

// Dinheiro das encomendas da Loja, ligado ao Cofre:
//   pay      → "Pago" / "Pago + Entregue": como foi pago e quem recebeu (mark_purchase_paid)
//   register → encomenda paga antes do Cofre: quem recebeu e se ainda o tem (set_purchase_receiver)
//   correct  → engano em quem recebeu / como foi pago (correct_purchase_payment)
//   refund   → reembolso de uma compra paga: sai do "em mão" de quem devolve (refund_purchase)
//   extra    → numa encomenda já paga, o que a pessoa deu a mais fica para o clube (store_purchase_add_extra)
// Ao confirmar o pagamento, "Recebido" acima do valor regista o extra como donativo.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { centsToParam, formatCents, parseEurInput, toCents, type PaymentMethod } from '@/lib/cofre'
import { supplierShareCents } from '@/lib/preorders'
import { CoordinatorSelect, MethodPicker, ReceivedField, coordinatorName, extraFromReceived, type Coordinator } from './fields'

export type MoneyAction =
  | { mode: 'pay'; order: any; deliver: boolean }
  | { mode: 'register'; order: any }
  | { mode: 'correct'; order: any }
  | { mode: 'refund'; order: any }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- como os outros modos (linha de store_purchases)
  | { mode: 'extra'; order: any }

interface Props {
  action: MoneyAction
  onClose: () => void
  coordinators: Coordinator[]
  currentUserId: string
  // Artigo da encomenda (com cost_price e preorder_owner_id, da gestão): pré-vendas com custo.
  product?: { cost_price?: number | string | null; preorder_owner_id?: string | null; is_preorder?: boolean | null; ordered_at?: string | null } | null
}

const TITLES = {
  pay: 'Confirmar pagamento',
  register: 'Quem recebeu o dinheiro?',
  correct: 'Corrigir pagamento',
  refund: 'Reembolsar compra',
  extra: 'Deu a mais',
}

export function PurchaseMoneyDialog({ action, onClose, coordinators, currentUserId, product: item }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const { mode, order } = action
  const keepsPayment = (mode === 'correct' || mode === 'extra') && !!order.received_by
  const [method, setMethod] = useState<PaymentMethod>(keepsPayment && order.payment_method ? order.payment_method : 'numerario')
  const [receiver, setReceiver] = useState<string>(keepsPayment ? order.received_by : currentUserId)
  const [received, setReceived] = useState('')
  const [keepExtra, setKeepExtra] = useState(true)
  const [extraAmount, setExtraAmount] = useState('')
  const [stillHeld, setStillHeld] = useState<boolean | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  const cents = toCents(order.amount_due_eur)
  const extraNowCents = toCents(order.extra_eur)
  // "Pago": o extra sai do "Recebido". "Deu a mais": o valor escrito.
  const payExtra = mode === 'pay' ? extraFromReceived(received, cents, keepExtra) : 0
  const addExtra = mode === 'extra' ? parseEurInput(extraAmount) : null
  const product = `${order.store_products?.name || 'Artigo'}${(order.quantity || 1) > 1 ? ` × ${order.quantity}` : ''}`
  const buyer = order.profiles?.full_name || order.buyer_name || 'Comprador'
  const receiverIsMe = receiver === currentUserId

  // Pré-venda com custo (igual a cofre_record_sale): parte para o fornecedor e margem do clube.
  // Depois de encomendada, um reembolso sai todo do clube.
  const ordered = !!(item?.ordered_at || order.store_products?.ordered_at)
  const splitSupplier = item?.is_preorder && item?.preorder_owner_id && !(mode === 'refund' && ordered)
    ? supplierShareCents(toCents(item.cost_price), order.quantity || 1, cents)
    : 0
  const splitNote = mode === 'extra' ? null : splitSupplier > 0
    ? mode === 'refund'
      ? `Sai ${formatCents(splitSupplier)} do teu dinheiro para o fornecedor e ${formatCents(cents - splitSupplier)} do teu dinheiro do clube.`
      : `${formatCents(splitSupplier)} ficam para o fornecedor (${coordinatorName(coordinators, item?.preorder_owner_id)} encomenda) e ${formatCents(cents - splitSupplier)} são do clube.`
    : mode === 'refund' && ordered
      ? 'Este artigo já foi encomendado ao fornecedor: o valor todo sai do teu dinheiro do clube.'
      : null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (mode === 'register' && stillHeld === null) return toast.error('Diz se o dinheiro ainda está com essa pessoa.')
    if (mode === 'correct' && !reason.trim()) return toast.error('Diz porque estás a corrigir.')
    if (mode === 'pay' && payExtra === null) return toast.error('O valor recebido não pode ser menos do que o valor a pagar.')
    if (mode === 'extra' && !addExtra) return toast.error('Escreve quanto deu a mais (ex.: 0,35).')
    setSaving(true)
    const call =
      mode === 'pay'
        ? supabase.rpc('mark_purchase_paid', {
          p_purchase_id: order.id, p_deliver: action.deliver, p_method: method, p_received_by: receiver,
          ...(payExtra ? { p_extra_eur: centsToParam(payExtra) } : {}),
        })
        : mode === 'extra'
          ? supabase.rpc('store_purchase_add_extra', { p_purchase_id: order.id, p_extra_eur: centsToParam(addExtra!), p_received_by: receiver, p_method: method })
        : mode === 'register'
          ? supabase.rpc('set_purchase_receiver', { p_purchase_id: order.id, p_received_by: receiver, p_method: method, p_still_held: stillHeld })
          : mode === 'correct'
            ? supabase.rpc('correct_purchase_payment', { p_purchase_id: order.id, p_received_by: receiver, p_method: method, p_reason: reason.trim() })
            : supabase.rpc('refund_purchase', { p_purchase_id: order.id, p_method: method })
    const { error } = await call
    if (error) {
      toast.error(error.message || 'Não foi possível guardar.')
      setSaving(false)
      return
    }
    toast.success(
      mode === 'pay' ? (action.deliver ? 'Pagamento e entrega confirmados!' : 'Pagamento confirmado!')
        : mode === 'register' ? 'Registado quem recebeu.'
          : mode === 'correct' ? 'Pagamento corrigido.'
            : mode === 'extra' ? 'Obrigado! O extra ficou registado como donativo.'
              : 'Compra reembolsada!',
    )
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>{TITLES[mode]}</DialogTitle>
            <DialogDescription>
              {mode === 'register'
                ? 'Esta encomenda foi paga antes de haver Cofre. Diz quem recebeu o dinheiro.'
                : mode === 'extra'
                  ? 'A pessoa deu mais do que o valor da encomenda e o resto fica para o clube. Entra no Cofre como donativo, à parte da venda.'
                : mode === 'correct'
                  ? 'A venda errada fica estornada no Cofre e é registada a certa.'
                  : mode === 'refund'
                    ? 'O Gold do desconto volta ao membro e as unidades voltam ao stock. O dinheiro devolvido sai do teu "em mão" no Cofre.'
                    : 'O dinheiro fica no "em mão" de quem o recebeu, no Cofre.'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center justify-between gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
            <div className="min-w-0">
              <p className="truncate font-bold text-blue-950">{product}</p>
              <p className="truncate text-xs text-stone-500">{order.payment_ref && <span className="font-mono font-bold">{order.payment_ref} · </span>}{buyer}</p>
            </div>
            <p className="shrink-0 text-lg font-black text-green-800">{formatCents(cents)}</p>
          </div>

          {extraNowCents > 0 && mode !== 'pay' && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 ring-1 ring-inset ring-emerald-200">
              {mode === 'refund'
                ? `Deu ${formatCents(extraNowCents)} a mais: isso fica como donativo e não é reembolsado. Se também o devolveres, estorna o donativo no Cofre.`
                : `Já deu ${formatCents(extraNowCents)} a mais nesta encomenda.`}
            </p>
          )}

          {mode === 'extra' && (
            <div className="space-y-1.5">
              <Label htmlFor="money-extra">Quanto deu a mais? (€)</Label>
              <Input id="money-extra" inputMode="decimal" autoComplete="off" placeholder="0,35" value={extraAmount}
                onChange={e => setExtraAmount(e.target.value)} className="text-lg font-bold" />
              {extraAmount && !addExtra && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
              {addExtra && <p className="text-[11px] text-stone-500">Pagou {formatCents(cents + extraNowCents + addExtra)} no total.</p>}
            </div>
          )}

          {splitNote && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 ring-1 ring-inset ring-emerald-200">{splitNote}</p>
          )}

          {mode === 'pay' && cents > 0 && (
            <ReceivedField id="money-received" dueCents={cents} value={received} onChange={setReceived} keepExtra={keepExtra} onKeepExtraChange={setKeepExtra} />
          )}

          {mode !== 'refund' && (
            <CoordinatorSelect
              id="money-receiver"
              label="Quem recebeu?"
              value={receiver}
              onChange={setReceiver}
              coordinators={coordinators}
              currentUserId={currentUserId}
            />
          )}

          <MethodPicker
            label={mode === 'refund' ? 'Como devolveste?' : 'Como foi pago?'}
            value={method}
            onChange={setMethod}
            hint={mode === 'refund'
              ? (method === 'numerario' ? 'Em dinheiro vivo.' : 'Da tua conta pessoal.')
              : method === 'numerario'
                ? 'Em dinheiro vivo.'
                : `Para a conta pessoal de ${receiverIsMe ? 'quem recebeu (tu)' : 'quem recebeu'}, com a referência ${order.payment_ref || ''} na descrição.`}
          />

          {mode === 'register' && (
            <div className="space-y-1.5">
              <Label>{receiverIsMe ? 'Esse dinheiro ainda está contigo?' : 'Esse dinheiro ainda está com essa pessoa?'}</Label>
              <div className="grid grid-cols-2 gap-2">
                {([[true, 'Sim, ainda está', 'Entra no "em mão" no Cofre.'], [false, 'Não, já saiu', 'Já foi entregue ou gasto. Fica só o registo.']] as [boolean, string, string][]).map(([v, label, sub]) => (
                  <button
                    key={String(v)}
                    type="button"
                    role="radio"
                    aria-checked={stillHeld === v}
                    onClick={() => setStillHeld(v)}
                    className={`rounded-xl p-2.5 text-left ring-1 ring-inset transition-colors ${stillHeld === v ? 'bg-blue-950 text-white ring-blue-950' : 'bg-white text-stone-700 ring-stone-200 hover:bg-stone-50'}`}
                  >
                    <span className="block text-sm font-bold">{label}</span>
                    <span className={`block text-[11px] ${stillHeld === v ? 'text-blue-100/80' : 'text-stone-500'}`}>{sub}</span>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-stone-500">Se essa pessoa já contou este dinheiro na contagem inicial do Cofre, escolhe «Não, já saiu» para não contar duas vezes.</p>
            </div>
          )}

          {mode === 'correct' && (
            <div className="space-y-1.5">
              <Label htmlFor="money-reason">Motivo</Label>
              <Textarea id="money-reason" rows={2} maxLength={200} placeholder="Ex.: foi o Bruno que recebeu, não eu" value={reason} onChange={e => setReason(e.target.value)} />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button
              type="submit"
              disabled={saving || (mode === 'register' && stillHeld === null) || (mode === 'correct' && !reason.trim()) || (mode === 'pay' && payExtra === null) || (mode === 'extra' && !addExtra)}
              variant={mode === 'refund' ? 'destructive' : 'default'}
              className={mode === 'refund' ? '' : 'bg-green-600 hover:bg-green-700'}
            >
              {saving ? 'A guardar...'
                : mode === 'pay' ? (action.deliver ? 'Pago + Entregue' : 'Confirmar pagamento')
                  : mode === 'register' ? 'Guardar'
                    : mode === 'correct' ? 'Corrigir'
                      : mode === 'extra' ? (addExtra ? `Registar ${formatCents(addExtra)}` : 'Registar')
                        : `Reembolsar ${formatCents(cents)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
