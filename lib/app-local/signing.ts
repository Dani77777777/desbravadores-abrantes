// Assinaturas Ed25519 da app Vana Local (só no servidor).
//
// - Chave do SITE: assina o pacote oficial. A privada está em APP_LOCAL_SIGNING_KEY
//   (PKCS#8 DER em base64, gerada por scripts/generate-app-local-key.mjs); a pública
//   é publicada em GET /api/app-local/info. A app guarda-a na ativação e exige sempre
//   a mesma.
// - Chave do DISPOSITIVO: gerada pela app; só a pública (32 bytes em base64) chega
//   ao site. Assina os pedidos da app (pacote e, na fase 3, os resultados).
//
// NÃO MUDAR a chave do site com PCs já ativados: a app só aceita a que guardou na ativação, e
// era preciso ativar todos os PCs outra vez.
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import { canonicalJson, isFreshRequest } from '@/utils/app-local'

export class AppLocalConfigError extends Error {}

let cachedKey: KeyObject | null = null

function sitePrivateKey(): KeyObject {
  if (cachedKey) return cachedKey
  const raw = process.env.APP_LOCAL_SIGNING_KEY
  if (!raw) throw new AppLocalConfigError('APP_LOCAL_SIGNING_KEY não está definida (ver scripts/generate-app-local-key.mjs).')
  try {
    cachedKey = createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' })
  } catch {
    throw new AppLocalConfigError('APP_LOCAL_SIGNING_KEY não é uma chave Ed25519 válida.')
  }
  if (cachedKey.asymmetricKeyType !== 'ed25519') throw new AppLocalConfigError('APP_LOCAL_SIGNING_KEY tem de ser Ed25519.')
  return cachedKey
}

const b64urlToB64 = (s: string) => Buffer.from(s, 'base64url').toString('base64')

/** Chave pública do site: 32 bytes em base64. */
export function sitePublicKey(): string {
  const jwk = createPublicKey(sitePrivateKey()).export({ format: 'jwk' }) as { x: string }
  return b64urlToB64(jwk.x)
}

/** Assina um texto com a chave do site (base64). */
export function signWithSiteKey(text: string): string {
  return sign(null, Buffer.from(text, 'utf8'), sitePrivateKey()).toString('base64')
}

/** Devolve `{ dados, assinatura }`: o JSON canónico e a assinatura sobre esse texto. */
export function signedEnvelope(value: unknown): { dados: string; assinatura: string } {
  const dados = canonicalJson(value)
  return { dados, assinatura: signWithSiteKey(dados) }
}

function devicePublicKey(publicKeyB64: string): KeyObject {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKeyB64, 'base64').toString('base64url') }, format: 'jwk' })
}

/** A assinatura (base64) do texto é da chave pública (32 bytes em base64) deste dispositivo? */
export function verifyDeviceSignature(publicKeyB64: string, text: string, signatureB64: string): boolean {
  try {
    return verify(null, Buffer.from(text, 'utf8'), devicePublicKey(publicKeyB64), Buffer.from(signatureB64, 'base64'))
  } catch {
    return false
  }
}

export interface SignedRequest<T> {
  /** Texto assinado (JSON), tal como a app o enviou. */
  raw: string
  data: T & { tipo: string; dispositivoId: string; emitidoEm: string }
  assinatura: string
}

/**
 * Lê um pedido assinado da app: `{ dados: "<json>", assinatura: "<base64>" }`, com
 * `dados.tipo` igual ao esperado e a hora perto da do servidor. A assinatura em si
 * verifica-se depois de ir buscar a chave pública do dispositivo.
 */
export function parseSignedRequest<T>(body: unknown, tipo: string, nowMs: number): SignedRequest<T> | null {
  const b = body as { dados?: unknown; assinatura?: unknown } | null
  if (!b || typeof b.dados !== 'string' || typeof b.assinatura !== 'string') return null
  if (b.dados.length > 200_000 || b.assinatura.length > 200) return null
  let data: SignedRequest<T>['data']
  try {
    data = JSON.parse(b.dados)
  } catch {
    return null
  }
  if (!data || data.tipo !== tipo || typeof data.dispositivoId !== 'string') return null
  if (!/^[0-9a-f-]{36}$/i.test(data.dispositivoId)) return null
  if (!isFreshRequest(data.emitidoEm, nowMs)) return null
  return { raw: b.dados, data, assinatura: b.assinatura }
}
