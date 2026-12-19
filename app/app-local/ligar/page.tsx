import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { loadLinkCode } from '@/lib/app-local/accounts'
import { appLocalLinkRefusal } from '@/utils/app-local'
import { LinkAccountForm } from '@/components/app-local/LinkAccountForm'

// App Vana Local: o membro liga a conta dele ao PC com o código curto que a app mostra.
export default async function LigarContaAppLocalPage({ searchParams }: { searchParams: Promise<{ codigo?: string }> }) {
  const { codigo = '' } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const back = `/app-local/ligar${codigo ? `?codigo=${encodeURIComponent(codigo)}` : ''}`
    redirect(`/login?mode=login&next=${encodeURIComponent(back)}`)
  }
  const { data: profile } = await supabase.from('profiles').select('full_name, role, is_invested').eq('id', user.id).maybeSingle()
  const refusal = appLocalLinkRefusal(profile)
  const link = !refusal && codigo ? await loadLinkCode(codigo) : null

  return (
    <main className="min-h-screen bg-stone-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border shadow-sm p-6 space-y-4">
        <h1 className="text-2xl font-black text-gray-900">Ligar a conta à app Vana Local</h1>
        {refusal ? (
          <p className="text-gray-600">{refusal}</p>
        ) : (
          <LinkAccountForm initialCode={codigo} link={link} memberName={profile?.full_name ?? ''} />
        )}
      </div>
    </main>
  )
}
