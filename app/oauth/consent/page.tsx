import { redirect } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { ConsentButtons } from './ConsentButtons'

// Caminho de autorização do OAuth Server do Supabase (Authentication → OAuth Server).
// O Supabase manda para aqui com ?authorization_id=…; sem sessão, entra-se e volta-se.
export const dynamic = 'force-dynamic'

const SCOPE_LABELS: Record<string, string> = {
  openid: 'Saber que és tu (um identificador anónimo da tua conta neste clube)',
  profile: 'O teu nome e a tua foto de perfil',
  email: 'O teu email',
  phone: 'O teu telemóvel',
}

export default async function OAuthConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const { authorization_id: authorizationId } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (authorizationId && !user) {
    const back = `/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`
    redirect(`/login?mode=login&next=${encodeURIComponent(back)}`)
  }

  const result = authorizationId && user ? await supabase.auth.oauth.getAuthorizationDetails(authorizationId) : null
  // Já tinhas consentido antes: o Supabase devolve logo o destino.
  if (result?.data && 'redirect_url' in result.data) redirect(result.data.redirect_url)
  const details = result?.data && 'authorization_id' in result.data ? result.data : null

  return (
    <main className="min-h-screen bg-stone-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border shadow-sm p-6 space-y-5">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600 text-white"><ShieldCheck className="h-5 w-5" /></span>
          <h1 className="text-xl font-black text-gray-900">Pedido de acesso</h1>
        </div>

        {!details ? (
          <p className="text-gray-600">Este pedido não é válido ou já expirou. Volta ao site que te trouxe aqui e tenta outra vez.</p>
        ) : (
          <>
            <p className="text-gray-800">
              <strong>{details.client.name}</strong> quer saber quem és.
            </p>
            <ul className="space-y-2 text-sm text-gray-700">
              {details.scope.split(/\s+/).filter(Boolean).map((s) => (
                <li key={s} className="rounded-xl bg-stone-50 border px-3 py-2">{SCOPE_LABELS[s] ?? s}</li>
              ))}
            </ul>
            <p className="text-xs text-gray-500">
              Ao entrar não partilhamos pontos, Gold, email nem fotos. Podes retirar o acesso quando quiseres.
            </p>
            <ConsentButtons authorizationId={details.authorization_id} />
          </>
        )}
      </div>
    </main>
  )
}
