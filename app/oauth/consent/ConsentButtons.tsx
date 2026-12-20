'use client'

import { useState, useTransition } from 'react'
import { decidirAutorizacao } from './actions'

export function ConsentButtons({ authorizationId }: { authorizationId: string }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const decidir = (aprovar: boolean) =>
    start(async () => {
      setError(null)
      const res = await decidirAutorizacao(authorizationId, aprovar)
      if (res?.error) setError(res.error)
    })
  return (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-xl bg-red-50 text-red-700 text-sm p-3">{error}</p>}
      <div className="flex gap-3">
        <button disabled={pending} onClick={() => decidir(true)}
          className="flex-1 rounded-xl bg-blue-600 px-4 py-3 font-bold text-white disabled:opacity-60">Permitir</button>
        <button disabled={pending} onClick={() => decidir(false)}
          className="flex-1 rounded-xl border px-4 py-3 font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60">Recusar</button>
      </div>
    </div>
  )
}
