'use client'

// Dinheiro das quotas, ligado ao Cofre:
//   record  → a coordenação regista logo como pago (quota_record_payment)
//   confirm → confirmar um "Já paguei" de um membro (quota_confirm_payment)
// "Recebido" acima do total regista o que a pessoa deu a mais como donativo.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { centsToParam, formatCents, type PaymentMethod } from '@/lib/cofre'
import type { QuotaPayment } from '@/lib/quotas'
import { CoordinatorSelect, MethodPicker, ReceivedField, extraFromReceived, type Coordinator } from '../cofre/fields'

export interface PayLine {
  who: string
  period: string
  cents: number
}

export type QuotaPayAction =
  | { mode: 'record'; chargeIds: string[]; advance: Record<string, number>; lines: PayLine[]; totalCents: number }
  | { mode: 'confirm'; payment: QuotaPayment; lines: PayLine[]; totalCents: number; declaredBy: string }

export function QuotaPayDialog({ action, onClose, coordinators, currentUserId, today }: {
  action: QuotaPayAction
  onClose: () => void
  coordinators: Coordinator[]
  currentUserId: string
  today: string
}) {
  const supabase = createClient()
  const router = useRouter()
  const confirming = action.mode === 'confirm'
  const [method, setMethod] = useState<PaymentMethod>(confirming ? action.payment.method : 'numerario')
  const [receiver, setReceiver] = useState(confirming ? action.payment.received_by : currentUserId)
  const [received, setReceived] = useState('')
  const [keepExtra, setKeepExtra] = useState(true)
  const [date, setDate] = useState(confirming ? action.payment.paid_on : today)
  const [saving, setSaving] = useState(false)

  const extra = extraFromReceived(received, action.totalCents, keepExtra)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (extra === null) return toast.error('O valor recebido não pode ser menos do que o total.')
    setSaving(true)
    const { error } = action.mode === 'confirm'
      ? await supabase.rpc('quota_confirm_payment', {
        p_payment_id: action.payment.id, p_method: method, p_received_by: receiver, p_extra_eur: centsToParam(extra),
      })
      : await supabase.rpc('quota_record_payment', {
        p_charge_ids: action.chargeIds, p_method: method, p_received_by: receiver,
        p_extra_eur: centsToParam(extra), p_paid_on: date, p_advance: action.advance,
      })
    if (error) {
      toast.error(error.message || 'Não foi possível guardar.')
      setSaving(false)
      return
    }
    toast.success(confirming ? 'Pagamento confirmado!' : 'Pagamento registado!')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>{confirming ? 'Confirmar pagamento' : 'Registar pagamento'}</DialogTitle>
            <DialogDescription>
              {confirming
                ? `${action.declaredBy} disse que pagou. Confirma só se o dinheiro chegou: entra no "em mão" de quem recebeu, no Cofre.`
                : 'O dinheiro entra no "em mão" de quem recebeu, no Cofre.'}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
            <ul className="space-y-1 text-sm">
              {action.lines.map((l, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate"><span className="font-bold text-blue-950">{l.who}</span> · {l.period}</span>
                  <span className="shrink-0 font-bold tabular-nums text-stone-600">{formatCents(l.cents)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex items-center justify-between border-t border-stone-200 pt-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-stone-500">Total</span>
              <span className="text-lg font-black text-green-800">{formatCents(action.totalCents)}</span>
            </div>
            {confirming && action.payment.note && <p className="mt-2 text-xs text-stone-600">Nota: «{action.payment.note}»</p>}
          </div>

          <ReceivedField id="quota-received" dueCents={action.totalCents} value={received} onChange={setReceived} keepExtra={keepExtra} onKeepExtraChange={setKeepExtra} />

          <CoordinatorSelect id="quota-receiver" label="Quem recebeu?" value={receiver} onChange={setReceiver} coordinators={coordinators} currentUserId={currentUserId} />

          <MethodPicker label="Como foi pago?" value={method} onChange={setMethod}
            hint={method === 'numerario' ? 'Em dinheiro vivo.' : 'Para a conta pessoal de quem recebeu.'} />

          {!confirming && (
            <div className="space-y-1.5">
              <Label htmlFor="quota-date">Dia em que pagou</Label>
              <Input id="quota-date" type="date" max={today} value={date} onChange={e => setDate(e.target.value || today)} />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || extra === null} className="bg-green-600 hover:bg-green-700">
              {saving ? 'A guardar...' : `${confirming ? 'Confirmar' : 'Registar'} ${formatCents(action.totalCents + (extra ?? 0))}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
