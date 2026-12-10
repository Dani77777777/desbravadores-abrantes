'use client'

// Contribuições por evento (ex.: 1 € por reunião): quem esteve presente deve.
// Em cada evento: quem já pagou, "Pagaram na reunião" (vários de uma vez, entra
// no Cofre num só movimento) e perdoar.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, ChevronDown, Clock, Gift, HandCoins, Ticket } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { displayFont } from '@/components/landing/fonts'
import { formatCents, toCents } from '@/lib/cofre'
import {
  CHARGE_STATUS_LABELS, addToTotals, chargeStatus, emptyTotals, eventChargeLabel, lisbonDay,
  type ChargeStatus, type QuotaCharge, type QuotaEvent, type QuotaPayment,
} from '@/lib/quotas'
import type { QuotaPayAction } from './QuotaPayDialog'
import type { ReasonRequest } from './ReasonDialog'

const D = displayFont.className

const STATUS_STYLE: Record<ChargeStatus, string> = {
  por_pagar: 'bg-white text-stone-600 ring-stone-300',
  a_confirmar: 'bg-amber-50 text-amber-800 ring-amber-200',
  pago: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  perdoado: 'bg-stone-100 text-stone-500 ring-stone-200',
}

export function EventFeesSection({ events, charges, paymentById, memberName, enabled, defaultCents, onPay, onReason }: {
  events: QuotaEvent[]
  charges: QuotaCharge[]
  paymentById: Map<string, QuotaPayment>
  memberName: (id: string | null) => string
  enabled: boolean
  defaultCents: number
  onPay: (action: QuotaPayAction) => void
  onReason: (request: ReasonRequest) => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const [open, setOpen] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showAll, setShowAll] = useState(false)

  const byEvent = useMemo(() => {
    const map = new Map<string, QuotaCharge[]>()
    for (const c of charges) {
      if (!c.event_id) continue
      map.set(c.event_id, [...(map.get(c.event_id) ?? []), c])
    }
    return map
  }, [charges])

  const list = events
    .filter(e => e.fee_eur !== null || byEvent.has(e.id))
    .sort((a, b) => b.start_at.localeCompare(a.start_at))
  const shown = showAll ? list : list.slice(0, 8)

  if (!enabled && list.length === 0) return null

  const statusOf = (c: QuotaCharge) => chargeStatus(c, paymentById)

  const toggleOpen = (id: string) => { setOpen(o => (o === id ? null : id)); setSelected(new Set()) }
  const toggle = (id: string) => setSelected(s => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  return (
    <section className="rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
      <div className="mb-5 flex min-w-0 items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-fuchsia-600 text-white shadow-md">
          <Ticket className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 className={`${D} text-lg font-extrabold leading-tight text-blue-950 sm:text-xl`}>Contribuições por evento</h3>
          <p className="mt-0.5 text-xs text-stone-500">
            {enabled
              ? `Quem esteve presente deve a contribuição do evento (por omissão ${formatCents(defaultCents)}). Marca as presenças e aparece aqui.`
              : 'Desligadas: os eventos não pedem contribuição e o Painel não as mostra. As que existem ficam guardadas.'}
          </p>
        </div>
      </div>

      {list.length === 0 ? (
        <p className="py-6 text-center text-sm text-stone-400">Ainda nenhum evento pediu contribuição. Liga «Pedir contribuição» ao criar um evento.</p>
      ) : (
        <ul className="space-y-2">
          {shown.map(e => {
            const day = lisbonDay(e.start_at)
            const items = (byEvent.get(e.id) ?? []).map(c => ({ c, status: statusOf(c) }))
              .sort((a, b) => memberName(a.c.user_id).localeCompare(memberName(b.c.user_id), 'pt'))
            const t = emptyTotals()
            for (const it of items) addToTotals(t, it.status, it.c.amount_eur)
            const isOpen = open === e.id
            const unpaid = items.filter(it => it.status === 'por_pagar')
            const chosen = unpaid.filter(it => selected.has(it.c.id))
            const allChosen = unpaid.length > 0 && chosen.length === unpaid.length
            return (
              <li key={e.id} className="rounded-2xl ring-1 ring-inset ring-stone-200">
                <button type="button" onClick={() => toggleOpen(e.id)} className="flex w-full items-center gap-3 p-3 text-left">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-blue-950">{eventChargeLabel(e.title, day)}</p>
                    <p className="text-[11px] text-stone-500">
                      {e.fee_eur !== null ? `${formatCents(toCents(e.fee_eur))} por pessoa` : 'já não pede contribuição'}
                      {' · '}{t.paidCount} pagas{t.pendingCount ? ` · ${t.pendingCount} a confirmar` : ''}{t.missingCount ? ` · ${t.missingCount} por pagar` : ''}{t.forgivenCount ? ` · ${t.forgivenCount} perdoadas` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-black tabular-nums text-emerald-700">{formatCents(t.paidCents)}</span>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-stone-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>

                {isOpen && (
                  <div className="space-y-3 border-t border-stone-100 p-3">
                    {items.length === 0 ? (
                      <p className="text-center text-xs text-stone-400">Ainda ninguém tem a presença marcada.</p>
                    ) : (
                      <>
                        {unpaid.length > 1 && (
                          <label className="flex items-center gap-2 text-xs font-bold text-stone-600">
                            <input type="checkbox" className="h-4 w-4 accent-fuchsia-600" checked={allChosen}
                              onChange={() => setSelected(allChosen ? new Set() : new Set(unpaid.map(it => it.c.id)))} />
                            Escolher todos os que faltam pagar ({unpaid.length})
                          </label>
                        )}
                        <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {items.map(({ c, status }) => (
                            <li key={c.id} className="flex items-center gap-2 rounded-xl bg-stone-50 px-2.5 py-1.5">
                              <input type="checkbox" aria-label={`Escolher ${memberName(c.user_id)}`} disabled={status !== 'por_pagar'}
                                checked={selected.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 shrink-0 accent-fuchsia-600 disabled:opacity-20" />
                              <span className="min-w-0 flex-1 truncate text-sm font-medium">{memberName(c.user_id)}</span>
                              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ring-1 ring-inset ${STATUS_STYLE[status]}`}>
                                {status === 'pago' ? <Check className="h-3 w-3" /> : status === 'a_confirmar' ? <Clock className="h-3 w-3" /> : null}
                                {CHARGE_STATUS_LABELS[status]}
                              </span>
                            </li>
                          ))}
                        </ul>
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" size="sm" disabled={chosen.length === 0} className="gap-1.5 bg-green-600 hover:bg-green-700"
                            onClick={() => {
                              const lines = chosen.map(it => ({ who: memberName(it.c.user_id), period: eventChargeLabel(e.title, day), cents: toCents(it.c.amount_eur) }))
                              onPay({ mode: 'record', chargeIds: chosen.map(it => it.c.id), advance: {}, lines, totalCents: lines.reduce((a, l) => a + l.cents, 0) })
                            }}>
                            <HandCoins className="h-4 w-4" /> Pagaram na reunião{chosen.length ? ` (${chosen.length})` : ''}
                          </Button>
                          <Button type="button" size="sm" variant="outline" disabled={chosen.length === 0} className="gap-1.5"
                            onClick={() => onReason({
                              title: `Perdoar ${chosen.length} ${chosen.length === 1 ? 'contribuição' : 'contribuições'}`,
                              description: 'Deixam de aparecer no Painel dessas pessoas. Não mexe no Cofre e pode desfazer-se na ficha da pessoa.',
                              label: 'Motivo',
                              placeholder: 'Ex.: não podia trazer',
                              submit: 'Perdoar',
                              required: false,
                              run: async r => {
                                const { error } = await supabase.rpc('quota_forgive', { p_charge_ids: chosen.map(it => it.c.id), p_reason: r || null })
                                if (error) { toast.error(error.message || 'Não foi possível perdoar.'); return false }
                                toast.success('Perdoado.')
                                setSelected(new Set())
                                router.refresh()
                                return true
                              },
                            })}>
                            <Gift className="h-4 w-4" /> Perdoar{chosen.length ? ` (${chosen.length})` : ''}
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {list.length > shown.length && (
        <button type="button" onClick={() => setShowAll(true)} className="mt-3 text-xs font-bold text-fuchsia-700 hover:underline">Ver todos os eventos ({list.length})</button>
      )}
    </section>
  )
}
