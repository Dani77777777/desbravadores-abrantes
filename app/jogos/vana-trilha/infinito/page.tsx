import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { Navbar } from '@/components/layout/Navbar'
import VanaTrilhaEndlessGame from '@/components/vana-trilha/VanaTrilhaEndlessGame'
import { getVanaTrilhaEndlessState } from '@/lib/vana-trilha-server'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'VanaTrilha Infinita',
  description: 'Pergunta atrás de pergunta, de toda a Rota da Promessa.',
}

// Modo Infinito da VanaTrilha. Só abre depois da etapa de hoje; senão volta à
// página da VanaTrilha, onde o cartão diz o que falta.
export default async function VanaTrilhaEndlessPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/jogos/vana-trilha/infinito')

  const [{ data: profile }, state] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    getVanaTrilhaEndlessState(supabase, user.id),
  ])

  if (!state.setting.enabled || !state.unlocked) redirect('/jogos/vana-trilha')

  return (
    <div className="min-h-screen bg-gradient-to-b from-amber-50/70 via-stone-50 to-stone-50">
      <Navbar user={user} profile={profile} />

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-5 sm:px-6 sm:pt-8 lg:px-8">
        <Link
          href="/jogos/vana-trilha"
          className="group mb-5 inline-flex items-center gap-2 font-medium text-gray-500 transition-colors hover:text-amber-700"
        >
          <ChevronLeft className="h-5 w-5 transition-transform group-hover:-translate-x-1" /> Voltar à VanaTrilha
        </Link>

        <VanaTrilhaEndlessGame
          initialRound={state.activeRound}
          initialStats={state.stats}
          initialTodayXp={state.todayXp}
          setting={state.setting}
        />
      </main>
    </div>
  )
}
