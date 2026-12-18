'use server'

// App Vana Local: ações da coordenação (ativar, recusar e revogar PCs).
// Só a coordenação REAL (como o Cofre): ativar um PC permite-lhe, na fase 3, enviar pontos.
import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { approveActivation, rejectActivation, revokeDevice } from '@/lib/app-local/server'
import { assignUnassigned, discardUnassigned } from '@/lib/app-local/results'

async function requireRealCoordinator(): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Inicia sessão primeiro.')
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (profile?.role !== 'coordenador') throw new Error('Só a coordenação pode ativar a app.')
  return user.id
}

export async function approveAppLocalActivation(code: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const coordinatorId = await requireRealCoordinator()
  const res = await approveActivation(code, name, coordinatorId)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin')
  return { ok: true }
}

export async function rejectAppLocalActivation(code: string): Promise<{ ok: boolean; error?: string }> {
  const coordinatorId = await requireRealCoordinator()
  const res = await rejectActivation(code, coordinatorId)
  return 'error' in res ? { ok: false, error: res.error } : { ok: true }
}

export async function revokeAppLocalDevice(deviceId: string): Promise<{ ok: boolean; error?: string }> {
  const coordinatorId = await requireRealCoordinator()
  const res = await revokeDevice(deviceId, coordinatorId)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin')
  return { ok: true }
}

export async function assignAppLocalPoints(id: string, userId: string): Promise<{ ok: boolean; error?: string }> {
  const coordinatorId = await requireRealCoordinator()
  const res = await assignUnassigned(id, userId, coordinatorId)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin')
  return { ok: true }
}

export async function discardAppLocalPoints(id: string): Promise<{ ok: boolean; error?: string }> {
  const coordinatorId = await requireRealCoordinator()
  const res = await discardUnassigned(id, coordinatorId)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin')
  return { ok: true }
}
