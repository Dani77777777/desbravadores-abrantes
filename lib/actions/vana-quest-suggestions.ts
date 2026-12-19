'use server'

// Sugestões de VanaQuests (Fase 6 do Vana Local): enviar (membros), rever e partilhar
// com a comunidade (Gestão do VanaQuest: coordenação e dirigentes, pelo cargo REAL,
// porque aprovar dá XP).
import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { approveSuggestion, createSuggestion, rejectSuggestion, setQuestShared } from '@/lib/vana-quest-suggestions-server'

type Result = { ok: boolean; error?: string }

async function requireUser(): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Inicia sessão primeiro.')
  return user.id
}

async function requireQuestManager(): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Inicia sessão primeiro.')
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (profile?.role !== 'coordenador' && profile?.role !== 'dirigente') throw new Error('Só a coordenação e os dirigentes podem fazer isto.')
  return user.id
}

export async function submitVanaQuestSuggestion(quest: unknown): Promise<Result> {
  const userId = await requireUser()
  const res = await createSuggestion(userId, quest, 'site')
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/jogos/vana-quest/sugerir')
  revalidatePath('/admin/vana-quest')
  return { ok: true }
}

export async function approveVanaQuestSuggestion(id: string, xp: number): Promise<Result & { questId?: string }> {
  const reviewerId = await requireQuestManager()
  const res = await approveSuggestion(id, reviewerId, xp)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin/vana-quest')
  return { ok: true, questId: res.questId }
}

export async function rejectVanaQuestSuggestion(id: string, note: string): Promise<Result> {
  const reviewerId = await requireQuestManager()
  const res = await rejectSuggestion(id, reviewerId, note)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin/vana-quest')
  return { ok: true }
}

export async function setVanaQuestShared(questId: string, shared: boolean): Promise<Result> {
  await requireQuestManager()
  const res = await setQuestShared(questId, shared)
  if ('error' in res) return { ok: false, error: res.error }
  revalidatePath('/admin/vana-quest')
  return { ok: true }
}
