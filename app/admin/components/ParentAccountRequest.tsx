'use client'

import { useEffect, useState } from 'react'
import { Loader2, UsersRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  cancelParentAccount, getParentRequestStatus, requestParentAccount, type ParentRequestStatus,
} from '@/lib/actions/parent-account'

/**
 * Pedido de conta de pai/mãe (separador Conta do membro, só coordenação real): para quando a
 * criança se registou com o email de um adulto. Faz aparecer o cartão no Painel da criança.
 */
export function ParentAccountRequest({ memberId, firstName }: { memberId: string; firstName: string }) {
  const [status, setStatus] = useState<ParentRequestStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [exempt, setExempt] = useState(true)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    getParentRequestStatus(memberId)
      .then((r) => {
        if (cancelled) return
        setStatus(r.status ?? null)
        setLoadError(r.error ?? null)
      })
      .catch(() => { if (!cancelled) setLoadError('Não foi possível ver o pedido.') })
    return () => { cancelled = true }
  }, [memberId, version])

  const run = async (action: () => Promise<{ error?: string }>, done: string) => {
    setBusy(true)
    try {
      const r = await action()
      if (r.error) toast.error(r.error)
      else toast.success(done)
      setVersion((v) => v + 1)
    } catch {
      toast.error('Não foi possível guardar. Tenta novamente.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
          <UsersRound className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="font-semibold text-sm text-slate-900">Conta de pai/mãe</p>
          <p className="text-xs text-slate-500">
            Para quando {firstName} usa o email do pai ou da mãe. O email passa para uma conta do adulto, e {firstName} fica na família dele com todos os pontos.
          </p>
        </div>
      </div>

      {loadError ? (
        <p className="text-xs font-semibold text-red-700">{loadError}</p>
      ) : !status ? (
        <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> A carregar...</p>
      ) : status.pending ? (
        <>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-inset ring-amber-200">
            {status.block
              ? `O pedido já não se pode usar: ${status.block}`
              : <>Pedido ativo. No Painel de {firstName} aparece o cartão para criar a conta com <b className="break-all">{status.email}</b>.{status.pending.quotaExempt ? ' O adulto fica isento de quotas.' : ' O adulto paga quotas.'}</>}
          </p>
          <Button variant="outline" className="w-full" disabled={busy} onClick={() => run(() => cancelParentAccount(memberId), 'Pedido cancelado.')}>
            {busy ? 'A cancelar...' : 'Cancelar pedido'}
          </Button>
        </>
      ) : status.block ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{status.block}</p>
      ) : (
        <>
          <p className="text-xs text-slate-600">Email que passa para o adulto: <b className="break-all text-slate-900">{status.email}</b></p>
          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
            <input type="checkbox" checked={exempt} onChange={(e) => setExempt(e.target.checked)} className="mt-0.5 h-4 w-4 accent-blue-700" />
            Isento de quotas (desliga se o adulto também participar no clube)
          </label>
          <Button
            variant="outline"
            className="w-full border-blue-200 text-blue-700 hover:bg-blue-50"
            disabled={busy}
            onClick={() => run(() => requestParentAccount(memberId, exempt), `Pedido feito. O cartão já aparece no Painel de ${firstName}.`)}
          >
            {busy ? 'A pedir...' : 'Pedir conta de pai/mãe'}
          </Button>
        </>
      )}
    </div>
  )
}
