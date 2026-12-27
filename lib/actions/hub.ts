'use server'

// Hub Nacional: token do hub (só coordenação real) e opt-out de cada membro.
// A segurança vive na BD (supabase-migration-hub-nacional.sql): as funções recusam
// quem não for coordenador. O token em claro só passa por aqui uma vez, ao ser gerado.
import { revalidatePath, updateTag } from 'next/cache'
import { HUB_LIGADO_TAG } from '@/lib/hub-ligado'
import { createClient } from '@/utils/supabase/server'

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

async function currentUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
}

export async function gerarTokenHub(): Promise<Result<{ token: string }>> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { data, error } = await supabase.rpc('hub_gerar_token')
  if (error || typeof data !== 'string') return { ok: false, error: error?.message ?? 'Não foi possível gerar o token.' }
  updateTag(HUB_LIGADO_TAG)
  revalidatePath('/admin')
  return { ok: true, token: data }
}

export async function revogarTokenHub(): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = await supabase.rpc('hub_revogar_token')
  if (error) return { ok: false, error: error.message }
  updateTag(HUB_LIGADO_TAG)
  revalidatePath('/admin')
  return { ok: true }
}

export async function definirNomeClubeHub(nome: string): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = await supabase.rpc('hub_definir_nome', { p_nome: nome })
  if (error) return { ok: false, error: error.message }
  revalidatePath('/admin')
  return { ok: true }
}

/** Coordenação: enviar (ou não) as fotos de perfil ao hub. */
export async function definirFotosHub(enviar: boolean): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = await supabase.rpc('hub_definir_fotos', { p_enviar: enviar })
  if (error) return { ok: false, error: error.message }
  revalidatePath('/admin')
  return { ok: true }
}

/** Coordenação: ligar/desligar a loja no hub e o máximo de reservas por pagar. */
export async function definirLojaHub(ativa: boolean, maxAbertas?: number): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = await supabase.rpc('hub_definir_loja', { p_ativa: ativa, p_max_abertas: maxAbertas ?? null })
  if (error) return { ok: false, error: error.message }
  revalidatePath('/admin')
  return { ok: true }
}

/** Coordenação: aceitar ou recusar uma mudança de clube (supabase-migration-hub-transferencias.sql). */
export async function decidirMudancaClube(id: string, aceitar: boolean, motivo = '', pais = false): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = await supabase.rpc('hub_transferencia_decidir', { p_id: id, p_aceitar: aceitar, p_motivo: motivo, p_pais: pais })
  if (error) return { ok: false, error: error.message }
  revalidatePath('/admin')
  return { ok: true }
}

/** Coordenação: a conta ligada, com outro nome, é (ou não é) da pessoa que vai entrar. */
export async function confirmarContaMudanca(id: string, certo: boolean): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = await supabase.rpc('hub_transferencia_confirmar_conta', { p_id: id, p_certo: certo })
  if (error) return { ok: false, error: error.message }
  revalidatePath('/admin')
  return { ok: true }
}

/** O membro escolhe se aparece (ou não) no ranking nacional. */
export async function definirParticipacaoHub(participar: boolean): Promise<Result> {
  const { supabase, user } = await currentUser()
  if (!user) return { ok: false, error: 'Inicia sessão primeiro.' }
  const { error } = participar
    ? await supabase.from('hub_optout').delete().eq('user_id', user.id)
    : await supabase.from('hub_optout').upsert({ user_id: user.id }, { onConflict: 'user_id' })
  if (error) return { ok: false, error: error.message }
  revalidatePath('/profile')
  return { ok: true }
}
