'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Globe2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { definirParticipacaoHub } from '@/lib/actions/hub'

/** Cada membro escolhe se aparece (nome curto e classe) no ranking nacional do hub. */
export function HubParticipation({ participa }: { participa: boolean }) {
  const [value, setValue] = useState(participa)
  const [pending, start] = useTransition()

  const toggle = () =>
    start(async () => {
      const next = !value
      const res = await definirParticipacaoHub(next)
      if (res.ok) { setValue(next); toast.success(next ? 'Voltas a aparecer no ranking nacional.' : 'Deixaste de aparecer no ranking nacional.') }
      else toast.error(res.error)
    })

  return (
    <Card className="gap-0 rounded-[1.75rem] border-none py-6 shadow-md shadow-blue-950/5 ring-1 ring-stone-200 sm:py-7">
      <CardHeader>
        <CardTitle className="flex items-center gap-3 text-xl font-extrabold text-blue-950">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md"><Globe2 className="h-5 w-5" /></span>
          Ranking nacional
        </CardTitle>
        <CardDescription>
          O Hub Nacional dos Desbravadores mostra o primeiro nome, a inicial do apelido, a classe e o XP da época de quem participa,
          e a foto de perfil se o clube o autorizar. Nunca vê o email.
          Nunca guarda o teu Gold: só o passa ao clube novo se pedires para mudar de clube.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <button onClick={toggle} disabled={pending} role="switch" aria-checked={value}
          className="flex items-center gap-3 text-sm font-semibold text-gray-800 disabled:opacity-60">
          <span className={`relative h-6 w-11 rounded-full transition-colors ${value ? 'bg-blue-600' : 'bg-gray-300'}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${value ? 'left-[22px]' : 'left-0.5'}`} />
          </span>
          {value ? 'Apareço no ranking nacional' : 'Não apareço no ranking nacional'}
        </button>
      </CardContent>
    </Card>
  )
}
