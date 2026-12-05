'use client'

// Passar dinheiro (cofre_transfer_create): a outro coordenador, ou de numerário
// para a conta (e o contrário). Entre duas pessoas fica por confirmar pela outra
// pessoa; a mudança de numerário/conta da própria pessoa conta logo.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ArrowRight } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { centsToParam, formatCents, parseEurInput, type PaymentMethod } from '@/lib/cofre'
import { CoordinatorSelect, MethodPicker, coordinatorName, type Coordinator } from './fields'

export interface TransferPreset {
  /** Dinheiro do clube, ou para o fornecedor de uma pré-venda. */
  pool: 'clube' | 'fornecedor'
  productId?: string | null
  productName?: string | null
  fromHolder?: string
  toHolder?: string
  amountCents?: number
}

interface Props {
  preset: TransferPreset
  onClose: () => void
  coordinators: Coordinator[]
  currentUserId: string
}

export function TransferDialog({ preset, onClose, coordinators, currentUserId }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const firstOther = coordinators.find(c => c.id !== currentUserId)?.id ?? currentUserId
  const [from, setFrom] = useState(preset.fromHolder ?? currentUserId)
  const [to, setTo] = useState(preset.toHolder ?? firstOther)
  const [fromMethod, setFromMethod] = useState<PaymentMethod>('numerario')
  const [toMethod, setToMethod] = useState<PaymentMethod>(preset.toHolder && preset.toHolder !== (preset.fromHolder ?? currentUserId) ? 'numerario' : 'mbway')
  const [amount, setAmount] = useState(preset.amountCents ? centsToParam(preset.amountCents).replace('.', ',') : '')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const cents = parseEurInput(amount)
  const samePerson = from === to
  const nothingChanges = samePerson && fromMethod === toMethod
  const other = from === currentUserId ? to : from

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cents) return toast.error('Escreve um valor válido (ex.: 12,50).')
    if (nothingChanges) return toast.error('Escolhe outra pessoa ou outro sítio (numerário ou conta).')
    setSaving(true)
    const { data, error } = await supabase.rpc('cofre_transfer_create', {
      p_to_holder: to,
      p_amount: centsToParam(cents),
      p_from_method: fromMethod,
      p_to_method: toMethod,
      p_from_holder: from,
      p_pool: preset.pool,
      p_product_id: preset.pool === 'fornecedor' ? preset.productId : null,
      p_note: note.trim() || null,
    })
    if (error) {
      toast.error(error.message || 'Não foi possível registar a passagem.')
      setSaving(false)
      return
    }
    toast.success((data as { status?: string } | null)?.status === 'confirmada'
      ? 'Passagem registada.'
      : `Passagem registada. Falta ${coordinatorName(coordinators, other, currentUserId)} confirmar no Cofre.`)
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Passar dinheiro</DialogTitle>
            <DialogDescription>
              {preset.pool === 'fornecedor'
                ? <>Dinheiro para o fornecedor de <strong>{preset.productName || 'uma pré-venda'}</strong> (não é do clube).</>
                : 'Dinheiro do clube que muda de mãos, ou de numerário para a conta (e o contrário).'}
              {' '}Entre duas pessoas só conta depois de a outra pessoa confirmar.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="transfer-amount">Valor (€)</Label>
            <Input id="transfer-amount" inputMode="decimal" autoComplete="off" placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} className="text-lg font-bold" />
            {amount && !cents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
            {cents && <p className="text-[11px] text-stone-500">{formatCents(cents)}</p>}
          </div>

          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <CoordinatorSelect id="transfer-from" label="De" value={from} onChange={setFrom} coordinators={coordinators} currentUserId={currentUserId} />
            <ArrowRight className="mb-3 h-4 w-4 text-stone-400" />
            <CoordinatorSelect id="transfer-to" label="Para" value={to} onChange={setTo} coordinators={coordinators} currentUserId={currentUserId} />
          </div>

          <MethodPicker label="Sai de onde?" value={fromMethod} onChange={setFromMethod} />
          <MethodPicker label="Fica onde?" value={toMethod} onChange={setToMethod}
            hint={nothingChanges ? 'Para a mesma pessoa, escolhe um sítio diferente (ex.: numerário → MB Way).' : samePerson ? 'Conta logo: é só o mesmo dinheiro noutro sítio.' : undefined} />

          <div className="space-y-1.5">
            <Label htmlFor="transfer-note">Nota (opcional)</Label>
            <Input id="transfer-note" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="Ex.: depósito no fim da reunião" />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || !cents || nothingChanges} className="bg-blue-950 hover:bg-blue-900">
              {saving ? 'A registar...' : 'Registar passagem'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
