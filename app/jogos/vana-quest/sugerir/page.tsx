import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { Navbar } from '@/components/layout/Navbar'
import { suggestionRefusal } from '@/utils/vana-quest-suggestions'
import { listMySuggestions } from '@/lib/vana-quest-suggestions-server'
import { SuggestQuestForm } from '@/components/vana-quest/SuggestQuestForm'
import { MySuggestions } from '@/components/vana-quest/MySuggestions'

// Fase 6 do Vana Local: os membros investidos sugerem VanaQuests (também pela app, com
// "Enviar ao clube"). A Gestão do VanaQuest revê; aprovada = quest do clube + XP.
export default async function SugerirVanaQuestPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/login?mode=login&next=${encodeURIComponent('/jogos/vana-quest/sugerir')}`)
  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single()
  const refusal = suggestionRefusal(profile)
  const mine = refusal ? [] : await listMySuggestions(user.id)

  return (
    <div className="min-h-screen bg-stone-50">
      <Navbar user={user} profile={profile} />
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex items-center gap-2 sm:gap-4">
          <Link href="/jogos/vana-quest" className="p-2 -ml-2 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100" aria-label="Voltar">
            <ChevronLeft className="w-5 h-5" />
          </Link>
          <img src="/images/VanaQuest.png" alt="" className="w-10 h-10 object-contain" />
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Sugerir uma VanaQuest</h1>
            <p className="text-sm text-gray-500">Se a Gestão a aprovar, passa a ser uma VanaQuest do clube e ganhas XP.</p>
          </div>
        </div>
        {refusal ? (
          <p className="bg-white rounded-2xl border p-6 text-gray-600">{refusal}</p>
        ) : (
          <>
            <SuggestQuestForm />
            <MySuggestions suggestions={mine} />
          </>
        )}
      </main>
    </div>
  )
}
