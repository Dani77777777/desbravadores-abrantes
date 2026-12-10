'use client'

// Quotas ou contribuições por evento no Painel (um cartão para cada, são coisas
// à parte): quanto falta pagar (a pessoa e as crianças da sua família),
// o que está à espera de confirmação e o botão "Já paguei".
// Os dados vêm de quota_my_overview (só as quotas de quem pode ver).

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Check, Clock, HandCoins, Minus, Plus, Receipt, Undo2, Ticket, Wallet } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatCents, toCents, type PaymentMethod } from '@/lib/cofre'
import {
  chargeLabel, isDueNow, isOverdue, periodNoun, periodicityUnit, quotaMissingCents, quotaPeople, quotaPeriodLabel, shortDay,
  type OverviewCharge, type OverviewPerson, type QuotaKind, type QuotaOverview,
} from '@/lib/quotas'
import { MethodPicker } from '@/app/admin/components/cofre/fields'

type Enabled = Extract<QuotaOverview, { enabled: true }>

// Cada cartão (quotas, contribuições, inscrições) com o seu nome, cor e texto.
const KIND = {
  quotas: { title: 'Quotas', id: 'quotas', icon: Receipt, chip: 'bg-violet-600', button: 'bg-violet-700 hover:bg-violet-800', none: 'Sem quotas novas', text: null },
  contribuicoes: {
    title: 'Contribuições', id: 'contribuicoes', icon: Ticket, chip: 'bg-fuchsia-600', button: 'bg-fuchsia-700 hover:bg-fuchsia-800', none: 'Sem contribuições novas',
    text: 'Nos eventos que pedem contribuição, quem esteve presente paga o valor do evento a um coordenador e depois carrega em «Já paguei».',
  },
  inscricoes: {
    title: 'Inscrições', id: 'inscricoes', icon: Wallet, chip: 'bg-emerald-600', button: 'bg-emerald-700 hover:bg-emerald-800', none: 'Sem inscrições',
    text: 'Nos eventos pagos, ao dizeres «Vou» ficas inscrito. Paga a inscrição a um coordenador antes do evento e depois carrega em «Já paguei».',
  },
} as const

const firstName = (n: string | null) => (n || 'Membro').split(' ')[0]

export function QuotaCard({ overview, kind, displayClass }: { overview: Enabled; kind: QuotaKind; displayClass: string }) {
  const supabase = createClient()
  const router = useRouter()
  const [paying, setPaying] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const people = quotaPeople(overview, kind)
  const isQuotas = kind === 'quotas'
  const K = KIND[kind]
  const { today, plan } = overview
  const unit = plan?.periodicity ?? people.flatMap(p => p.charges).find(c => c.periodicity)?.periodicity ?? 'mensal'
  const title = K.title
  const missing = quotaMissingCents(overview, kind)
  const several = people.length > 1

  if (people.length === 0) return null

  const undo = async (paymentId: string) => {
    setBusy(paymentId)
    const { error } = await supabase.rpc('quota_cancel_declaration', { p_payment_id: paymentId })
    setBusy(null)
    if (error) return toast.error(error.message || 'Não foi possível desfazer.')
    toast.success('Desfeito.')
    router.refresh()
  }

  const canPay = people.some(p => p.payer && (p.charges.some(c => c.status === 'por_pagar') || overview.future.length > 0))

  return (
    <section id={K.id} className="scroll-mt-24 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={`${displayClass} flex flex-wrap items-center gap-2.5 text-2xl font-extrabold text-blue-950`}>
          <span className={`flex h-10 w-10 items-center justify-center rounded-2xl text-white shadow-md ${K.chip}`}>
            <K.icon className="h-5 w-5" />
          </span>
          {title}
          {missing > 0 && (
            <span className="rounded-full bg-rose-500 px-2.5 py-0.5 font-sans text-xs font-extrabold text-white">{formatCents(missing)} em falta</span>
          )}
        </h2>
        {canPay && (
          <Button onClick={() => setPaying(true)} className={`gap-1.5 rounded-full ${K.button}`}>
            <HandCoins className="h-4 w-4" /> Já paguei
          </Button>
        )}
      </div>
      {plan && (
        <p className="-mt-2 text-sm text-stone-500">
          {formatCents(toCents(plan.amount_eur))} {periodicityUnit(plan.periodicity)}, até ao dia {plan.due_day}{plan.periodicity === 'mensal' ? ' de cada mês' : ''}.
          {' '}Paga a um coordenador (em mão, MB Way ou transferência) e depois carrega em «Já paguei».
        </p>
      )}
      {K.text && <p className="-mt-2 text-sm text-stone-500">{K.text}</p>}

      <div className={`grid grid-cols-1 gap-3 ${several ? 'md:grid-cols-2' : ''}`}>
        {people.map(p => {
          const started = p.charges.filter(c => isDueNow(c, today))
          const due = started.filter(c => c.status === 'por_pagar')
          const pending = p.charges.filter(c => c.status === 'a_confirmar')
          const paid = p.charges.filter(c => c.status === 'pago')
          const ahead = isQuotas ? paid.filter(c => c.starts_on > today) : []
          const dueCents = due.reduce((a, c) => a + toCents(c.amount_eur), 0)
          const overdue = due.some(c => !!c.periodicity && isOverdue(c.status, c.due_on, today))
          const pendingIds = Array.from(new Set(pending.filter(c => c.declared_by_me && c.payment_id).map(c => c.payment_id!)))
          return (
            <div key={p.user_id} className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ${overdue ? 'ring-rose-200' : 'ring-stone-200'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {several && <p className="truncate font-bold text-blue-950">{p.is_me ? 'Eu' : firstName(p.full_name)}</p>}
                  <p className={`text-sm font-bold ${dueCents ? (overdue ? 'text-rose-600' : 'text-blue-950') : 'text-emerald-700'}`}>
                    {!p.payer && !due.length ? K.none
                      : dueCents ? `${due.length} ${isQuotas ? `${periodNoun(unit, due.length)} ` : ''}por pagar · ${formatCents(dueCents)}`
                        : pending.length ? 'Tudo pago ou à espera de confirmação'
                          : 'Tudo em dia ✓'}
                  </p>
                </div>
                {overdue && <AlertTriangle className="h-5 w-5 shrink-0 text-rose-500" />}
              </div>

              {(due.length > 0 || pending.length > 0 || paid.length > 0) && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {due.map(c => <Chip key={c.id} c={c} today={today} />)}
                  {pending.map(c => <Chip key={c.id} c={c} today={today} />)}
                  {paid.slice(-4).map(c => <Chip key={c.id} c={c} today={today} />)}
                </div>
              )}
              {ahead.length > 0 && <p className="mt-2 text-[11px] font-bold text-emerald-700">Já pago até {chargeLabel(ahead.at(-1)!)}.</p>}

              {pending.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-inset ring-amber-200">
                  <Clock className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1">À espera que um coordenador confirme que recebeu.</span>
                  {pendingIds.map(id => (
                    <button key={id} type="button" disabled={busy === id} onClick={() => undo(id)} className="inline-flex items-center gap-1 font-bold text-amber-800 hover:underline">
                      <Undo2 className="h-3.5 w-3.5" /> Desfazer
                    </button>
                  ))}
                </div>
              )}
              {p.rejected && due.length > 0 && (
                <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800 ring-1 ring-inset ring-rose-200">
                  O último «Já paguei» não foi confirmado{p.rejected.reason ? `: ${p.rejected.reason}` : '.'} Fala com um coordenador.
                </p>
              )}
            </div>
          )
        })}
      </div>

      {paying && <PayDialog overview={overview} people={people.filter(p => p.payer || p.charges.some(c => c.status === 'por_pagar'))} onClose={() => setPaying(false)} />}
    </section>
  )
}

function Chip({ c, today }: { c: OverviewCharge; today: string }) {
  // Só as quotas ficam "atrasadas"; contribuições e inscrições pagam-se quando se pode.
  const overdue = !!c.periodicity && isOverdue(c.status, c.due_on, today)
  const cls = c.status === 'pago' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
    : c.status === 'a_confirmar' ? 'bg-amber-50 text-amber-800 ring-amber-200'
      : overdue ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-white text-stone-700 ring-stone-300'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset ${c.periodicity ? 'capitalize' : ''} ${cls}`}
      title={c.status === 'por_pagar' ? `Prazo: ${shortDay(c.due_on)}` : undefined}>
      {c.status === 'pago' ? <Check className="h-3 w-3" /> : c.status === 'a_confirmar' ? <Clock className="h-3 w-3" /> : null}
      {chargeLabel(c)}
      {c.status === 'por_pagar' && <span className="font-medium normal-case opacity-70">· {formatCents(toCents(c.amount_eur))}</span>}
    </span>
  )
}

function PayDialog({ overview, people, onClose }: { overview: Enabled; people: OverviewPerson[]; onClose: () => void }) {
  const supabase = createClient()
  const router = useRouter()
  const { today, future, coordinators } = overview
  const unit = overview.plan?.periodicity ?? 'mensal'
  // Por omissão: tudo o que já começou e está por pagar.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(people.flatMap(p => p.charges.filter(c => c.status === 'por_pagar' && isDueNow(c, today)).map(c => c.id))))
  const [advance, setAdvance] = useState<Record<string, number>>({})
  const [method, setMethod] = useState<PaymentMethod>('mbway')
  const [paidTo, setPaidTo] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const optionsFor = (p: OverviewPerson) => {
    const taken = new Set(p.charges.filter(c => c.status !== 'por_pagar').map(c => c.starts_on))
    return future.filter(f => !taken.has(f.starts_on))
  }

  const totalCents = useMemo(() => {
    let t = 0
    for (const p of people) {
      for (const c of p.charges) if (selected.has(c.id)) t += toCents(c.amount_eur)
      for (const f of optionsFor(p).slice(0, advance[p.user_id] ?? 0)) t += toCents(f.amount_eur)
    }
    return t
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, selected, advance])

  const toggle = (id: string) => setSelected(s => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (totalCents === 0) return toast.error('Escolhe o que pagaste.')
    if (!paidTo) return toast.error('Diz a que coordenador pagaste.')
    setSaving(true)
    const { error } = await supabase.rpc('quota_declare_payment', {
      p_charge_ids: Array.from(selected),
      p_method: method,
      p_paid_to: paidTo,
      p_advance: Object.fromEntries(Object.entries(advance).filter(([, n]) => n > 0)),
      p_note: note.trim() || null,
    })
    if (error) {
      toast.error(error.message || 'Não foi possível guardar.')
      setSaving(false)
      return
    }
    toast.success('Obrigado! Um coordenador vai confirmar que recebeu.')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Já paguei</DialogTitle>
            <DialogDescription>Escolhe o que pagaste. Fica à espera até um coordenador confirmar que recebeu.</DialogDescription>
          </DialogHeader>

          {people.map(p => {
            const due = p.charges.filter(c => c.status === 'por_pagar')
            const options = p.payer ? optionsFor(p) : []
            const n = advance[p.user_id] ?? 0
            if (due.length === 0 && options.length === 0) return null
            return (
              <div key={p.user_id} className="space-y-2 rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
                {people.length > 1 && <p className="text-sm font-bold text-blue-950">{p.is_me ? 'Eu' : p.full_name}</p>}
                {due.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {due.map(c => {
                      const on = selected.has(c.id)
                      return (
                        <button key={c.id} type="button" aria-pressed={on} onClick={() => toggle(c.id)}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset transition-colors ${c.periodicity ? 'capitalize' : ''} ${on ? 'bg-violet-700 text-white ring-violet-700' : 'bg-white text-stone-600 ring-stone-300'}`}>
                          {on && <Check className="h-3 w-3" />}
                          {chargeLabel(c)} · {formatCents(toCents(c.amount_eur))}
                        </button>
                      )
                    })}
                  </div>
                )}
                {options.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-xs text-stone-600">
                      {n > 0
                        ? <>Adiantado: <b className="capitalize">{options.slice(0, n).map(f => quotaPeriodLabel(f.starts_on, f.ends_on, f.periodicity)).join(', ')}</b></>
                        : `Pagar adiantado (até ${options.length} ${periodNoun(unit, options.length)})`}
                    </span>
                    <Button type="button" size="icon" variant="outline" className="h-7 w-7" aria-label="Menos" disabled={n === 0}
                      onClick={() => setAdvance(a => ({ ...a, [p.user_id]: n - 1 }))}><Minus className="h-3.5 w-3.5" /></Button>
                    <span className="w-5 text-center text-sm font-black tabular-nums">{n}</span>
                    <Button type="button" size="icon" variant="outline" className="h-7 w-7" aria-label="Mais" disabled={n >= options.length}
                      onClick={() => setAdvance(a => ({ ...a, [p.user_id]: n + 1 }))}><Plus className="h-3.5 w-3.5" /></Button>
                  </div>
                )}
              </div>
            )
          })}

          <div className="flex items-center justify-between rounded-xl bg-violet-50 px-3 py-2 ring-1 ring-inset ring-violet-200">
            <span className="text-xs font-extrabold uppercase tracking-wider text-violet-900">Total</span>
            <span className="text-lg font-black text-violet-900">{formatCents(totalCents)}</span>
          </div>

          <MethodPicker label="Como pagaste?" value={method} onChange={setMethod}
            hint={method === 'numerario' ? 'Em dinheiro, em mão.' : 'Põe o teu nome na descrição do pagamento.'} />

          <div className="space-y-1.5">
            <Label htmlFor="quota-paid-to">A quem pagaste?</Label>
            <select id="quota-paid-to" value={paidTo} onChange={e => setPaidTo(e.target.value)}
              className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm font-medium shadow-xs">
              <option value="">Escolhe um coordenador</option>
              {coordinators.map(c => <option key={c.id} value={c.id}>{c.full_name || 'Coordenador'}</option>)}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="quota-note">Nota (opcional)</Label>
            <Textarea id="quota-note" rows={2} maxLength={300} placeholder="Ex.: paguei também pelo meu irmão" value={note} onChange={e => setNote(e.target.value)} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || totalCents === 0 || !paidTo} className="bg-violet-700 hover:bg-violet-800">
              {saving ? 'A enviar...' : `Já paguei ${formatCents(totalCents)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
