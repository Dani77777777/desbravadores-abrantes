// =============================================
// Quotas do clube (supabase-migration-cofre-quotas.sql)
//
// Mensais ou anuais, como a coordenação escolher. Cada período abre-se sozinho
// (quota_sync) e cria uma quota para cada desbravador e dirigente. O membro diz
// "Já paguei", a coordenação confirma e só então entra no Cofre.
// Os euros passam a cêntimos inteiros à entrada (toCents de lib/cofre.ts).
// =============================================

import { toCents, type PaymentMethod } from './cofre'
import { CLUBE } from '@/clube.config'

export type QuotaPeriodicity = 'mensal' | 'anual'
export type QuotaPaymentStatus = 'a_confirmar' | 'confirmado' | 'recusado' | 'cancelado' | 'anulado'
/** Estado de uma quota de uma pessoa. */
export type ChargeStatus = 'por_pagar' | 'a_confirmar' | 'pago' | 'perdoado'

export interface QuotaSettings {
  enabled: boolean
  // supabase-migration-cofre-contribuicoes.sql (antes dela não existem)
  event_fees_enabled?: boolean
  event_fee_default_eur?: number | string
  updated_at: string
  updated_by: string | null
}

export interface QuotaPlan {
  id: string
  starts_on: string
  ends_on: string | null
  periodicity: QuotaPeriodicity
  amount_eur: number | string
  due_day: number
  skip_months: number[]
  created_at: string
}

export interface QuotaPeriod {
  id: string
  plan_id: string
  periodicity: QuotaPeriodicity
  starts_on: string
  ends_on: string
  due_on: string
  amount_eur: number | string
  forgiven_at: string | null
  forgiven_by: string | null
  forgiven_reason: string | null
}

/** O que é uma quota: de um período, contribuição de um evento ou inscrição num evento pago. */
export type ChargeKind = 'quota' | 'contribuicao' | 'inscricao'

export interface QuotaCharge {
  id: string
  /** Quota de um período (mês/ano)... */
  period_id: string | null
  /** null numa visita sem conta (inscrições). */
  user_id: string | null
  /** ...ou contribuição / inscrição de um evento (supabase-migration-cofre-contribuicoes.sql). */
  event_id?: string | null
  // supabase-migration-cofre-inscricoes.sql (antes dela não existem)
  kind?: ChargeKind
  /** Visita sem conta numa inscrição (então user_id é null). */
  guest_name?: string | null
  refunded_at?: string | null
  refund_reason?: string | null
  amount_eur: number | string
  payment_id: string | null
  forgiven_at: string | null
  forgiven_by: string | null
  forgiven_reason: string | null
  forgiven_with_period: boolean
}

export interface QuotaPayment {
  id: string
  created_at: string
  declared_by: string | null
  status: QuotaPaymentStatus
  method: PaymentMethod
  received_by: string
  amount_eur: number | string
  extra_eur: number | string
  paid_on: string
  charge_ids: string[]
  note: string | null
  resolved_at: string | null
  resolved_by: string | null
  resolved_reason: string | null
}

export interface QuotaExemption {
  user_id: string
  reason: string | null
  created_by: string | null
  created_at: string
}

// ── O que o Painel recebe (quota_my_overview) ─────────────────────────────────

export interface OverviewCharge {
  id: string
  /** 'evento' = contribuição de um evento; 'inscricao' = evento pago (starts_on = dia do evento). */
  kind?: 'quota' | 'evento' | 'inscricao'
  starts_on: string
  ends_on: string
  due_on: string
  periodicity: QuotaPeriodicity | null
  event_title?: string | null
  amount_eur: number | string
  status: Exclude<ChargeStatus, 'perdoado'>
  payment_id: string | null
  paid_to: string | null
  method: PaymentMethod | null
  /** Foi quem está a ver que disse "Já paguei" (pode desfazer enquanto não é confirmado). */
  declared_by_me: boolean
}

export interface OverviewPerson {
  user_id: string
  full_name: string | null
  is_me: boolean
  payer: boolean
  charges: OverviewCharge[]
  rejected: { reason: string | null; at: string } | null
  // Contribuições por evento (à parte das quotas)
  event_exempt?: boolean
  rejected_events?: { reason: string | null; at: string } | null
  // Inscrições (eventos pagos)
  rejected_inscriptions?: { reason: string | null; at: string } | null
}

export interface OverviewFuture {
  starts_on: string
  ends_on: string
  amount_eur: number | string
  periodicity: QuotaPeriodicity
}

export type QuotaOverview =
  | { enabled: false }
  | {
    enabled: true
    /** Antes da migração das contribuições não vêm: conta como só quotas. */
    quotas_enabled?: boolean
    events_enabled?: boolean
    today: string
    plan: { periodicity: QuotaPeriodicity; amount_eur: number | string; due_day: number; skip_months: number[]; starts_on: string } | null
    future: OverviewFuture[]
    people: OverviewPerson[]
    coordinators: { id: string; full_name: string | null }[]
  }

// ── Nomes ────────────────────────────────────────────────────────────────────

export const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
export const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

const ym = (iso: string) => ({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)) })

/** "dez 2026", "2027" ou "set 2026–ago 2027" (igual a public.quota_period_label). */
export function quotaPeriodLabel(startsOn: string, endsOn: string, periodicity: QuotaPeriodicity): string {
  const s = ym(startsOn)
  if (periodicity === 'mensal') return `${MONTHS_SHORT[s.m - 1]} ${s.y}`
  if (s.m === 1) return String(s.y)
  const e = ym(endsOn)
  return `${MONTHS_SHORT[s.m - 1]} ${s.y}–${MONTHS_SHORT[e.m - 1]} ${e.y}`
}

/** "Reunião 14/12": uma contribuição de um evento. */
export function eventChargeLabel(title: string | null | undefined, day: string): string {
  return `${title || 'Evento'} ${day.slice(8, 10)}/${day.slice(5, 7)}`
}

/** Nome de uma quota do Painel: período ("dez 2026") ou evento ("Reunião 14/12"). */
export function chargeLabel(c: Pick<OverviewCharge, 'kind' | 'starts_on' | 'ends_on' | 'periodicity' | 'event_title'>): string {
  return c.kind === 'evento' || !c.periodicity
    ? eventChargeLabel(c.event_title, c.starts_on)
    : quotaPeriodLabel(c.starts_on, c.ends_on, c.periodicity)
}

/** "dezembro de 2026" ou "2027" (anual a começar em janeiro) ou "set 2026–ago 2027". */
export function quotaPeriodLongLabel(startsOn: string, endsOn: string, periodicity: QuotaPeriodicity): string {
  const s = ym(startsOn)
  if (periodicity === 'mensal') return `${MONTHS_LONG[s.m - 1]} de ${s.y}`
  return quotaPeriodLabel(startsOn, endsOn, periodicity)
}

/** "3,00 € por mês" / "30,00 € por ano". */
export const periodicityUnit = (p: QuotaPeriodicity) => (p === 'mensal' ? 'por mês' : 'por ano')

/** "meses" / "anos" (ou singular). */
export const periodNoun = (p: QuotaPeriodicity, n: number) =>
  p === 'mensal' ? (n === 1 ? 'mês' : 'meses') : (n === 1 ? 'ano' : 'anos')

/** "agosto" / "julho e agosto" / "junho, julho e agosto". */
export function monthsList(months: number[]): string {
  const names = [...months].sort((a, b) => a - b).map(m => MONTHS_LONG[m - 1])
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

/** "8 de dez" a partir de YYYY-MM-DD. */
export function shortDay(iso: string): string {
  const { m } = ym(iso)
  return `${Number(iso.slice(8, 10))} de ${MONTHS_SHORT[m - 1]}`
}

/** "1 de março de 2027" a partir de YYYY-MM-DD. */
export function longDay(iso: string): string {
  const { y, m } = ym(iso)
  return `${Number(iso.slice(8, 10))} de ${MONTHS_LONG[m - 1]} de ${y}`
}

// ── Estados e totais ─────────────────────────────────────────────────────────

/** Estado de uma quota (o período perdoado a todos também conta como perdoado). */
export function chargeStatus(
  charge: Pick<QuotaCharge, 'payment_id' | 'forgiven_at'>,
  payments: Map<string, Pick<QuotaPayment, 'status'>>,
  period?: Pick<QuotaPeriod, 'forgiven_at'> | null,
): ChargeStatus {
  if (charge.forgiven_at || (period?.forgiven_at && !charge.payment_id)) return 'perdoado'
  const pay = charge.payment_id ? payments.get(charge.payment_id) : null
  if (pay?.status === 'confirmado') return 'pago'
  if (pay?.status === 'a_confirmar') return 'a_confirmar'
  return 'por_pagar'
}

export interface QuotaTotals {
  expectedCents: number
  paidCents: number
  pendingCents: number
  missingCents: number
  forgivenCents: number
  paidCount: number
  pendingCount: number
  missingCount: number
  forgivenCount: number
}

export const emptyTotals = (): QuotaTotals => ({
  expectedCents: 0, paidCents: 0, pendingCents: 0, missingCents: 0, forgivenCents: 0,
  paidCount: 0, pendingCount: 0, missingCount: 0, forgivenCount: 0,
})

/** Junta uma quota aos totais. O que foi perdoado não conta como esperado nem em falta. */
export function addToTotals(t: QuotaTotals, status: ChargeStatus, amount: number | string): QuotaTotals {
  const c = toCents(amount)
  if (status === 'perdoado') {
    t.forgivenCents += c; t.forgivenCount++
    return t
  }
  t.expectedCents += c
  if (status === 'pago') { t.paidCents += c; t.paidCount++ }
  else if (status === 'a_confirmar') { t.pendingCents += c; t.pendingCount++ }
  else { t.missingCents += c; t.missingCount++ }
  return t
}

/** Uma quota está atrasada se ainda não foi paga e o prazo já passou. */
export const isOverdue = (status: ChargeStatus, dueOn: string, today: string) =>
  status === 'por_pagar' && dueOn < today

export const CHARGE_STATUS_LABELS: Record<ChargeStatus, string> = {
  por_pagar: 'Por pagar',
  a_confirmar: 'A confirmar',
  pago: 'Pago',
  perdoado: 'Perdoado',
}

// ── Períodos seguintes (para pagar adiantado) ────────────────────────────────

const addMonths = (iso: string, n: number) => {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/** NÃO MUDAR sem mudar o SQL: último dia de um período que começa em `startsOn`, igual a public.quota_period_end. */
export function quotaPeriodEnd(startsOn: string, periodicity: QuotaPeriodicity): string {
  const next = new Date(Date.UTC(Number(startsOn.slice(0, 4)), Number(startsOn.slice(5, 7)) - 1 + (periodicity === 'anual' ? 12 : 1), 0))
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

export interface FutureStart {
  starts_on: string
  ends_on: string
  amount_eur: number | string
  periodicity: QuotaPeriodicity
}

/**
 * Os próximos períodos (ainda por começar) do plano aberto: até 12 nas mensais,
 * 1 nas anuais. Igual a public.quota_future_starts (um período que já exista
 * mantém o seu valor).
 */
export function futurePeriodStarts(
  plan: Pick<QuotaPlan, 'starts_on' | 'ends_on' | 'periodicity' | 'skip_months' | 'amount_eur'> | null,
  today: string,
  existing: Pick<QuotaPeriod, 'starts_on' | 'amount_eur'>[] = [],
): FutureStart[] {
  if (!plan || plan.ends_on) return []
  const step = plan.periodicity === 'anual' ? 12 : 1
  const limit = plan.periodicity === 'anual' ? 1 : 12
  const amountOf = new Map(existing.map(p => [p.starts_on, p.amount_eur]))
  const out: FutureStart[] = []
  for (let i = 0; out.length < limit && i < 40; i++) {
    const s = addMonths(plan.starts_on, i * step)
    if (s <= today) continue
    if ((plan.skip_months ?? []).includes(Number(s.slice(5, 7)))) continue
    out.push({ starts_on: s, ends_on: quotaPeriodEnd(s, plan.periodicity), amount_eur: amountOf.get(s) ?? plan.amount_eur, periodicity: plan.periodicity })
  }
  return out
}

/** Contas que não entram nas quotas nem no ranking (igual a public.is_hidden_from_ranking). */
export const isHiddenAccount = (name: string | null | undefined) =>
  !name || !name.trim() || name.includes('@') || /teste/i.test(name)

// ── Painel ───────────────────────────────────────────────────────────────────

/** Quotas e contribuições são coisas à parte: cada uma tem o seu cartão no Painel. */
export type QuotaKind = 'quotas' | 'contribuicoes' | 'inscricoes'

type EnabledOverview = Extract<QuotaOverview, { enabled: true }>

/**
 * A parte do Painel de um dos dois (quotas ou contribuições), ou null se estiver
 * desligado: só as suas quotas, quem as deve pagar e o último "Já paguei" recusado.
 */
export function quotaView(o: QuotaOverview | null, kind: QuotaKind): EnabledOverview | null {
  if (!o || !o.enabled) return null
  const isEvent = (c: OverviewCharge) => c.kind === 'evento'
  const isInscription = (c: OverviewCharge) => c.kind === 'inscricao'
  if (kind === 'quotas') {
    if (o.quotas_enabled === false) return null
    return { ...o, people: o.people.map(p => ({ ...p, charges: p.charges.filter(c => !isEvent(c) && !isInscription(c)) })) }
  }
  if (kind === 'inscricoes') {
    return {
      ...o,
      plan: null,
      future: [],
      people: o.people.map(p => ({ ...p, charges: p.charges.filter(isInscription), payer: true, rejected: p.rejected_inscriptions ?? null })),
    }
  }
  if (!o.events_enabled) return null
  return {
    ...o,
    plan: null,
    future: [],
    people: o.people.map(p => ({
      ...p,
      charges: p.charges.filter(isEvent),
      payer: !p.event_exempt,
      rejected: p.rejected_events ?? null,
    })),
  }
}

/** Pessoas a mostrar no cartão: nas quotas quem paga (ou ainda tem quotas); nas contribuições quem as tem. */
export function quotaPeople(view: QuotaOverview | null, kind: QuotaKind): OverviewPerson[] {
  if (!view || !view.enabled) return []
  return view.people.filter(p => (kind === 'quotas' ? p.payer || p.charges.length > 0 : p.charges.length > 0))
}

/** Uma quota já se deve: as quotas quando o período começa; contribuições e inscrições logo (as inscrições pagam-se antes do evento). */
export const isDueNow = (c: Pick<OverviewCharge, 'periodicity' | 'starts_on'>, today: string) =>
  !c.periodicity || c.starts_on <= today

/** Total em falta num cartão, em cêntimos. */
export function quotaMissingCents(view: QuotaOverview | null, kind: QuotaKind): number {
  if (!view || !view.enabled) return 0
  return quotaPeople(view, kind).reduce((acc, p) => acc + p.charges
    .filter(c => c.status === 'por_pagar' && isDueNow(c, view.today))
    .reduce((a, c) => a + toCents(c.amount_eur), 0), 0)
}

// ── Contribuições por evento ─────────────────────────────────────────────────

/** Um evento com contribuição ou inscrição (ou que já teve), para a gestão. */
export interface QuotaEvent {
  id: string
  title: string
  start_at: string
  fee_eur: number | string | null
  /** Preço da inscrição (evento pago); antes da migração das inscrições não vem. */
  price_eur?: number | string | null
  target_section: string | null
}

/** Tipo de uma quota (antes da migração das inscrições não vem: deduz-se). */
export const chargeKind = (c: Pick<QuotaCharge, 'kind' | 'period_id'>): ChargeKind =>
  c.kind ?? (c.period_id ? 'quota' : 'contribuicao')

/** Dia de Lisboa (YYYY-MM-DD) de um timestamp. */
export const lisbonDay = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: CLUBE.fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
