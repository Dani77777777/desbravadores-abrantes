import { ArrowUpRight, Globe2 } from 'lucide-react'
import { hubLigado } from '@/lib/hub-ligado'
import { posicaoNacional } from '@/lib/hub-ranking'
import { HUB_URL } from '@/lib/hub-url'
import { createClient } from '@/utils/supabase/server'

/**
 * Posição do próprio no ranking nacional (Hub Nacional). Só no Ranking XP: o hub conta o XP
 * da época e nunca guarda o Gold. Quem saiu do ranking nacional não vê nada nem é pedido ao hub.
 */
export async function NationalPosition({ userId }: { userId: string }) {
  if (!(await hubLigado())) return null
  const supabase = await createClient()
  const { data: optout, error } = await supabase.from('hub_optout').select('user_id').eq('user_id', userId).maybeSingle()
  if (error || optout) return null

  const nacional = await posicaoNacional(userId)
  if (!nacional) return null

  return (
    <div className="mb-14 text-center">
      <a
        href={`${HUB_URL}/ranking`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2 rounded-full bg-white/10 px-5 py-2 font-extrabold text-white ring-1 ring-inset ring-white/20 transition-colors hover:bg-white/20"
      >
        <Globe2 className="h-4 w-4 shrink-0 text-yellow-300" /> Estás em #{nacional.posicao} no ranking nacional
        <ArrowUpRight className="h-4 w-4 shrink-0" />
      </a>
      <p className="mt-2 text-sm text-blue-200/70">
        Entre {nacional.total} desbravadores, só pelo XP da época. Atualiza de hora a hora.
      </p>
    </div>
  )
}
