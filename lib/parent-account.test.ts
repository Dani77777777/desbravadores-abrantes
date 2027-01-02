import { beforeEach, expect, spyOn, test } from 'bun:test'
import { moveEmailToParent } from './parent-account'
import { isManagedEmail } from '@/utils/club-families'

// Supabase a fingir, em memória: só o que moveEmailToParent usa.
type Row = Record<string, unknown>
const CHILD = { id: 'filha', email: 'mae@exemplo.pt' }
const FORM = { fullName: 'Ana Silva', birthDate: '1985-03-20', gender: 'f' as const, password: 'segredo1', childEmail: null as string | null }

function fakeService(opts: { failOn?: string; family?: boolean } = {}) {
  const users = new Map<string, string>([['filha', CHILD.email], ['outro', 'ocupado@exemplo.pt']])
  const tables: Record<string, Row[]> = {
    parent_account_requests: [{ user_id: 'filha', quota_exempt: true, requested_by: 'coord', created_at: 'x' }],
    profiles: [{ id: 'filha', birth_date: '2015-05-10', total_xp: 900 }],
    club_families: opts.family ? [{ id: 'f0', name: 'Família Silva' }] : [],
    club_family_members: opts.family ? [{ family_id: 'f0', user_id: 'filha', kind: 'child', managed: false }] : [],
    quota_exemptions: [],
  }
  const failing = (key: string) => (opts.failOn === key ? { message: 'falhou', code: 'X' } : null)

  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = []
    let op = 'select'
    let payload: Row[] = []
    let single = false
    const exec = () => {
      const error = failing(`${table}.${op}`)
      if (error) return { data: null, error }
      const match = (r: Row) => filters.every((f) => f(r))
      let data: Row[] = []
      if (op === 'select') data = tables[table].filter(match)
      if (op === 'delete') {
        data = tables[table].filter(match)
        tables[table] = tables[table].filter((r) => !match(r))
        if (table === 'club_families') tables.club_family_members = tables.club_family_members.filter((m) => !data.some((f) => f.id === m.family_id))
      }
      if (op === 'update') tables[table].filter(match).forEach((r) => Object.assign(r, payload[0]))
      if (op === 'insert' || op === 'upsert') {
        const key = table === 'profiles' ? 'id' : 'user_id'
        for (const row of payload) {
          const withId: Row = table === 'club_families' ? { id: 'nova', ...row } : row
          const old = op === 'upsert' ? tables[table].find((r) => r[key] === withId[key]) : undefined
          if (old) Object.assign(old, withId)
          else tables[table].push(withId)
          data.push(withId)
        }
      }
      return { data: single ? data[0] ?? null : data, error: null }
    }
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return q },
      maybeSingle: () => { single = true; return q },
      single: () => { single = true; return q },
      delete: () => { op = 'delete'; return q },
      update: (p: Row) => { op = 'update'; payload = [p]; return q },
      insert: (p: Row | Row[]) => { op = 'insert'; payload = [p].flat(); return q },
      upsert: (p: Row | Row[]) => { op = 'upsert'; payload = [p].flat(); return q },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve().then(exec).then(ok, ko),
    }
    return q
  }
  const admin = {
    updateUserById: async (id: string, { email }: { email: string }) => {
      if ([...users].some(([u, e]) => u !== id && e === email)) return { error: { message: 'already been registered' } }
      users.set(id, email)
      return { error: null }
    },
    createUser: async ({ email, user_metadata }: { email: string; user_metadata: Row }) => {
      const error = failing('createUser')
      if (error || [...users.values()].includes(email)) return { data: { user: null }, error: error ?? { message: 'exists' } }
      users.set('mae', email)
      tables.profiles.push({ id: 'mae', full_name: user_metadata.full_name })
      return { data: { user: { id: 'mae' } }, error: null }
    },
    deleteUser: async (id: string) => {
      users.delete(id)
      tables.profiles = tables.profiles.filter((p) => p.id !== id)
      for (const t of ['club_family_members', 'quota_exemptions']) tables[t] = tables[t].filter((r) => r.user_id !== id)
      return { error: null }
    },
  }
  const service = { from, auth: { admin } } as unknown as Parameters<typeof moveEmailToParent>[0]
  return { service, users, tables }
}

beforeEach(() => { spyOn(console, 'error').mockImplementation(() => {}) })

test('o email passa para a mãe e a filha fica criança da família dela', async () => {
  const { service, users, tables } = fakeService()
  expect(await moveEmailToParent(service, CHILD, FORM)).toEqual({})
  expect(users.get('mae')).toBe('mae@exemplo.pt')
  expect(isManagedEmail(users.get('filha'))).toBe(true)
  expect(tables.club_families[0].name).toBe('Família Silva')
  expect(tables.club_family_members).toMatchObject([
    { family_id: 'nova', user_id: 'mae', kind: 'adult' },
    { family_id: 'nova', user_id: 'filha', kind: 'child', managed: true },
  ])
  expect(tables.quota_exemptions).toMatchObject([{ user_id: 'mae', created_by: 'coord' }])
  expect(tables.profiles.find((p) => p.id === 'filha')?.total_xp).toBe(900)
  expect(tables.parent_account_requests).toEqual([])
})

test('com email próprio, a filha continua a entrar sozinha', async () => {
  const { service, users, tables } = fakeService()
  expect(await moveEmailToParent(service, CHILD, { ...FORM, childEmail: 'filha@exemplo.pt' })).toEqual({})
  expect(users.get('filha')).toBe('filha@exemplo.pt')
  expect(tables.club_family_members.find((m) => m.user_id === 'filha')?.managed).toBe(false)
})

test('numa família que já existe, a mãe entra nela', async () => {
  const { service, tables } = fakeService({ family: true })
  expect(await moveEmailToParent(service, CHILD, FORM)).toEqual({})
  expect(tables.club_families).toHaveLength(1)
  expect(tables.club_family_members).toMatchObject([
    { family_id: 'f0', user_id: 'filha', kind: 'child', managed: true },
    { family_id: 'f0', user_id: 'mae', kind: 'adult' },
  ])
})

test('sem pedido (ou já tratado), não mexe em nada', async () => {
  const { service, users } = fakeService()
  await moveEmailToParent(service, CHILD, FORM)
  const before = new Map(users)
  expect((await moveEmailToParent(service, CHILD, FORM)).error).toContain('já não está ativo')
  expect(users).toEqual(before)
})

const STEPS = ['createUser', 'profiles.upsert', 'quota_exemptions.upsert', 'club_families.insert', 'club_family_members.upsert', 'club_family_members.insert']
for (const failOn of STEPS) {
  test(`se falhar em ${failOn}, fica tudo como estava`, async () => {
    const { service, users, tables } = fakeService({ failOn })
    expect((await moveEmailToParent(service, CHILD, FORM)).error).toContain('Ficou tudo como estava')
    expect([...users]).toEqual([['filha', 'mae@exemplo.pt'], ['outro', 'ocupado@exemplo.pt']])
    expect(tables.parent_account_requests).toMatchObject([{ user_id: 'filha', quota_exempt: true, requested_by: 'coord' }])
    expect(tables.profiles).toHaveLength(1)
    expect(tables.club_families).toEqual([])
    expect(tables.club_family_members).toEqual([])
    expect(tables.quota_exemptions).toEqual([])
  })
}

test('email do filho já usado: explica e não muda nada', async () => {
  const { service, users, tables } = fakeService()
  expect((await moveEmailToParent(service, CHILD, { ...FORM, childEmail: 'ocupado@exemplo.pt' })).error).toContain('já é usado')
  expect(users.get('filha')).toBe('mae@exemplo.pt')
  expect(tables.parent_account_requests).toHaveLength(1)
})
