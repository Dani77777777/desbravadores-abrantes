import crypto from 'crypto'
import type { createServiceClient } from '@/utils/supabase/service'
import { addToClubFamily, createFamily, familyPlaceOf } from '@/lib/club-families'
import { MANAGED_EMAIL_DOMAIN, suggestedFamilyName } from '@/utils/club-families'
import { parentRequestBlock, type ParentAccountData } from '@/utils/parent-account'

// Conta de pai/mãe (parte do servidor). Só importar em código de servidor.
// Ver supabase-migration-conta-pai-mae.sql.

type Service = ReturnType<typeof createServiceClient>

export type ParentRequest = { quotaExempt: boolean; requestedBy: string | null; createdAt: string }

/** O pedido da coordenação para esta criança. `missing` = migração por correr. */
export async function parentRequestOf(service: Service, childId: string): Promise<{ request: ParentRequest | null; missing?: boolean }> {
  const { data, error } = await service
    .from('parent_account_requests')
    .select('quota_exempt, requested_by, created_at')
    .eq('user_id', childId)
    .maybeSingle()
  if (error) {
    console.warn('parent_account_requests:', error.message)
    return { request: null, missing: true }
  }
  return {
    request: data
      ? { quotaExempt: !!data.quota_exempt, requestedBy: (data.requested_by as string | null) ?? null, createdAt: data.created_at as string }
      : null,
  }
}

/** Confirma na base de dados se a conta de pai/mãe pode sair desta pessoa (null = pode). */
export async function parentBlockFor(service: Service, childId: string, email: string | null | undefined): Promise<string | null> {
  const [{ data: profile }, place] = await Promise.all([
    service.from('profiles').select('birth_date, role').eq('id', childId).maybeSingle(),
    familyPlaceOf(service, childId),
  ])
  if (!profile) return 'Membro não encontrado.'
  return parentRequestBlock({
    email,
    birthDate: profile.birth_date as string | null,
    role: profile.role as string | null,
    kind: place?.kind ?? null,
  })
}

/** O que o cartão do Painel precisa, ou null se não houver pedido. */
export async function parentCardFor(service: Service, child: { id: string; email?: string | null }): Promise<{ email: string } | null> {
  const { request } = await parentRequestOf(service, child.id)
  if (!request || !child.email) return null
  return (await parentBlockFor(service, child.id, child.email)) ? null : { email: child.email }
}

const FAILED = 'Não foi possível criar a conta. Ficou tudo como estava: tenta novamente.'

/**
 * Passa o email da criança para uma conta nova do pai ou da mãe. A conta da criança é a mesma
 * (mesmo id, XP, Gold, histórico e palavra-passe); só lhe muda o email. Chamar só depois de
 * confirmar o código enviado para esse email.
 *
 * O Supabase Auth não entra em transações, por isso cada passo sabe desfazer-se: se algum
 * falhar, a criança volta a ter o email dela e o pedido continua no Painel.
 */
export async function moveEmailToParent(
  service: Service,
  child: { id: string; email: string },
  form: ParentAccountData,
): Promise<{ error?: string }> {
  // Quem apagar o pedido é quem o trata: dois toques no botão não criam duas contas.
  const { data: claimed, error: claimError } = await service
    .from('parent_account_requests')
    .delete()
    .eq('user_id', child.id)
    .select('quota_exempt, requested_by, created_at')
  if (claimError) return { error: FAILED }
  const request = claimed?.[0]
  if (!request) return { error: 'Este pedido já não está ativo. Fala com a coordenação.' }

  const undo: (() => PromiseLike<{ error: unknown }>)[] = [
    () => service.from('parent_account_requests').insert({ user_id: child.id, ...request }),
  ]
  const fail = async (message: string, cause?: unknown) => {
    console.error('Conta de pai/mãe:', message, cause)
    let clean = true
    for (const step of undo.reverse()) {
      try {
        const { error } = await step()
        if (error) throw error
      } catch (error) {
        clean = false
        console.error('Conta de pai/mãe, ao desfazer:', error)
      }
    }
    return { error: clean ? message : 'Algo falhou a meio. Não repitas: fala com a coordenação para confirmar as duas contas.' }
  }

  try {
    const place = await familyPlaceOf(service, child.id)

    // 1. A criança larga o email do adulto.
    const childEmail = form.childEmail ?? `family-${crypto.randomUUID()}@${MANAGED_EMAIL_DOMAIN}`
    const { error: emailError } = await service.auth.admin.updateUserById(child.id, { email: childEmail, email_confirm: true })
    if (emailError) {
      return fail(
        /already|registered|exists/i.test(emailError.message)
          ? 'O email do filho ou da filha já é usado noutra conta. Escreve outro ou deixa em branco.'
          : FAILED,
        emailError,
      )
    }
    undo.push(() => service.auth.admin.updateUserById(child.id, { email: child.email, email_confirm: true }))

    // 2. A conta do adulto, já confirmada (o código foi para este email).
    const { data: created, error: createError } = await service.auth.admin.createUser({
      email: child.email,
      password: form.password,
      email_confirm: true,
      user_metadata: { full_name: form.fullName },
    })
    if (createError || !created.user) {
      return fail(
        createError?.code === 'weak_password' ? 'Essa palavra-passe é demasiado fraca. Escolhe outra, mais longa.' : FAILED,
        createError,
      )
    }
    const parentId = created.user.id
    undo.push(() => service.auth.admin.deleteUser(parentId))

    // O trigger em auth.users já criou o perfil; a classe certa vem da idade, também por trigger.
    const { error: profileError } = await service
      .from('profiles')
      .upsert({
        id: parentId,
        full_name: form.fullName,
        birth_date: form.birthDate,
        gender: form.gender,
        role: 'desbravador',
        section: 'rebentos',
        total_xp: 0,
        current_gold: 0,
        is_invested: false,
      }, { onConflict: 'id' })
    if (profileError) return fail(FAILED, profileError)

    if (request.quota_exempt) {
      const { error } = await service
        .from('quota_exemptions')
        .upsert({ user_id: parentId, reason: 'Conta de pai/mãe', created_by: request.requested_by }, { onConflict: 'user_id' })
      if (error) return fail(FAILED, error)
    }

    // 3. Os dois na mesma família: a que a criança já tinha, ou uma nova.
    let familyId = place?.familyId
    if (!familyId) {
      const newFamily = await createFamily(service, suggestedFamilyName(form.fullName), parentId)
      if (!newFamily) return fail(FAILED)
      familyId = newFamily
      undo.push(() => service.from('club_families').delete().eq('id', newFamily))
    }
    const adult = await addToClubFamily(service, familyId, [parentId], parentId, { kind: 'adult' })
    if (adult.error || adult.conflicts) return fail(FAILED, adult)

    // Sem email próprio, só se entra na conta da criança a partir de um adulto (managed).
    const managed = !form.childEmail
    const { error: childError } = place
      ? await service.from('club_family_members').update({ managed }).eq('user_id', child.id)
      : await service.from('club_family_members').insert({ family_id: familyId, user_id: child.id, kind: 'child', managed, added_by: parentId })
    if (childError) return fail(FAILED, childError)
    return {}
  } catch (error) {
    return fail(FAILED, error)
  }
}
