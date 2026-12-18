// Fluxo completo da ativação e do pacote da app Vana Local, com um Supabase falso em memória.
import { beforeAll, describe, expect, mock, test } from 'bun:test'
import { generateKeyPairSync, createPublicKey, sign, verify } from 'node:crypto'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {
  app_local_devices: [],
  app_local_activation_codes: [],
  profiles: [
    { id: 'c0000000-0000-0000-0000-000000000001', full_name: 'Daniel Coordenador', avatar_url: null, role: 'coordenador' },
    { id: 'd0000000-0000-0000-0000-000000000002', full_name: 'Ana Costa', avatar_url: 'https://exemplo.pt/ana.jpg', role: 'desbravador' },
    { id: 'd0000000-0000-0000-0000-000000000003', full_name: 'Conta testes', avatar_url: null, role: 'desbravador' },
    { id: 'd0000000-0000-0000-0000-000000000004', full_name: 'Rui Dirigente', avatar_url: null, role: 'dirigente' },
  ],
  vana_quests: [
    { id: 'q1', title: 'Natal', description: null, theme: 'natal', created_at: '2026-12-01' },
    { id: 'q2', title: 'Vazia', description: null, theme: null, created_at: '2026-12-02' },
  ],
  vana_quest_questions: [
    { id: 'p2', vana_quest_id: 'q1', question_text: 'B?', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'B', explanation: null, time_seconds: 20, points_multiplier: 1, question_order: 1 },
    { id: 'p1', vana_quest_id: 'q1', question_text: 'A?', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A', explanation: null, time_seconds: 20, points_multiplier: 2, question_order: 0 },
  ],
  game_settings: [{ game_id: 'vana-camp', enabled: false, allowed_roles: [], hidden: false }],
  ranking_season_settings: [{ id: 1, current_year: 2026, season_started_at: '2026-01-01T00:00:00Z', next_reset_at: '2027-01-01T00:00:00Z' }],
}
const UNIQUE: Record<string, string[]> = { app_local_devices: ['id', 'public_key'], app_local_activation_codes: ['code'] }
let seq = 0

class Query {
  private filters: ((r: Row) => boolean)[] = []
  private op: 'select' | 'insert' | 'update' = 'select'
  private payload: Row = {}
  private head = false
  private cols = ''
  private mode: 'many' | 'single' | 'maybe' = 'many'
  constructor(private table: string) {}
  select(cols = '*', opts?: { head?: boolean }) { this.cols = cols; if (opts?.head) this.head = true; return this }
  insert(row: Row) { this.op = 'insert'; this.payload = row; return this }
  update(patch: Row) { this.op = 'update'; this.payload = patch; return this }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this }
  in(c: string, v: unknown[]) { this.filters.push((r) => v.includes(r[c])); return this }
  lt(c: string, v: string) { this.filters.push((r) => String(r[c]) < v); return this }
  is(c: string, v: null) { this.filters.push((r) => (r[c] ?? null) === v); return this }
  order() { return this }
  limit() { return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybe'; return this }
  private run() {
    const rows = (tables[this.table] ??= [])
    if (this.op === 'insert') {
      const row: Row = { id: `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`, created_at: new Date().toISOString(), status: 'pending', revoked_at: null, last_sync_at: null, ...this.payload }
      for (const k of UNIQUE[this.table] ?? []) if (rows.some((r) => r[k] === row[k])) return { data: null, error: { code: '23505' } }
      rows.push(row)
      return this.finish([row])
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)))
    if (this.op === 'update') { hit.forEach((r) => Object.assign(r, this.payload)); return this.finish(hit) }
    if (this.head) return { data: null, error: null, count: hit.length }
    const withJoin = this.cols.includes('vana_quest_questions(')
      ? hit.map((q) => ({ ...q, vana_quest_questions: tables.vana_quest_questions.filter((p) => p.vana_quest_id === q.id) }))
      : hit
    return this.finish(withJoin)
  }
  private finish(rows: Row[]) {
    if (this.mode === 'many') return { data: rows.map((r) => ({ ...r })), error: null }
    if (this.mode === 'single' && rows.length !== 1) return { data: null, error: { message: 'not single' } }
    return { data: rows[0] ? { ...rows[0] } : null, error: null }
  }
  then<A, B>(ok?: ((v: { data: unknown; error: unknown; count?: number }) => A) | null, ko?: ((e: unknown) => B) | null) {
    return Promise.resolve(this.run()).then(ok, ko)
  }
}

mock.module('@/utils/supabase/service', () => ({ createServiceClient: () => ({ from: (t: string) => new Query(t) }) }))
mock.module('@/lib/app-local/thumbnails', () => ({
  thumbnailDataUrl: async (url: string | null) => (url ? 'data:image/webp;base64,AAAA' : null),
  mapLimit: async <T, R>(items: T[], _n: number, fn: (x: T) => Promise<R>) => Promise.all(items.map(fn)),
}))

beforeAll(() => {
  const { privateKey } = generateKeyPairSync('ed25519')
  process.env.APP_LOCAL_SIGNING_KEY = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
})

const pc = generateKeyPairSync('ed25519')
const pcPub = Buffer.from((pc.publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
const COORD = 'c0000000-0000-0000-0000-000000000001'

function signedRequest(deviceId: string, appVersion = '0.2.0', key = pc.privateKey) {
  const dados = JSON.stringify({ tipo: 'pacote', dispositivoId: deviceId, emitidoEm: new Date().toISOString(), appVersion })
  return { dados, assinatura: sign(null, Buffer.from(dados), key).toString('base64') }
}

describe('Vana Local: ativação e pacote', () => {
  let codigo = ''
  let deviceId = ''

  test('a app pede um código (e pedidos inválidos são recusados)', async () => {
    const s = await import('./server')
    expect('error' in (await s.requestActivationCode({ chavePublica: 'x', nomeDispositivo: 'PC' }, 'https://site'))).toBe(true)
    const res = await s.requestActivationCode({ chavePublica: pcPub, nomeDispositivo: '  PC do Daniel ', appVersion: '0.2.0' }, 'https://site')
    if ('error' in res) throw new Error(res.error)
    expect(res.codigo).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/)
    expect(res.urlAtivacao).toBe(`https://site/app-local/ativar?codigo=${res.codigo}`)
    codigo = res.codigo
    expect(await s.getActivationState(codigo)).toMatchObject({ estado: 'pending' })
  })

  test('sem aprovação não há pacote; o coordenador aprova e a app recebe o id do PC', async () => {
    const s = await import('./server')
    const res = await s.approveActivation(codigo.toLowerCase(), 'PC da sala', COORD)
    if ('error' in res) throw new Error(res.error)
    deviceId = res.deviceId
    expect(await s.getActivationState(codigo)).toEqual({ estado: 'approved', dispositivoId: deviceId })
    // aprovar duas vezes não faz nada
    expect('error' in (await s.approveActivation(codigo, 'Outro', COORD))).toBe(true)
  })

  test('o pacote vem assinado pelo site, com o que os jogos precisam e nada mais', async () => {
    const s = await import('./server')
    const { sitePublicKey } = await import('./signing')
    const res = await s.handlePackageRequest(signedRequest(deviceId), 'https://site')
    if ('error' in res) throw new Error(res.error)
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(sitePublicKey(), 'base64').toString('base64url') }, format: 'jwk' })
    expect(verify(null, Buffer.from(res.dados), key, Buffer.from(res.assinatura, 'base64'))).toBe(true)

    const p = JSON.parse(res.dados)
    expect(p.clube.nome).toBe('Desbravadores de Abrantes')
    expect(p.membros.map((m: { nome: string }) => m.nome).sort()).toEqual(['Ana Costa', 'Daniel Coordenador', 'Rui Dirigente'])
    expect(p.membros.find((m: { nome: string }) => m.nome === 'Ana Costa').avatarDataUrl).toContain('data:image/webp')
    expect(p.conteudo['vana-quest']).toHaveLength(1) // a quest vazia não vai
    expect(p.conteudo['vana-quest'][0].questions.map((q: { id: string }) => q.id)).toEqual(['p1', 'p2'])
    expect(p.jogosAtivos).not.toContain('vana-camp') // desligado em Gestão → Jogos
    expect(p.jogosAtivos).toContain('vana-quest')
    expect(p.epoca).toEqual({ inicio: '2026-01-01T00:00:00Z', proximoReset: '2027-01-01T00:00:00Z' })
    expect(p.ativacao).toMatchObject({ dispositivoId: deviceId, coordenadorNome: 'Daniel Coordenador' })
    expect(res.dados).not.toMatch(/email|current_gold|total_xp|password/)
    const device = tables.app_local_devices.find((d) => d.id === deviceId)!
    expect(device.last_sync_at).toBeTruthy()
    expect(Date.parse(String(device.expires_at))).toBeGreaterThan(Date.now() + 29 * 24 * 3600 * 1000)
  })

  test('pedidos de outro PC, alterados, ou de uma app antiga são recusados', async () => {
    const s = await import('./server')
    const other = generateKeyPairSync('ed25519')
    expect(await s.handlePackageRequest(signedRequest(deviceId, '0.2.0', other.privateKey), 'https://site')).toMatchObject({ status: 401 })
    const req = signedRequest(deviceId)
    expect(await s.handlePackageRequest({ ...req, dados: req.dados.replace('0.2.0', '0.2.1') }, 'https://site')).toMatchObject({ status: 401 })
    expect(await s.handlePackageRequest(signedRequest(deviceId, '0.1.0'), 'https://site')).toMatchObject({ status: 426 })
  })

  test('uma ativação expirada renova-se ao descarregar o pacote; revogado = recusado', async () => {
    const s = await import('./server')
    const device = tables.app_local_devices.find((d) => d.id === deviceId)!
    device.expires_at = '2026-01-01T00:00:00Z'
    expect('dados' in (await s.handlePackageRequest(signedRequest(deviceId), 'https://site'))).toBe(true)
    expect(Date.parse(String(device.expires_at))).toBeGreaterThan(Date.now())

    expect(await s.revokeDevice(deviceId, COORD)).toEqual({ ok: true })
    expect(await s.handlePackageRequest(signedRequest(deviceId), 'https://site')).toMatchObject({ status: 403 })
    const list = await s.listDevices()
    expect(list?.[0]).toMatchObject({ id: deviceId, activated_by_name: 'Daniel Coordenador' })
  })

  test('o mesmo PC revogado não volta a ativar-se com a mesma chave', async () => {
    const s = await import('./server')
    const res = await s.requestActivationCode({ chavePublica: pcPub, nomeDispositivo: 'PC' }, 'https://site')
    if ('error' in res) throw new Error(res.error)
    expect(await s.approveActivation(res.codigo, 'PC', COORD)).toMatchObject({ status: 409 })
  })
})
