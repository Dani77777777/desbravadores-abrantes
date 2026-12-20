'use server'

// Página de consentimento do OAuth Server do Supabase: aprovar ou recusar o pedido
// do hub. O redirect_url vem do Supabase e aponta para o redirect URI registado.
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'

const ID_RE = /^[A-Za-z0-9_-]{8,200}$/

export async function decidirAutorizacao(authorizationId: string, aprovar: boolean): Promise<{ error: string }> {
  if (!ID_RE.test(authorizationId)) return { error: 'Pedido inválido.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'A sessão expirou. Entra outra vez.' }
  const opts = { skipBrowserRedirect: true }
  const { data, error } = aprovar
    ? await supabase.auth.oauth.approveAuthorization(authorizationId, opts)
    : await supabase.auth.oauth.denyAuthorization(authorizationId, opts)
  if (error || !data?.redirect_url) return { error: error?.message ?? 'Não foi possível concluir. Tenta outra vez a partir do hub.' }
  redirect(data.redirect_url)
}
