'use server'

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'
import { sealEntryCode } from '@/lib/retrospetiva-app/entry-code'
import { retroAppEntryLink } from '@/lib/retrospetiva-app/download'

/**
 * O link que abre a app já com a conta de quem o pede (só coordenação real, como a própria app).
 * null se não der: nesse caso a app abre na mesma e pede o login.
 */
export async function createRetroAppEntryLink(): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) return null
  const { data: profile } = await supabase.from('profiles').select('role, full_name').eq('id', user.id).single()
  if (profile?.role !== 'coordenador') return null

  // Token de sessão sem enviar email, como na troca de contas da família. É sempre da própria pessoa.
  const { data, error } = await createServiceClient().auth.admin.generateLink({ type: 'magiclink', email: user.email })
  if (error || data.user?.id !== user.id || !data.properties?.hashed_token) {
    console.error('App da retrospetiva (código de entrada):', error?.message ?? 'resposta inesperada')
    return null
  }
  const code = sealEntryCode({ userId: user.id, name: profile.full_name ?? '', email: user.email, tokenHash: data.properties.hashed_token })
  return retroAppEntryLink(process.env.NEXT_PUBLIC_SUPABASE_URL!, code)
}
