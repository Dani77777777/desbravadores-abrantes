'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { approveAppLocalLink, rejectAppLocalLink } from '@/lib/actions/app-local-account'
import type { PendingLink } from '@/lib/app-local/accounts'

export function LinkAccountForm({ initialCode, link, memberName }: { initialCode: string; link: PendingLink | null; memberName: string }) {
  const router = useRouter()
  const [code, setCode] = useState(initialCode)
  const [done, setDone] = useState<'approved' | 'rejected' | null>(null)
  const [pending, start] = useTransition()

  if (done === 'approved') return <p className="text-green-700 font-semibold">Conta ligada. Já podes voltar à app: ela continua sozinha. Vês este PC no teu perfil.</p>
  if (done === 'rejected') return <p className="text-gray-600">Pedido recusado.</p>

  if (!link) {
    return (
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); router.push(`/app-local/ligar?codigo=${encodeURIComponent(code)}`) }}>
        <p className="text-sm text-gray-600">Escreve o código que aparece na app (ex.: QX7-M4P).</p>
        {initialCode && <p className="text-sm text-red-600">Este código não existe.</p>}
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="w-full border rounded-xl px-4 py-3 text-2xl font-black tracking-widest text-center" maxLength={7} />
        <button className="w-full bg-blue-700 text-white font-bold rounded-xl py-3">Continuar</button>
      </form>
    )
  }

  if (link.status !== 'pending') {
    return <p className="text-gray-600">Este código já não está à espera de confirmação ({link.status === 'expired' ? 'expirou — pede um novo na app' : 'já foi tratado'}).</p>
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
        <p className="text-3xl font-black tracking-widest text-blue-950">{link.code.slice(0, 3)}-{link.code.slice(3)}</p>
        <p className="text-xs text-blue-800/70 mt-1">Confirma que é igual ao que aparece no ecrã do PC.</p>
      </div>
      <p className="text-gray-700">
        Ligar o PC <strong>{link.deviceName}</strong> à conta de <strong>{memberName || 'ti'}</strong>?
      </p>
      <p className="text-xs text-gray-500">
        A app passa a mostrar o teu nome neste PC. Não dá acesso ao modo Oficial nem a pontos, e a app nunca recebe a tua palavra-passe. Podes desligar no teu perfil.
      </p>
      <button disabled={pending} onClick={() => run(() => approveAppLocalLink(link.code), 'approved')} className="w-full bg-blue-700 text-white font-bold rounded-xl py-3 disabled:opacity-50">
        {pending ? 'A ligar…' : 'Ligar a minha conta'}
      </button>
      <button disabled={pending} onClick={() => run(() => rejectAppLocalLink(link.code), 'rejected')} className="w-full text-gray-600 text-sm py-2">
        Não fui eu — recusar
      </button>
    </div>
  )
}
