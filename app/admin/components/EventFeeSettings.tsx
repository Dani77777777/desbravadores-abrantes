'use client'

// "Pedir contribuição" num evento (ex.: 1 € por reunião). Só aparece com as
// contribuições por evento ligadas (Gestão → Quotas → Definições).
// Quem ficar presente (ou atrasado) passa a dever este valor.

import { Ticket } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatCents, parseEurInput } from '@/lib/cofre'

export function EventFeeSettings({ id, enabled, onEnabledChange, amount, onAmountChange }: {
  id: string
  enabled: boolean
  onEnabledChange: (v: boolean) => void
  amount: string
  onAmountChange: (v: string) => void
}) {
  const cents = parseEurInput(amount)
  return (
    <div className={`rounded-2xl p-3.5 ring-1 ring-inset transition-colors ${enabled ? 'bg-fuchsia-50 ring-fuchsia-200' : 'bg-stone-50 ring-stone-200'}`}>
      <label className="flex cursor-pointer items-start justify-between gap-3">
        <span className="flex items-start gap-2.5">
          <Ticket className={`mt-0.5 h-4 w-4 shrink-0 ${enabled ? 'text-fuchsia-600' : 'text-stone-400'}`} />
          <span>
            <span className="block text-sm font-bold text-blue-950">Pedir contribuição</span>
            <span className="block text-xs text-stone-500">
              {enabled
                ? `Quem ficar presente (ou atrasado) deve ${cents ? formatCents(cents) : 'este valor'}. Paga a um coordenador e aparece no Painel.`
                : 'Este evento não pede dinheiro.'}
            </span>
          </span>
        </span>
        <Switch checked={enabled} onCheckedChange={onEnabledChange} aria-label="Pedir contribuição" />
      </label>
      {enabled && (
        <div className="mt-3 space-y-1.5 pl-6">
          <Label htmlFor={id} className="text-xs font-bold uppercase text-stone-500">Valor por pessoa (€)</Label>
          <Input id={id} inputMode="decimal" autoComplete="off" placeholder="1,00" value={amount}
            onChange={e => onAmountChange(e.target.value)} className="w-32 font-bold" />
          {amount && !cents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
        </div>
      )}
    </div>
  )
}

/** Valor do evento para gravar: null (não pede), o valor ("1.00") ou false (inválido). */
export function feeToSave(enabled: boolean, amount: string): string | null | false {
  if (!enabled) return null
  const cents = parseEurInput(amount)
  if (!cents) return false
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}
