import { describe, expect, test } from 'bun:test'
import {
  ACTIVATION_CODE_ALPHABET,
  canonicalJson,
  compareVersions,
  deviceStatus,
  formatActivationCode,
  generateActivationCode,
  isFreshRequest,
  isPackMember,
  isValidPublicKey,
  normalizeActivationCode,
  sanitizeAppVersion,
  sanitizeDeviceName,
} from './app-local'

describe('código de ativação', () => {
  test('6 símbolos do alfabeto sem I, O, 0 e 1', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateActivationCode()
      expect(code).toHaveLength(6)
      for (const ch of code) expect(ACTIVATION_CODE_ALPHABET).toContain(ch)
    }
    expect(ACTIVATION_CODE_ALPHABET).toHaveLength(32)
    expect(ACTIVATION_CODE_ALPHABET).not.toMatch(/[IO01]/)
  })

  test('mostra-se com hífen e aceita-se escrito de várias formas', () => {
    expect(formatActivationCode('QX7M4P')).toBe('QX7-M4P')
    expect(normalizeActivationCode('qx7-m4p')).toBe('QX7M4P')
    expect(normalizeActivationCode(' QX7 M4P ')).toBe('QX7M4P')
    expect(normalizeActivationCode('QX7-M4')).toBeNull()
    expect(normalizeActivationCode('QX7-M4O')).toBeNull() // O não existe no alfabeto
    expect(normalizeActivationCode(123)).toBeNull()
  })
})

describe('o que vem da app', () => {
  test('nome do PC', () => {
    expect(sanitizeDeviceName('  PC   do\tDaniel ')).toBe('PC do Daniel')
    expect(sanitizeDeviceName('   ')).toBeNull()
    expect(sanitizeDeviceName('x'.repeat(80))).toHaveLength(60)
  })

  test('chave pública Ed25519 = 32 bytes em base64', () => {
    expect(isValidPublicKey(Buffer.alloc(32, 7).toString('base64'))).toBe(true)
    expect(isValidPublicKey(Buffer.alloc(31, 7).toString('base64'))).toBe(false)
    expect(isValidPublicKey('não é base64!')).toBe(false)
  })

  test('versões', () => {
    expect(sanitizeAppVersion('0.2.0')).toBe('0.2.0')
    expect(sanitizeAppVersion('0.2.0-beta')).toBeNull()
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1)
    expect(compareVersions('0.2', '0.2.0')).toBe(0)
    expect(compareVersions('0.1.9', '0.2.0')).toBe(-1)
  })

  test('pedidos assinados só valem perto da hora do servidor', () => {
    const now = Date.parse('2026-12-18T12:00:00Z')
    expect(isFreshRequest('2026-12-18T12:04:00Z', now)).toBe(true)
    expect(isFreshRequest('2026-12-18T11:54:00Z', now)).toBe(false)
    expect(isFreshRequest('ontem', now)).toBe(false)
  })
})

describe('dispositivos e pacote', () => {
  test('estado do dispositivo', () => {
    const now = Date.parse('2026-12-18T12:00:00Z')
    expect(deviceStatus({ revoked_at: null, expires_at: '2027-01-17T12:00:00Z' }, now)).toBe('active')
    expect(deviceStatus({ revoked_at: null, expires_at: '2026-12-01T12:00:00Z' }, now)).toBe('expired')
    expect(deviceStatus({ revoked_at: '2026-12-10T12:00:00Z', expires_at: '2027-01-17T12:00:00Z' }, now)).toBe('revoked')
  })

  test('membros do pacote: regras do ranking, mas com os coordenadores', () => {
    expect(isPackMember({ role: 'desbravador', full_name: 'Ana Costa' })).toBe(true)
    expect(isPackMember({ role: 'dirigente', full_name: 'Rui Sá' })).toBe(true)
    expect(isPackMember({ role: 'coordenador', full_name: 'Daniel P' })).toBe(true)
    expect(isPackMember({ role: 'desbravador', full_name: 'Conta testes' })).toBe(false)
    expect(isPackMember({ role: 'desbravador', full_name: 'alguem@mail.pt' })).toBe(false)
    expect(isPackMember({ role: 'desbravador', full_name: null })).toBe(false)
    expect(isPackMember({ role: 'visitante', full_name: 'Zé' })).toBe(false)
  })

  test('JSON canónico: chaves ordenadas em todos os níveis, sem undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[{"y":2,"z":1}]},"b":1}')
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }))
  })
})
