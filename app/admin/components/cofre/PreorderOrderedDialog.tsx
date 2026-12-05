'use client'

// "Encomendado ao fornecedor" de uma pré-venda (store_preorder_mark_ordered).
// Com responsável: pergunta quanto se pagou ao fornecedor; o reservado sai do
// "para o fornecedor" do responsável, a sobra vai para o clube e o que faltar
// fica a cargo do responsável. Sem responsável (pré-vendas antigas): só arruma.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Truck } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { centsToParam, formatCents, parseEurInput, type PaymentMethod } from '@/lib/cofre'
import { supplierDifference } from '@/lib/preorders'
import { MethodPicker, coordinatorName, type Coordinator } from './fields'

interface Props {
  product: { id: string; name: string; preorder_owner_id?: string | null }
  units: number
  /** Dinheiro para o fornecedor ainda no Cofre, por coordenador (cêntimos). */
  holdings: Map<string, number>
  coordinators: Coordinator[]
  onClose: () => void
}

export function PreorderOrderedDialog({ product, units, holdings, coordinators, onClose }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const owner = product.preorder_owner_id || null
  const reservedCents = Array.from(holdings.values()).reduce((a, b) => a + b, 0)
  const withMoney = !!owner && reservedCents > 0
  const [amount, setAmount] = useState(withMoney ? centsToParam(reservedCents).replace('.', ',') : '')
  const [method, setMethod] = useState<PaymentMethod>('numerario')
  const [saving, setSaving] = useState(false)

  const paidCents = parseEurInput(amount)
  const diff = paidCents ? supplierDifference(reservedCents, paidCents) : null
  const ownerName = coordinatorName(coordinators, owner)
  const others = Array.from(holdings.entries()).filter(([id, c]) => id !== owner && c > 0)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (withMoney && !paidCents) return toast.error('Escreve quanto se pagou ao fornecedor (ex.: 28,50).')
    setSaving(true)
    const { error } = await supabase.rpc('store_preorder_mark_ordered', {
      p_product_id: product.id,
      p_paid_eur: withMoney && paidCents ? centsToParam(paidCents) : null,
      p_method: method,
    })
    if (error) {
      toast.error(error.message || 'Não foi possível marcar como encomendado.')
      setSaving(false)
      return
    }
    toast.success('Marcado como encomendado!')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Truck className="h-5 w-5 text-teal-700" /> Encomendado ao fornecedor</DialogTitle>
            <DialogDescription>
              {product.name}: {units} {units === 1 ? 'unidade' : 'unidades'}. Depois disto já não há reservas novas e um reembolso sai todo do dinheiro do clube.
            </DialogDescription>
          </DialogHeader>

          {withMoney ? (
            <>
              <div className="rounded-xl bg-emerald-50 p-3 text-sm ring-1 ring-inset ring-emerald-200">
                <p className="flex items-center justify-between gap-2 font-bold text-emerald-900">
                  <span>Reservado para o fornecedor</span>
                  <span className="text-lg font-black">{formatCents(reservedCents)}</span>
                </p>
                <p className="mt-0.5 text-[11px] text-emerald-800/80">Sai do dinheiro para o fornecedor de {ownerName} (o responsável).</p>
                {others.length > 0 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800">
                    Ainda {others.length === 1 ? 'tem' : 'têm'} parte deste dinheiro: {others.map(([id, c]) => `${coordinatorName(coordinators, id)} ${formatCents(c)}`).join(' · ')}.
                    {' '}{others.length === 1 ? 'Depois passa-o' : 'Depois passam-no'} a {ownerName} no Cofre.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ordered-amount">Quanto se pagou ao fornecedor? (€)</Label>
                <Input id="ordered-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={e => setAmount(e.target.value)} className="text-lg font-bold" />
                {amount && !paidCents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
                {diff && diff.toClubCents > 0 && (
                  <p className="text-[11px] font-bold text-emerald-700">Custou menos: {formatCents(diff.toClubCents)} passam a ser dinheiro do clube (com {ownerName}).</p>
                )}
                {diff && diff.ownerExtraCents > 0 && (
                  <p className="text-[11px] font-bold text-amber-700">Custou mais: os {formatCents(diff.ownerExtraCents)} a mais ficam a cargo de {ownerName}, fora do Cofre.</p>
                )}
              </div>

              <MethodPicker
                label="Como se pagou?"
                value={method}
                onChange={setMethod}
                hint={method === 'numerario' ? 'Em dinheiro vivo.' : 'Da conta pessoal do responsável.'}
              />
            </>
          ) : (
            <p className="rounded-xl bg-stone-50 p-3 text-sm text-stone-600 ring-1 ring-inset ring-stone-200">
              {owner
                ? 'Não há dinheiro para o fornecedor no Cofre: nada muda no dinheiro.'
                : 'Esta pré-venda não tem custo para o fornecedor: o dinheiro das reservas continua todo do clube. Isto só a tira da lista "a pedir".'}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || (withMoney && !paidCents)} className="bg-teal-700 hover:bg-teal-800">
              {saving ? 'A guardar...' : 'Marcar como encomendado'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
