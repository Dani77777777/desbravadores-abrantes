'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Hourglass, MailWarning } from 'lucide-react'
import type { UnconfirmedAccount } from '@/lib/unconfirmed-accounts'
import { CLUBE } from '@/clube.config'

// Relógio partilhado que muda a cada 15 s (o valor é arredondado para o
// useSyncExternalStore ver o mesmo número entre ticks). No servidor é 0: aí
// mostra-se só a hora a que a conta é apagada, sem contagem.
const TICK = 15_000
function subscribeClock(cb: () => void) {
  const id = setInterval(cb, TICK)
  return () => clearInterval(id)
}
const getNow = () => Math.floor(Date.now() / TICK) * TICK
const getServerNow = () => 0

const timeFmt = new Intl.DateTimeFormat('pt-PT', {
  timeZone: CLUBE.fuso, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
})

function remainingLabel(expiresAt: string, now: number) {
  const ms = new Date(expiresAt).getTime() - now
  if (ms <= 0) return null
  const min = Math.ceil(ms / 60_000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${String(m).padStart(2, '0')} min` : `${h} h`
}

/**
 * Contas criadas no site cujo email ainda não foi confirmado. Não são membros
 * (não têm perfil) e são apagadas sozinhas quando o link de confirmação expira.
 */
export function UnconfirmedAccounts({ accounts }: { accounts: UnconfirmedAccount[] }) {
  const router = useRouter()
  const now = useSyncExternalStore(subscribeClock, getNow, getServerNow)
  const anyExpired = now > 0 && accounts.some((a) => new Date(a.expires_at).getTime() <= now)

  // Quando uma conta expira com a página aberta, recarrega: o servidor apaga-a.
  useEffect(() => {
    if (anyExpired) router.refresh()
  }, [anyExpired, router])

  if (accounts.length === 0) return null

  return (
    <div className="rounded-2xl bg-amber-50/70 ring-1 ring-inset ring-amber-200">
      <div className="flex items-start gap-2 px-4 py-3 text-sm text-amber-900">
        <MailWarning className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="flex-1">
          <b>{accounts.length}</b> {accounts.length === 1 ? 'conta ainda não foi confirmada' : 'contas ainda não foram confirmadas'} por email.
          Não contam como membros e são apagadas sozinhas quando o link de confirmação expira; a pessoa pode voltar a registar-se.
        </p>
      </div>
      <ul className="divide-y divide-amber-200/70 border-t border-amber-200">
        {accounts.map((a) => {
          const left = now > 0 ? remainingLabel(a.expires_at, now) : undefined
          return (
            <li key={a.id} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-3">
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-blue-950" title={a.email}>{a.email}</span>
              <span className="text-xs text-stone-500">Link enviado {timeFmt.format(new Date(a.sent_at))}</span>
              <span
                className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-extrabold ring-1 ring-inset ${
                  left === null ? 'bg-stone-100 text-stone-500 ring-stone-200' : 'bg-amber-100 text-amber-800 ring-amber-300'
                }`}
                title={`Apagada às ${timeFmt.format(new Date(a.expires_at))}`}
              >
                <Hourglass className="h-3 w-3" />
                {left === undefined
                  ? `Apagada às ${timeFmt.format(new Date(a.expires_at))}`
                  : left === null
                    ? 'Expirou · a apagar'
                    : `Apagada daqui a ${left}`}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
