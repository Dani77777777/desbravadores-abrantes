import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { loadActivation } from '@/lib/app-local/server'
import { ActivateDeviceForm } from '@/components/app-local/ActivateDeviceForm'

// App Vana Local: o coordenador confirma o código curto que aparece na app do PC.
export default async function AtivarAppLocalPage({ searchParams }: { searchParams: Promise<{ codigo?: string }> }) {
  const { codigo = '' } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const back = `/app-local/ativar${codigo ? `?codigo=${encodeURIComponent(codigo)}` : ''}`
    redirect(`/login?mode=login&next=${encodeURIComponent(back)}`)
  }
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  const allowed = profile?.role === 'coordenador'
  const activation = allowed && codigo ? await loadActivation(codigo) : null

  return (
    <main className="min-h-screen bg-stone-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border shadow-sm p-6 space-y-4">
        <h1 className="text-2xl font-black text-gray-900">Ativar a app Vana Local</h1>
        {allowed ? (
          <ActivateDeviceForm initialCode={codigo} activation={activation} />
        ) : (
          <p className="text-gray-600">Só a coordenação pode ativar a app num PC.</p>
        )}
      </div>
    </main>
  )
}
