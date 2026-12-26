import { unstable_cache } from 'next/cache'
import { clubeLigadoAoHub } from '@/utils/hub-ligado'
import { createServiceClient } from '@/utils/supabase/service'

export const HUB_LIGADO_TAG = 'hub-ligado'

// hub_tokens não tem políticas de RLS: só o servidor a lê, e daqui só sai um sim ou não.
const lerLigacao = unstable_cache(
  async () => {
    const { data, error } = await createServiceClient().from('hub_tokens').select('last_used_at, revoked_at').is('revoked_at', null)
    if (error) throw new Error(error.message)
    return clubeLigadoAoHub(data ?? [], Date.now())
  },
  ['hub-ligado'],
  { revalidate: 300, tags: [HUB_LIGADO_TAG] },
)

/**
 * Este clube está ligado ao Hub Nacional? Tudo o que convida a ir ao hub depende disto, para não
 * aparecer nos sites de clubes que ainda não se ligaram. Na dúvida (sem a migração, erro) é não.
 */
export async function hubLigado(): Promise<boolean> {
  try {
    return await lerLigacao()
  } catch (e) {
    console.error('Ligação ao hub:', e instanceof Error ? e.message : e)
    return false
  }
}
