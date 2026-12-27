import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ArrowRight, Tent } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { displayFont } from '@/components/landing/fonts'
import { DeleteAccountCard } from '@/app/profile/DeleteAccountCard'
import { CLUBE } from '@/clube.config'
import { isFormerMember, type MyTransfer } from '@/utils/club-transfer'
import { LeaveButton } from './LeaveButton'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: `Mudaste de clube — ${CLUBE.nome}`,
  robots: { index: false },
}

/** A única página que uma conta arquivada vê: o middleware manda para aqui todos os outros caminhos. */
export default async function MudouDeClubePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase.from('profiles').select('full_name, role').eq('id', user.id).single()
  if (!isFormerMember(profile)) redirect('/')

  const { data } = await supabase.rpc('hub_transferencia_minha')
  const mudanca = data as MyTransfer | null
  const clube = mudanca?.clube ?? 'outro clube'
  const nome = profile?.full_name?.trim().split(/\s+/)[0]

  return (
    <main className="flex min-h-screen items-center justify-center bg-blue-950 px-4 py-10">
      <div className="w-full max-w-lg space-y-5">
        <div className="rounded-[2rem] bg-white p-6 text-center shadow-xl sm:p-8">
          <span className="mx-auto flex h-16 w-16 -rotate-6 items-center justify-center rounded-3xl bg-yellow-400 text-blue-950 shadow-lg">
            <Tent className="h-8 w-8" />
          </span>
          <h1 className={`${displayFont.className} mt-5 break-words text-3xl font-extrabold leading-tight text-blue-950`}>Mudaste para {clube}</h1>
          <p className="mt-3 text-stone-600">
            {nome ? `Olá, ${nome}! ` : ''}A tua conta nos {CLUBE.nome} está arquivada. O teu XP e o teu Gold foram para o clube novo:
            entra lá com a conta desse site.
          </p>
          {mudanca?.site && (
            <a href={mudanca.site} rel="noopener"
              className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-6 font-bold text-white transition-colors hover:bg-blue-700">
              Ir para o site novo <ArrowRight className="h-4 w-4" />
            </a>
          )}
          <LeaveButton />
          <p className="mt-5 text-sm text-stone-500">
            O que fizeste aqui continua guardado. Se um dia voltares ao clube, esta conta reabre.
          </p>
        </div>
        <DeleteAccountCard userEmail={user.email || ''} userId={user.id} archived />
      </div>
    </main>
  )
}
