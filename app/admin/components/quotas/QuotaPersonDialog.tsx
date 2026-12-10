'use client'

// As quotas (ou as contribuições por evento) de uma pessoa: registar pagamento
// (quotas também adiantado), perdoar, desfazer o perdão, anular e isentar.
// Quotas e contribuições têm isenções à parte.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, Clock, Gift, HandCoins, Minus, Plus, ShieldOff, Undo2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { METHOD_LABELS, formatCents, formatDay, toCents } from '@/lib/cofre'
import {
  CHARGE_STATUS_LABELS, chargeStatus, eventChargeLabel, isOverdue, lisbonDay, periodNoun, quotaPeriodLabel, shortDay,
  type ChargeStatus, type FutureStart, type QuotaCharge, type QuotaEvent, type QuotaKind, type QuotaExemption, type QuotaPayment, type QuotaPeriod,
} from '@/lib/quotas'
import { coordinatorName, type Coordinator } from '../cofre/fields'
import type { QuotaPayAction } from './QuotaPayDialog'
import type { ReasonRequest } from './ReasonDialog'

export interface QuotaMember {
  id: string
  full_name: string | null
  section: string | null
}

const STATUS_STYLE: Record<ChargeStatus, string> = {
  por_pagar: 'bg-white text-stone-600 ring-stone-200',
  a_confirmar: 'bg-amber-50 text-amber-800 ring-amber-200',
  pago: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  perdoado: 'bg-stone-100 text-stone-500 ring-stone-200',
}

export function QuotaPersonDialog({
  member, charges, periodById, eventById = new Map(), paymentById, exemption, mode = 'quotas', future, today, coordinators, currentUserId, canPay, onClose, onPay, onReason,
}: {
  member: QuotaMember
  charges: QuotaCharge[]
  periodById: Map<string, QuotaPeriod>
  /** Eventos das contribuições (para o nome e o dia). */
  eventById?: Map<string, QuotaEvent>
  /** Separador: quotas (por omissão) ou contribuições. */
  mode?: QuotaKind
  paymentById: Map<string, QuotaPayment>
  exemption: QuotaExemption | null
  future: FutureStart[]
  today: string
  coordinators: Coordinator[]
  currentUserId: string
  /** As quotas estão ligadas (há plano aberto para adiantar). */
  canPay: boolean
  onClose: () => void
  onPay: (action: QuotaPayAction) => void
  onReason: (request: ReasonRequest) => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [advance, setAdvance] = useState(0)
  const [busy, setBusy] = useState(false)
  const name = member.full_name || 'Membro'

  const rows = useMemo(() => charges
    .map(c => {
      const period = c.period_id ? periodById.get(c.period_id) ?? null : null
      const event = c.event_id ? eventById.get(c.event_id) ?? null : null
      const day = period ? period.starts_on : event ? lisbonDay(event.start_at) : ''
      return {
        c,
        period,
        isEvent: !period,
        starts: day,
        due: period ? period.due_on : day,
        label: period ? quotaPeriodLabel(period.starts_on, period.ends_on, period.periodicity) : eventChargeLabel(event?.title, day),
        status: chargeStatus(c, paymentById, period),
      }
    })
    .filter(r => r.period || r.c.event_id)
    .sort((a, b) => b.starts.localeCompare(a.starts)), [charges, periodById, eventById, paymentById])

  // Os próximos períodos que esta pessoa ainda pode pagar adiantado.
  const taken = new Set(rows.filter(r => !r.isEvent && r.status !== 'por_pagar').map(r => r.starts))
  const advanceOptions = future.filter(f => !taken.has(f.starts_on))
  const advanceSlice = advanceOptions.slice(0, advance)

  const selectedRows = rows.filter(r => selected.has(r.c.id))
  const toPay = selectedRows.filter(r => r.status === 'por_pagar')
  const toUnforgive = selectedRows.filter(r => r.status === 'perdoado' && !r.c.forgiven_with_period)
  const missingCents = rows.filter(r => r.status === 'por_pagar' && r.starts <= today).reduce((a, r) => a + toCents(r.c.amount_eur), 0)
  const unit = rows.find(r => r.period)?.period?.periodicity ?? future[0]?.periodicity ?? 'mensal'
  const hasEvents = rows.some(r => r.isEvent)
  /** "meses" / "anos", ou "quotas" quando há também contribuições. */
  const noun = (n: number) => (hasEvents ? (n === 1 ? 'contribuição' : 'contribuições') : periodNoun(unit, n))

  const toggle = (id: string) => setSelected(s => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  const rpc = async (fn: string, args: Record<string, unknown>, ok: string) => {
    setBusy(true)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { toast.error(error.message || 'Não foi possível guardar.'); return false }
    toast.success(ok)
    router.refresh()
    return true
  }

  const pay = () => {
    const lines = [
      ...toPay.map(r => ({ who: name, period: r.label, cents: toCents(r.c.amount_eur) })),
      ...advanceSlice.map(f => ({ who: name, period: `${quotaPeriodLabel(f.starts_on, f.ends_on, f.periodicity)} (adiantado)`, cents: toCents(f.amount_eur) })),
    ]
    onPay({
      mode: 'record',
      chargeIds: toPay.map(r => r.c.id),
      advance: advance > 0 ? { [member.id]: advance } : {},
      lines,
      totalCents: lines.reduce((a, l) => a + l.cents, 0),
    })
  }

  const forgive = () => onReason({
    title: `Perdoar ${toPay.length} ${noun(toPay.length)}`,
    description: `${name} deixa de ver ${toPay.length === 1 ? 'esta quota' : 'estas quotas'} no Painel. Não mexe no Cofre e pode desfazer-se.`,
    label: 'Motivo',
    placeholder: 'Ex.: esteve doente',
    submit: 'Perdoar',
    required: false,
    run: async reason => {
      const done = await rpc('quota_forgive', { p_charge_ids: toPay.map(r => r.c.id), p_reason: reason || null }, 'Perdoado.')
      if (done) setSelected(new Set())
      return done
    },
  })

  const reversePayment = (payment: QuotaPayment) => onReason({
    title: 'Anular pagamento',
    description: `Fica um estorno de ${formatCents(toCents(payment.amount_eur) + toCents(payment.extra_eur))} no Cofre e ${payment.charge_ids.length === 1 ? 'a quota volta' : `as ${payment.charge_ids.length} quotas voltam`} a "por pagar". Usa só para enganos.`,
    label: 'Motivo',
    placeholder: 'Ex.: registado na pessoa errada',
    submit: 'Anular',
    required: true,
    destructive: true,
    run: reason => rpc('quota_reverse_payment', { p_payment_id: payment.id, p_reason: reason }, 'Pagamento anulado.'),
  })

  const isQuotas = mode === 'quotas'
  const exemptRpc = isQuotas ? 'quota_set_exempt' : 'quota_set_event_exempt'
  const setExempt = (exempt: boolean) => exempt
    ? onReason({
      title: `Isentar ${name} ${isQuotas ? 'das quotas' : 'das contribuições'}`,
      description: isQuotas
        ? 'Deixa de ter quotas novas, e as que estão por pagar ficam perdoadas. Não mexe nas contribuições. Pode tirar-se a isenção mais tarde.'
        : 'Deixa de dever contribuições nos eventos, e as que estão por pagar ficam perdoadas. Não mexe nas quotas. Pode tirar-se a isenção mais tarde.',
      label: 'Motivo',
      placeholder: 'Ex.: é mãe de um desbravador, não é membro',
      submit: 'Isentar',
      required: false,
      run: reason => rpc(exemptRpc, { p_user_id: member.id, p_exempt: true, p_reason: reason || null, p_forgive_open: true }, 'Isenção registada.'),
    })
    : rpc(exemptRpc, { p_user_id: member.id, p_exempt: false }, isQuotas
      ? 'Isenção tirada: volta a ter quotas a partir deste período.'
      : 'Isenção tirada: volta a dever as contribuições dos eventos em que esteve presente.')

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-lg">
        <div className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>{name}</DialogTitle>
            <DialogDescription>
              {exemption ? `Tem isenção ${isQuotas ? 'das quotas' : 'das contribuições'}${exemption.reason ? `: ${exemption.reason}` : ''}.`
                : missingCents > 0 ? `Em falta: ${formatCents(missingCents)}.` : 'Sem quotas em falta.'}
            </DialogDescription>
          </DialogHeader>

          {rows.length === 0 ? (
            <p className="rounded-xl bg-stone-50 py-6 text-center text-sm text-stone-400 ring-1 ring-inset ring-stone-200">{isQuotas ? 'Ainda não tem quotas.' : 'Ainda não tem contribuições.'}</p>
          ) : (
            <ul className="divide-y divide-stone-100 rounded-xl ring-1 ring-inset ring-stone-200">
              {rows.map(({ c, period, label, starts, due, status }) => {
                const pay = c.payment_id ? paymentById.get(c.payment_id) : null
                const selectable = status === 'por_pagar' || (status === 'perdoado' && !c.forgiven_with_period)
                const overdue = !!period && isOverdue(status, due, today)
                return (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Escolher ${label}`}
                      disabled={!selectable}
                      checked={selected.has(c.id)}
                      onChange={() => toggle(c.id)}
                      className="h-4 w-4 shrink-0 accent-violet-700 disabled:opacity-20"
                    />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-bold text-blue-950 ${period ? 'capitalize' : ''}`}>{label}</p>
                      <p className="truncate text-[11px] text-stone-500">
                        {status === 'pago' && pay && <>pago a {coordinatorName(coordinators, pay.received_by, currentUserId)} · {METHOD_LABELS[pay.method]} · {formatDay(pay.paid_on)}</>}
                        {status === 'a_confirmar' && pay && <>disse que pagou a {coordinatorName(coordinators, pay.received_by, currentUserId)}</>}
                        {status === 'perdoado' && (period && (c.forgiven_with_period || period.forgiven_at) ? `perdoado a todos${period.forgiven_reason ? `: ${period.forgiven_reason}` : ''}` : `perdoado${c.forgiven_reason ? `: ${c.forgiven_reason}` : ''}`)}
                        {status === 'por_pagar' && (!period ? 'contribuição do evento' : starts > today ? 'ainda não começou' : overdue ? `atrasada · prazo ${shortDay(due)}` : `prazo ${shortDay(due)}`)}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums text-stone-600">{formatCents(toCents(c.amount_eur))}</span>
                    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ring-1 ring-inset ${overdue ? 'bg-rose-50 text-rose-700 ring-rose-200' : STATUS_STYLE[status]}`}>
                      {status === 'pago' ? <Check className="h-3 w-3" /> : status === 'a_confirmar' ? <Clock className="h-3 w-3" /> : null}
                      {overdue ? 'Atrasada' : CHARGE_STATUS_LABELS[status]}
                    </span>
                    {status === 'pago' && pay && (
                      <button type="button" title="Anular pagamento (engano)" aria-label="Anular pagamento" onClick={() => reversePayment(pay)}
                        className="shrink-0 rounded-full p-1 text-stone-300 hover:bg-red-50 hover:text-red-600">
                        <Undo2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {isQuotas && canPay && !exemption && advanceOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-violet-50/60 p-3 ring-1 ring-inset ring-violet-200">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-blue-950">Pagar adiantado</p>
                <p className="truncate text-[11px] text-stone-500">
                  {advance > 0 ? advanceSlice.map(f => quotaPeriodLabel(f.starts_on, f.ends_on, f.periodicity)).join(', ') : `Até ${advanceOptions.length} ${periodNoun(unit, advanceOptions.length)}.`}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label="Menos" disabled={advance === 0} onClick={() => setAdvance(a => a - 1)}><Minus className="h-4 w-4" /></Button>
                <span className="w-6 text-center font-black tabular-nums">{advance}</span>
                <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label="Mais" disabled={advance >= advanceOptions.length} onClick={() => setAdvance(a => a + 1)}><Plus className="h-4 w-4" /></Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || (toPay.length === 0 && advance === 0)} onClick={pay} className="gap-1.5 bg-green-600 hover:bg-green-700">
              <HandCoins className="h-4 w-4" /> Registar pagamento{toPay.length + advance > 0 ? ` (${toPay.length + advance})` : ''}
            </Button>
            <Button type="button" variant="outline" disabled={busy || toPay.length === 0} onClick={forgive} className="gap-1.5">
              <Gift className="h-4 w-4" /> Perdoar{toPay.length > 0 ? ` (${toPay.length})` : ''}
            </Button>
            {toUnforgive.length > 0 && (
              <Button type="button" variant="outline" disabled={busy}
                onClick={async () => { if (await rpc('quota_unforgive', { p_charge_ids: toUnforgive.map(r => r.c.id) }, 'Perdão desfeito.')) setSelected(new Set()) }}
                className="gap-1.5">
                <Undo2 className="h-4 w-4" /> Desfazer perdão ({toUnforgive.length})
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setExempt(!exemption)} className="ml-auto gap-1.5 text-stone-500">
              <ShieldOff className="h-4 w-4" /> {exemption ? 'Tirar isenção' : isQuotas ? 'Isentar das quotas' : 'Isentar das contribuições'}
            </Button>
          </div>
          <p className="text-[11px] text-stone-400">Escolhe {hasEvents ? 'as contribuições' : `os ${periodNoun(unit, 2)}`} na lista para registar o pagamento ou perdoar.</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
