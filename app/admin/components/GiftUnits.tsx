'use client'

// Quem recebe cada unidade de uma compra para oferecer: entregar, trocar de
// pessoa ou anular uma entrega. Usado nas encomendas em aberto e no histórico.

import { Check, Clock, Gift, PackageCheck, Undo2, UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { giftProgress, type GiftOrder, type GiftRecipient } from '@/lib/store-gifts'

interface Props {
  order: GiftOrder
  recipients: GiftRecipient[]
  nameOf: (id: string | null) => string
  busy: boolean
  onAssign: () => void
  onDeliver: (ids: string[]) => void
  onUnassign: (unit: GiftRecipient) => void
  onUndo: (unit: GiftRecipient) => void
}

export function GiftUnits({ order, recipients, nameOf, busy, onAssign, onDeliver, onUnassign, onUndo }: Props) {
  const units = recipients
    .filter(r => r.purchase_id === order.id)
    .sort((a, b) => Number(!!a.delivered_at) - Number(!!b.delivered_at) || a.assigned_at.localeCompare(b.assigned_at))
  const { toAssign, toDeliver } = giftProgress(order, recipients)
  const deliverable = units.filter(u => !u.delivered_at && u.recipient_id)

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-pink-100 bg-pink-50/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-extrabold text-pink-800">
          <Gift className="h-4 w-4 shrink-0" />
          {toAssign > 0 && `${toAssign} por atribuir`}
          {toAssign > 0 && toDeliver > 0 && ' · '}
          {toDeliver > 0 && `${toDeliver} por entregar`}
          {toAssign + toDeliver === 0 && 'Oferta entregue'}
        </p>
        <div className="flex flex-wrap gap-2">
          {deliverable.length > 1 && (
            <Button size="sm" variant="outline" className="h-8 gap-1.5 border-green-200 text-green-700 hover:bg-green-50" disabled={busy} onClick={() => onDeliver(deliverable.map(u => u.id))}>
              <PackageCheck className="h-4 w-4" /> Entregar todas ({deliverable.length})
            </Button>
          )}
          {toAssign > 0 && (
            <Button size="sm" className="h-8 gap-1.5 bg-pink-600 hover:bg-pink-700" disabled={busy} onClick={onAssign}>
              <UserPlus className="h-4 w-4" /> Atribuir a…
            </Button>
          )}
        </div>
      </div>

      {units.length > 0 && (
        <ul className="divide-y divide-pink-100">
          {units.map(unit => (
            <li key={unit.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5 text-sm">
              <span className="flex min-w-0 items-center gap-1.5">
                {unit.delivered_at ? <Check className="h-4 w-4 shrink-0 text-green-600" /> : <Clock className="h-4 w-4 shrink-0 text-pink-400" />}
                <span className="truncate font-bold text-gray-800">{nameOf(unit.recipient_id)}</span>
                <span className="shrink-0 text-[11px] text-gray-500">
                  {unit.delivered_at
                    ? `entregue a ${new Date(unit.delivered_at).toLocaleDateString('pt-PT')}`
                    : `atribuída a ${new Date(unit.assigned_at).toLocaleDateString('pt-PT')}`}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {unit.delivered_at ? (
                  <button type="button" disabled={busy} onClick={() => onUndo(unit)} className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-400 hover:text-red-600 disabled:opacity-50">
                    <Undo2 className="h-3 w-3" /> Anular entrega
                  </button>
                ) : (
                  <>
                    {unit.recipient_id && (
                      <Button size="sm" className="h-8 gap-1 bg-green-600 hover:bg-green-700" disabled={busy} onClick={() => onDeliver([unit.id])}>
                        <Check className="h-4 w-4" /> Entregar
                      </Button>
                    )}
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-gray-400 hover:bg-red-50 hover:text-red-600" disabled={busy}
                      aria-label={`Tirar a oferta a ${nameOf(unit.recipient_id)}`} title="Tirar, para escolher outra pessoa" onClick={() => onUnassign(unit)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
