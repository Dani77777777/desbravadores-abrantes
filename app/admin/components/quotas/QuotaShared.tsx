'use client'

// Peças partilhadas pelos separadores Quotas e Contribuições da aba Quotas:
// títulos, números do cabeçalho, "Disseram que pagaram" e últimos pagamentos.

import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, Clock, Receipt, Undo2, X } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { displayFont } from '@/components/landing/fonts'
import { METHOD_LABELS, formatCents, formatDay, sinceLabel, toCents } from '@/lib/cofre'
import type { QuotaPayment } from '@/lib/quotas'
import type { PayLine, QuotaPayAction } from './QuotaPayDialog'
import type { ReasonRequest } from './ReasonDialog'

const D = displayFont.className

export const PAYMENT_STATUS: Record<QuotaPayment['status'], { label: string; cls: string }> = {
  a_confirmar: { label: 'A confirmar', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  confirmado: { label: 'Confirmado', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  recusado: { label: 'Recusado', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  cancelado: { label: 'Desfeito', cls: 'bg-stone-100 text-stone-500 ring-stone-200' },
  anulado: { label: 'Anulado', cls: 'bg-stone-100 text-stone-500 ring-stone-200' },
}

/** Confirmar, recusar e anular pagamentos (iguais nas quotas e nas contribuições). */
export function usePaymentActions({ linesOf, memberName, setPayAction, setReason, what }: {
  linesOf: (p: QuotaPayment) => PayLine[]
  memberName: (id: string | null) => string
  setPayAction: (a: QuotaPayAction) => void
  setReason: (r: ReasonRequest) => void
  /** "as quotas" / "as contribuições" */
  what: string
}) {
  const supabase = createClient()
  const router = useRouter()

  const rpc = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    if (error) { toast.error(error.message || 'Não foi possível guardar.'); return false }
    toast.success(ok)
    router.refresh()
    return true
  }

  const confirmPayment = (payment: QuotaPayment) => setPayAction({
    mode: 'confirm', payment, lines: linesOf(payment), totalCents: toCents(payment.amount_eur),
    declaredBy: payment.declared_by ? memberName(payment.declared_by) : 'Alguém',
  })
  const rejectPayment = (payment: QuotaPayment) => setReason({
    title: 'Recusar pagamento',
    description: `${what[0].toUpperCase()}${what.slice(1)} voltam a "por pagar" e a pessoa vê o motivo no Painel.`,
    label: 'Motivo',
    placeholder: 'Ex.: não recebi nada no MB Way',
    submit: 'Recusar',
    required: true,
    destructive: true,
    run: r => rpc('quota_reject_payment', { p_payment_id: payment.id, p_reason: r }, 'Pagamento recusado.'),
  })
  const reversePayment = (payment: QuotaPayment) => setReason({
    title: 'Anular pagamento',
    description: `Fica um estorno de ${formatCents(toCents(payment.amount_eur) + toCents(payment.extra_eur))} no Cofre e ${what} voltam a "por pagar". Usa só para enganos.`,
    label: 'Motivo',
    placeholder: 'Ex.: registado na pessoa errada',
    submit: 'Anular',
    required: true,
    destructive: true,
    run: r => rpc('quota_reverse_payment', { p_payment_id: payment.id, p_reason: r }, 'Pagamento anulado.'),
  })

  return { rpc, confirmPayment, rejectPayment, reversePayment }
}

export function PendingPayments({ payments, linesOf, who, memberName, now, onConfirm, onReject }: {
  payments: QuotaPayment[]
  linesOf: (p: QuotaPayment) => PayLine[]
  who: (id: string | null) => string
  memberName: (id: string | null) => string
  now: number
  onConfirm: (p: QuotaPayment) => void
  onReject: (p: QuotaPayment) => void
}) {
  if (payments.length === 0) return null
  return (
    <section className="rounded-[1.75rem] bg-amber-50/60 p-5 ring-1 ring-inset ring-amber-200 sm:p-6">
      <Title icon={Clock} iconClass="bg-amber-500" title="Disseram que pagaram"
        subtitle="Confirma só quando o dinheiro chegou. Só então entra no Cofre." />
      <ul className="space-y-2">
        {payments.map(p => {
          const lines = linesOf(p)
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-inset ring-amber-100">
              <div className="min-w-0 flex-1">
                <p className="font-bold text-blue-950">
                  {Array.from(new Set(lines.map(l => l.who))).join(', ')}
                  <span className="ml-2 font-extrabold tabular-nums">{formatCents(toCents(p.amount_eur))}</span>
                </p>
                <p className="text-[11px] text-stone-500">
                  {lines.map(l => l.period).join(', ')} · {METHOD_LABELS[p.method]} a <b>{who(p.received_by)}</b>
                  {' '}· {p.declared_by ? memberName(p.declared_by) : 'alguém'} {sinceLabel(p.created_at, now)}
                  {p.note && <> · «{p.note}»</>}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" className="h-8 gap-1 bg-green-600 hover:bg-green-700" onClick={() => onConfirm(p)}>
                  <Check className="h-4 w-4" /> Confirmar
                </Button>
                <Button size="sm" variant="outline" className="h-8 gap-1 text-stone-500" onClick={() => onReject(p)}>
                  <X className="h-4 w-4" /> Recusar
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function PaymentHistory({ payments, linesOf, who, onReverse }: {
  payments: QuotaPayment[]
  linesOf: (p: QuotaPayment) => PayLine[]
  who: (id: string | null) => string
  onReverse: (p: QuotaPayment) => void
}) {
  if (payments.length === 0) return null
  return (
    <section className="rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
      <Title icon={Receipt} iconClass="bg-blue-950" title="Últimos pagamentos" subtitle="Um engano num pagamento confirmado anula-se aqui (fica um estorno no Cofre)." />
      <ul className="divide-y divide-stone-100">
        {payments.map(p => {
          const lines = linesOf(p)
          const st = PAYMENT_STATUS[p.status]
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="w-12 shrink-0 text-[11px] font-bold leading-tight text-stone-400">{formatDay(p.paid_on).slice(0, 5)}</div>
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  <span className="font-bold text-blue-950">{Array.from(new Set(lines.map(l => l.who))).join(', ')}</span>
                  <span className="text-stone-500"> · {lines.map(l => l.period).join(', ')}</span>
                </p>
                <p className="text-[11px] text-stone-400">
                  {METHOD_LABELS[p.method]} · recebeu {who(p.received_by)}
                  {toCents(p.extra_eur) > 0 && <span className="font-bold text-emerald-700"> · +{formatCents(toCents(p.extra_eur))} a mais</span>}
                  {p.resolved_reason && <> · {p.resolved_reason}</>}
                </p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ring-1 ring-inset ${st.cls}`}>{st.label}</span>
              <span className={`w-20 shrink-0 text-right font-extrabold tabular-nums ${p.status === 'confirmado' ? 'text-emerald-700' : 'text-stone-400 line-through'}`}>
                {formatCents(toCents(p.amount_eur) + toCents(p.extra_eur))}
              </span>
              {p.status === 'confirmado' && (
                <button type="button" onClick={() => onReverse(p)} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold text-stone-400 hover:bg-red-50 hover:text-red-600">
                  <Undo2 className="h-3 w-3" /> Anular
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const STAT_TEXT = {
  violet: ['text-violet-100/70', 'text-violet-100/60'],
  fuchsia: ['text-fuchsia-100/70', 'text-fuchsia-100/60'],
  emerald: ['text-emerald-100/70', 'text-emerald-100/60'],
} as const

export function Stat({ icon: Icon, tone, label, value, sub, accent = 'violet' }: {
  icon: React.ElementType; tone: string; label: string; value: string; sub: string
  /** Cor do texto secundário: quotas (violeta), contribuições (fúcsia), inscrições (esmeralda). */
  accent?: keyof typeof STAT_TEXT
}) {
  return (
    <div className="relative flex items-center gap-3 overflow-hidden rounded-2xl bg-white/[0.07] p-3 ring-1 ring-inset ring-white/10 sm:block sm:p-4">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md ${tone}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={`truncate text-[11px] font-extrabold uppercase tracking-wider sm:mt-3 ${STAT_TEXT[accent][0]}`}>{label}</p>
        <p className={`${D} text-2xl font-extrabold leading-tight sm:text-3xl`}>{value}</p>
        <p className={`mt-0.5 truncate text-[11px] ${STAT_TEXT[accent][1]}`} title={sub}>{sub}</p>
      </div>
    </div>
  )
}

export function Title({ icon: Icon, iconClass, title, subtitle }: { icon: React.ElementType; iconClass: string; title: string; subtitle?: string }) {
  return (
    <div className="mb-5 flex min-w-0 items-start gap-3">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-md ${iconClass}`}>
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <h3 className={`${D} text-lg font-extrabold leading-tight text-blue-950 sm:text-xl`}>{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-stone-500">{subtitle}</p>}
      </div>
    </div>
  )
}
