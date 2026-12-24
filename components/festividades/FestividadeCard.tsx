'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { Sparkles, X } from 'lucide-react'
import type { Festividade } from './epoca'
import { fecharFestividade, useFestividade } from './estado'
import type { MembroFestivo } from './GeradorMembro'

// O gerador só se descarrega quando alguém o abre.
const GeradorMembro = dynamic(() => import('./GeradorMembro'), { ssr: false })

/** Cartão do Painel: aparece sozinho perto das festividades e cada pessoa pode fechá-lo. */
export function FestividadeCard({ membro, displayClass }: { membro: MembroFestivo; displayClass: string }) {
  const atual = useFestividade()
  const [aberta, setAberta] = useState<{ festividade: Festividade; ano: number } | null>(null)

  return (
    <>
      {atual && (
        <section className="relative flex flex-col gap-4 rounded-[1.75rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:flex-row sm:items-center sm:p-6 sm:pr-16">
          <div className="flex min-w-0 flex-1 items-center gap-4 pr-8 sm:pr-0">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-600 text-white shadow-md">
              <Sparkles className="h-6 w-6" />
            </span>
            <h2 className={`${displayClass} min-w-0 text-xl font-extrabold leading-snug text-blue-950`}>
              Deseja um feliz {atual.festividade.nome}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setAberta(atual)}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center rounded-2xl bg-yellow-400 px-5 font-bold text-blue-950 transition-colors hover:bg-yellow-300"
          >
            Criar imagem
          </button>
          <button
            type="button"
            onClick={fecharFestividade}
            aria-label="Fechar este cartão"
            title="Fechar"
            className="absolute right-3 top-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </section>
      )}
      {aberta && <GeradorMembro {...aberta} membro={membro} onClose={() => setAberta(null)} />}
    </>
  )
}
