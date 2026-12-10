'use client'

// Separador "Contribuições" da aba Quotas: contribuições por evento (ex.: 1 € por
// reunião), à parte das quotas. Definições próprias, "Disseram que pagaram",
// cada evento ("Pagaram na reunião"), cada pessoa (isenções próprias) e os
// últimos pagamentos. No Cofre entram como "Contribuições".

import { useMemo, useState } from 'react'
import { AlertTriangle, Clock, Power, Settings2, Ticket, Users, Wallet, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { displayFont } from '@/components/landing/fonts'
import { SECTION_LABELS } from '@/utils/permissions'
import { formatCents, toCents } from '@/lib/cofre'
import {
  addToTotals, chargeStatus, emptyTotals, eventChargeLabel, isHiddenAccount, lisbonDay,
  type QuotaCharge, type QuotaEvent, type QuotaExemption, type QuotaPayment, type QuotaSettings,
} from '@/lib/quotas'
import { coordinatorName, type Coordinator } from '../cofre/fields'
import { EventFeesSection } from './EventFeesSection'
import { EventFeeSettingsDialog } from './EventFeeSettingsDialog'
import { QuotaPayDialog, type PayLine, type QuotaPayAction } from './QuotaPayDialog'
import { QuotaPersonDialog, type QuotaMember } from './QuotaPersonDialog'
import { ReasonDialog, type ReasonRequest } from './ReasonDialog'
import { PaymentHistory, PendingPayments, Stat, Title, usePaymentActions } from './QuotaShared'

const D = displayFont.className

type Filter = 'todos' | 'em_falta' | 'isentos'

export function ContribuicoesView({ settings, events, charges, payments, exemptions, members, coordinators, currentUserId }: {
  settings: QuotaSettings | null
  events: QuotaEvent[]
  charges: QuotaCharge[]
  payments: QuotaPayment[]
  exemptions: QuotaExemption[]
  members: (QuotaMember & { role: string | null })[]
  coordinators: Coordinator[]
  currentUserId: string
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [payAction, setPayAction] = useState<QuotaPayAction | null>(null)
  const [reason, setReason] = useState<ReasonRequest | null>(null)
  const [personId, setPersonId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('em_falta')
  const [search, setSearch] = useState('')
  const [now] = useState(() => Date.now())

  // Antes da migração das contribuições não há estas definições.
  const available = settings?.event_fees_enabled !== undefined
  const enabled = !!settings?.event_fees_enabled
  const defaultCents = toCents(settings?.event_fee_default_eur ?? 1)

  const eventById = useMemo(() => new Map(events.map(e => [e.id, e])), [events])
  const paymentById = useMemo(() => new Map(payments.map(p => [p.id, p])), [payments])
  const chargeById = useMemo(() => new Map(charges.map(c => [c.id, c])), [charges])
  const exemptionByUser = useMemo(() => new Map(exemptions.map(e => [e.user_id, e])), [exemptions])
  const memberById = useMemo(() => new Map(members.map(m => [m.id, m])), [members])
  const memberName = (id: string | null) => (id ? memberById.get(id)?.full_name || 'Membro' : 'Visita')
  const who = (id: string | null) => coordinatorName(coordinators, id, currentUserId)
  const statusOf = (c: QuotaCharge) => chargeStatus(c, paymentById)

  const chargeName = (c: QuotaCharge) => {
    const e = c.event_id ? eventById.get(c.event_id) : null
    return e ? eventChargeLabel(e.title, lisbonDay(e.start_at)) : 'Evento'
  }
  const linesOf = (payment: QuotaPayment): PayLine[] => payment.charge_ids
    .map(id => chargeById.get(id))
    .filter((c): c is QuotaCharge => !!c)
    .map(c => ({ who: memberName(c.user_id), period: chargeName(c), cents: toCents(c.amount_eur) }))
  const { confirmPayment, rejectPayment, reversePayment } = usePaymentActions({
    linesOf, memberName, setPayAction, setReason, what: 'as contribuições',
  })

  const totals = emptyTotals()
  for (const c of charges) addToTotals(totals, statusOf(c), c.amount_eur)
  const pendingPayments = payments.filter(p => p.status === 'a_confirmar').sort((a, b) => a.created_at.localeCompare(b.created_at))
  const history = payments.filter(p => p.status !== 'a_confirmar')
    .sort((a, b) => (b.resolved_at || b.created_at).localeCompare(a.resolved_at || a.created_at)).slice(0, 25)

  // ── Pessoas ────────────────────────────────────────────────────────────────
  const byUser = useMemo(() => {
    const map = new Map<string, QuotaCharge[]>()
    for (const c of charges) if (c.user_id) map.set(c.user_id, [...(map.get(c.user_id) ?? []), c])
    return map
  }, [charges])
  const people = members
    .filter(m => byUser.has(m.id) || exemptionByUser.has(m.id)
      || ((m.role === 'desbravador' || m.role === 'dirigente') && !isHiddenAccount(m.full_name)))
    .map(m => {
      const list = byUser.get(m.id) ?? []
      const t = emptyTotals()
      for (const c of list) addToTotals(t, statusOf(c), c.amount_eur)
      return { ...m, list, t, exempt: exemptionByUser.has(m.id) }
    })
    .sort((a, b) => b.t.missingCents - a.t.missingCents || (a.full_name || '').localeCompare(b.full_name || '', 'pt'))
  const s = search.trim().toLowerCase()
  const rows = people
    .filter(p => !s || (p.full_name || '').toLowerCase().includes(s))
    .filter(p => filter === 'todos' ? true : filter === 'em_falta' ? p.t.missingCents > 0 : p.exempt)
  const person = personId ? people.find(p => p.id === personId) ?? null : null

  // ── Desligadas e sem nada ──────────────────────────────────────────────────
  if (!enabled && charges.length === 0) {
    return (
      <div className="space-y-6">
        <section className="relative overflow-hidden rounded-[2rem] bg-fuchsia-950 p-6 text-white shadow-xl sm:p-8">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-fuchsia-300"><Ticket className="h-4 w-4" /> Contribuições</p>
          <h2 className={`${D} mt-1 text-3xl font-extrabold leading-none sm:text-4xl`}>As contribuições estão desligadas</h2>
          <p className="mt-3 max-w-xl text-sm text-fuchsia-100/80">
            Liga as contribuições para os eventos poderem pedir um valor (ex.: 1 € por reunião, ou mais num acampamento). Quem fica presente deve-o, diz «Já paguei» no Painel e um coordenador confirma. Funciona com ou sem quotas.
          </p>
          {available ? (
            <Button onClick={() => setSettingsOpen(true)} className="mt-5 gap-1.5 bg-white text-fuchsia-950 hover:bg-fuchsia-100">
              <Power className="h-4 w-4" /> Ligar as contribuições
            </Button>
          ) : (
            <p className="mt-4 text-sm font-bold text-amber-200">Corre primeiro o ficheiro <code>supabase-migration-cofre-contribuicoes.sql</code> no SQL Editor do Supabase.</p>
          )}
        </section>
        {settingsOpen && <EventFeeSettingsDialog enabled={false} startEnabled defaultCents={defaultCents} onClose={() => setSettingsOpen(false)} />}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* ── Cabeçalho ───────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-[2rem] bg-fuchsia-950 p-5 text-white shadow-xl shadow-fuchsia-950/20 sm:p-7">
        <div aria-hidden className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: 'radial-gradient(45% 70% at 100% 0%, rgba(232,121,249,.22), transparent 70%), radial-gradient(40% 60% at 0% 100%, rgba(16,185,129,.18), transparent 70%)' }} />
        <div className="relative flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-fuchsia-300">
              <Ticket className="h-4 w-4" /> Contribuições
              <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] tracking-wider ${enabled ? 'bg-emerald-400/20 text-emerald-200' : 'bg-white/10 text-white/60'}`}>
                {enabled ? 'Ligadas' : 'Desligadas'}
              </span>
            </p>
            <h2 className={`${D} mt-1 text-3xl font-extrabold leading-none sm:text-4xl`}>{formatCents(defaultCents)} por evento</h2>
            <p className="mt-2 text-sm text-fuchsia-100/75">
              {enabled
                ? 'Valor por omissão; cada evento pode pedir outro. Quem fica presente ou atrasado deve a contribuição do evento.'
                : 'Desligadas: não aparecem nos eventos nem no Painel. As que existem ficam guardadas.'}
            </p>
          </div>
          {available && (
            <Button onClick={() => setSettingsOpen(true)} className="gap-1.5 bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/20">
              <Settings2 className="h-4 w-4" /> Definições
            </Button>
          )}
        </div>

        <div className="relative mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat accent="fuchsia" icon={Wallet} tone="from-emerald-500 to-teal-700" label="Recebido" value={formatCents(totals.paidCents)} sub={`${totals.paidCount} contribuições pagas`} />
          <Stat accent="fuchsia" icon={Clock} tone="from-amber-400 to-orange-600" label="A confirmar" value={String(pendingPayments.length)}
            sub={pendingPayments.length ? `${formatCents(pendingPayments.reduce((a, p) => a + toCents(p.amount_eur), 0))} por confirmar` : 'nada à espera'} />
          <Stat accent="fuchsia" icon={AlertTriangle} tone="from-rose-500 to-pink-700" label="Em falta" value={formatCents(totals.missingCents)}
            sub={`${totals.missingCount} por pagar${totals.forgivenCount ? ` · ${totals.forgivenCount} perdoadas` : ''}`} />
        </div>
      </section>

      <PendingPayments payments={pendingPayments} linesOf={linesOf} who={who} memberName={memberName} now={now}
        onConfirm={confirmPayment} onReject={rejectPayment} />

      <EventFeesSection
        events={events}
        charges={charges}
        paymentById={paymentById}
        memberName={memberName}
        enabled={enabled}
        defaultCents={defaultCents}
        onPay={setPayAction}
        onReason={setReason}
      />

      {/* ── Por pessoa ──────────────────────────────────────────── */}
      <section className="rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
        <Title icon={Users} iconClass="bg-fuchsia-700" title="Por pessoa"
          subtitle="Toca num nome para registar um pagamento, perdoar ou isentar das contribuições (à parte das quotas)." />
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-stone-100 p-1">
            {([['em_falta', 'Em falta'], ['todos', 'Todos'], ['isentos', 'Isentos']] as [Filter, string][]).map(([f, label]) => (
              <button key={f} type="button" onClick={() => setFilter(f)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${filter === f ? 'bg-white text-blue-950 shadow-sm' : 'text-stone-500 hover:text-stone-800'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-stone-400" />
            <Input aria-label="Procurar" placeholder="Procurar" value={search} onChange={e => setSearch(e.target.value)} className="h-9 w-40 pl-8 text-xs" />
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-stone-400">{filter === 'em_falta' ? 'Ninguém tem contribuições em falta.' : 'Ninguém com estes filtros.'}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map(p => (
              <li key={p.id}>
                <button type="button" onClick={() => setPersonId(p.id)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-stone-50 p-3 text-left ring-1 ring-inset ring-stone-200 hover:bg-fuchsia-50/60 hover:ring-fuchsia-200">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-blue-950">{p.full_name || 'Membro'}</p>
                    <p className="truncate text-[11px] text-stone-500">
                      {p.section ? SECTION_LABELS[p.section] || p.section : ''}
                      {p.exempt && <span className="ml-1 font-bold text-fuchsia-700">· isento</span>}
                      {p.t.paidCount > 0 && ` · ${p.t.paidCount} pagas`}
                      {p.t.pendingCount > 0 && ` · ${p.t.pendingCount} a confirmar`}
                    </p>
                  </div>
                  <span className={`shrink-0 font-bold tabular-nums ${p.t.missingCents ? 'text-blue-950' : 'text-stone-300'}`}>
                    {p.t.missingCents ? formatCents(p.t.missingCents) : '—'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PaymentHistory payments={history} linesOf={linesOf} who={who} onReverse={reversePayment} />

      {settingsOpen && <EventFeeSettingsDialog enabled={enabled} defaultCents={defaultCents} onClose={() => setSettingsOpen(false)} />}
      {person && (
        <QuotaPersonDialog
          key={person.id}
          mode="contribuicoes"
          member={person}
          charges={person.list}
          periodById={new Map()}
          eventById={eventById}
          paymentById={paymentById}
          exemption={exemptionByUser.get(person.id) ?? null}
          future={[]}
          today={lisbonDay(new Date(now).toISOString())}
          coordinators={coordinators}
          currentUserId={currentUserId}
          canPay={enabled}
          onClose={() => setPersonId(null)}
          onPay={a => { setPersonId(null); setPayAction(a) }}
          onReason={r => { setPersonId(null); setReason(r) }}
        />
      )}
      {payAction && (
        <QuotaPayDialog action={payAction} onClose={() => setPayAction(null)} coordinators={coordinators} currentUserId={currentUserId} today={lisbonDay(new Date(now).toISOString())} />
      )}
      {reason && <ReasonDialog request={reason} onClose={() => setReason(null)} />}
    </div>
  )
}
