import { unstable_cache } from 'next/cache'
import { HUB_URL } from '@/lib/hub-url'

export type PosicaoNacional = { posicao: number; total: number }

// Os erros são lançados para não ficarem guardados: a visita seguinte volta a tentar.
const pedirPosicao = unstable_cache(
  async (userId: string): Promise<PosicaoNacional | null> => {
    const res = await fetch(`${HUB_URL}/api/ranking/posicao`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: userId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(4_000),
    })
    if (!res.ok) throw new Error(`o hub respondeu ${res.status}`)
    const { posicao, total } = (await res.json()) as { posicao?: unknown; total?: unknown }
    return typeof posicao === 'number' && typeof total === 'number' ? { posicao, total } : null
  },
  ['posicao-nacional'],
  { revalidate: 300 },
)

/** Posição no ranking nacional do hub (só XP da época). null = não está lá ou o hub não respondeu. */
export async function posicaoNacional(userId: string): Promise<PosicaoNacional | null> {
  try {
    return await pedirPosicao(userId)
  } catch (e) {
    console.error('Posição nacional:', e)
    return null
  }
}
