'use client'

// Campos partilhados pelos diálogos do Cofre e da Loja.

import { Banknote, Smartphone, Landmark } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { METHOD_LABELS, PAYMENT_METHODS, formatCents, parseEurInput, type PaymentMethod } from '@/lib/cofre'

export interface Coordinator {
  id: string
  full_name: string | null
}

const METHOD_ICONS: Record<PaymentMethod, React.ElementType> = {
  numerario: Banknote,
  mbway: Smartphone,
  transferencia: Landmark,
}

export function MethodPicker({ label, value, onChange, hint }: {
  label: string
  value: PaymentMethod
  onChange: (m: PaymentMethod) => void
  hint?: string
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-2">
        {PAYMENT_METHODS.map(m => {
          const Icon = METHOD_ICONS[m]
          const active = value === m
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(m)}
              className={`flex flex-col items-center gap-1 rounded-xl px-2 py-2.5 text-xs font-bold ring-1 ring-inset transition-colors ${
                active ? 'bg-blue-950 text-white ring-blue-950' : 'bg-white text-stone-600 ring-stone-200 hover:bg-stone-50'
              }`}
            >
              <Icon className="h-4 w-4" /> {METHOD_LABELS[m]}
            </button>
          )
        })}
      </div>
      {hint && <p className="text-[11px] text-stone-500">{hint}</p>}
    </div>
  )
}

export function CoordinatorSelect({ id, label, value, onChange, coordinators, currentUserId }: {
  id: string
  label: string
  value: string
  onChange: (id: string) => void
  coordinators: Coordinator[]
  currentUserId: string
}) {
  const others = coordinators
    .filter(c => c.id !== currentUserId)
    .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'pt'))
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        onChange={e => onChange(e.target.value)}
        className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm font-medium shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <option value={currentUserId}>Eu</option>
        {others.map(c => (
          <option key={c.id} value={c.id}>{c.full_name || 'Coordenador'}</option>
        ))}
      </select>
    </div>
  )
}

export const coordinatorName = (coordinators: Coordinator[], id: string | null | undefined, currentUserId?: string) => {
  if (!id) return '—'
  if (id === currentUserId) return 'Eu'
  return coordinators.find(c => c.id === id)?.full_name || 'Coordenador'
}

/**
 * "Recebido": quanto a pessoa deu de facto. Se deu mais do que devia, pergunta se o
 * extra fica para o clube (donativo) ou se se deu o troco. Devolve o extra em
 * cêntimos (0 = nada a registar) por onExtraChange.
 */
export function ReceivedField({ id, dueCents, value, onChange, keepExtra, onKeepExtraChange }: {
  id: string
  dueCents: number
  value: string
  onChange: (v: string) => void
  keepExtra: boolean
  onKeepExtraChange: (v: boolean) => void
}) {
  const received = parseEurInput(value)
  const extra = received !== null ? received - dueCents : 0
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Recebido (€)</Label>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        placeholder={formatCents(dueCents).replace(/\s?€/, '')}
        value={value}
        onChange={e => onChange(e.target.value)}
        className="font-bold"
      />
      {value && received === null && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
      {received !== null && extra < 0 && (
        <p className="text-[11px] font-bold text-red-600">É menos do que o valor a pagar ({formatCents(dueCents)}).</p>
      )}
      {extra > 0 && (
        <div className="space-y-1.5 rounded-xl bg-emerald-50 p-2.5 ring-1 ring-inset ring-emerald-200">
          <p className="text-xs font-bold text-emerald-900">Deu {formatCents(extra)} a mais.</p>
          <div className="grid grid-cols-2 gap-2">
            {([[true, 'Fica para o clube', 'Entra como donativo.'], [false, 'Dei o troco', 'Não se regista nada a mais.']] as [boolean, string, string][]).map(([v, label, sub]) => (
              <button
                key={String(v)}
                type="button"
                role="radio"
                aria-checked={keepExtra === v}
                onClick={() => onKeepExtraChange(v)}
                className={`rounded-xl p-2 text-left ring-1 ring-inset transition-colors ${keepExtra === v ? 'bg-emerald-700 text-white ring-emerald-700' : 'bg-white text-stone-700 ring-stone-200 hover:bg-stone-50'}`}
              >
                <span className="block text-xs font-bold">{label}</span>
                <span className={`block text-[10px] ${keepExtra === v ? 'text-emerald-50/80' : 'text-stone-500'}`}>{sub}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** O extra (em cêntimos) que o ReceivedField manda registar; null se o recebido for inválido ou a menos. */
export function extraFromReceived(value: string, dueCents: number, keepExtra: boolean): number | null {
  if (!value.trim()) return 0
  const received = parseEurInput(value)
  if (received === null || received < dueCents) return null
  return keepExtra ? received - dueCents : 0
}
