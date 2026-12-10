'use client'

// Separador "Inscrições" da aba Quotas: eventos pagos. Quem diz «Vou» fica a
// dever o preço; paga-se antes do evento. À parte das quotas e das contribuições
// (no Cofre entram como "Inscrições"). Em cada evento: quem pagou, "Pagaram"
// (vários de uma vez), perdoar, reembolsar e registar visitas sem conta.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Check, ChevronDown, Clock, Gift, HandCoins, RotateCcw, UserPlus, Wallet } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { displayFont } from '@/components/landing/fonts'
import { centsToParam, formatCents, toCents, type PaymentMethod } from '@/lib/cofre'
import {
  chargeStatus, eventChargeLabel, lisbonDay,
  type QuotaCharge, type QuotaEvent, type QuotaPayment,
} from '@/lib/quotas'
import { CoordinatorSelect, MethodPicker, ReceivedField, coordinatorName, extraFromReceived, type Coordinator } from '../cofre/fields'
import { QuotaPayDialog, type PayLine, type QuotaPayAction } from './QuotaPayDialog'
import type { QuotaMember } from './QuotaPersonDialog'
import { ReasonDialog, type ReasonRequest } from './ReasonDialog'
import { PaymentHistory, PendingPayments, Stat, Title, usePaymentActions } from './QuotaShared'

const D = displayFont.className

type RowStatus = 'por_pagar' | 'a_confirmar' | 'pago' | 'perdoado' | 'reembolsado'

const STATUS: Record<RowStatus, { label: string; cls: string }> = {
  por_pagar: { label: 'Por pagar', cls: 'bg-white text-stone-600 ring-stone-300' },
  a_confirmar: { label: 'A confirmar', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  pago: { label: 'Pago', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  perdoado: { label: 'Perdoado', cls: 'bg-stone-100 text-stone-500 ring-stone-200' },
  reembolsado: { label: 'Reembolsado', cls: 'bg-orange-50 text-orange-700 ring-orange-200' },
}

export function InscricoesView({ events, charges, payments, members, coordinators, currentUserId }: {
  events: QuotaEvent[]
  charges: QuotaCharge[]
  payments: QuotaPayment[]
  members: (QuotaMember & { role: string | null })[]
  coordinators: Coordinator[]
  currentUserId: string
}) {
  const supabase = createClient()
  const router = useRouter()
  const [payAction, setPayAction] = useState<QuotaPayAction | null>(null)
  const [reason, setReason] = useState<ReasonRequest | null>(null)
  const [refunding, setRefunding] = useState<{ charge: QuotaCharge; label: string } | null>(null)
  const [guestFor, setGuestFor] = useState<QuotaEvent | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showAll, setShowAll] = useState(false)
  const [now] = useState(() => Date.now())
  const today = lisbonDay(new Date(now).toISOString())

  const eventById = useMemo(() => new Map(events.map(e => [e.id, e])), [events])
  const paymentById = useMemo(() => new Map(payments.map(p => [p.id, p])), [payments])
  const chargeById = useMemo(() => new Map(charges.map(c => [c.id, c])), [charges])
  const memberById = useMemo(() => new Map(members.map(m => [m.id, m])), [members])
  const memberName = (id: string | null) => (id ? memberById.get(id)?.full_name || 'Membro' : 'Visita')
  const personName = (c: QuotaCharge) => (c.user_id ? memberName(c.user_id) : `${c.guest_name || 'Visita'} (visita)`)
  const who = (id: string | null) => coordinatorName(coordinators, id, currentUserId)
  const statusOf = (c: QuotaCharge): RowStatus => (c.refunded_at ? 'reembolsado' : chargeStatus(c, paymentById))
  const eventName = (c: QuotaCharge) => {
    const e = c.event_id ? eventById.get(c.event_id) : null
    return e ? eventChargeLabel(e.title, lisbonDay(e.start_at)) : 'Evento'
  }
  const linesOf = (payment: QuotaPayment): PayLine[] => payment.charge_ids
    .map(id => chargeById.get(id))
    .filter((c): c is QuotaCharge => !!c)
    .map(c => ({ who: personName(c), period: eventName(c), cents: toCents(c.amount_eur) }))
  const { confirmPayment, rejectPayment, reversePayment } = usePaymentActions({
    linesOf, memberName, setPayAction, setReason, what: 'as inscrições',
  })

  const byEvent = useMemo(() => {
    const map = new Map<string, QuotaCharge[]>()
    for (const c of charges) if (c.event_id) map.set(c.event_id, [...(map.get(c.event_id) ?? []), c])
    return map
  }, [charges])
  const list = events
    .filter(e => e.price_eur != null || byEvent.has(e.id))
    .sort((a, b) => b.start_at.localeCompare(a.start_at))
  const shown = showAll ? list : list.slice(0, 8)

  let paidCents = 0, missingCents = 0, missingCount = 0
  for (const c of charges) {
    const s = statusOf(c)
    if (s === 'pago') paidCents += toCents(c.amount_eur)
    if (s === 'por_pagar') { missingCents += toCents(c.amount_eur); missingCount++ }
  }
  const pendingPayments = payments.filter(p => p.status === 'a_confirmar').sort((a, b) => a.created_at.localeCompare(b.created_at))
  const history = payments.filter(p => p.status !== 'a_confirmar')
    .sort((a, b) => (b.resolved_at || b.created_at).localeCompare(a.resolved_at || a.created_at)).slice(0, 25)

  const toggle = (id: string) => setSelected(s => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  return (
    <div className="space-y-6">
      {/* ── Cabeçalho ───────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-[2rem] bg-emerald-950 p-5 text-white shadow-xl shadow-emerald-950/20 sm:p-7">
        <div aria-hidden className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: 'radial-gradient(45% 70% at 100% 0%, rgba(52,211,153,.22), transparent 70%), radial-gradient(40% 60% at 0% 100%, rgba(250,204,21,.14), transparent 70%)' }} />
        <div className="relative">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-300"><Wallet className="h-4 w-4" /> Inscrições</p>
          <h2 className={`${D} mt-1 text-3xl font-extrabold leading-none sm:text-4xl`}>Eventos pagos</h2>
          <p className="mt-2 max-w-2xl text-sm text-emerald-100/75">
            Num evento pago (Eventos → Dinheiro → Pago), quem diz «Vou» fica inscrito e deve o preço, que paga antes do evento.
            Quem desiste antes de pagar deixa de dever; depois de pagar, o dinheiro fica (dá para reembolsar).
          </p>
        </div>
        <div className="relative mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat accent="emerald" icon={Wallet} tone="from-emerald-500 to-teal-700" label="Recebido" value={formatCents(paidCents)} sub="inscrições pagas (sem reembolsos)" />
          <Stat accent="emerald" icon={Clock} tone="from-amber-400 to-orange-600" label="A confirmar" value={String(pendingPayments.length)}
            sub={pendingPayments.length ? `${formatCents(pendingPayments.reduce((a, p) => a + toCents(p.amount_eur), 0))} por confirmar` : 'nada à espera'} />
          <Stat accent="emerald" icon={AlertTriangle} tone="from-rose-500 to-pink-700" label="Por pagar" value={formatCents(missingCents)} sub={`${missingCount} inscrições`} />
        </div>
      </section>

      <PendingPayments payments={pendingPayments} linesOf={linesOf} who={who} memberName={memberName} now={now}
        onConfirm={confirmPayment} onReject={rejectPayment} />

      {/* ── Eventos pagos ───────────────────────────────────────── */}
      <section className="rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
        <Title icon={HandCoins} iconClass="bg-emerald-700" title="Por evento"
          subtitle="Quem disse «Vou» e se já pagou. Escolhe vários para registar que pagaram, perdoa ou reembolsa, e regista visitas sem conta." />
        {list.length === 0 ? (
          <p className="py-6 text-center text-sm text-stone-400">Ainda não há eventos pagos. Cria um evento e escolhe «Dinheiro → Pago (inscrição)».</p>
        ) : (
          <ul className="space-y-2">
            {shown.map(e => {
              const day = lisbonDay(e.start_at)
              const items = (byEvent.get(e.id) ?? []).map(c => ({ c, status: statusOf(c) }))
                .sort((a, b) => personName(a.c).localeCompare(personName(b.c), 'pt'))
              const count = (s: RowStatus) => items.filter(it => it.status === s).length
              const received = items.filter(it => it.status === 'pago').reduce((a, it) => a + toCents(it.c.amount_eur), 0)
              const isOpen = open === e.id
              const unpaid = items.filter(it => it.status === 'por_pagar')
              const chosen = unpaid.filter(it => selected.has(it.c.id))
              const allChosen = unpaid.length > 0 && chosen.length === unpaid.length
              const label = eventChargeLabel(e.title, day)
              return (
                <li key={e.id} className="rounded-2xl ring-1 ring-inset ring-stone-200">
                  <button type="button" onClick={() => { setOpen(o => (o === e.id ? null : e.id)); setSelected(new Set()) }} className="flex w-full items-center gap-3 p-3 text-left">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-blue-950">{label}{day < today && <span className="ml-1.5 text-[11px] font-bold text-stone-400">(já foi)</span>}</p>
                      <p className="text-[11px] text-stone-500">
                        {e.price_eur != null ? `${formatCents(toCents(e.price_eur))} por pessoa` : 'já não é pago'}
                        {' · '}{items.length} {items.length === 1 ? 'inscrito' : 'inscritos'} · {count('pago')} pagos
                        {count('a_confirmar') ? ` · ${count('a_confirmar')} a confirmar` : ''}{count('por_pagar') ? ` · ${count('por_pagar')} por pagar` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-black tabular-nums text-emerald-700">{formatCents(received)}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-stone-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isOpen && (
                    <div className="space-y-3 border-t border-stone-100 p-3">
                      {items.length === 0 ? (
                        <p className="text-center text-xs text-stone-400">Ainda ninguém disse «Vou».</p>
                      ) : (
                        <>
                          {unpaid.length > 1 && (
                            <label className="flex items-center gap-2 text-xs font-bold text-stone-600">
                              <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={allChosen}
                                onChange={() => setSelected(allChosen ? new Set() : new Set(unpaid.map(it => it.c.id)))} />
                              Escolher todos os que faltam pagar ({unpaid.length})
                            </label>
                          )}
                          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {items.map(({ c, status }) => (
                              <li key={c.id} className="flex items-center gap-2 rounded-xl bg-stone-50 px-2.5 py-1.5">
                                <input type="checkbox" aria-label={`Escolher ${personName(c)}`} disabled={status !== 'por_pagar'}
                                  checked={selected.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 shrink-0 accent-emerald-600 disabled:opacity-20" />
                                <span className="min-w-0 flex-1 truncate text-sm font-medium">{personName(c)}</span>
                                {status === 'pago' && (
                                  <button type="button" title="Reembolsar" aria-label={`Reembolsar ${personName(c)}`} onClick={() => setRefunding({ charge: c, label: `${personName(c)} · ${label}` })}
                                    className="shrink-0 rounded-full p-1 text-stone-300 hover:bg-orange-50 hover:text-orange-600">
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ring-1 ring-inset ${STATUS[status].cls}`}>
                                  {status === 'pago' ? <Check className="h-3 w-3" /> : status === 'a_confirmar' ? <Clock className="h-3 w-3" /> : null}
                                  {STATUS[status].label}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" disabled={chosen.length === 0} className="gap-1.5 bg-green-600 hover:bg-green-700"
                          onClick={() => {
                            const lines = chosen.map(it => ({ who: personName(it.c), period: label, cents: toCents(it.c.amount_eur) }))
                            setPayAction({ mode: 'record', chargeIds: chosen.map(it => it.c.id), advance: {}, lines, totalCents: lines.reduce((a, l) => a + l.cents, 0) })
                          }}>
                          <HandCoins className="h-4 w-4" /> Pagaram{chosen.length ? ` (${chosen.length})` : ''}
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={chosen.length === 0} className="gap-1.5"
                          onClick={() => setReason({
                            title: `Perdoar ${chosen.length} ${chosen.length === 1 ? 'inscrição' : 'inscrições'}`,
                            description: 'Continuam inscritos, mas deixam de dever. Não mexe no Cofre.',
                            label: 'Motivo',
                            placeholder: 'Ex.: o clube paga a inscrição',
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
                        {e.price_eur != null && (
                          <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setGuestFor(e)}>
                            <UserPlus className="h-4 w-4" /> Registar visita
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {list.length > shown.length && (
          <button type="button" onClick={() => setShowAll(true)} className="mt-3 text-xs font-bold text-emerald-700 hover:underline">Ver todos os eventos ({list.length})</button>
        )}
      </section>

      <PaymentHistory payments={history} linesOf={linesOf} who={who} onReverse={reversePayment} />

      {payAction && (
        <QuotaPayDialog action={payAction} onClose={() => setPayAction(null)} coordinators={coordinators} currentUserId={currentUserId} today={today} />
      )}
      {reason && <ReasonDialog request={reason} onClose={() => setReason(null)} />}
      {refunding && <RefundDialog charge={refunding.charge} label={refunding.label} onClose={() => setRefunding(null)} />}
      {guestFor && (
        <GuestDialog event={guestFor} coordinators={coordinators} currentUserId={currentUserId} today={today} onClose={() => setGuestFor(null)} />
      )}
    </div>
  )
}

/** Reembolsar uma inscrição paga: sai do "em mão" de quem devolve. */
function RefundDialog({ charge, label, onClose }: { charge: QuotaCharge; label: string; onClose: () => void }) {
  const supabase = createClient()
  const router = useRouter()
  const [method, setMethod] = useState<PaymentMethod>('numerario')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const cents = toCents(charge.amount_eur)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    const { error } = await supabase.rpc('quota_refund_charge', { p_charge_id: charge.id, p_method: method, p_reason: reason.trim() || null })
    if (error) {
      toast.error(error.message || 'Não foi possível reembolsar.')
      setSaving(false)
      return
    }
    toast.success('Inscrição reembolsada.')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Reembolsar inscrição</DialogTitle>
            <DialogDescription>O dinheiro devolvido sai do teu «em mão» no Cofre (como um reembolso).</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
            <p className="min-w-0 truncate font-bold text-blue-950">{label}</p>
            <p className="shrink-0 text-lg font-black text-orange-700">{formatCents(cents)}</p>
          </div>
          <MethodPicker label="Como devolveste?" value={method} onChange={setMethod}
            hint={method === 'numerario' ? 'Em dinheiro vivo.' : 'Da tua conta pessoal.'} />
          <div className="space-y-1.5">
            <Label htmlFor="refund-reason">Motivo (opcional)</Label>
            <Textarea id="refund-reason" rows={2} maxLength={300} placeholder="Ex.: ficou doente e não foi" value={reason} onChange={e => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" variant="destructive" disabled={saving}>{saving ? 'A guardar...' : `Reembolsar ${formatCents(cents)}`}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Inscrição de uma visita sem conta, já paga (quota_register_guest). */
function GuestDialog({ event, coordinators, currentUserId, today, onClose }: {
  event: QuotaEvent
  coordinators: Coordinator[]
  currentUserId: string
  today: string
  onClose: () => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const [name, setName] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('numerario')
  const [receiver, setReceiver] = useState(currentUserId)
  const [received, setReceived] = useState('')
  const [keepExtra, setKeepExtra] = useState(true)
  const [date, setDate] = useState(today)
  const [saving, setSaving] = useState(false)
  const price = toCents(event.price_eur)
  const extra = extraFromReceived(received, price, keepExtra)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return toast.error('Escreve o nome da visita.')
    if (extra === null) return toast.error('O valor recebido não pode ser menos do que a inscrição.')
    setSaving(true)
    const { error } = await supabase.rpc('quota_register_guest', {
      p_event_id: event.id, p_name: name.trim(), p_method: method, p_received_by: receiver,
      p_extra_eur: centsToParam(extra), p_paid_on: date,
    })
    if (error) {
      toast.error(error.message || 'Não foi possível registar.')
      setSaving(false)
      return
    }
    toast.success('Visita inscrita e paga.')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Registar visita</DialogTitle>
            <DialogDescription>
              Alguém sem conta que vai a «{event.title}» e já pagou {formatCents(price)}. Entra no «em mão» de quem recebeu, no Cofre.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="guest-name">Nome</Label>
            <Input id="guest-name" maxLength={80} placeholder="Ex.: Tiago (amigo do Rui)" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <ReceivedField id="guest-received" dueCents={price} value={received} onChange={setReceived} keepExtra={keepExtra} onKeepExtraChange={setKeepExtra} />
          <CoordinatorSelect id="guest-receiver" label="Quem recebeu?" value={receiver} onChange={setReceiver} coordinators={coordinators} currentUserId={currentUserId} />
          <MethodPicker label="Como foi pago?" value={method} onChange={setMethod} hint={method === 'numerario' ? 'Em dinheiro vivo.' : 'Para a conta pessoal de quem recebeu.'} />
          <div className="space-y-1.5">
            <Label htmlFor="guest-date">Dia em que pagou</Label>
            <Input id="guest-date" type="date" max={today} value={date} onChange={e => setDate(e.target.value || today)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || !name.trim() || extra === null} className="bg-green-600 hover:bg-green-700">
              {saving ? 'A guardar...' : `Registar ${formatCents(price + (extra ?? 0))}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
