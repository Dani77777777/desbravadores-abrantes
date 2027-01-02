'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'
import { moveEmailToParent, parentBlockFor, parentRequestOf } from '@/lib/parent-account'
import { checkParentForm, type ParentAccountForm } from '@/utils/parent-account'

type Result = { error?: string }

const EXPIRED = 'A tua sessão expirou. Entra novamente.'
const NO_REQUEST = 'Este pedido já não está ativo. Fala com a coordenação.'
const MISSING = 'Falta correr a migração supabase-migration-conta-pai-mae.sql.'

// ───────────────────── Gestão (só a coordenação real) ─────────────────────

/** Só a coordenação real (sem ajudantes): o pedido acaba por mudar o email de uma conta. */
async function realCoordinator(): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from('profiles').select('role, helper_role').eq('id', user.id).maybeSingle()
  return data?.role === 'coordenador' && !data.helper_role ? user.id : null
}

export type ParentRequestStatus = {
  /** O email que vai passar para o adulto. */
  email: string | null
  /** Porque não se pode pedir (null = pode). */
  block: string | null
  pending: { quotaExempt: boolean; createdAt: string } | null
}

export async function getParentRequestStatus(memberId: string): Promise<Result & { status?: ParentRequestStatus }> {
  if (!await realCoordinator()) return { error: 'Só a coordenação pode fazer isto.' }
  const service = createServiceClient()
  const [{ data: target }, { request, missing }] = await Promise.all([
    service.auth.admin.getUserById(memberId),
    parentRequestOf(service, memberId),
  ])
  if (missing) return { error: MISSING }
  const email = target.user?.email ?? null
  const block = await parentBlockFor(service, memberId, email)
  return {
    status: {
      email: block ? null : email,
      block,
      pending: request ? { quotaExempt: request.quotaExempt, createdAt: request.createdAt } : null,
    },
  }
}

export async function requestParentAccount(memberId: string, quotaExempt: boolean): Promise<Result> {
  const me = await realCoordinator()
  if (!me) return { error: 'Só a coordenação pode fazer isto.' }
  const service = createServiceClient()
  const { data: target } = await service.auth.admin.getUserById(memberId)
  const block = await parentBlockFor(service, memberId, target.user?.email)
  if (block) return { error: block }
  const { error } = await service
    .from('parent_account_requests')
    .upsert({ user_id: memberId, quota_exempt: quotaExempt === true, requested_by: me, created_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) return { error: 'Não foi possível fazer o pedido.' }
  return {}
}

export async function cancelParentAccount(memberId: string): Promise<Result> {
  if (!await realCoordinator()) return { error: 'Só a coordenação pode fazer isto.' }
  const { error } = await createServiceClient().from('parent_account_requests').delete().eq('user_id', memberId)
  return error ? { error: 'Não foi possível cancelar o pedido.' } : {}
}

// ───────────────────── Painel da criança (com o adulto ao lado) ─────────────────────

/** A conta com sessão aberta, se a coordenação fez o pedido para ela. */
async function requestedChild() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) return { error: EXPIRED }
  const service = createServiceClient()
  const { request } = await parentRequestOf(service, user.id)
  if (!request) return { error: NO_REQUEST }
  const block = await parentBlockFor(service, user.id, user.email)
  if (block) return { error: block }
  return { supabase, service, child: { id: user.id, email: user.email } }
}

/** Passo 1: confirma os dados e envia um código para o email que vai passar para o adulto. */
export async function sendParentAccountCode(form: ParentAccountForm): Promise<Result> {
  const me = await requestedChild()
  if (!me.child) return { error: me.error }
  const checked = checkParentForm(form, me.child.email)
  if (checked.error !== undefined) return { error: checked.error }

  const { error } = await me.supabase.auth.signInWithOtp({ email: me.child.email, options: { shouldCreateUser: false } })
  if (error) {
    console.error('Código da conta de pai/mãe:', error)
    return {
      error: error.status === 429 || /rate|seconds/i.test(error.message)
        ? 'Pediste um código há pouco. Aguarda um minuto e tenta novamente.'
        : 'Não foi possível enviar o código. Tenta novamente.',
    }
  }
  return {}
}

/**
 * Passo 2: com o código certo, cria a conta do adulto. `codeUsed` = o código já foi gasto, por
 * isso para tentar outra vez é preciso pedir outro.
 */
export async function createParentAccount(form: ParentAccountForm, rawCode: string): Promise<Result & { codeUsed?: boolean }> {
  const me = await requestedChild()
  if (!me.child) return { error: me.error }
  const checked = checkParentForm(form, me.child.email)
  if (checked.error !== undefined) return { error: checked.error }
  const token = String(rawCode ?? '').replace(/\s/g, '')
  if (!/^\d{6,8}$/.test(token)) return { error: 'Código inválido.' }

  const { data: verified, error: otpError } = await me.supabase.auth.verifyOtp({ email: me.child.email, token, type: 'email' })
  if (otpError || verified.user?.id !== me.child.id) return { error: 'Código inválido ou expirado.' }

  const result = await moveEmailToParent(me.service, me.child, checked.data)
  if (result.error) return { error: result.error, codeUsed: true }
  revalidatePath('/profile')
  revalidatePath('/admin')
  return {}
}
