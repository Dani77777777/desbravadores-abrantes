// App Vana Local: operações do lado do servidor (ativação, pacote, dispositivos).
// Usa a service role, por isso cada função valida antes de escrever: o código,
// a assinatura do PC ou o cargo (quem chama tem de garantir que é coordenador real).

import { createServiceClient } from '@/utils/supabase/service'
import { fetchGameSettings } from '@/utils/games'
import { loadSeasonSettings } from '@/lib/ranking-seasons-server'
import {
  APP_LOCAL_API_VERSION,
  APP_LOCAL_CODE_TTL_MS,
  APP_LOCAL_GAMES,
  APP_LOCAL_MAX_PENDING_CODES,
  APP_LOCAL_MIN_APP_VERSION,
  activationExpiry,
  compareVersions,
  formatActivationCode,
  generateActivationCode,
  isPackMember,
  isValidPublicKey,
  normalizeActivationCode,
  sanitizeAppVersion,
  sanitizeDeviceName,
  type AppLocalGame,
} from '@/utils/app-local'
import { parseSignedRequest, signedEnvelope, verifyDeviceSignature } from './signing'
import { mapLimit, thumbnailDataUrl } from './thumbnails'
import { APP_LOCAL_CLUB } from './club'
import type { AppLocalActivationCode, AppLocalActivationState, PacoteOficial, PacoteQuest, PacoteVerse, PedidoPacote } from '@/types/app-local'

type Fail = { error: string; status: number }

export interface AppLocalDeviceRow {
  id: string
  name: string
  public_key: string
  activated_by: string | null
  created_at: string
  last_sync_at: string | null
  expires_at: string
  revoked_at: string | null
  revoked_by: string | null
  app_version: string | null
}

export interface PendingActivation {
  code: string
  deviceName: string
  appVersion: string | null
  createdAt: string
  expiresAt: string
  status: 'pending' | 'approved' | 'rejected' | 'expired'
}

/** Marca como expirados os códigos que passaram dos 10 minutos. */
async function expireOldCodes() {
  await createServiceClient()
    .from('app_local_activation_codes')
    .update({ status: 'expired' })
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())
}

// ── 1. A app pede um código ──────────────────────────────────────────

export async function requestActivationCode(body: unknown, siteUrl: string): Promise<AppLocalActivationCode | Fail> {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isValidPublicKey(b.chavePublica)) return { error: 'Chave pública inválida.', status: 400 }
  const name = sanitizeDeviceName(b.nomeDispositivo)
  if (!name) return { error: 'Falta o nome do PC.', status: 400 }
  const appVersion = sanitizeAppVersion(b.appVersion)

  const db = createServiceClient()
  await expireOldCodes()
  const { count } = await db
    .from('app_local_activation_codes')
    .select('code', { count: 'exact', head: true })
    .eq('status', 'pending')
  if ((count ?? 0) >= APP_LOCAL_MAX_PENDING_CODES) {
    return { error: 'Há demasiados pedidos de ativação abertos. Tenta daqui a 10 minutos.', status: 429 }
  }

  const expiresAt = new Date(Date.now() + APP_LOCAL_CODE_TTL_MS).toISOString()
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateActivationCode()
    const { error } = await db.from('app_local_activation_codes').insert({
      code,
      device_public_key: b.chavePublica,
      device_name: name,
      app_version: appVersion,
      expires_at: expiresAt,
    })
    if (!error) {
      const codigo = formatActivationCode(code)
      return { codigo, expiraEm: expiresAt, urlAtivacao: `${siteUrl}/app-local/ativar?codigo=${codigo}` }
    }
    if (error.code !== '23505') { // 23505 = código repetido → tenta outro
      console.error('Vana Local: erro a criar código', error)
      return { error: 'Não foi possível criar o código.', status: 500 }
    }
  }
  return { error: 'Não foi possível criar o código.', status: 500 }
}

// ── 2. A app pergunta se já foi aprovado ─────────────────────────────

export async function getActivationState(codeInput: unknown): Promise<AppLocalActivationState> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return { estado: 'unknown' }
  const { data } = await createServiceClient()
    .from('app_local_activation_codes')
    .select('status, device_id, expires_at')
    .eq('code', code)
    .maybeSingle()
  if (!data) return { estado: 'unknown' }
  if (data.status === 'approved' && data.device_id) return { estado: 'approved', dispositivoId: data.device_id }
  if (data.status === 'pending') {
    return Date.parse(data.expires_at) > Date.now() ? { estado: 'pending', expiraEm: data.expires_at } : { estado: 'expired' }
  }
  return { estado: data.status === 'rejected' ? 'rejected' : 'expired' }
}

// ── 3. O coordenador confirma no site ────────────────────────────────

export async function loadActivation(codeInput: unknown): Promise<PendingActivation | null> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return null
  await expireOldCodes()
  const { data } = await createServiceClient()
    .from('app_local_activation_codes')
    .select('code, device_name, app_version, created_at, expires_at, status')
    .eq('code', code)
    .maybeSingle()
  if (!data) return null
  return {
    code: data.code,
    deviceName: data.device_name,
    appVersion: data.app_version,
    createdAt: data.created_at,
    expiresAt: data.expires_at,
    status: data.status,
  }
}

/** Aprova o código e cria (ou reativa) o PC. Quem chama já confirmou que é coordenador real. */
export async function approveActivation(codeInput: unknown, nameInput: unknown, coordinatorId: string): Promise<{ deviceId: string } | Fail> {
  const code = normalizeActivationCode(codeInput)
  const name = sanitizeDeviceName(nameInput)
  if (!code) return { error: 'Código inválido.', status: 400 }
  if (!name) return { error: 'Escreve o nome do PC.', status: 400 }

  const db = createServiceClient()
  const { data: row } = await db
    .from('app_local_activation_codes')
    .select('code, device_public_key, app_version, status, expires_at')
    .eq('code', code)
    .maybeSingle()
  if (!row || row.status !== 'pending') return { error: 'Este código já não está à espera de confirmação.', status: 409 }
  if (Date.parse(row.expires_at) <= Date.now()) return { error: 'O código expirou. Pede um novo na app.', status: 410 }

  const expiresAt = activationExpiry(Date.now())
  const { data: existing } = await db
    .from('app_local_devices')
    .select('id, revoked_at')
    .eq('public_key', row.device_public_key)
    .maybeSingle()

  let deviceId: string
  if (existing) {
    // O mesmo PC (a mesma chave) pede outra vez: renova, a não ser que tenha sido revogado.
    if (existing.revoked_at) return { error: 'Este PC foi revogado. Na app, termina a ativação e pede um código novo.', status: 409 }
    const { error } = await db
      .from('app_local_devices')
      .update({ name, activated_by: coordinatorId, expires_at: expiresAt, app_version: row.app_version })
      .eq('id', existing.id)
    if (error) return { error: 'Não foi possível ativar o PC.', status: 500 }
    deviceId = existing.id
  } else {
    const { data: created, error } = await db
      .from('app_local_devices')
      .insert({ name, public_key: row.device_public_key, activated_by: coordinatorId, expires_at: expiresAt, app_version: row.app_version })
      .select('id')
      .single()
    if (error || !created) return { error: 'Não foi possível ativar o PC.', status: 500 }
    deviceId = created.id
  }

  const { data: updated } = await db
    .from('app_local_activation_codes')
    .update({ status: 'approved', device_id: deviceId, approved_by: coordinatorId, device_name: name })
    .eq('code', code)
    .eq('status', 'pending')
    .select('code')
    .maybeSingle()
  if (!updated) return { error: 'Este código já não está à espera de confirmação.', status: 409 }
  return { deviceId }
}

export async function rejectActivation(codeInput: unknown, coordinatorId: string): Promise<{ ok: true } | Fail> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return { error: 'Código inválido.', status: 400 }
  await createServiceClient()
    .from('app_local_activation_codes')
    .update({ status: 'rejected', approved_by: coordinatorId })
    .eq('code', code)
    .eq('status', 'pending')
  return { ok: true }
}

export async function revokeDevice(deviceId: string, coordinatorId: string): Promise<{ ok: true } | Fail> {
  const { error } = await createServiceClient()
    .from('app_local_devices')
    .update({ revoked_at: new Date().toISOString(), revoked_by: coordinatorId })
    .eq('id', deviceId)
    .is('revoked_at', null)
  if (error) return { error: 'Não foi possível revogar.', status: 500 }
  return { ok: true }
}

// ── 4. O pacote oficial ──────────────────────────────────────────────

/** Recebe o pedido assinado do PC e devolve o pacote assinado pelo site. Renova a ativação. */
export async function handlePackageRequest(body: unknown, siteUrl: string): Promise<{ dados: string; assinatura: string } | Fail> {
  const req = parseSignedRequest<PedidoPacote>(body, 'pacote', Date.now())
  if (!req) return { error: 'Pedido inválido ou com a hora errada (confirma o relógio do PC).', status: 400 }

  const db = createServiceClient()
  const { data: device } = await db
    .from('app_local_devices')
    .select('*')
    .eq('id', req.data.dispositivoId)
    .maybeSingle()
  if (!device || !verifyDeviceSignature(device.public_key, req.raw, req.assinatura)) {
    return { error: 'PC desconhecido. Ativa a app outra vez.', status: 401 }
  }
  if (device.revoked_at) return { error: 'Este PC foi revogado pela coordenação.', status: 403 }

  const appVersion = sanitizeAppVersion(req.data.appVersion)
  if (!appVersion || compareVersions(appVersion, APP_LOCAL_MIN_APP_VERSION) < 0) {
    return { error: `Atualiza a app (versão mínima ${APP_LOCAL_MIN_APP_VERSION}).`, status: 426 }
  }

  // Cada descarga renova a ativação (mesmo que tenha expirado sem internet).
  const now = Date.now()
  const expiresAt = activationExpiry(now)
  await db
    .from('app_local_devices')
    .update({ last_sync_at: new Date(now).toISOString(), expires_at: expiresAt, app_version: appVersion })
    .eq('id', device.id)

  const pacote = await buildPackage({ ...(device as AppLocalDeviceRow), expires_at: expiresAt }, siteUrl, now)
  return signedEnvelope(pacote)
}

async function buildPackage(device: AppLocalDeviceRow, siteUrl: string, nowMs: number): Promise<PacoteOficial> {
  const db = createServiceClient()

  const [profilesRes, questsRes, settings, season, coordinatorRes, logoDataUrl, versesRes, wordBankRes] = await Promise.all([
    db.from('profiles').select('id, full_name, avatar_url, role').in('role', ['desbravador', 'dirigente', 'coordenador']).order('full_name'),
    db
      .from('vana_quests')
      .select('id, title, description, theme, vana_quest_questions(id, question_text, option_a, option_b, option_c, option_d, correct_option, explanation, time_seconds, points_multiplier, question_order)')
      .order('created_at', { ascending: false }),
    fetchGameSettings(db),
    loadSeasonSettings(db),
    device.activated_by
      ? db.from('profiles').select('full_name').eq('id', device.activated_by).maybeSingle()
      : Promise.resolve({ data: null }),
    thumbnailDataUrl(`${siteUrl}${encodeURI(APP_LOCAL_CLUB.logoPath)}`, 256, 'contain'),
    // VanaEspada: o banco de versículos (Gestão → VanaEspada)
    db.from('vanaespada_verses').select('id, book_id, chapter, verse_start, verse_end, excerpt, translation, difficulty').eq('active', true),
    // VanaWords: o banco de palavras (Gestão → VanaWords). Com menos de 25, a app usa a lista do jogo, como o site.
    db.from('vanawords_word_bank').select('word').order('word'),
  ])

  type ProfileRow = { id: string; full_name: string | null; avatar_url: string | null; role: string | null }
  const members = ((profilesRes.data ?? []) as ProfileRow[]).filter(isPackMember)
  const avatars = await mapLimit(members, 8, (m) => thumbnailDataUrl(m.avatar_url, 96))

  type QuestRow = Omit<PacoteQuest, 'questions'> & { vana_quest_questions: PacoteQuest['questions'] | null }
  const quests: PacoteQuest[] = ((questsRes.data ?? []) as QuestRow[])
    .map(({ vana_quest_questions, ...q }) => ({
      ...q,
      theme: q.theme ?? 'normal',
      questions: [...(vana_quest_questions ?? [])].sort((a, b) => a.question_order - b.question_order),
    }))
    .filter((q) => q.questions.length > 0)

  // Só os versículos com excerto servem no "Onde Está?" (como no createQuickSession do site).
  const verses: PacoteVerse[] = ((versesRes.data ?? []) as (Omit<PacoteVerse, 'excerpt'> & { excerpt: string | null })[])
    .filter((v) => (v.excerpt ?? '').trim().length > 0)
    .map((v) => ({
      id: v.id, book_id: v.book_id, chapter: v.chapter, verse_start: v.verse_start, verse_end: v.verse_end,
      excerpt: v.excerpt as string, translation: v.translation ?? null, difficulty: v.difficulty,
    }))

  const words = [...new Set(((wordBankRes.data ?? []) as { word: string | null }[]).map((w) => (w.word ?? '').trim()).filter(Boolean))]

  const jogosAtivos = APP_LOCAL_GAMES.filter((g) => settings[g]?.enabled !== false) as AppLocalGame[]
  const definicoes = Object.fromEntries(APP_LOCAL_GAMES.map((g) => [g, settings[g] ?? null]))

  return {
    versao: 1,
    apiVersion: APP_LOCAL_API_VERSION,
    clube: { id: APP_LOCAL_CLUB.id, nome: APP_LOCAL_CLUB.nome, logoDataUrl },
    membros: members.map((m, i) => ({ id: m.id, nome: m.full_name ?? '', avatarDataUrl: avatars[i] })),
    jogosAtivos,
    definicoes,
    conteudo: { 'vana-quest': quests, 'vana-espada': verses, 'vana-sketch': [], 'vana-words': words },
    epoca: { inicio: season?.season_started_at ?? null, proximoReset: season?.next_reset_at ?? null },
    ativacao: {
      dispositivoId: device.id,
      coordenadorId: device.activated_by,
      coordenadorNome: (coordinatorRes.data as { full_name: string | null } | null)?.full_name ?? null,
      emitidoEm: new Date(nowMs).toISOString(),
      expiraEm: device.expires_at,
    },
    geradoEm: new Date(nowMs).toISOString(),
  }
}

// ── Gestão ───────────────────────────────────────────────────────────

export interface DeviceListItem extends AppLocalDeviceRow {
  activated_by_name: string | null
}

/** Lista dos PCs para a Gestão (quem chama já confirmou que é coordenador real). */
export async function listDevices(): Promise<DeviceListItem[] | null> {
  const db = createServiceClient()
  const { data, error } = await db.from('app_local_devices').select('*').order('created_at', { ascending: false })
  if (error) return null // migração por correr
  const ids = [...new Set((data ?? []).map((d) => d.activated_by).filter(Boolean))] as string[]
  const names = new Map<string, string | null>()
  if (ids.length) {
    const { data: ps } = await db.from('profiles').select('id, full_name').in('id', ids)
    for (const p of ps ?? []) names.set(p.id, p.full_name)
  }
  return (data as AppLocalDeviceRow[]).map((d) => ({ ...d, activated_by_name: d.activated_by ? names.get(d.activated_by) ?? null : null }))
}
