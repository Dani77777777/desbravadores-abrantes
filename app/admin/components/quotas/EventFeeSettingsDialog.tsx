'use client'

// Definições das contribuições por evento (quota_save_event_settings): ligar ou
// desligar e o valor por omissão. À parte das quotas: ligam-se sem elas.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { centsToParam, formatCents, parseEurInput } from '@/lib/cofre'

export function EventFeeSettingsDialog({ enabled: initialEnabled, defaultCents, startEnabled = false, onClose }: {
  enabled: boolean
  defaultCents: number
  /** Abrir já ligado (botão "Ligar as contribuições"). */
  startEnabled?: boolean
  onClose: () => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const [enabled, setEnabled] = useState(initialEnabled || startEnabled)
  const [amount, setAmount] = useState(formatCents(defaultCents).replace(/\s?€/, ''))
  const [saving, setSaving] = useState(false)
  const cents = parseEurInput(amount)
  const dirty = enabled !== initialEnabled || cents !== defaultCents

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cents) return toast.error('Escreve o valor por omissão (ex.: 1,00).')
    if (!enabled && initialEnabled && !confirm('Desligar as contribuições? Deixam de aparecer nos eventos e no Painel. As que já existem ficam guardadas.')) return
    setSaving(true)
    const { error } = await supabase.rpc('quota_save_event_settings', { p_enabled: enabled, p_default_eur: centsToParam(cents) })
    if (error) {
      toast.error(error.message || 'Não foi possível guardar.')
      setSaving(false)
      return
    }
    toast.success(enabled ? 'Contribuições guardadas.' : 'Contribuições desligadas.')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] grid-cols-1 overflow-y-auto overflow-x-hidden sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Definições das contribuições</DialogTitle>
            <DialogDescription>
              Cada evento pode pedir uma contribuição (ex.: 1 € por reunião). Quem fica presente ou atrasado deve-a. É à parte das quotas.
            </DialogDescription>
          </DialogHeader>

          <label className="flex items-center justify-between gap-3 rounded-xl bg-fuchsia-50/60 p-3 ring-1 ring-inset ring-fuchsia-200">
            <span>
              <span className="block text-sm font-bold text-blue-950">Contribuições ligadas</span>
              <span className="block text-[11px] text-stone-500">Desligadas: não aparecem nos eventos nem no Painel.</span>
            </span>
            <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Contribuições ligadas" />
          </label>

          <div className="space-y-1.5">
            <Label htmlFor="event-fee-default">Valor por omissão (€)</Label>
            <Input id="event-fee-default" inputMode="decimal" autoComplete="off" placeholder="1,00" value={amount}
              onChange={e => setAmount(e.target.value)} className="w-32 text-lg font-bold" />
            {amount && !cents && <p className="text-[11px] font-bold text-red-600">Valor inválido</p>}
            <p className="text-[11px] text-stone-500">Aparece já escrito ao criar um evento; em cada evento pode mudar-se (ex.: acampamento a 10 €).</p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || !cents || !dirty} className="bg-fuchsia-700 hover:bg-fuchsia-800">
              {saving ? 'A guardar...' : !enabled && initialEnabled ? 'Desligar' : 'Guardar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
