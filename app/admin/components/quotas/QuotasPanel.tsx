'use client'

// Quotas (aba da Gestão, só coordenação real): definições, "Já paguei" por
// confirmar, grelha de quem pagou cada mês/ano, perdões e isenções.
// O dinheiro só entra no Cofre quando um coordenador confirma.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Check, Clock, Gift, HandCoins, Receipt, Settings2, Search, Undo2, X, Wallet, AlertTriangle, CalendarClock, Power,
} from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { displayFont } from '@/components/landing/fonts'
import { SECTION_LABELS } from '@/utils/permissions'
import { METHOD_LABELS, formatCents, formatDay, sinceLabel, toCents } from '@/lib/cofre'
import {
  CHARGE_STATUS_LABELS, addToTotals, chargeStatus, emptyTotals, futurePeriodStarts, isHiddenAccount, isOverdue, longDay, monthsList,
  eventChargeLabel, lisbonDay, periodicityUnit, quotaPeriodLabel, quotaPeriodLongLabel,
  type ChargeStatus, type QuotaCharge, type QuotaEvent, type QuotaExemption, type QuotaPayment, type QuotaPeriod, type QuotaPlan, type QuotaSettings,
} from '@/lib/quotas'
import { coordinatorName, type Coordinator } from '../cofre/fields'
import { QuotaSettingsDialog } from './QuotaSettingsDialog'
import { QuotaPayDialog, type PayLine, type QuotaPayAction } from './QuotaPayDialog'
import { QuotaPersonDialog, type QuotaMember } from './QuotaPersonDialog'
import { ReasonDialog, type ReasonRequest } from './ReasonDialog'
import { EventFeesSection } from './EventFeesSection'

const D = displayFont.className

export interface QuotasData {
  settings: QuotaSettings | null
  plans: QuotaPlan[]
  periods: QuotaPeriod[]
  charges: QuotaCharge[]
  payments: QuotaPayment[]
  exemptions: QuotaExemption[]
  /** Eventos com contribuição (ou que já tiveram). */
  events: QuotaEvent[]
}

interface Props {
  data: QuotasData
  members: (QuotaMember & { role: string | null })[]
  coordinators: Coordinator[]
  currentUserId: string
  today: string
}

type Filter = 'todos' | 'em_falta' | 'a_confirmar' | 'isentos'

const PAYMENT_STATUS: Record<QuotaPayment['status'], { label: string; cls: string }> = {
  a_confirmar: { label: 'A confirmar', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  confirmado: { label: 'Confirmado', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  recusado: { label: 'Recusado', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  cancelado: { label: 'Desfeito', cls: 'bg-stone-100 text-stone-500 ring-stone-200' },
  anulado: { label: 'Anulado', cls: 'bg-stone-100 text-stone-500 ring-stone-200' },
}

export function QuotasPanel({ data, members, coordinators, currentUserId, today }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [payAction, setPayAction] = useState<QuotaPayAction | null>(null)
  const [reason, setReason] = useState<ReasonRequest | null>(null)
  const [personId, setPersonId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('todos')
  const [section, setSection] = useState('all')
  const [search, setSearch] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [now] = useState(() => Date.now())

  const enabled = !!data.settings?.enabled
  const eventsEnabled = !!data.settings?.event_fees_enabled
  const eventDefaultCents = toCents(data.settings?.event_fee_default_eur ?? 1)
  const eventById = useMemo(() => new Map(data.events.map(e => [e.id, e])), [data.events])
  const periodCharges = useMemo(() => data.charges.filter(c => c.period_id), [data.charges])
  const eventCharges = useMemo(() => data.charges.filter(c => c.event_id), [data.charges])
  const openPlan = data.plans.find(p => !p.ends_on) ?? null
  const periodById = useMemo(() => new Map(data.periods.map(p => [p.id, p])), [data.periods])
  const paymentById = useMemo(() => new Map(data.payments.map(p => [p.id, p])), [data.payments])
  const chargeById = useMemo(() => new Map(data.charges.map(c => [c.id, c])), [data.charges])
  const exemptionByUser = useMemo(() => new Map(data.exemptions.map(e => [e.user_id, e])), [data.exemptions])
  const memberById = useMemo(() => new Map(members.map(m => [m.id, m])), [members])
  const memberName = (id: string) => memberById.get(id)?.full_name || 'Membro'
  const who = (id: string | null) => coordinatorName(coordinators, id, currentUserId)

  const future = useMemo(() => futurePeriodStarts(openPlan, today, data.periods), [openPlan, today, data.periods])
  const openPlanStarted = !!openPlan && data.periods.some(p => p.plan_id === openPlan.id)
  const lastEnd = data.periods.reduce<string | null>((max, p) => (!max || p.ends_on > max ? p.ends_on : max), null)
  const monthStart = today.slice(0, 8) + '01'
  const earliestStart = lastEnd && lastEnd >= monthStart
    ? (() => { const d = new Date(Date.UTC(+lastEnd.slice(0, 4), +lastEnd.slice(5, 7), 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01` })()
    : monthStart
  // Plano que ainda vai começar (depois de uma mudança de valor), para avisar.
  const startedPlan = data.plans.filter(p => p.starts_on <= today).sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0] ?? null
  const upcoming = openPlan && openPlan.starts_on > today ? openPlan : null
  const shownPlan = upcoming && startedPlan ? startedPlan : openPlan

  // ── Períodos: os que já começaram + os futuros já pagos ───────────────────
  const periodsWithPaidFuture = useMemo(() => new Set(periodCharges.filter(c => c.payment_id).map(c => c.period_id)), [periodCharges])
  const allPeriods = useMemo(() => data.periods
    .filter(p => p.starts_on <= today || periodsWithPaidFuture.has(p.id))
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on)), [data.periods, today, periodsWithPaidFuture])
  const currentPeriod = allPeriods.filter(p => p.starts_on <= today).at(-1) ?? null
  const visiblePeriods = showAll ? allPeriods : allPeriods.slice(Math.max(0, allPeriods.filter(p => p.starts_on <= today).length - 6), allPeriods.filter(p => p.starts_on <= today).length + 3)

  // ── Pessoas ────────────────────────────────────────────────────────────────
  const chargesByUser = useMemo(() => {
    const map = new Map<string, Map<string, QuotaCharge>>()
    for (const c of periodCharges) {
      const byPeriod = map.get(c.user_id) ?? new Map<string, QuotaCharge>()
      byPeriod.set(c.period_id!, c)
      map.set(c.user_id, byPeriod)
    }
    return map
  }, [periodCharges])
  const eventChargesByUser = useMemo(() => {
    const map = new Map<string, QuotaCharge[]>()
    for (const c of eventCharges) map.set(c.user_id, [...(map.get(c.user_id) ?? []), c])
    return map
  }, [eventCharges])

  const statusOf = (c: QuotaCharge): ChargeStatus => chargeStatus(c, paymentById, c.period_id ? periodById.get(c.period_id) : null)

  const people = useMemo(() => members
    .filter(m => chargesByUser.has(m.id) || eventChargesByUser.has(m.id) || exemptionByUser.has(m.id)
      || ((m.role === 'desbravador' || m.role === 'dirigente') && !isHiddenAccount(m.full_name)))
    .map(m => {
      const byPeriod = chargesByUser.get(m.id) ?? new Map<string, QuotaCharge>()
      let missingCents = 0
      let pending = 0
      let overdue = false
      for (const c of byPeriod.values()) {
        const p = periodById.get(c.period_id!)
        if (!p || p.starts_on > today) continue
        const s = statusOf(c)
        if (s === 'por_pagar') { missingCents += toCents(c.amount_eur); if (isOverdue(s, p.due_on, today)) overdue = true }
        if (s === 'a_confirmar') pending++
      }
      // Contribuições por evento: devem-se desde o dia do evento.
      const events = eventChargesByUser.get(m.id) ?? []
      for (const c of events) {
        const s = statusOf(c)
        if (s === 'por_pagar') missingCents += toCents(c.amount_eur)
        if (s === 'a_confirmar') pending++
      }
      return { ...m, byPeriod, events, missingCents, pending, overdue, exempt: exemptionByUser.has(m.id) }
    })
    .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'pt')),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [members, chargesByUser, eventChargesByUser, exemptionByUser, periodById, paymentById, today])

  const s = search.trim().toLowerCase()
  const rows = people
    .filter(p => section === 'all' || p.section === section)
    .filter(p => !s || (p.full_name || '').toLowerCase().includes(s))
    .filter(p => filter === 'todos' ? true
      : filter === 'em_falta' ? p.missingCents > 0
        : filter === 'a_confirmar' ? p.pending > 0
          : p.exempt)

  // ── Totais (período atual e tudo o que já começou) ─────────────────────────
  const totalsFor = (periodIds: Set<string>) => {
    const t = emptyTotals()
    for (const c of periodCharges) if (periodIds.has(c.period_id!)) addToTotals(t, statusOf(c), c.amount_eur)
    return t
  }
  const currentTotals = currentPeriod ? totalsFor(new Set([currentPeriod.id])) : emptyTotals()
  const allTotals = totalsFor(new Set(allPeriods.filter(p => p.starts_on <= today).map(p => p.id)))
  for (const c of eventCharges) addToTotals(allTotals, statusOf(c), c.amount_eur)

  // ── Pagamentos ─────────────────────────────────────────────────────────────
  /** "dez 2026" ou "Reunião 14/12". */
  const chargeName = (c: QuotaCharge) => {
    if (c.period_id) {
      const p = periodById.get(c.period_id)
      return p ? quotaPeriodLabel(p.starts_on, p.ends_on, p.periodicity) : '—'
    }
    const e = c.event_id ? eventById.get(c.event_id) : null
    return e ? eventChargeLabel(e.title, lisbonDay(e.start_at)) : 'Evento'
  }
  const linesOf = (payment: QuotaPayment): PayLine[] => payment.charge_ids
    .map(id => chargeById.get(id))
    .filter((c): c is QuotaCharge => !!c)
    .map(c => ({ who: memberName(c.user_id), period: chargeName(c), cents: toCents(c.amount_eur) }))
  const pendingPayments = data.payments.filter(p => p.status === 'a_confirmar').sort((a, b) => a.created_at.localeCompare(b.created_at))
  const history = data.payments.filter(p => p.status !== 'a_confirmar').sort((a, b) => (b.resolved_at || b.created_at).localeCompare(a.resolved_at || a.created_at)).slice(0, 25)

  const rpc = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    if (error) { toast.error(error.message || 'Não foi possível guardar.'); return false }
    toast.success(ok)
    router.refresh()
    return true
  }

  const confirmPayment = (payment: QuotaPayment) => {
    const lines = linesOf(payment)
    setPayAction({ mode: 'confirm', payment, lines, totalCents: toCents(payment.amount_eur), declaredBy: payment.declared_by ? memberName(payment.declared_by) : 'Alguém' })
  }
  const rejectPayment = (payment: QuotaPayment) => setReason({
    title: 'Recusar pagamento',
    description: 'As quotas voltam a "por pagar" e a pessoa vê o motivo no Painel.',
    label: 'Motivo',
    placeholder: 'Ex.: não recebi nada no MB Way',
    submit: 'Recusar',
    required: true,
    destructive: true,
    run: r => rpc('quota_reject_payment', { p_payment_id: payment.id, p_reason: r }, 'Pagamento recusado.'),
  })
  const reversePayment = (payment: QuotaPayment) => setReason({
    title: 'Anular pagamento',
    description: `Fica um estorno de ${formatCents(toCents(payment.amount_eur) + toCents(payment.extra_eur))} no Cofre e as quotas voltam a "por pagar". Usa só para enganos.`,
    label: 'Motivo',
    placeholder: 'Ex.: registado na pessoa errada',
    submit: 'Anular',
    required: true,
    destructive: true,
    run: r => rpc('quota_reverse_payment', { p_payment_id: payment.id, p_reason: r }, 'Pagamento anulado.'),
  })
  const forgivePeriod = (p: QuotaPeriod) => p.forgiven_at
    ? (confirm(`Desfazer o perdão de ${quotaPeriodLongLabel(p.starts_on, p.ends_on, p.periodicity)}? As quotas voltam a ficar por pagar.`)
      && rpc('quota_unforgive_period', { p_period_id: p.id }, 'Perdão desfeito.'))
    : setReason({
      title: `Perdoar ${quotaPeriodLongLabel(p.starts_on, p.ends_on, p.periodicity)} a todos`,
      description: 'Desaparece do Painel de toda a gente. As quotas já pagas ficam pagas. Não mexe no Cofre e pode desfazer-se.',
      label: 'Motivo',
      placeholder: 'Ex.: não houve atividades',
      submit: 'Perdoar a todos',
      required: false,
      run: r => rpc('quota_forgive_period', { p_period_id: p.id, p_reason: r || null }, 'Perdoado a todos.'),
    })

  const person = personId ? people.find(p => p.id === personId) ?? null : null
  const sectionOptions = Array.from(new Set(people.map(p => p.section).filter(Boolean))) as string[]

  // ── Sem quotas ainda ───────────────────────────────────────────────────────
  if (!enabled && data.plans.length === 0 && !eventsEnabled && eventCharges.length === 0) {
    return (
      <div className="space-y-6">
        <section className="relative overflow-hidden rounded-[2rem] bg-violet-950 p-6 text-white shadow-xl sm:p-8">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-violet-300"><Receipt className="h-4 w-4" /> Quotas</p>
          <h2 className={`${D} mt-1 text-3xl font-extrabold leading-none sm:text-4xl`}>As quotas estão desligadas</h2>
          <p className="mt-3 max-w-xl text-sm text-violet-100/80">
            Liga as quotas e escolhe se são mensais ou anuais e o valor. Cada pessoa vê no Painel quanto tem de pagar e diz «Já paguei»; um coordenador confirma e o dinheiro entra no Cofre.
          </p>
          <Button onClick={() => setSettingsOpen(true)} className="mt-5 gap-1.5 bg-white text-violet-950 hover:bg-violet-100">
            <Power className="h-4 w-4" /> Ligar as quotas
          </Button>
        </section>
        {settingsOpen && (
          <QuotaSettingsDialog enabled={false} startEnabled openPlan={null} openPlanStarted={false} earliestStart={earliestStart} eventSettings={data.settings} onClose={() => setSettingsOpen(false)} />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* ── Cabeçalho ───────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-[2rem] bg-violet-950 p-5 text-white shadow-xl shadow-violet-950/20 sm:p-7">
        <div aria-hidden className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: 'radial-gradient(45% 70% at 100% 0%, rgba(167,139,250,.25), transparent 70%), radial-gradient(40% 60% at 0% 100%, rgba(16,185,129,.18), transparent 70%)' }} />
        <div className="relative flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-violet-300">
              <Receipt className="h-4 w-4" /> Quotas
              <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] tracking-wider ${enabled ? 'bg-emerald-400/20 text-emerald-200' : 'bg-white/10 text-white/60'}`}>
                {enabled ? 'Ligadas' : 'Desligadas'}
              </span>
            </p>
            <h2 className={`${D} mt-1 text-3xl font-extrabold leading-none sm:text-4xl`}>
              {shownPlan ? `${formatCents(toCents(shownPlan.amount_eur))} ${periodicityUnit(shownPlan.periodicity)}` : 'Sem quotas novas'}
            </h2>
            {shownPlan && (
              <p className="mt-2 text-sm text-violet-100/75">
                Paga-se até ao dia {shownPlan.due_day} {shownPlan.periodicity === 'mensal' ? 'de cada mês' : 'do primeiro mês'}
                {shownPlan.skip_months?.length ? ` · sem quota em ${monthsList(shownPlan.skip_months)}` : ''}
              </p>
            )}
            {upcoming && upcoming !== shownPlan && (
              <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-bold text-amber-200">
                <CalendarClock className="h-3.5 w-3.5" /> A partir de {longDay(upcoming.starts_on)}: {formatCents(toCents(upcoming.amount_eur))} {periodicityUnit(upcoming.periodicity)}
              </p>
            )}
            {!enabled && <p className="mt-1 text-xs font-bold text-amber-200">Quotas desligadas: não aparecem no Painel e não abrem períodos novos.</p>}
            <p className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${eventsEnabled ? 'bg-fuchsia-400/20 text-fuchsia-100' : 'bg-white/10 text-white/60'}`}>
              {eventsEnabled ? `Contribuições por evento ligadas · ${formatCents(eventDefaultCents)} por omissão` : 'Contribuições por evento desligadas'}
            </p>
          </div>
          <Button onClick={() => setSettingsOpen(true)} className="gap-1.5 bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/20">
            <Settings2 className="h-4 w-4" /> Definições
          </Button>
        </div>

        <div className="relative mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat icon={Wallet} tone="from-emerald-500 to-teal-700"
            label={currentPeriod ? `Pago · ${quotaPeriodLabel(currentPeriod.starts_on, currentPeriod.ends_on, currentPeriod.periodicity)}` : 'Pago'}
            value={formatCents(currentTotals.paidCents)} sub={`${currentTotals.paidCount} de ${currentTotals.paidCount + currentTotals.pendingCount + currentTotals.missingCount} pessoas`} />
          <Stat icon={Clock} tone="from-amber-400 to-orange-600" label="A confirmar" value={String(pendingPayments.length)}
            sub={pendingPayments.length ? `${formatCents(pendingPayments.reduce((a, p) => a + toCents(p.amount_eur), 0))} por confirmar` : 'nada à espera'} />
          <Stat icon={AlertTriangle} tone="from-rose-500 to-pink-700" label="Em falta (tudo)" value={formatCents(allTotals.missingCents)}
            sub={`${allTotals.missingCount} quotas${allTotals.forgivenCount ? ` · ${allTotals.forgivenCount} perdoadas` : ''}`} />
        </div>
      </section>

      {/* ── A confirmar ─────────────────────────────────────────── */}
      {pendingPayments.length > 0 && (
        <section className="rounded-[1.75rem] bg-amber-50/60 p-5 ring-1 ring-inset ring-amber-200 sm:p-6">
          <Title icon={Clock} iconClass="bg-amber-500" title="Disseram que pagaram"
            subtitle="Confirma só quando o dinheiro chegou. Só então entra no Cofre." />
          <ul className="space-y-2">
            {pendingPayments.map(p => {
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
                    <Button size="sm" className="h-8 gap-1 bg-green-600 hover:bg-green-700" onClick={() => confirmPayment(p)}>
                      <Check className="h-4 w-4" /> Confirmar
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 gap-1 text-stone-500" onClick={() => rejectPayment(p)}>
                      <X className="h-4 w-4" /> Recusar
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {/* ── Grelha ──────────────────────────────────────────────── */}
      <section className="rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
        <Title icon={HandCoins} iconClass="bg-violet-700" title="Quem já pagou"
          subtitle="Toca num nome para registar um pagamento, perdoar ou isentar. Toca num mês para o perdoar a todos." />

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-stone-100 p-1">
            {([['todos', 'Todos'], ['em_falta', 'Em falta'], ['a_confirmar', 'A confirmar'], ['isentos', 'Isentos']] as [Filter, string][]).map(([f, label]) => (
              <button key={f} type="button" onClick={() => setFilter(f)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${filter === f ? 'bg-white text-blue-950 shadow-sm' : 'text-stone-500 hover:text-stone-800'}`}>
                {label}
              </button>
            ))}
          </div>
          {sectionOptions.length > 1 && (
            <select aria-label="Classe" value={section} onChange={e => setSection(e.target.value)} className="h-9 rounded-md border border-input bg-white px-2 text-xs font-bold text-stone-700">
              <option value="all">Todas as classes</option>
              {sectionOptions.map(sec => <option key={sec} value={sec}>{SECTION_LABELS[sec] || sec}</option>)}
            </select>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-stone-400" />
            <Input aria-label="Procurar" placeholder="Procurar" value={search} onChange={e => setSearch(e.target.value)} className="h-9 w-40 pl-8 text-xs" />
          </div>
          {allPeriods.length > visiblePeriods.length && (
            <button type="button" onClick={() => setShowAll(true)} className="text-xs font-bold text-violet-700 hover:underline">Ver todos os períodos</button>
          )}
        </div>

        {visiblePeriods.length === 0 && eventCharges.length === 0 ? (
          <p className="py-8 text-center text-sm text-stone-400">Ainda não abriu nenhum período. {openPlan && `O primeiro abre a ${longDay(openPlan.starts_on)}.`}</p>
        ) : (
          <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-white py-2 pr-3 text-left text-[11px] font-extrabold uppercase tracking-wider text-stone-400">Pessoa</th>
                  {visiblePeriods.map(p => {
                    const t = totalsFor(new Set([p.id]))
                    return (
                      <th key={p.id} className="px-1 py-2 text-center align-bottom">
                        <button type="button" onClick={() => forgivePeriod(p)}
                          title={p.forgiven_at ? 'Perdoado a todos: toca para desfazer' : 'Perdoar a todos'}
                          className={`inline-flex flex-col items-center rounded-lg px-2 py-1 text-[11px] font-extrabold capitalize hover:bg-violet-50 ${p.forgiven_at ? 'text-stone-400 line-through' : p.starts_on > today ? 'text-violet-500' : 'text-blue-950'}`}>
                          {quotaPeriodLabel(p.starts_on, p.ends_on, p.periodicity)}
                          <span className="text-[10px] font-bold normal-case text-stone-400 no-underline">{t.paidCount}/{t.paidCount + t.pendingCount + t.missingCount}</span>
                        </button>
                      </th>
                    )
                  })}
                  <th className="py-2 pl-3 text-right text-[11px] font-extrabold uppercase tracking-wider text-stone-400">Em falta</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(p => (
                  <tr key={p.id} className="group">
                    <td className="sticky left-0 z-10 border-t border-stone-100 bg-white py-2 pr-3">
                      <button type="button" onClick={() => setPersonId(p.id)} className="flex max-w-[11rem] flex-col text-left">
                        <span className="truncate font-bold text-blue-950 group-hover:text-violet-700">{p.full_name || 'Membro'}</span>
                        <span className="truncate text-[10px] text-stone-400">
                          {p.section ? SECTION_LABELS[p.section] || p.section : ''}
                          {p.exempt && <span className="ml-1 font-bold text-violet-600">· isento</span>}
                        </span>
                      </button>
                    </td>
                    {visiblePeriods.map(period => {
                      const c = p.byPeriod.get(period.id)
                      return (
                        <td key={period.id} className="border-t border-stone-100 px-1 py-2 text-center">
                          <button type="button" onClick={() => setPersonId(p.id)} className="inline-flex">
                            <Cell status={c ? statusOf(c) : null} overdue={!!c && isOverdue(statusOf(c), period.due_on, today)} />
                          </button>
                        </td>
                      )
                    })}
                    <td className={`border-t border-stone-100 py-2 pl-3 text-right font-bold tabular-nums ${p.missingCents ? (p.overdue ? 'text-rose-600' : 'text-blue-950') : 'text-stone-300'}`}>
                      {p.missingCents ? formatCents(p.missingCents) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="py-6 text-center text-sm text-stone-400">Ninguém com estes filtros.</p>}
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-3 text-[11px] text-stone-500">
          <Legend status="pago" label="Pago" /> <Legend status="a_confirmar" label="A confirmar" /> <Legend status="por_pagar" label="Por pagar" />
          <Legend status="por_pagar" overdue label="Atrasada" /> <Legend status="perdoado" label="Perdoado" /> <Legend status={null} label="Sem quota" />
        </div>
      </section>

      <EventFeesSection
        events={data.events}
        charges={eventCharges}
        paymentById={paymentById}
        memberName={memberName}
        enabled={eventsEnabled}
        defaultCents={eventDefaultCents}
        onPay={setPayAction}
        onReason={setReason}
      />

      {/* ── Últimos pagamentos ──────────────────────────────────── */}
      {history.length > 0 && (
        <section className="rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
          <Title icon={Receipt} iconClass="bg-blue-950" title="Últimos pagamentos" subtitle="Um engano num pagamento confirmado anula-se aqui (fica um estorno no Cofre)." />
          <ul className="divide-y divide-stone-100">
            {history.map(p => {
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
                    <button type="button" onClick={() => reversePayment(p)} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold text-stone-400 hover:bg-red-50 hover:text-red-600">
                      <Undo2 className="h-3 w-3" /> Anular
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {settingsOpen && (
        <QuotaSettingsDialog enabled={enabled} eventSettings={data.settings} openPlan={openPlan} lastPlan={data.plans.at(-1) ?? null} openPlanStarted={openPlanStarted} earliestStart={earliestStart} onClose={() => setSettingsOpen(false)} />
      )}
      {person && (
        <QuotaPersonDialog
          key={person.id}
          member={person}
          charges={[...Array.from(person.byPeriod.values()), ...person.events]}
          eventById={eventById}
          periodById={periodById}
          paymentById={paymentById}
          exemption={exemptionByUser.get(person.id) ?? null}
          future={enabled ? future : []}
          today={today}
          coordinators={coordinators}
          currentUserId={currentUserId}
          canPay={enabled}
          onClose={() => setPersonId(null)}
          onPay={a => { setPersonId(null); setPayAction(a) }}
          onReason={r => { setPersonId(null); setReason(r) }}
        />
      )}
      {payAction && (
        <QuotaPayDialog action={payAction} onClose={() => setPayAction(null)} coordinators={coordinators} currentUserId={currentUserId} today={today} />
      )}
      {reason && <ReasonDialog request={reason} onClose={() => setReason(null)} />}
    </div>
  )
}

const CELL: Record<ChargeStatus, string> = {
  pago: 'bg-emerald-500 text-white',
  a_confirmar: 'bg-amber-400 text-white',
  por_pagar: 'bg-white ring-1 ring-inset ring-stone-300',
  perdoado: 'bg-stone-200 text-stone-500',
}

function Cell({ status, overdue = false }: { status: ChargeStatus | null; overdue?: boolean }) {
  if (!status) return <span className="flex h-7 w-7 items-center justify-center text-stone-300">—</span>
  return (
    <span title={overdue ? 'Atrasada' : CHARGE_STATUS_LABELS[status]} className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-black ${overdue ? 'bg-rose-50 ring-1 ring-inset ring-rose-300' : CELL[status]}`}>
      {status === 'pago' ? <Check className="h-4 w-4" /> : status === 'a_confirmar' ? <Clock className="h-3.5 w-3.5" /> : status === 'perdoado' ? <Gift className="h-3.5 w-3.5" /> : overdue ? <span className="h-2 w-2 rounded-full bg-rose-500" /> : null}
    </span>
  )
}

function Legend({ status, overdue, label }: { status: ChargeStatus | null; overdue?: boolean; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><Cell status={status} overdue={overdue} /> {label}</span>
}

function Stat({ icon: Icon, tone, label, value, sub }: { icon: React.ElementType; tone: string; label: string; value: string; sub: string }) {
  return (
    <div className="relative flex items-center gap-3 overflow-hidden rounded-2xl bg-white/[0.07] p-3 ring-1 ring-inset ring-white/10 sm:block sm:p-4">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md ${tone}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11px] font-extrabold uppercase tracking-wider text-violet-100/70 sm:mt-3">{label}</p>
        <p className={`${D} text-2xl font-extrabold leading-tight sm:text-3xl`}>{value}</p>
        <p className="mt-0.5 truncate text-[11px] text-violet-100/60" title={sub}>{sub}</p>
      </div>
    </div>
  )
}

function Title({ icon: Icon, iconClass, title, subtitle }: { icon: React.ElementType; iconClass: string; title: string; subtitle?: string }) {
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
