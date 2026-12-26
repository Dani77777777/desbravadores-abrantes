import { describe, expect, test } from 'bun:test'
import { clubeLigadoAoHub } from './hub-ligado'

const agora = Date.parse('2026-12-26T12:00:00Z')
const t = (last_used_at: string | null, revoked_at: string | null = null) => ({ last_used_at, revoked_at })

describe('clubeLigadoAoHub', () => {
  test('ligado: o hub usou o token há pouco', () => expect(clubeLigadoAoHub([t('2026-12-26T11:00:00Z')], agora)).toBe(true))
  test('nunca ligado: sem token, ou token gerado que o hub nunca usou', () => {
    expect(clubeLigadoAoHub([], agora)).toBe(false)
    expect(clubeLigadoAoHub([t(null)], agora)).toBe(false)
  })
  test('deixou de estar ligado: token revogado, ou o hub parou de vir', () => {
    expect(clubeLigadoAoHub([t('2026-12-26T11:00:00Z', '2026-12-26T11:30:00Z')], agora)).toBe(false)
    expect(clubeLigadoAoHub([t('2026-12-23T11:00:00Z')], agora)).toBe(false)
  })
  test('uma falha curta do hub não o desliga', () => expect(clubeLigadoAoHub([t('2026-12-24T12:00:00Z')], agora)).toBe(true))
  test('token antigo revogado e novo em uso', () => {
    expect(clubeLigadoAoHub([t('2026-12-25T11:00:00Z', '2026-12-25T12:00:00Z'), t('2026-12-26T11:00:00Z')], agora)).toBe(true)
  })
})
