'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Infinity as InfinityIcon, Settings2 } from 'lucide-react'
import { updateEndlessSetting } from '@/lib/actions/games'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { GameDefinition } from '@/utils/games'
import { ENDLESS_LIMITS, endlessRewardLabel, type EndlessSetting } from '@/utils/endless'

/**
 * Modo Infinito de um jogo diário: uma linha no cartão do jogo, por baixo do
 * multiplicador. Os valores mudam numa janela. Só a coordenação altera.
 */
export function GameEndlessSettings({
  game,
  setting,
  canEdit,
  onChange,
}: {
  game: GameDefinition
  setting: EndlessSetting
  canEdit: boolean
  onChange: (next: EndlessSetting) => void
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    enabled: setting.enabled,
    xp: String(setting.xp_per_win),
    cap: String(setting.daily_cap_xp),
  })

  const openEditor = () => {
    setForm({ enabled: setting.enabled, xp: String(setting.xp_per_win), cap: String(setting.daily_cap_xp) })
    setOpen(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      const res = await updateEndlessSetting(game.id, {
        enabled: form.enabled,
        xp_per_win: Number(form.xp),
        daily_cap_xp: Number(form.cap),
      })
      if (res.error || !res.setting) {
        toast.error(res.error || 'Não foi possível guardar.')
        return
      }
      onChange(res.setting)
      setOpen(false)
      toast.success(`${game.title}: modo Infinito ${res.setting.enabled ? 'guardado' : 'desligado'}`)
    } catch {
      toast.error('Não foi possível guardar.')
    } finally {
      setSaving(false)
    }
  }

  const inputClass =
    'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-bold text-gray-800 focus:border-blue-500 focus:outline-none'

  return (
    <div className="flex items-center justify-between gap-3 border-t border-gray-200/70 pt-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-bold text-gray-800">
          <InfinityIcon className="h-4 w-4" /> Modo Infinito
        </p>
        <span
          className={`mt-1 inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-xs font-bold ${
            setting.enabled ? 'bg-slate-900 text-amber-300' : 'bg-gray-100 text-gray-500'
          }`}
        >
          <span className="truncate">{setting.enabled ? endlessRewardLabel(setting) : 'Desligado'}</span>
        </span>
      </div>

      {canEdit && (
        <button
          type="button"
          onClick={openEditor}
          className="inline-flex min-h-9 flex-shrink-0 items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-sm font-bold text-gray-700 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          <Settings2 className="h-4 w-4" /> Alterar
        </button>
      )}

      <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <InfinityIcon className="h-5 w-5 text-amber-500" /> {game.title} Infinito
            </DialogTitle>
            <DialogDescription>
              Um modo à parte, «Só para experts», que abre depois dos desafios do dia. Dá só XP (nunca
              Gold) e não conta para as campanhas de pontos. Depois do máximo do dia continua-se a jogar,
              só pelo recorde.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={`endless-on-${game.id}`} className="text-sm font-bold text-gray-800">
                Modo Infinito ligado
              </label>
              <Switch
                id={`endless-on-${game.id}`}
                checked={form.enabled}
                disabled={saving}
                onCheckedChange={(enabled) => setForm((f) => ({ ...f, enabled }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-bold uppercase tracking-wider text-gray-500">
                XP por vitória
                <input
                  type="number"
                  inputMode="numeric"
                  min={ENDLESS_LIMITS.xp_per_win.min}
                  max={ENDLESS_LIMITS.xp_per_win.max}
                  value={form.xp}
                  disabled={saving}
                  onChange={(e) => setForm((f) => ({ ...f, xp: e.target.value }))}
                  className={inputClass}
                />
              </label>
              <label className="space-y-1 text-xs font-bold uppercase tracking-wider text-gray-500">
                Máximo de XP por dia
                <input
                  type="number"
                  inputMode="numeric"
                  min={ENDLESS_LIMITS.daily_cap_xp.min}
                  max={ENDLESS_LIMITS.daily_cap_xp.max}
                  value={form.cap}
                  disabled={saving}
                  onChange={(e) => setForm((f) => ({ ...f, cap: e.target.value }))}
                  className={inputClass}
                />
              </label>
            </div>
            <p className="text-xs text-gray-500">0 em qualquer um dos dois = joga-se só pelo recorde, sem pontos.</p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? 'A guardar…' : 'Guardar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
