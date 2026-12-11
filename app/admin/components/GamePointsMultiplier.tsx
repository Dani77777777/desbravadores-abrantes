'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { CalendarClock, Clock, Info, Plus, Settings2, Zap } from 'lucide-react'
import { createPointCampaign, endPointCampaign } from '@/lib/actions/games'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  POINTS_MULTIPLIERS,
  formatMultiplier,
  multiplierStatus,
  type GameDefinition,
  type MultiplierStatus,
  type PointCampaign,
} from '@/utils/games'

const DATE_FMT = new Intl.DateTimeFormat('pt-PT', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

const HOUR = 3600_000

const fmt = (iso: string | Date) => DATE_FMT.format(typeof iso === 'string' ? new Date(iso) : iso)

/** Valor para <input type="datetime-local">, na hora do próprio browser. */
function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const QUICK_WINDOWS = [
  { label: '24 horas', hours: 24 },
  { label: '3 dias', hours: 72 },
  { label: '1 semana', hours: 168 },
]

/**
 * Formulário de uma campanha nova. Se já houver campanhas, a nova entra no
 * fim da fila (começa quando acaba a última); senão começa já.
 */
function newCampaignForm(campaigns: PointCampaign[]) {
  const lastEnd = campaigns.reduce<number>((max, c) => Math.max(max, new Date(c.ends_at).getTime()), 0)
  const queued = lastEnd > Date.now()
  const start = queued ? new Date(lastEnd) : new Date()
  return {
    multiplier: 2,
    scheduleStart: queued,
    startsAt: toLocalInputValue(start),
    endsAt: toLocalInputValue(new Date(start.getTime() + 24 * HOUR)),
  }
}

/** Texto curto do estado, para o cartão. */
function statusLabel(status: MultiplierStatus): { text: string; tone: 'active' | 'scheduled' | 'off' } {
  if (status.state === 'active' && status.endsAt) {
    return { text: `A decorrer: ×${formatMultiplier(status.multiplier)} até ${fmt(status.endsAt)}`, tone: 'active' }
  }
  if (status.state === 'scheduled' && status.startsAt) {
    return {
      text: `Programada: ×${formatMultiplier(status.configured)} a partir de ${fmt(status.startsAt)}`,
      tone: 'scheduled',
    }
  }
  return { text: 'Pontuação normal', tone: 'off' }
}

const TONE_CLASSES = {
  active: 'bg-amber-100 text-amber-800',
  scheduled: 'bg-blue-100 text-blue-800',
  off: 'bg-gray-100 text-gray-500',
} as const

/**
 * Campanhas de pontos multiplicados (até ×10) de um jogo de um jogador.
 * No cartão fica uma linha com o estado; a fila e o formulário abrem numa janela.
 * Cada campanha arranca e acaba sozinha; se se sobrepuserem, vale a maior.
 */
export function GamePointsMultiplier({
  game,
  campaigns,
  canEdit,
  onChange,
}: {
  game: GameDefinition
  /** Campanhas que ainda não acabaram. */
  campaigns: PointCampaign[]
  /** Só a coordenação altera; os restantes veem o estado. */
  canEdit: boolean
  onChange: (next: PointCampaign[]) => void
}) {
  const now = Date.now()
  const status = multiplierStatus(campaigns)
  const label = statusLabel(status)
  const queue = [...campaigns]
    .filter((c) => new Date(c.ends_at).getTime() > now)
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
  // Para além da que aparece no cartão.
  const moreInQueue = Math.max(0, queue.length - 1)

  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(() => newCampaignForm(campaigns))
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const { multiplier, scheduleStart, startsAt, endsAt } = form

  const openEditor = () => {
    setForm(newCampaignForm(campaigns))
    setOpen(true)
  }

  /** Início efetivo da campanha que está a ser preparada. */
  const startDate = () => {
    const start = scheduleStart ? new Date(startsAt) : null
    return start && !Number.isNaN(start.getTime()) && start.getTime() > Date.now() ? start : new Date()
  }

  const changeStart = (value: string) => {
    // Se o fim ficar antes do novo início, empurra-o para 24 h depois.
    const start = new Date(value)
    const pushEnd = !Number.isNaN(start.getTime()) && !(new Date(endsAt) > start)
    setForm((f) => ({
      ...f,
      startsAt: value,
      endsAt: pushEnd ? toLocalInputValue(new Date(start.getTime() + 24 * HOUR)) : f.endsAt,
    }))
  }

  const toggleSchedule = (next: boolean) => {
    setForm((f) => ({ ...f, scheduleStart: next }))
    if (next) changeStart(startsAt)
  }

  // Campanhas da fila que coincidem com a nova (aviso: vale a maior).
  const newStart = startDate().getTime()
  const newEnd = new Date(endsAt).getTime()
  const overlaps = Number.isNaN(newEnd)
    ? []
    : queue.filter((c) => new Date(c.starts_at).getTime() < newEnd && new Date(c.ends_at).getTime() > newStart)

  const add = async () => {
    setSaving(true)
    try {
      const res = await createPointCampaign(game.id, {
        multiplier,
        startsAt: scheduleStart ? new Date(startsAt).toISOString() : null,
        endsAt: new Date(endsAt).toISOString(),
      })
      if (res.error || !res.campaigns) {
        toast.error(res.error || 'Não foi possível guardar.')
        return
      }
      onChange(res.campaigns)
      setForm(newCampaignForm(res.campaigns))
      const start = startDate()
      toast.success(
        start.getTime() > Date.now() + 60_000
          ? `${game.title}: ×${formatMultiplier(multiplier)} de ${fmt(start)} até ${fmt(new Date(endsAt))}`
          : `${game.title}: ×${formatMultiplier(multiplier)} até ${fmt(new Date(endsAt))}`,
      )
    } catch {
      toast.error('Não foi possível guardar.')
    } finally {
      setSaving(false)
    }
  }

  const remove = async (campaign: PointCampaign, started: boolean) => {
    setBusyId(campaign.id)
    try {
      const res = await endPointCampaign(game.id, campaign.id)
      if (res.error || !res.campaigns) {
        toast.error(res.error || 'Não foi possível guardar.')
        return
      }
      onChange(res.campaigns)
      setForm(newCampaignForm(res.campaigns))
      toast.success(
        `${game.title}: ×${formatMultiplier(campaign.multiplier)} ${started ? 'terminada' : 'cancelada'}`,
      )
    } catch {
      toast.error('Não foi possível guardar.')
    } finally {
      setBusyId(null)
    }
  }

  const chipClass = (active: boolean) =>
    `inline-flex min-h-9 items-center justify-center rounded-xl border px-3 py-1.5 text-sm font-bold transition-colors disabled:cursor-not-allowed ${
      active
        ? 'border-amber-500 bg-amber-500 text-white'
        : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'
    }`

  const ToneIcon = label.tone === 'scheduled' ? CalendarClock : label.tone === 'active' ? Clock : Zap
  const busy = saving || busyId !== null

  return (
    <div className="flex items-center justify-between gap-3 border-t border-gray-200/70 pt-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-bold text-gray-800">
          <Zap className="h-4 w-4" /> Multiplicador de pontos
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${TONE_CLASSES[label.tone]}`}
          >
            <ToneIcon className="h-3 w-3 flex-shrink-0" />
            <span className="truncate">{label.text}</span>
          </span>
          {moreInQueue > 0 && (
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-500">
              +{moreInQueue} na fila
            </span>
          )}
        </div>
      </div>

      {canEdit && (
        <button
          type="button"
          onClick={openEditor}
          className="inline-flex min-h-9 flex-shrink-0 items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-sm font-bold text-gray-700 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          <Settings2 className="h-4 w-4" /> {queue.length > 0 ? 'Gerir' : 'Programar'}
        </button>
      )}

      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next) }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-amber-500" /> Pontos no {game.title}
            </DialogTitle>
            <DialogDescription>
              Enquanto uma campanha durar, cada partida vale mais XP e Gold. Cada uma começa e acaba
              sozinha, e podes deixar várias em fila.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            {queue.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Fila</p>
                <ul className="space-y-2">
                  {queue.map((c) => {
                    const started = new Date(c.starts_at).getTime() <= now
                    const isCurrent = status.current?.id === c.id
                    return (
                      <li
                        key={c.id}
                        className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${
                          isCurrent ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-white'
                        }`}
                      >
                        <span
                          className={`flex h-9 w-12 flex-shrink-0 items-center justify-center rounded-lg text-sm font-black ${
                            started ? 'bg-amber-500 text-white' : 'bg-blue-100 text-blue-800'
                          }`}
                        >
                          ×{formatMultiplier(c.multiplier)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-gray-800">
                            {started ? `Até ${fmt(c.ends_at)}` : `${fmt(c.starts_at)} → ${fmt(c.ends_at)}`}
                          </p>
                          <p className="text-xs text-gray-500">
                            {isCurrent
                              ? 'A decorrer'
                              : started
                                ? 'A decorrer, mas vale outra maior'
                                : 'Na fila'}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => remove(c, started)}
                          className="flex-shrink-0 text-red-600 hover:bg-red-50 hover:text-red-700"
                        >
                          {busyId === c.id ? '...' : started ? 'Terminar' : 'Cancelar'}
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            <div className="space-y-4 rounded-2xl border border-gray-200 bg-gray-50/60 p-4">
              <p className="flex items-center gap-1.5 text-sm font-bold text-gray-800">
                <Plus className="h-4 w-4" /> {queue.length > 0 ? 'Juntar à fila' : 'Nova campanha'}
              </p>

              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Multiplicador</p>
                <div className="grid grid-cols-3 gap-2">
                  {POINTS_MULTIPLIERS.filter((v) => v > 1).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={multiplier === value}
                      disabled={busy}
                      onClick={() => setForm((f) => ({ ...f, multiplier: value }))}
                      className={chipClass(multiplier === value)}
                    >
                      ×{formatMultiplier(value)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Começa</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={!scheduleStart}
                    disabled={busy}
                    onClick={() => toggleSchedule(false)}
                    className={chipClass(!scheduleStart)}
                  >
                    Já
                  </button>
                  <button
                    type="button"
                    aria-pressed={scheduleStart}
                    disabled={busy}
                    onClick={() => toggleSchedule(true)}
                    className={chipClass(scheduleStart)}
                  >
                    Numa data
                  </button>
                </div>
                {scheduleStart && (
                  <input
                    aria-label="Data de início da campanha"
                    type="datetime-local"
                    value={startsAt}
                    min={toLocalInputValue(new Date())}
                    disabled={busy}
                    onChange={(e) => changeStart(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-800"
                  />
                )}
              </div>

              <div className="space-y-2">
                <label
                  className="block text-xs font-bold uppercase tracking-wider text-gray-500"
                  htmlFor={`mult-end-${game.id}`}
                >
                  Acaba
                </label>
                <input
                  id={`mult-end-${game.id}`}
                  type="datetime-local"
                  value={endsAt}
                  min={scheduleStart ? startsAt : toLocalInputValue(new Date())}
                  disabled={busy}
                  onChange={(e) => setForm((f) => ({ ...f, endsAt: e.target.value }))}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-800"
                />
                <div className="grid grid-cols-3 gap-2">
                  {QUICK_WINDOWS.map((w) => (
                    <button
                      key={w.hours}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          endsAt: toLocalInputValue(new Date(startDate().getTime() + w.hours * HOUR)),
                        }))
                      }
                      className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-bold text-gray-500 hover:border-gray-300 hover:text-gray-700"
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              {overlaps.length > 0 && (
                <p className="flex items-start gap-1.5 rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-900">
                  <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                  <span>
                    Coincide com{' '}
                    {overlaps.map((c) => `×${formatMultiplier(c.multiplier)}`).join(', ')}. Enquanto
                    coincidirem vale a maior — não se somam.
                  </span>
                </p>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Fechar
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={add}
              className="bg-blue-900 hover:bg-blue-800"
            >
              {saving
                ? 'A guardar...'
                : queue.length > 0
                  ? 'Juntar à fila'
                  : scheduleStart
                    ? 'Programar campanha'
                    : 'Aplicar já'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
