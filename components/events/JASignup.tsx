'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, ExternalLink, Loader2, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { createClient } from '@/utils/supabase/client'
import { isRsvpOpen } from '@/utils/event-rsvp'
import { JA_RETURN_KEY, JA_RETURN_MIN_AWAY_MS, parseJAReturn, serializeJAReturn } from '@/utils/ja-link'

// Inscrição na Juventude Adventista a partir de um evento do clube ligado
// (supabase-migration-event-ja-link.sql). Ao abrir o site da JA guarda-se uma marca
// no localStorage; quando a pessoa volta ao Painel pergunta-se «Vais?», e a resposta
// é o RSVP normal do evento do clube.

/** Chave por conta: numa família, quem trocou de conta não responde pela conta errada. */
const keyFor = (userId: string) => `${JA_RETURN_KEY}:${userId}`

/** Botão «Inscrever no site da JA»: abre o site e guarda a marca para perguntar no regresso. */
export function JASignupButton({
  event,
  userId,
  onOpened,
}: {
  event: { id: string; ja_signup_url?: string | null }
  userId?: string
  /** Depois de abrir o site (ex.: fechar o detalhe, para o popup do regresso ficar sozinho). */
  onOpened?: () => void
}) {
  if (!event.ja_signup_url) return null
  return (
    <a
      href={event.ja_signup_url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => {
        try {
          if (userId) localStorage.setItem(keyFor(userId), serializeJAReturn(event.id, Date.now()))
        } catch {
          // Sem localStorage (modo privado antigo): só não se pergunta no regresso.
        }
        onOpened?.()
      }}
      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-extrabold text-amber-950 shadow-sm transition-colors hover:bg-amber-500"
    >
      <ExternalLink className="h-4 w-4" />
      Inscrever no site da JA
    </a>
  )
}

type PromptEvent = {
  id: string
  title: string
  start_at: string
  is_finished?: boolean | null
  rsvp_enabled?: boolean | null
  rsvp_deadline?: string | null
}

/** Popup «Vais?» quando a pessoa volta do site da JA. */
export function JAReturnPrompt({
  events,
  userId,
  answers,
  onAnswered,
}: {
  events: PromptEvent[]
  userId?: string
  answers: Record<string, boolean>
  onAnswered: (eventId: string, going: boolean) => void
}) {
  const router = useRouter()
  const [event, setEvent] = useState<PromptEvent | null>(null)
  const [saving, setSaving] = useState<boolean | null>(null)

  const clear = useCallback(() => {
    if (!userId) return
    try {
      localStorage.removeItem(keyFor(userId))
    } catch {}
  }, [userId])

  const check = useCallback(() => {
    if (!userId || document.visibilityState !== 'visible') return
    let raw: string | null = null
    try {
      raw = localStorage.getItem(keyFor(userId))
    } catch {
      return
    }
    const now = Date.now()
    const mark = parseJAReturn(raw, now)
    if (!mark) {
      if (raw) clear()
      return
    }
    // Ainda agora carregou no botão: o separador da JA pode nem ter aberto.
    if (now - mark.at < JA_RETURN_MIN_AWAY_MS) return
    const found = events.find((e) => e.id === mark.eventId)
    if (!found || !isRsvpOpen(found, now)) {
      clear()
      return
    }
    setEvent(found)
  }, [events, userId, clear])

  useEffect(() => {
    // Ao abrir o Painel (ex.: voltou do site da JA e a página recarregou).
    const first = window.setTimeout(check, 0)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    return () => {
      window.clearTimeout(first)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
    }
  }, [check])

  const close = () => {
    clear()
    setEvent(null)
  }

  const answer = async (going: boolean) => {
    if (!event || saving !== null) return
    setSaving(going)
    const { error } = await createClient().rpc('set_event_rsvp', { p_event_id: event.id, p_going: going })
    setSaving(null)
    if (error) {
      toast.error(error.message || 'Não foi possível guardar a resposta.')
      return
    }
    onAnswered(event.id, going)
    toast.success(going ? 'Boa! Ficas marcado como «Vou».' : 'Ok, ficas marcado como «Não vou».')
    close()
    router.refresh()
  }

  if (!event) return null
  const current = answers[event.id]

  return (
    <Dialog open onOpenChange={(open) => !open && saving === null && close()}>
      <DialogContent className="rounded-[1.75rem] sm:max-w-md">
        <DialogHeader>
          <span className="mb-1 w-fit rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-amber-950">
            Juventude Adventista
          </span>
          <DialogTitle className="text-xl font-extrabold text-blue-950">Inscreveste-te no {event.title}?</DialogTitle>
          <DialogDescription>
            Diz-nos se vais, para organizarmos as viagens e o resto.
            {current !== undefined && (
              <> A tua resposta agora é <b className="text-blue-950">{current ? '«Vou»' : '«Não vou»'}</b>.</>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2 pt-1">
          {([true, false] as const).map((going) => {
            const active = current === going
            return (
              <button
                key={String(going)}
                type="button"
                onClick={() => answer(going)}
                disabled={saving !== null}
                className={`flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-extrabold transition-all disabled:cursor-not-allowed disabled:opacity-70 ${
                  going
                    ? active
                      ? 'bg-emerald-700 text-white ring-2 ring-emerald-300'
                      : 'bg-emerald-600 text-white shadow-md shadow-emerald-900/20 hover:bg-emerald-700'
                    : active
                      ? 'bg-stone-700 text-white ring-2 ring-stone-300'
                      : 'bg-white text-stone-700 ring-1 ring-inset ring-stone-300 hover:ring-stone-400'
                }`}
              >
                {saving === going ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : going ? (
                  <Check className="h-4 w-4" strokeWidth={3} />
                ) : (
                  <X className="h-4 w-4" strokeWidth={3} />
                )}
                {going ? 'Sim, vou' : 'Não vou'}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={close}
          disabled={saving !== null}
          className="mx-auto cursor-pointer text-sm font-bold text-stone-500 hover:text-stone-700 disabled:opacity-60"
        >
          Ainda não
        </button>
      </DialogContent>
    </Dialog>
  )
}
