'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Monitor } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { unlinkAppLocalPc } from '@/lib/actions/app-local-account'
import { revokeAppLocalDevice } from '@/lib/actions/app-local'
import type { MyAppLocalPc } from '@/lib/app-local/accounts'

const fmt = (iso: string) => new Date(iso).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric' })

/** PCs com a app Vana Local ligados a esta conta (e, para a coordenação, os que ativou no modo Oficial). */
export function AppLocalPcs({ pcs }: { pcs: MyAppLocalPc[] }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (pcs.length === 0) return null

  const remove = (pc: MyAppLocalPc) =>
    start(async () => {
      try {
        const res = pc.kind === 'conta' ? await unlinkAppLocalPc(pc.id) : await revokeAppLocalDevice(pc.id)
        if (!res.ok) return void toast.error(res.error ?? 'Erro')
        toast.success(pc.kind === 'conta' ? 'PC desligado da tua conta.' : 'PC revogado.')
        setConfirming(null)
        router.refresh()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Erro')
      }
    })

  return (
    <Card className="gap-0 rounded-[1.75rem] border-none py-6 shadow-md shadow-blue-950/5 ring-1 ring-stone-200 sm:py-7">
      <CardHeader>
        <CardTitle className="flex items-center gap-3 text-xl font-extrabold text-blue-950">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-600 text-white shadow-md"><Monitor className="h-5 w-5" /></span>
          Computadores com a app Vana Local
        </CardTitle>
        <CardDescription>Os PCs onde a tua conta está ligada. Se não reconheces algum, desliga-o.</CardDescription>
      </CardHeader>
      <CardContent className="mt-6 space-y-3">
        {pcs.map((pc) => (
          <div key={`${pc.kind}-${pc.id}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200 bg-stone-50 p-4">
            <div className="min-w-0 flex-1">
              <p className="font-bold text-gray-900">
                {pc.name}{' '}
                <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${pc.kind === 'oficial' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'}`}>
                  {pc.kind === 'oficial' ? 'Modo Oficial (ativado por ti)' : 'Conta ligada'}
                </span>
              </p>
              <p className="text-xs text-gray-500">
                Desde {fmt(pc.createdAt)}
                {pc.lastSeenAt ? ` · último contacto ${fmt(pc.lastSeenAt)}` : ''}
                {pc.appVersion ? ` · app ${pc.appVersion}` : ''}
              </p>
            </div>
            {confirming === pc.id ? (
              <div className="flex gap-2">
                <button disabled={pending} onClick={() => remove(pc)} className="cursor-pointer rounded-xl bg-red-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                  {pc.kind === 'conta' ? 'Sim, desligar' : 'Sim, revogar'}
                </button>
                <button disabled={pending} onClick={() => setConfirming(null)} className="cursor-pointer rounded-xl px-3 py-2 text-sm font-bold text-gray-600">Cancelar</button>
              </div>
            ) : (
              <button onClick={() => setConfirming(pc.id)} className="cursor-pointer rounded-xl px-3 py-2 text-sm font-bold text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50">
                {pc.kind === 'conta' ? 'Desligar' : 'Revogar'}
              </button>
            )}
          </div>
        ))}
        {pcs.some((pc) => pc.kind === 'oficial') && (
          <p className="text-xs text-gray-500">Revogar um PC do modo Oficial apaga nele o conteúdo do clube e deixa de poder enviar pontos.</p>
        )}
      </CardContent>
    </Card>
  )
}
