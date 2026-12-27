import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ENTRY_CODE_MS, openEntryCode, sealEntryCode } from './entry-code'

const before = process.env.SUPABASE_SERVICE_ROLE_KEY
beforeAll(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-teste' })
afterAll(() => {
  if (before === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY
  else process.env.SUPABASE_SERVICE_ROLE_KEY = before
})

const account = { userId: 'u1', name: 'João Conceição', email: 'joao@example.invalid', tokenHash: 'abc123' }

test('o código devolve a conta, e o token não se vê nele', () => {
  const code = sealEntryCode(account)
  expect(openEntryCode(code)).toEqual(account)
  expect(Buffer.from(code, 'base64url').toString('latin1')).not.toContain(account.tokenHash)
  expect(code).toMatch(/^[\w-]+$/)
})

test('deixa de servir ao fim do prazo', () => {
  const code = sealEntryCode(account, 1_000)
  expect(openEntryCode(code, 1_000 + ENTRY_CODE_MS - 1)).toEqual(account)
  expect(openEntryCode(code, 1_000 + ENTRY_CODE_MS)).toBeNull()
})

test('recusa códigos mexidos, de outro site ou que não são códigos', () => {
  const code = sealEntryCode(account)
  const i = 50
  expect(openEntryCode(code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1))).toBeNull()
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-outro-clube'
  expect(openEntryCode(code)).toBeNull()
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave-de-teste'
  for (const bad of [null, undefined, 5, '', 'curto', 'x'.repeat(60), `${code}!`]) expect(openEntryCode(bad)).toBeNull()
})
