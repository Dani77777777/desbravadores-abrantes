'use client'

// Dinheiro de um evento: gratuito, CONTRIBUIÇÃO (paga-se depois, por quem esteve
// presente; só com as contribuições ligadas) ou PAGO (inscrição: quem diz «Vou»
// fica a dever o preço; precisa de confirmação de presença).

import { Gift, Ticket, Wallet } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCents, parseEurInput } from '@/lib/cofre'

export type MoneyMode = 'gratis' | 'contribuicao' | 'pago'

export function EventMoneySettings({ id, mode, onModeChange, amount, onAmountChange, price, onPriceChange, contributions }: {
  id: string
  mode: MoneyMode
  onModeChange: (m: MoneyMode) => void
  /** Valor da contribuição. */
  amount: string
  onAmountChange: (v: string) => void
  /** Preço da inscrição. */
  price: string
  onPriceChange: (v: string) => void
  /** As contribuições estão ligadas (ou o evento já pede uma). */
  contributions: boolean
}) {
  const options: [MoneyMode, string, React.ElementType][] = [
    ['gratis', 'Gratuito', Gift],
    ...(contributions || mode === 'contribuicao' ? [['contribuicao', 'Contribuição', Ticket] as [MoneyMode, string, React.ElementType]] : []),
    ['pago', 'Pago (inscrição)', Wallet],
  ]
  const feeCents = parseEurInput(amount)
  const priceCents = parseEurInput(price)
  return (
    <div className={`space-y-3 rounded-2xl p-3.5 ring-1 ring-inset transition-colors ${mode === 'pago' ? 'bg-emerald-50 ring-emerald-200' : mode === 'contribuicao' ? 'bg-fuchsia-50 ring-fuchsia-200' : 'bg-stone-50 ring-stone-200'}`}>
      <div>
        <p className="text-sm font-bold text-blue-950">Dinheiro</p>
        <div role="radiogroup" aria-label="Dinheiro do evento" className={`mt-2 grid gap-1.5 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {options.map(([m, label, Icon]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onModeChange(m)}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold ring-1 ring-inset transition-colors ${mode === m ? 'bg-blue-950 text-white ring-blue-950' : 'bg-white text-stone-600 ring-stone-200 hover:bg-stone-50'}`}>
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'contribuicao' && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-fee`} className="text-xs font-bold uppercase text-stone-500">Contribuição por pessoa (€)</Label>
          <Input id={`${id}-fee`} inputMode="decimal" autoComplete="off" placeholder="1,00" value={amount}
            onChange={e => onAmountChange(e.target.value)} className="w-32 font-bold" />
          {amount && !feeCents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
          <p className="text-xs text-stone-500">
            Quem ficar presente (ou atrasado) deve {feeCents ? formatCents(feeCents) : 'este valor'}. Paga depois, a um coordenador.
          </p>
        </div>
      )}

      {mode === 'pago' && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-price`} className="text-xs font-bold uppercase text-stone-500">Inscrição por pessoa (€)</Label>
          <Input id={`${id}-price`} inputMode="decimal" autoComplete="off" placeholder="30,00" value={price}
            onChange={e => onPriceChange(e.target.value)} className="w-32 font-bold" />
          {price && !priceCents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
          <p className="text-xs text-stone-500">
            Quem disser «Vou» fica inscrito e deve {priceCents ? formatCents(priceCents) : 'este valor'}, que paga antes do evento.
            Precisa de «Pedir confirmação de presença» (fica ligado). As visitas sem conta registam-se na Gestão → Quotas → Inscrições.
          </p>
        </div>
      )}
    </div>
  )
}

/** Valor em euros para gravar ("1.00"), null se não se aplica, false se for inválido. */
export function moneyToSave(active: boolean, amount: string): string | null | false {
  if (!active) return null
  const cents = parseEurInput(amount)
  if (!cents) return false
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}
