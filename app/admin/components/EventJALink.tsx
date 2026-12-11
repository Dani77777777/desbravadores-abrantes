'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, ExternalLink, Link2, Loader2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createClient } from '@/utils/supabase/client'
import type { JAEvent } from '@/utils/ja-agenda'
import { jaLinkStatus, lisbonDay, type JALinkedEvent } from '@/utils/ja-link'

const NONE = '__none__'

/** Mensagem de erro ao gravar a ligação (o índice único não deixa ligar o mesmo evento JA duas vezes). */
export function jaLinkErrorMessage(error: { code?: string; message?: string }): string {
  if (error.code === '23505') return 'Esse evento da JA já está ligado a outro evento do clube.'
  return error.message || 'Não foi possível gravar a ligação ao evento da JA.'
}

/** "06/02/2027" */
const fmtDay = (iso: string) => lisbonDay(iso).split('-').reverse().join('/')

/**
 * «Inscrição na Juventude Adventista» nos formulários de criar/editar evento:
 * escolher o evento da agenda da JA e/ou colar o link de inscrição.
 */
export function EventJALinkSettings({
  id,
  agenda,
  takenIds,
  enabled,
  onEnabledChange,
  jaEventId,
  onJaEventChange,
  url,
  onUrlChange,
}: {
  id: string
  agenda: JAEvent[]
  /** ja_event_id já ligados a OUTROS eventos do clube (não se podem escolher). */
  takenIds: Set<string>
  enabled: boolean
  onEnabledChange: (v: boolean) => void
  jaEventId: string | null
  /** Escolheu um evento da agenda (ou nenhum). */
  onJaEventChange: (ja: JAEvent | null) => void
  url: string
  onUrlChange: (v: string) => void
}) {
  const [now] = useState(() => Date.now())
  const upcoming = agenda
    .filter((j) => new Date(j.start_at).getTime() >= now - 24 * 60 * 60 * 1000 || j.id === jaEventId)
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
  const missing = jaEventId && !agenda.some((j) => j.id === jaEventId)

  return (
    <div className={`rounded-2xl p-3.5 ring-1 ring-inset transition-colors ${enabled ? 'bg-amber-50 ring-amber-200' : 'bg-stone-50 ring-stone-200'}`}>
      <label className="flex cursor-pointer items-start justify-between gap-3">
        <span className="flex items-start gap-2.5">
          <Link2 className={`mt-0.5 h-4 w-4 shrink-0 ${enabled ? 'text-amber-600' : 'text-stone-400'}`} />
          <span>
            <span className="block text-sm font-bold text-blue-950">Inscrição na Juventude Adventista</span>
            <span className="block text-xs text-stone-500">
              {enabled
                ? 'No Painel aparece «Inscrever no site da JA». Quando a pessoa volta, perguntamos se vai (conta como «Vou» / «Não vou»).'
                : 'Para eventos nacionais ou regionais em que cada um se inscreve no site da JA (ex.: Youth GAiN).'}
            </span>
          </span>
        </span>
        <Switch checked={enabled} onCheckedChange={onEnabledChange} aria-label="Inscrição na Juventude Adventista" />
      </label>

      {enabled && (
        <div className="mt-3 space-y-3 pl-6">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-event`} className="text-xs font-bold uppercase text-stone-500">Evento da agenda JA</Label>
            <Select
              value={jaEventId ?? NONE}
              onValueChange={(v) => onJaEventChange(v === NONE ? null : agenda.find((j) => j.id === v) ?? null)}
            >
              <SelectTrigger id={`${id}-event`} className="bg-white">
                <SelectValue placeholder="Escolher evento…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Nenhum (só o link)</SelectItem>
                {missing && (
                  <SelectItem value={jaEventId!} disabled>
                    Nº {jaEventId!.replace('ja-', '')} · já não está na agenda
                  </SelectItem>
                )}
                {upcoming.map((j) => (
                  <SelectItem key={j.id} value={j.id} disabled={takenIds.has(j.id)}>
                    {fmtDay(j.start_at)} · {j.title}
                    {takenIds.has(j.id) ? ' (já ligado a outro evento)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {agenda.length === 0 && (
              <p className="text-[11px] text-amber-700">Não foi possível ler a agenda da JA agora. Podes colar o link à mão.</p>
            )}
            {missing && agenda.length > 0 && (
              <p className="flex items-start gap-1 text-[11px] font-semibold text-amber-700">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                Este evento já não aparece na agenda da JA. Se o voltaram a pôr com outro número, escolhe-o aqui.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-url`} className="text-xs font-bold uppercase text-stone-500">
              Link de inscrição {jaEventId ? <span className="font-normal normal-case text-stone-400">(vem da agenda)</span> : null}
            </Label>
            <Input
              id={`${id}-url`}
              value={url}
              onChange={(e) => onUrlChange(e.target.value)}
              placeholder="https://juventudeadventista.pt/agenda/…"
              className="bg-white"
            />
            <p className="text-[11px] text-stone-500">
              {jaEventId
                ? 'Enquanto o evento estiver na agenda, o Painel usa o link atual da agenda; este fica de reserva.'
                : 'Podes colar qualquer link de inscrição (ex.: um formulário).'}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

/** Selo «JA» na lista da Gestão + aviso quando o evento ligado desapareceu da agenda (com sugestão). */
export function EventJALinkStatus({
  event,
  agenda,
  clubEvents,
}: {
  event: JALinkedEvent & { ja_url?: string | null }
  agenda: JAEvent[]
  clubEvents: { id: string; ja_event_id?: string | null }[]
}) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  if (!event.ja_event_id && !event.ja_url) return null
  const status = jaLinkStatus(event, agenda, clubEvents)

  const relink = async (ja: JAEvent) => {
    setSaving(true)
    const supabase = createClient()
    const { error } = await supabase
      .from('events')
      .update({ ja_event_id: ja.id, ja_url: ja.url, updated_at: new Date().toISOString() })
      .eq('id', event.id)
    setSaving(false)
    if (error) {
      toast.error(jaLinkErrorMessage(error))
      return
    }
    toast.success(`Ligado ao evento nº ${ja.id.replace('ja-', '')} da JA. As respostas mantêm-se.`)
    router.refresh()
  }

  return (
    <div className="space-y-1.5">
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wide text-amber-950">
        <Link2 className="h-3 w-3" /> {status.kind === 'ok' ? `JA · ${status.ja.type}` : 'Inscrição JA'}
      </span>
      {status.kind === 'missing' && (
        <div className="flex w-fit flex-col gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 ring-1 ring-inset ring-amber-200">
          <span className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {status.suggestion
              ? `O evento da JA mudou de número (agora ${status.suggestion.id.replace('ja-', '')}). Ligar a este?`
              : 'Este evento da JA já não aparece na agenda. Confirma o link em Editar.'}
          </span>
          {status.suggestion && (
            <span className="flex items-center gap-2 pl-5">
              <button
                type="button"
                disabled={saving}
                onClick={() => relink(status.suggestion!)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-amber-400 px-2 py-1 text-[11px] font-extrabold text-amber-950 hover:bg-amber-500 disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />} Ligar a este
              </button>
              <a href={status.suggestion.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-amber-700 hover:underline">
                Ver <ExternalLink className="h-3 w-3" />
              </a>
            </span>
          )}
        </div>
      )}
    </div>
  )
}
