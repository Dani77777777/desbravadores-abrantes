'use client'

// Ligar/desligar as quotas e escolher como são (quota_save_settings).
// Mudar o valor ou a periodicidade só conta depois dos períodos já abertos.
// Também as contribuições por evento (quota_save_event_settings), à parte.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { centsToParam, formatCents, parseEurInput, toCents } from '@/lib/cofre'
import { MONTHS_LONG, MONTHS_SHORT, longDay, type QuotaPeriodicity, type QuotaPlan, type QuotaSettings } from '@/lib/quotas'

interface Props {
  enabled: boolean
  openPlan: QuotaPlan | null
  /** O último plano (para voltar a ligar com os mesmos valores). */
  lastPlan?: QuotaPlan | null
  /** O plano aberto já abriu períodos (então as mudanças só contam depois deles). */
  openPlanStarted: boolean
  /** Primeiro dia possível para começar (dia 1 deste mês ou depois do último período). */
  earliestStart: string
  /** Definições guardadas (as das contribuições só existem depois da migração delas). */
  eventSettings?: QuotaSettings | null
  /** Abrir com as quotas já ligadas (botão "Ligar as quotas"). */
  startEnabled?: boolean
  onClose: () => void
}

/** Os próximos 12 inícios de mês a partir de `from` (YYYY-MM-01). */
function nextMonths(from: string, count = 12): string[] {
  const y = Number(from.slice(0, 4))
  const m = Number(from.slice(5, 7)) - 1
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m + i, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
  })
}

export function QuotaSettingsDialog({ enabled: initialEnabled, openPlan, lastPlan = null, openPlanStarted, earliestStart, eventSettings = null, startEnabled = false, onClose }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const [enabled, setEnabled] = useState(initialEnabled || startEnabled)
  // Contribuições por evento.
  const eventsAvailable = eventSettings?.event_fees_enabled !== undefined
  const evInitEnabled = !!eventSettings?.event_fees_enabled
  const evInitCents = toCents(eventSettings?.event_fee_default_eur ?? 1)
  const evInitFollow = eventSettings?.event_fee_exempt_follow ?? true
  const [evEnabled, setEvEnabled] = useState(evInitEnabled)
  const [evAmount, setEvAmount] = useState(formatCents(evInitCents).replace(/\s?€/, ''))
  const [evFollow, setEvFollow] = useState(evInitFollow)
  const base = openPlan ?? lastPlan
  const [periodicity, setPeriodicity] = useState<QuotaPeriodicity>(base?.periodicity ?? 'mensal')
  const [amount, setAmount] = useState(base ? formatCents(toCents(base.amount_eur)).replace(/\s?€/, '') : '')
  const [dueDay, setDueDay] = useState(String(base?.due_day ?? 8))
  const [skip, setSkip] = useState<number[]>(base?.skip_months ?? [])
  const [startsOn, setStartsOn] = useState(openPlan && !openPlanStarted ? openPlan.starts_on : earliestStart)
  const [saving, setSaving] = useState(false)

  const cents = parseEurInput(amount)
  const day = Number(dueDay)
  const dayOk = Number.isInteger(day) && day >= 1 && day <= 28
  // Pode escolher o mês de início: ao ligar pela primeira vez (ou de novo) e enquanto o plano não começou.
  const canPickStart = !openPlan || !openPlanStarted
  const changed = !openPlan || openPlan.periodicity !== periodicity || toCents(openPlan.amount_eur) !== cents
    || openPlan.due_day !== day || [...(openPlan.skip_months ?? [])].sort().join() !== [...skip].sort().join()
    || (canPickStart && openPlan.starts_on !== startsOn)

  const quotaDirty = enabled !== initialEnabled || (enabled && changed)
  const quotaValid = !enabled || (!!cents && dayOk && !(periodicity === 'mensal' && skip.length >= 12))
  const evCents = parseEurInput(evAmount)
  const evDirty = eventsAvailable && (evEnabled !== evInitEnabled || evCents !== evInitCents || evFollow !== evInitFollow)

  const toggleSkip = (m: number) => setSkip(s => (s.includes(m) ? s.filter(x => x !== m) : [...s, m]))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (quotaDirty && enabled) {
      if (!cents) return toast.error('Escreve o valor da quota (ex.: 3,00).')
      if (!dayOk) return toast.error('O dia do prazo tem de ser entre 1 e 28.')
      if (periodicity === 'mensal' && skip.length >= 12) return toast.error('Deixa pelo menos um mês com quota.')
    } else if (quotaDirty && !confirm('Desligar as quotas? Deixam de aparecer no Painel e não abrem meses novos. As que já existem ficam guardadas.')) {
      return
    }
    if (evDirty && !evCents) return toast.error('Escreve o valor por omissão das contribuições (ex.: 1,00).')
    setSaving(true)
    const messages: string[] = []
    if (evDirty) {
      const { error: evError } = await supabase.rpc('quota_save_event_settings', {
        p_enabled: evEnabled, p_default_eur: centsToParam(evCents!), p_exempt_follow: evFollow,
      })
      if (evError) {
        toast.error(evError.message || 'Não foi possível guardar as contribuições.')
        setSaving(false)
        return
      }
      messages.push(evEnabled ? 'Contribuições guardadas.' : 'Contribuições desligadas.')
    }
    if (!quotaDirty) {
      toast.success(messages.join(' ') || 'Guardado.')
      onClose()
      router.refresh()
      return
    }
    const { data, error } = await supabase.rpc('quota_save_settings', enabled
      ? {
        p_enabled: true,
        p_periodicity: periodicity,
        p_amount: centsToParam(cents!),
        p_due_day: day,
        p_skip_months: periodicity === 'mensal' ? skip : [],
        p_starts_on: canPickStart ? startsOn : null,
      }
      : { p_enabled: false, p_periodicity: null, p_amount: null, p_due_day: null })
    if (error) {
      toast.error(error.message || 'Não foi possível guardar.')
      setSaving(false)
      return
    }
    messages.unshift(!enabled ? 'Quotas desligadas.' : data ? `Quotas guardadas: contam a partir de ${longDay(String(data))}.` : 'Quotas guardadas.')
    toast.success(messages.join(' '))
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Definições das quotas</DialogTitle>
            <DialogDescription>
              Quem paga: os desbravadores e os dirigentes (sem contas de teste nem isentos). Cada mês ou ano abre sozinho.
            </DialogDescription>
          </DialogHeader>

          <label className="flex items-center justify-between gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
            <span>
              <span className="block text-sm font-bold text-blue-950">Quotas ligadas</span>
              <span className="block text-[11px] text-stone-500">Desligadas: não aparecem no Painel e não abrem períodos novos.</span>
            </span>
            <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Quotas ligadas" />
          </label>

          {enabled && (
            <>
              <div className="space-y-1.5">
                <Label>Periodicidade</Label>
                <div role="radiogroup" aria-label="Periodicidade" className="grid grid-cols-2 gap-2">
                  {(['mensal', 'anual'] as QuotaPeriodicity[]).map(p => (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={periodicity === p}
                      onClick={() => setPeriodicity(p)}
                      className={`rounded-xl px-3 py-2.5 text-sm font-bold ring-1 ring-inset transition-colors ${periodicity === p ? 'bg-violet-700 text-white ring-violet-700' : 'bg-white text-stone-600 ring-stone-200 hover:bg-stone-50'}`}
                    >
                      {p === 'mensal' ? 'Mensal' : 'Anual'}
                    </button>
                  ))}
                </div>
                {periodicity === 'anual' && (
                  <p className="text-[11px] text-stone-500">Cada ano conta 12 meses a partir do mês em que começa (ex.: setembro a agosto).</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="quota-amount">Valor {periodicity === 'mensal' ? 'por mês' : 'por ano'} (€)</Label>
                  <Input id="quota-amount" inputMode="decimal" autoComplete="off" placeholder="0,00" value={amount}
                    onChange={e => setAmount(e.target.value)} className="text-lg font-bold" />
                  {amount && !cents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="quota-due">Paga-se até ao dia</Label>
                  <Input id="quota-due" type="number" min={1} max={28} value={dueDay} onChange={e => setDueDay(e.target.value)} className="text-lg font-bold" />
                  <p className="text-[11px] text-stone-500">{periodicity === 'mensal' ? 'de cada mês' : 'do primeiro mês'}</p>
                </div>
              </div>

              {periodicity === 'mensal' && (
                <div className="space-y-1.5">
                  <Label>Meses sem quota (opcional)</Label>
                  <div className="grid grid-cols-6 gap-1.5">
                    {MONTHS_SHORT.map((name, i) => {
                      const m = i + 1
                      const off = skip.includes(m)
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={off}
                          title={off ? `${MONTHS_LONG[i]}: sem quota` : MONTHS_LONG[i]}
                          onClick={() => toggleSkip(m)}
                          className={`rounded-lg py-1.5 text-xs font-bold capitalize ring-1 ring-inset transition-colors ${off ? 'bg-stone-200 text-stone-400 line-through ring-stone-300' : 'bg-white text-stone-700 ring-stone-200 hover:bg-stone-50'}`}
                        >
                          {name}
                        </button>
                      )
                    })}
                  </div>
                  <p className="text-[11px] text-stone-500">Toca num mês para não cobrar nesse mês (ex.: agosto).</p>
                </div>
              )}

              {canPickStart ? (
                <div className="space-y-1.5">
                  <Label htmlFor="quota-start">Começa em</Label>
                  <select
                    id="quota-start"
                    value={startsOn}
                    onChange={e => setStartsOn(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm font-medium shadow-xs"
                  >
                    {nextMonths(earliestStart).map(m => (
                      <option key={m} value={m}>{MONTHS_LONG[Number(m.slice(5, 7)) - 1]} de {m.slice(0, 4)}</option>
                    ))}
                  </select>
                </div>
              ) : changed && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 ring-1 ring-inset ring-amber-200">
                  Os {openPlan?.periodicity === 'anual' ? 'anos' : 'meses'} que já abriram (e os que alguém já pagou adiantado) ficam como estão. As mudanças contam a partir do seguinte.
                </p>
              )}
            </>
          )}

          {eventsAvailable && (
            <div className="space-y-3 border-t border-stone-200 pt-4">
              <label className="flex items-center justify-between gap-3 rounded-xl bg-fuchsia-50/60 p-3 ring-1 ring-inset ring-fuchsia-200">
                <span>
                  <span className="block text-sm font-bold text-blue-950">Contribuições por evento</span>
                  <span className="block text-[11px] text-stone-500">
                    Ex.: 1 € por reunião. Quem esteve presente deve. Desligadas: não aparecem nos eventos nem no Painel.
                  </span>
                </span>
                <Switch checked={evEnabled} onCheckedChange={setEvEnabled} aria-label="Contribuições por evento ligadas" />
              </label>
              {evEnabled && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="event-fee-default">Valor por omissão (€)</Label>
                    <Input id="event-fee-default" inputMode="decimal" autoComplete="off" placeholder="1,00" value={evAmount}
                      onChange={e => setEvAmount(e.target.value)} className="w-32 text-lg font-bold" />
                    {evAmount && !evCents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
                    <p className="text-[11px] text-stone-500">Aparece já escrito ao criar um evento; em cada evento pode mudar-se (ex.: acampamento a 10 €).</p>
                  </div>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={evFollow} onChange={e => setEvFollow(e.target.checked)} className="mt-0.5 h-4 w-4 accent-fuchsia-600" />
                    <span>
                      <span className="font-bold text-blue-950">Os isentos de quotas também não pagam contribuições</span>
                      <span className="block text-[11px] text-stone-500">Desligado: quem tem isenção de quotas paga na mesma as contribuições dos eventos.</span>
                    </span>
                  </label>
                </>
              )}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || (!quotaDirty && !evDirty) || (quotaDirty && !quotaValid) || (evDirty && !evCents)}
              className="bg-violet-700 hover:bg-violet-800">
              {saving ? 'A guardar...' : quotaDirty && !enabled ? 'Desligar quotas e guardar' : 'Guardar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
