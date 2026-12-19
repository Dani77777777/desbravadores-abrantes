'use server'

// App Vana Local: o membro liga (ou desliga) um PC à conta dele.
// A regra (coordenação, dirigentes e desbravadores investidos) valida-se em approveLink.
import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { approveLink, rejectLink, unlinkMyPc } from '@/lib/app-local/accounts'

async function requireUser(): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Inicia sessão primeiro.')
  return user.id
}

export async function approveAppLocalLink(code: string): Promise<{ ok: boolean; error?: string }> {
  const userId = await requireUser()
  const res = await approveLink(code, userId)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/profile')
  return { ok: true }
}

export async function rejectAppLocalLink(code: string): Promise<{ ok: boolean; error?: string }> {
  const userId = await requireUser()
  const res = await rejectLink(code, userId)
  return 'error' in res ? { ok: false, error: res.error } : { ok: true }
}

export async function unlinkAppLocalPc(linkId: string): Promise<{ ok: boolean; error?: string }> {
  const userId = await requireUser()
  const res = await unlinkMyPc(linkId, userId)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/profile')
  return { ok: true }
}
