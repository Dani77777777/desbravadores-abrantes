import { createServiceClient } from '@/utils/supabase/service'

// Mudanças de cargo marcadas (supabase-migration-mudancas-cargo.sql). Só importar
// em código de servidor (páginas / server actions). NÃO é 'use server'.

/**
 * Rede de segurança sem pg_cron: faz as mudanças de cargo cujo dia já chegou.
 * A função SQL só faz as pendentes e nunca a mesma duas vezes.
 */
export async function processRoleChanges(): Promise<void> {
  try {
    const { error } = await createServiceClient().rpc('club_process_role_changes')
    // Antes de correr a migração a função não existe: não é um erro da página.
    if (error && error.code !== 'PGRST202' && error.code !== '42883') {
      console.warn('club_process_role_changes:', error.message)
    }
  } catch (error) {
    console.warn('club_process_role_changes:', error)
  }
}
