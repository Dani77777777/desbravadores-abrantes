import { beforeAll, describe, expect, test } from 'bun:test'
import { generateKeyPairSync, sign } from 'node:crypto'

// Chave de teste (gerada aqui; não é a do site).
beforeAll(() => {
  const { privateKey } = generateKeyPairSync('ed25519')
  process.env.APP_LOCAL_SIGNING_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
})

function deviceKeys() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const pub = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
  return { privateKey, pub }
}

describe('assinaturas da app Vana Local', () => {
  test('o pacote assinado pelo site verifica-se com a chave pública publicada; alterado à mão já não', async () => {
    const { signedEnvelope, sitePublicKey } = await import('./signing')
    const { createPublicKey, verify } = await import('node:crypto')
    const env = signedEnvelope({ b: 1, a: { oficial: true } })
    expect(env.dados).toBe('{"a":{"oficial":true},"b":1}')
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(sitePublicKey(), 'base64').toString('base64url') }, format: 'jwk' })
    expect(verify(null, Buffer.from(env.dados), key, Buffer.from(env.assinatura, 'base64'))).toBe(true)
    const tampered = env.dados.replace('"b":1', '"b":2')
    expect(verify(null, Buffer.from(tampered), key, Buffer.from(env.assinatura, 'base64'))).toBe(false)
  })

  test('pedido assinado pelo PC: válido, alterado, de outro PC e fora de horas', async () => {
    const { parseSignedRequest, verifyDeviceSignature } = await import('./signing')
    const now = Date.parse('2026-12-18T12:00:00Z')
    const pc = deviceKeys()
    const other = deviceKeys()
    const dados = JSON.stringify({ tipo: 'pacote', dispositivoId: '0b6a4a7e-2a9b-4c47-9d32-1f0f3a2b9c10', emitidoEm: '2026-12-18T12:01:00Z', appVersion: '0.2.0' })
    const assinatura = sign(null, Buffer.from(dados), pc.privateKey).toString('base64')

    const req = parseSignedRequest({ dados, assinatura }, 'pacote', now)
    expect(req).not.toBeNull()
    expect(verifyDeviceSignature(pc.pub, req!.raw, req!.assinatura)).toBe(true)
    expect(verifyDeviceSignature(other.pub, req!.raw, req!.assinatura)).toBe(false)
    expect(verifyDeviceSignature(pc.pub, req!.raw.replace('0.2.0', '9.9.9'), req!.assinatura)).toBe(false)

    expect(parseSignedRequest({ dados, assinatura }, 'resultados', now)).toBeNull() // outro tipo
    expect(parseSignedRequest({ dados, assinatura }, 'pacote', now + 60 * 60 * 1000)).toBeNull() // pedido antigo
    expect(parseSignedRequest({ dados: '{', assinatura }, 'pacote', now)).toBeNull()
  })
})
