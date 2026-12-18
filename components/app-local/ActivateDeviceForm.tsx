'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { approveAppLocalActivation, rejectAppLocalActivation } from '@/lib/actions/app-local'
import type { PendingActivation } from '@/lib/app-local/server'

export function ActivateDeviceForm({ initialCode, activation }: { initialCode: string; activation: PendingActivation | null }) {
  const router = useRouter()
  const [code, setCode] = useState(initialCode)
  const [name, setName] = useState(activation?.deviceName ?? '')
  const [done, setDone] = useState<'approved' | 'rejected' | null>(null)
  const [pending, start] = useTransition()

  if (done === 'approved') return <p className="text-green-700 font-semibold">PC ativado. Já podes voltar à app: ela continua sozinha.</p>
  if (done === 'rejected') return <p className="text-gray-600">Pedido recusado.</p>

  if (!activation) {
    return (
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); router.push(`/app-local/ativar?codigo=${encodeURIComponent(code)}`) }}>
        <p className="text-sm text-gray-600">Escreve o código que aparece na app (ex.: QX7-M4P).</p>
        {initialCode && <p className="text-sm text-red-600">Este código não existe.</p>}
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="w-full border rounded-xl px-4 py-3 text-2xl font-black tracking-widest text-center" maxLength={7} />
        <button className="w-full bg-blue-700 text-white font-bold rounded-xl py-3">Continuar</button>
      </form>
    )
  }

  if (activation.status !== 'pending') {
    return <p className="text-gray-600">Este código já não está à espera de confirmação ({activation.status === 'expired' ? 'expirou — pede um novo na app' : 'já foi tratado'}).</p>
  }

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, result: 'approved' | 'rejected') =>
    start(async () => {
      try {
        const res = await fn()
        if (res.ok) setDone(result)
        else toast.error(res.error ?? 'Erro')
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Erro')
      }
    })

  return (
    <div className="space-y-4">
      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-center">
        <p className="text-xs font-bold uppercase tracking-widest text-blue-700">Código</p>
        <p className="text-3xl font-black tracking-widest text-blue-950">{activation.code.slice(0, 3)}-{activation.code.slice(3)}</p>
        <p className="text-xs text-blue-800/70 mt-1">Confirma que é igual ao que aparece no ecrã do PC.</p>
      </div>
      <label className="block text-sm font-semibold text-gray-700">
        Nome do PC
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="mt-1 w-full border rounded-xl px-3 py-2.5" />
      </label>
      <p className="text-xs text-gray-500">
        O PC fica a poder descarregar o conteúdo oficial (membros, quests) e, mais tarde, enviar pontos. A app nunca recebe a tua palavra-passe. Podes revogar em Gestão → Vana Local.
      </p>
      <button disabled={pending || !name.trim()} onClick={() => run(() => approveAppLocalActivation(activation.code, name), 'approved')} className="w-full bg-blue-700 text-white font-bold rounded-xl py-3 disabled:opacity-50">
        {pending ? 'A ativar…' : 'Ativar este PC'}
      </button>
      <button disabled={pending} onClick={() => run(() => rejectAppLocalActivation(activation.code), 'rejected')} className="w-full text-gray-600 text-sm py-2">
        Recusar
      </button>
    </div>
  )
}
