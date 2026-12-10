'use client'

// Mudar o tipo de uma entrada já registada (cofre_reclassify): "Outra entrada",
// donativo ou juros passam uns aos outros. Fica um estorno e um movimento novo,
// com o mesmo valor, pessoa, método e dia. Um donativo pode ficar ligado à
// encomenda de onde veio (ex.: "Extra da Kelly" → donativo da encomenda DA-0008).

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { KIND_LABELS, METHOD_LABELS, formatCents, formatDay, toCents, type CashMovement, type CashMovementKind } from '@/lib/cofre'

export interface PaidOrderOption {
  id: string
  ref: string | null
  label: string
  paidOn: string | null
}

const TARGETS: { kind: CashMovementKind; label: string; hint: string }[] = [
  { kind: 'donativo', label: 'Donativo', hint: 'Dinheiro dado ao clube (ou dado a mais numa encomenda).' },
  { kind: 'juros', label: 'Juros', hint: 'O que a conta rendeu. Só na conta, nunca em numerário.' },
  { kind: 'entrada_outra', label: 'Outra entrada', hint: 'Rifas, inscrições…' },
]

export function ReclassifyDialog({ movement, onClose, paidOrders }: {
  movement: CashMovement
  onClose: () => void
  paidOrders: PaidOrderOption[]
}) {
  const supabase = createClient()
  const router = useRouter()
  const [kind, setKind] = useState<CashMovementKind>(movement.kind === 'donativo' ? 'juros' : 'donativo')
  const [orderId, setOrderId] = useState<string>('')
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)

  const orders = useMemo(() => {
    const s = search.trim().toLowerCase()
    return paidOrders.filter(o => !s || o.label.toLowerCase().includes(s) || (o.ref || '').toLowerCase().includes(s)).slice(0, 50)
  }, [paidOrders, search])

  const sameAsNow = kind === movement.kind && (kind !== 'donativo' || (orderId || null) === (movement.purchase_id ?? null))
  const cashJuros = kind === 'juros' && movement.method === 'numerario'

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (sameAsNow) return toast.error('Já é deste tipo.')
    if (cashJuros) return toast.error('Os juros entram na conta, não em numerário.')
    setSaving(true)
    const { error } = await supabase.rpc('cofre_reclassify', {
      p_movement_id: movement.id,
      p_new_kind: kind,
      p_purchase_id: kind === 'donativo' && orderId ? orderId : null,
    })
    if (error) {
      toast.error(error.message || 'Não foi possível mudar o tipo.')
      setSaving(false)
      return
    }
    toast.success(`Passou a ${TARGETS.find(t => t.kind === kind)?.label.toLowerCase()}.`)
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Mudar tipo</DialogTitle>
            <DialogDescription>
              O movimento fica estornado e é registado outra vez com o tipo certo: mesmo valor, pessoa, método e dia. O dinheiro em mão não muda.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center justify-between gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
            <div className="min-w-0">
              <p className="truncate font-bold text-blue-950">{movement.description}</p>
              <p className="truncate text-xs text-stone-500">
                {KIND_LABELS[movement.kind]} · {METHOD_LABELS[movement.method]} · {formatDay(movement.occurred_on)}
              </p>
            </div>
            <p className="shrink-0 text-lg font-black text-green-800">{formatCents(toCents(movement.amount_eur))}</p>
          </div>

          <div className="space-y-1.5">
            <Label>Passa a</Label>
            <div role="radiogroup" aria-label="Novo tipo" className="grid grid-cols-3 gap-2">
              {TARGETS.map(t => (
                <button
                  key={t.kind}
                  type="button"
                  role="radio"
                  aria-checked={kind === t.kind}
                  onClick={() => setKind(t.kind)}
                  className={`rounded-xl px-2 py-2.5 text-xs font-bold ring-1 ring-inset transition-colors ${kind === t.kind ? 'bg-blue-950 text-white ring-blue-950' : 'bg-white text-stone-600 ring-stone-200 hover:bg-stone-50'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-stone-500">{TARGETS.find(t => t.kind === kind)?.hint}</p>
            {cashJuros && <p className="text-[11px] font-bold text-red-600">Este movimento é em numerário: não pode ser juros.</p>}
          </div>

          {kind === 'donativo' && (
            <div className="space-y-1.5">
              <Label htmlFor="reclass-order">Foi dado a mais numa encomenda? (opcional)</Label>
              <Input id="reclass-order-search" placeholder="Procurar por nome ou DA-…" value={search} onChange={e => setSearch(e.target.value)} className="h-9" />
              <select
                id="reclass-order"
                value={orderId}
                onChange={e => setOrderId(e.target.value)}
                className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm font-medium shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <option value="">Não, é um donativo solto</option>
                {orders.map(o => (
                  <option key={o.id} value={o.id}>
                    {o.ref ? `${o.ref} · ` : ''}{o.label}{o.paidOn ? ` · ${formatDay(o.paidOn)}` : ''}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-stone-500">Ligado a uma encomenda, o extra aparece nela e a pessoa vê-o nos seus pedidos.</p>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || sameAsNow || cashJuros} className="bg-blue-950 hover:bg-blue-900">
              {saving ? 'A guardar...' : 'Mudar tipo'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
