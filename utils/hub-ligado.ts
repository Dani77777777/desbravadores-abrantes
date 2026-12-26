/** O hub liga-se ao clube de hora a hora; ao fim destes dias sem o fazer, o clube já não está ligado. */
export const DIAS_SEM_HUB = 3

/** Há algum token por revogar que o hub tenha usado há pouco? Gerar o token não chega: o hub tem de o usar. */
export function clubeLigadoAoHub(tokens: { last_used_at: string | null; revoked_at: string | null }[], agora: number): boolean {
  return tokens.some((t) => !t.revoked_at && !!t.last_used_at && agora - Date.parse(t.last_used_at) < DIAS_SEM_HUB * 86_400_000)
}
