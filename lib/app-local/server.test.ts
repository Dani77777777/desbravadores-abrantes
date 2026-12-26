// Fluxo completo da ativação e do pacote da app Vana Local, com um Supabase falso em memória.
import { beforeAll, describe, expect, mock, test } from 'bun:test'
import { generateKeyPairSync, createPublicKey, sign, verify } from 'node:crypto'
import { CLUBE } from '@/clube.config'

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
  vanaespada_verses: [
    { id: 'v1', book_id: 43, chapter: 3, verse_start: 16, verse_end: 16, excerpt: 'Porque Deus amou o mundo…', translation: 'Almeida', difficulty: 'easy', active: true },
    { id: 'v2', book_id: 1, chapter: 1, verse_start: 1, verse_end: 1, excerpt: '  ', translation: null, difficulty: 'easy', active: true },
    { id: 'v3', book_id: 19, chapter: 23, verse_start: 1, verse_end: 1, excerpt: 'O Senhor é o meu pastor', translation: 'Almeida', difficulty: 'medium', active: false },
  ],
  vanawords_word_bank: [{ id: 'w2', word: 'Tenda ' }, { id: 'w1', word: 'Bússola' }, { id: 'w3', word: '  ' }],
  game_settings: [{ game_id: 'vana-camp', enabled: false, allowed_roles: [], hidden: false }],
  ranking_season_settings: [{ id: 1, current_year: 2026, season_started_at: '2026-01-01T00:00:00Z', next_reset_at: '2027-01-01T00:00:00Z' }],
}
const UNIQUE: Record<string, string[]> = { app_local_devices: ['id', 'public_key'], app_local_activation_codes: ['code'], app_local_batches: ['id'], app_local_account_links: ['id', 'public_key'], app_local_link_codes: ['code'] }
tables.app_local_batches = []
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

const rpcCalls: { fn: string; args: Record<string, unknown> }[] = []
mock.module('@/utils/supabase/service', () => ({
  createServiceClient: () => ({
    from: (t: string) => new Query(t),
    // A função SQL app_local_apply_vana_quest: aqui só regista o lote (o SQL é testado no PGlite).
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args })
      // Fase 6: aprovar uma sugestão (o SQL é testado no PGlite); aqui só muda o estado.
      if (fn === 'approve_vana_quest_suggestion') {
        const s = (tables.vana_quest_suggestions ??= []).find((x) => x.id === args.p_id && x.status === 'pending')
        if (!s) return { data: null, error: null }
        Object.assign(s, { status: 'approved', xp_awarded: args.p_xp })
        return { data: 'qqqqqqqq-0000-4000-8000-000000000001', error: null }
      }
      const b = (args.p as { batch: { id: string } }).batch
      if (tables.app_local_batches.some((x) => x.id === b.id)) return { data: 'already', error: null }
      tables.app_local_batches.push({ id: b.id, status: 'applied' })
      return { data: 'applied', error: null }
    },
  }),
}))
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
    expect(p.clube.nome).toBe(CLUBE.nome)
    expect(p.membros.map((m: { nome: string }) => m.nome).sort()).toEqual(['Ana Costa', 'Daniel Coordenador', 'Rui Dirigente'])
    expect(p.membros.find((m: { nome: string }) => m.nome === 'Ana Costa').avatarDataUrl).toContain('data:image/webp')
    expect(p.conteudo['vana-quest']).toHaveLength(1) // a quest vazia não vai
    expect(p.conteudo['vana-quest'][0].questions.map((q: { id: string }) => q.id)).toEqual(['p1', 'p2'])
    // VanaEspada: só versículos ativos e com excerto
    expect(p.conteudo['vana-espada']).toEqual([{ id: 'v1', book_id: 43, chapter: 3, verse_start: 16, verse_end: 16, excerpt: 'Porque Deus amou o mundo…', translation: 'Almeida', difficulty: 'easy' }])
    // VanaWords: o banco de palavras, sem espaços a mais nem palavras vazias
    expect([...p.conteudo['vana-words']].sort()).toEqual(['Bússola', 'Tenda'])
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

describe('Vana Local: resultados dos jogos sem internet (fase 3)', () => {
  const QUEST = 'aaaaaaaa-0000-4000-8000-000000000001'
  const Q1 = 'bbbbbbbb-0000-4000-8000-000000000001'
  const ANA = 'd0000000-0000-0000-0000-000000000002'
  const P1 = 'cccccccc-0000-4000-8000-000000000001'
  let deviceId = ''

  function lote(id: string, over: Record<string, unknown> = {}) {
    return {
      local_session_id: id, game_id: 'vana-quest', played_at: '2026-12-18T20:00:00Z', content_ids: [QUEST],
      participants: [{ local_id: P1, user_id: ANA, guest_name: null, rewards_recipient_id: null, rewards_skipped: false, total_points: 99999 }],
      actions: [{ participant_id: P1, question_id: Q1, chosen_option: 'A', elapsed_ms: 2000, created_at: '2026-12-18T20:00:02Z' }],
      ...over,
    }
  }
  function send(l: unknown, key = pc2.privateKey, appVersion = '0.2.0') {
    const dados = JSON.stringify({ tipo: 'resultados', dispositivoId: deviceId, appVersion, lote: l })
    return { dados, assinatura: sign(null, Buffer.from(dados), key).toString('base64') }
  }
  const pc2 = generateKeyPairSync('ed25519')

  test('preparar: um PC novo ativado e uma quest no site', async () => {
    const s = await import('./server')
    const pub = Buffer.from((pc2.publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
    const res = await s.requestActivationCode({ chavePublica: pub, nomeDispositivo: 'PC 2' }, 'https://site')
    if ('error' in res) throw new Error(res.error)
    const ok = await s.approveActivation(res.codigo, 'PC 2', COORD)
    if ('error' in ok) throw new Error(ok.error)
    deviceId = ok.deviceId
    tables.vana_quest_questions.push({ id: Q1, vana_quest_id: QUEST, correct_option: 'A', time_seconds: 20, points_multiplier: 1, question_order: 0 })
  })

  test('lote assinado: o servidor recalcula (ignora os totais da app) e aplica; repetir não duplica', async () => {
    const { handleResultsRequest } = await import('./results')
    const { calcPoints } = await import('@/utils/vana-quest')
    const id = 'eeeeeeee-0000-4000-8000-000000000001'
    expect(await handleResultsRequest(send(lote(id)))).toEqual({ estado: 'aplicado' })
    const call = rpcCalls.at(-1)!
    const p = call.args.p as { points: { target_user_id: string; amount_gold: number }[]; participants: { total_points: number }[]; session: { host_id: string } }
    expect(call.fn).toBe('app_local_apply_vana_quest')
    expect(p.participants[0].total_points).toBe(calcPoints(20, 2000, 1, 1).finalPoints) // não os 99999 da app
    expect(p.points[0].target_user_id).toBe(ANA)
    expect(p.session.host_id).toBe(COORD)
    expect(await handleResultsRequest(send(lote(id)))).toEqual({ estado: 'ja-aplicado' })
    expect(await handleResultsRequest(send(lote(id)))).toEqual({ estado: 'ja-aplicado' })
  })

  test('lote alterado ou de outro PC é recusado; app antiga tem de atualizar', async () => {
    const { handleResultsRequest } = await import('./results')
    const req = send(lote('eeeeeeee-0000-4000-8000-000000000002'))
    expect(await handleResultsRequest({ ...req, dados: req.dados.replace('"A"', '"B"') })).toMatchObject({ status: 401 })
    expect(await handleResultsRequest(send(lote('eeeeeeee-0000-4000-8000-000000000002'), generateKeyPairSync('ed25519').privateKey))).toMatchObject({ status: 401 })
    expect(await handleResultsRequest(send(lote('eeeeeeee-0000-4000-8000-000000000002'), pc2.privateKey, '0.1.0'))).toMatchObject({ status: 426 })
  })

  test('lote que não bate certo fica rejeitado com o motivo (e repetir dá o mesmo motivo)', async () => {
    const { handleResultsRequest } = await import('./results')
    const id = 'eeeeeeee-0000-4000-8000-000000000003'
    const bad = lote(id, { participants: [{ local_id: P1, user_id: 'd0000000-0000-0000-0000-000000000099', guest_name: null, rewards_recipient_id: null, rewards_skipped: false }] })
    const r1 = await handleResultsRequest(send(bad))
    expect(r1).toMatchObject({ status: 422, estado: 'rejeitado', error: 'Há um jogador que não é membro do clube.' })
    expect(tables.app_local_batches.find((b) => b.id === id)).toMatchObject({ status: 'rejected', reason: 'Há um jogador que não é membro do clube.' })
    expect(await handleResultsRequest(send(bad))).toMatchObject({ status: 422, error: 'Há um jogador que não é membro do clube.' })
  })

  test('VanaEspada: o servidor recalcula com os versículos da BD; o convidado doa a um membro', async () => {
    const { handleResultsRequest } = await import('./results')
    const { scoreLocate } = await import('@/utils/vana-espada')
    const VERSE = 'aaaaaaaa-0000-4000-8000-0000000000e1'
    tables.vanaespada_verses.push({ id: VERSE, book_id: 43, chapter: 3, verse_start: 16, verse_end: 16, excerpt: 'Porque Deus amou o mundo…', translation: 'Almeida', difficulty: 'easy', active: true })
    const RUI = 'd0000000-0000-0000-0000-000000000004'
    const GUEST = 'cccccccc-0000-4000-8000-0000000000e2'
    const id = 'eeeeeeee-0000-4000-8000-0000000000e1'
    const esp = {
      local_session_id: id, game_id: 'vana-espada', played_at: '2026-12-19T10:00:00Z', content_ids: [VERSE],
      participants: [
        { local_id: P1, user_id: ANA, guest_name: null, rewards_recipient_id: null, rewards_skipped: false },
        { local_id: GUEST, user_id: null, guest_name: 'Visita', rewards_recipient_id: RUI, rewards_skipped: false },
      ],
      actions: [{
        rounds: [{ round_index: 0, verse_id: VERSE, time_seconds: 30 }],
        answers: [
          // a app podia mentir na referência: aqui só vai o palpite, a resposta certa vem da BD
          { participant_id: P1, round_index: 0, guess_book: 43, guess_chapter: 3, guess_verse: 16, elapsed_ms: 4000, created_at: '2026-12-19T10:00:06Z', points: 99999 },
          { participant_id: GUEST, round_index: 0, guess_book: 43, guess_chapter: null, guess_verse: null, elapsed_ms: 8000, created_at: '2026-12-19T10:00:10Z' },
        ],
      }],
    }
    expect(await handleResultsRequest(send(esp))).toEqual({ estado: 'aplicado' })
    const call = rpcCalls.at(-1)!
    expect(call.fn).toBe('app_local_apply_vana_espada')
    const p = call.args.p as { players: { id: string; total_points: number }[]; points: { target_user_id: string; description: string }[]; rounds: { book_id: number }[] }
    const ref = { bookId: 43, chapter: 3, verseStart: 16, verseEnd: 16 }
    expect(p.players.find((x) => x.id === P1)!.total_points).toBe(scoreLocate({ bookId: 43, chapter: 3, verse: 16 }, ref, 4000, 30000).points)
    expect(p.rounds[0].book_id).toBe(43)
    expect(p.points.map((x) => x.target_user_id).sort()).toEqual([ANA, RUI].sort())
    expect(p.points.find((x) => x.target_user_id === RUI)!.description).toContain('(doado por Visita)')
    // versículo que não existe no site → rejeitado
    const bad = { ...esp, local_session_id: 'eeeeeeee-0000-4000-8000-0000000000e2', actions: [{ ...esp.actions[0], rounds: [{ round_index: 0, verse_id: 'aaaaaaaa-0000-4000-8000-0000000000ff', time_seconds: 30 }] }] }
    expect(await handleResultsRequest(send(bad))).toMatchObject({ status: 422, error: 'Um versículo do jogo já não existe no site.' })
  })

  test('VanaWords: o site volta a jogar os turnos e dá os prémios do botão do site', async () => {
    const { handleResultsRequest } = await import('./results')
    const RUI = 'd0000000-0000-0000-0000-000000000004'
    const BIA = 'd0000000-0000-0000-0000-000000000005'
    tables.profiles.push({ id: BIA, full_name: 'Bia Sousa', avatar_url: null, role: 'desbravador' })
    const ids = ['cccccccc-0000-4000-8000-0000000000a1', 'cccccccc-0000-4000-8000-0000000000a2', 'cccccccc-0000-4000-8000-0000000000a3', 'cccccccc-0000-4000-8000-0000000000a4']
    const users = [ANA, RUI, COORD, BIA]
    const words = Array.from({ length: 25 }, (_, i) => ({ word: `P${i}`, team: i < 5 ? 'a' : i < 10 ? 'b' : i === 10 ? 'black' : 'neutral', grid_pos: i }))
    const vw = {
      local_session_id: 'eeeeeeee-0000-4000-8000-0000000000f1', game_id: 'vana-words', played_at: '2026-12-19T10:00:00Z', content_ids: [],
      participants: ids.map((id, i) => ({ local_id: id, user_id: users[i], guest_name: null, rewards_recipient_id: null, rewards_skipped: false })),
      actions: [{
        // a B revelou a palavra preta → ganha a A
        session: { winner_team: 'a', win_reason: 'black_hit', is_test_session: false, started_at: '2026-12-19T10:01:00Z', ended_at: '2026-12-19T10:20:00Z' },
        players: ids.map((id, i) => ({ id, user_id: users[i], team: i < 2 ? 'a' : 'b', is_arauto: i % 2 === 0, is_bot: false })),
        words,
        turns: [
          { turn_order: 1, team: 'a', hint_word: 'RIO', hint_number: 2, end_reason: 'neutral', revealed: [0, 11] },
          { turn_order: 2, team: 'b', hint_word: 'MAR', hint_number: 1, end_reason: 'black', revealed: [10] },
        ],
      }],
    }
    expect(await handleResultsRequest(send(vw))).toEqual({ estado: 'aplicado' })
    const call = rpcCalls.at(-1)!
    expect(call.fn).toBe('app_local_apply_vana_words')
    const p = call.args.p as { session: { winner_team: string; host_id: string }; players: { display_name: string }[]; points: { target_user_id: string; amount_xp: number }[]; turns: unknown[]; words: unknown[] }
    expect(p.session).toMatchObject({ winner_team: 'a', host_id: COORD })
    expect(p.players.map((x) => x.display_name)).toEqual(['Ana Costa', 'Rui Dirigente', 'Daniel Coordenador', 'Bia Sousa'])
    expect(p.points.map((x) => [x.target_user_id, x.amount_xp])).toEqual([[ANA, 100], [RUI, 100], [COORD, 40], [BIA, 40]])
    expect(p.turns).toHaveLength(2)
    expect(p.words).toHaveLength(25)
    // resultado que não bate certo com os turnos → rejeitado
    const bad = { ...vw, local_session_id: 'eeeeeeee-0000-4000-8000-0000000000f2', actions: [{ ...vw.actions[0], session: { ...vw.actions[0].session, winner_team: 'b' } }] }
    expect(await handleResultsRequest(send(bad))).toMatchObject({ status: 422, error: 'O vencedor não bate certo com os turnos.' })
  })

  test('PC revogado não envia pontos', async () => {
    const s = await import('./server')
    const { handleResultsRequest } = await import('./results')
    await s.revokeDevice(deviceId, COORD)
    expect(await handleResultsRequest(send(lote('eeeeeeee-0000-4000-8000-000000000004')))).toMatchObject({ status: 403 })
  })
})

describe('Vana Local: contas ligadas a um PC', () => {
  const ANA = 'd0000000-0000-0000-0000-000000000002' // desbravadora NÃO investida
  const TIAGO = 'd0000000-0000-0000-0000-000000000009'
  const RUI = 'd0000000-0000-0000-0000-000000000004' // dirigente
  const k = generateKeyPairSync('ed25519')
  const kPub = Buffer.from((k.publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
  const req = (tipo: string, linkId: string, key = k.privateKey) => {
    const dados = JSON.stringify({ tipo, dispositivoId: linkId, emitidoEm: new Date().toISOString() })
    return { dados, assinatura: sign(null, Buffer.from(dados), key).toString('base64') }
  }
  let codigo = ''
  let linkId = ''

  test('pedir código; desbravador não investido não pode ligar', async () => {
    tables.profiles.push({ id: TIAGO, full_name: 'Tiago Investido', avatar_url: null, role: 'desbravador', is_invested: true })
    const a = await import('./accounts')
    expect('error' in (await a.requestLinkCode({ chavePublica: 'x', nomeDispositivo: 'PC' }, 'https://site'))).toBe(true)
    const r = await a.requestLinkCode({ chavePublica: kPub, nomeDispositivo: 'PC da sala', appVersion: '0.5.0' }, 'https://site')
    if ('error' in r) throw new Error(r.error)
    codigo = r.codigo
    expect(r.urlLigacao).toBe(`https://site/app-local/ligar?codigo=${codigo}`)
    expect(await a.getLinkState(codigo)).toMatchObject({ estado: 'pending' })
    const refused = await a.approveLink(codigo, ANA)
    expect(refused).toMatchObject({ status: 403 })
    expect('error' in refused && refused.error).toContain('investido')
    expect(await a.getLinkState(codigo)).toMatchObject({ estado: 'pending' })
  })

  test('desbravador investido liga; a app recebe o id e identifica-se assinada', async () => {
    const a = await import('./accounts')
    const ok = await a.approveLink(codigo, TIAGO)
    if ('error' in ok) throw new Error(ok.error)
    linkId = ok.linkId
    expect(await a.getLinkState(codigo)).toEqual({ estado: 'approved', ligacaoId: linkId })
    expect(await a.approveLink(codigo, TIAGO)).toMatchObject({ status: 409 })
    expect(await a.handleWhoAmI(req('conta', linkId))).toEqual({ nome: 'Tiago Investido', cargo: 'desbravador' })
    // Outra chave, ou o tipo errado, não serve.
    expect(await a.handleWhoAmI(req('conta', linkId, generateKeyPairSync('ed25519').privateKey))).toMatchObject({ status: 401 })
    expect(await a.handleWhoAmI(req('pacote', linkId))).toMatchObject({ status: 400 })
  })

  test('o perfil lista o PC (e, ao coordenador, os PCs do modo Oficial que ativou)', async () => {
    const a = await import('./accounts')
    const mine = await a.listMyAppLocalPcs(TIAGO, false)
    expect(mine).toHaveLength(1)
    expect(mine?.[0]).toMatchObject({ id: linkId, kind: 'conta', name: 'PC da sala' })
    expect(await a.listMyAppLocalPcs(RUI, false)).toEqual([])
    // Os PCs dos testes de cima já foram revogados: um ativo e um revogado (que não aparece).
    tables.app_local_devices.push({ id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'PC do salão', activated_by: COORD, created_at: '2026-12-01T00:00:00Z', last_sync_at: null, revoked_at: null, app_version: '0.5.0' })
    const coord = await a.listMyAppLocalPcs(COORD, true)
    expect(coord?.map((p) => p.name)).toEqual(['PC do salão'])
    expect(coord?.every((p) => p.kind === 'oficial')).toBe(true)
  })

  test('só o dono desliga; desligado = a app recebe 403', async () => {
    const a = await import('./accounts')
    expect(await a.unlinkMyPc(linkId, RUI)).toMatchObject({ status: 404 })
    expect(await a.unlinkMyPc(linkId, TIAGO)).toEqual({ ok: true })
    expect(await a.handleWhoAmI(req('conta', linkId))).toMatchObject({ status: 403 })
    expect(await a.listMyAppLocalPcs(TIAGO, false)).toEqual([])
  })

  test('a app desliga-se sozinha; quem perde a investidura deixa de estar ligado', async () => {
    const a = await import('./accounts')
    const r = await a.requestLinkCode({ chavePublica: Buffer.alloc(32, 7).toString('base64'), nomeDispositivo: 'Portátil' }, 'https://site')
    if ('error' in r) throw new Error(r.error)
    // A mesma chave pública outra vez é recusada (a app gera uma nova em cada ligação).
    const again = await a.requestLinkCode({ chavePublica: kPub, nomeDispositivo: 'PC' }, 'https://site')
    if ('error' in again) throw new Error(again.error)
    expect(await a.approveLink(again.codigo, TIAGO)).toMatchObject({ status: 409 })

    const k2 = generateKeyPairSync('ed25519')
    const k2Pub = Buffer.from((k2.publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
    const r2 = await a.requestLinkCode({ chavePublica: k2Pub, nomeDispositivo: 'Portátil' }, 'https://site')
    if ('error' in r2) throw new Error(r2.error)
    const ok = await a.approveLink(r2.codigo, TIAGO)
    if ('error' in ok) throw new Error(ok.error)
    tables.profiles.find((p) => p.id === TIAGO)!.is_invested = false
    expect(await a.handleWhoAmI(req('conta', ok.linkId, k2.privateKey))).toMatchObject({ status: 403 })
    expect(await a.handleUnlinkFromApp(req('conta-desligar', ok.linkId, k2.privateKey))).toEqual({ ok: true })
    expect(tables.app_local_account_links.find((l) => l.id === ok.linkId)?.revoked_at).toBeTruthy()
  })
})

describe('Fase 6: sugestões de VanaQuests e quests do clube', () => {
  const TIAGO = 'd0000000-0000-0000-0000-000000000009' // investido (criado acima e depois "desinvestido")
  const RUI = 'd0000000-0000-0000-0000-000000000004' // dirigente
  const k = generateKeyPairSync('ed25519')
  const kPub = Buffer.from((k.publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64')
  const signed = (tipo: string, linkId: string, extra: Record<string, unknown> = {}) => {
    const dados = JSON.stringify({ tipo, dispositivoId: linkId, emitidoEm: new Date().toISOString(), ...extra })
    return { dados, assinatura: sign(null, Buffer.from(dados), k.privateKey).toString('base64') }
  }
  const pergunta = { question_text: 'Quem construiu a arca?', option_a: 'Noé', option_b: 'Moisés', option_c: 'David', option_d: 'Paulo', correct_option: 'A' }
  let linkId = ''

  test('preparar: o dirigente liga a conta a um PC', async () => {
    tables.vana_quest_suggestions = []
    const a = await import('./accounts')
    const r = await a.requestLinkCode({ chavePublica: kPub, nomeDispositivo: 'PC do Rui' }, 'https://site')
    if ('error' in r) throw new Error(r.error)
    const ok = await a.approveLink(r.codigo, RUI)
    if ('error' in ok) throw new Error(ok.error)
    linkId = ok.linkId
  })

  test('"Enviar ao clube" na app guarda a sugestão em nome da conta ligada', async () => {
    const a = await import('./accounts')
    const res = await a.handleSuggestFromApp(signed('sugestao', linkId, { quest: { title: ' A Arca ', questions: [pergunta] } }))
    expect(res).toEqual({ ok: true, titulo: 'A Arca' })
    expect(tables.vana_quest_suggestions[0]).toMatchObject({ author_id: RUI, source: 'app', link_id: linkId, title: 'A Arca' })
    expect(await a.handleSuggestFromApp(signed('sugestao', linkId, { quest: { title: 'X', questions: [] } }))).toMatchObject({ status: 400 })
    // Tipo errado não serve.
    expect(await a.handleSuggestFromApp(signed('conta', linkId, { quest: { title: 'X', questions: [pergunta] } }))).toMatchObject({ status: 400 })
  })

  test('limite de sugestões por rever e regra da investidura', async () => {
    const s = await import('../vana-quest-suggestions-server')
    for (let i = 0; i < 4; i++) expect('id' in (await s.createSuggestion(RUI, { title: `Q${i}`, questions: [pergunta] }, 'site'))).toBe(true)
    expect(await s.createSuggestion(RUI, { title: 'Q6', questions: [pergunta] }, 'site')).toMatchObject({ status: 429 })
    // O Tiago perdeu a investidura no teste das contas.
    expect(await s.createSuggestion(TIAGO, { title: 'T', questions: [pergunta] }, 'site')).toMatchObject({ status: 403 })
  })

  test('aprovar uma só vez; recusar avisa o autor', async () => {
    const s = await import('../vana-quest-suggestions-server')
    const [first, second] = tables.vana_quest_suggestions
    expect(await s.approveSuggestion(String(first.id), COORD, 9999)).toEqual({ questId: 'qqqqqqqq-0000-4000-8000-000000000001' })
    expect(rpcCalls.at(-1)?.args).toMatchObject({ p_xp: 500 })
    expect(await s.approveSuggestion(String(first.id), COORD, 50)).toMatchObject({ status: 409 })
    expect(await s.rejectSuggestion(String(second.id), COORD, '  Faltam   explicações ')).toEqual({ ok: true })
    expect(second).toMatchObject({ status: 'rejected', review_note: 'Faltam explicações' })
    expect(tables.announcements?.at(-1)).toMatchObject({ target_user_id: RUI })
    expect(await s.rejectSuggestion(String(second.id), COORD, '')).toMatchObject({ status: 409 })
  })

  test('quests do clube: só as partilhadas e só com a conta ligada', async () => {
    const a = await import('./accounts')
    const s = await import('../vana-quest-suggestions-server')
    expect(await s.setQuestShared('q1', true)).toEqual({ ok: true })
    expect(await s.setQuestShared('nao-existe', true)).toMatchObject({ status: 404 })
    const res = await a.handleClubQuests(signed('quests-clube', linkId))
    if ('error' in res) throw new Error(res.error)
    expect(res.clube.id).toBe(CLUBE.id)
    expect(res.quests.map((q) => q.id)).toEqual(['q1'])
    expect(res.quests[0].questions.map((q) => q.question_order)).toEqual([0, 1])
    await a.unlinkMyPc(linkId, RUI)
    expect(await a.handleClubQuests(signed('quests-clube', linkId))).toMatchObject({ status: 403 })
  })
})
