import { createServiceClient } from '@/utils/supabase/service'

// Contas por confirmar: quem se registou e ainda não abriu o link do email.
// Não têm perfil (não contam como membros) e são apagadas quando o link expira.
// Só importar em código de servidor. Ver supabase-migration-unconfirmed-accounts.sql.

export type UnconfirmedAccount = {
  id: string
  email: string
  /** Quando foi enviado o último link de confirmação. */
  sent_at: string
  /** Quando o link expira e a conta é apagada. */
  expires_at: string
}

/**
 * Apaga as contas cujo link de confirmação já expirou. Com pg_cron isto corre a
 * cada 10 minutos; chamar ao abrir Gestão → Membros garante a limpeza sem ele.
 */
export async function deleteExpiredUnconfirmedAccounts() {
  try {
    const { error } = await createServiceClient().rpc('delete_expired_unconfirmed_accounts')
    if (error) console.warn('delete_expired_unconfirmed_accounts:', error.message)
  } catch (error) {
    console.warn('delete_expired_unconfirmed_accounts:', error)
  }
}

/** Contas por confirmar, a que expira primeiro em cima. null = migração por correr. */
export async function listUnconfirmedAccounts(): Promise<UnconfirmedAccount[] | null> {
  try {
    const { data, error } = await createServiceClient().rpc('list_unconfirmed_accounts')
    if (error) {
      console.warn('list_unconfirmed_accounts:', error.message)
      return null
    }
    return (data as UnconfirmedAccount[]) || []
  } catch (error) {
    console.warn('list_unconfirmed_accounts:', error)
    return null
  }
}
