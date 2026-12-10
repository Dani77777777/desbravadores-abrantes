import { createServiceClient } from '@/utils/supabase/service'

// Quotas (supabase-migration-cofre-quotas.sql). Só importar em código de
// servidor (páginas / server actions). NÃO é 'use server'.

/**
 * Rede de segurança sem pg_cron: abre os períodos de quotas que já começaram e
 * cria as quotas de quem entrou no clube. A função SQL é idempotente e não faz
 * nada com as quotas desligadas.
 */
export async function processQuotaSync(): Promise<void> {
  try {
    const { error } = await createServiceClient().rpc('quota_sync')
    // Antes de correr a migração a função não existe: não é um erro da página.
    if (error && error.code !== 'PGRST202' && error.code !== '42883') {
      console.warn('quota_sync:', error.message)
    }
  } catch (error) {
    console.warn('quota_sync:', error)
  }
}
