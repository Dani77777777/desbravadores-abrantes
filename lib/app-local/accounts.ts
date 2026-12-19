// App Vana Local: contas ligadas a um PC (qualquer modo, Comunidade ou Oficial).
// Funciona como a ativação, mas quem confirma é o próprio membro, com a conta dele:
//
//  1. A app manda uma chave pública só para isto e o nome do PC → código curto.
//  2. O membro abre /app-local/ligar?codigo=..., inicia sessão e confirma.
//     Só coordenadores, dirigentes e desbravadores investidos (sem contas fantasma).
//  3. A app pergunta pelo estado e, a partir daí, identifica-se com pedidos assinados
//     (`dispositivoId` = id da ligação). Ligar a conta NÃO dá acesso ao modo Oficial
//     nem a pontos: isso continua a ser só dos PCs ativados por um coordenador.
//
// O membro vê os PCs no perfil e pode desligá-los; a app também se pode desligar.
// Usa a service role, por isso cada função valida antes de escrever.

import { createServiceClient } from '@/utils/supabase/service'
import {
  APP_LOCAL_CODE_TTL_MS,
  APP_LOCAL_MAX_PENDING_CODES,
  appLocalLinkRefusal,
  formatActivationCode,
  generateActivationCode,
  isValidPublicKey,
  normalizeActivationCode,
  sanitizeAppVersion,
  sanitizeDeviceName,
} from '@/utils/app-local'
import { parseSignedRequest, verifyDeviceSignature } from './signing'
import { createSuggestion, listSharedQuests, type SharedQuest } from '@/lib/vana-quest-suggestions-server'
import { APP_LOCAL_CLUB } from './club'

type Fail = { error: string; status: number }

export type LinkState =
  | { estado: 'pending'; expiraEm: string }
  | { estado: 'approved'; ligacaoId: string }
  | { estado: 'rejected' | 'expired' | 'unknown' }

export interface PendingLink {
  code: string
  deviceName: string
  createdAt: string
  expiresAt: string
  status: 'pending' | 'approved' | 'rejected' | 'expired'
}

/** Um PC no perfil: ligado à conta (qualquer membro) ou ativado no modo Oficial (coordenador). */
export interface MyAppLocalPc {
  id: string
  kind: 'conta' | 'oficial'
  name: string
  createdAt: string
  lastSeenAt: string | null
  appVersion: string | null
}

async function expireOldLinkCodes() {
  await createServiceClient()
    .from('app_local_link_codes')
    .update({ status: 'expired' })
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())
}

// ── 1. A app pede um código ──────────────────────────────────────────

export async function requestLinkCode(body: unknown, siteUrl: string): Promise<{ codigo: string; expiraEm: string; urlLigacao: string } | Fail> {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isValidPublicKey(b.chavePublica)) return { error: 'Chave pública inválida.', status: 400 }
  const name = sanitizeDeviceName(b.nomeDispositivo)
  if (!name) return { error: 'Falta o nome do PC.', status: 400 }
  const appVersion = sanitizeAppVersion(b.appVersion)

  const db = createServiceClient()
  await expireOldLinkCodes()
  const { count } = await db
    .from('app_local_link_codes')
    .select('code', { count: 'exact', head: true })
    .eq('status', 'pending')
  if ((count ?? 0) >= APP_LOCAL_MAX_PENDING_CODES) {
    return { error: 'Há demasiados pedidos abertos. Tenta daqui a 10 minutos.', status: 429 }
  }

  const expiresAt = new Date(Date.now() + APP_LOCAL_CODE_TTL_MS).toISOString()
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateActivationCode()
    const { error } = await db.from('app_local_link_codes').insert({
      code,
      device_public_key: b.chavePublica,
      device_name: name,
      app_version: appVersion,
      expires_at: expiresAt,
    })
    if (!error) {
      const codigo = formatActivationCode(code)
      return { codigo, expiraEm: expiresAt, urlLigacao: `${siteUrl}/app-local/ligar?codigo=${codigo}` }
    }
    if (error.code !== '23505') {
      console.error('Vana Local: erro a criar código de ligação', error)
      return { error: 'Não foi possível criar o código.', status: 500 }
    }
  }
  return { error: 'Não foi possível criar o código.', status: 500 }
}

// ── 2. A app pergunta se já foi confirmado ───────────────────────────

export async function getLinkState(codeInput: unknown): Promise<LinkState> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return { estado: 'unknown' }
  const { data } = await createServiceClient()
    .from('app_local_link_codes')
    .select('status, link_id, expires_at')
    .eq('code', code)
    .maybeSingle()
  if (!data) return { estado: 'unknown' }
  if (data.status === 'approved' && data.link_id) return { estado: 'approved', ligacaoId: data.link_id }
  if (data.status === 'pending') {
    return Date.parse(data.expires_at) > Date.now() ? { estado: 'pending', expiraEm: data.expires_at } : { estado: 'expired' }
  }
  return { estado: data.status === 'rejected' ? 'rejected' : 'expired' }
}

// ── 3. O membro confirma no site ─────────────────────────────────────

export async function loadLinkCode(codeInput: unknown): Promise<PendingLink | null> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return null
  await expireOldLinkCodes()
  const { data } = await createServiceClient()
    .from('app_local_link_codes')
    .select('code, device_name, created_at, expires_at, status')
    .eq('code', code)
    .maybeSingle()
  if (!data) return null
  return { code: data.code, deviceName: data.device_name, createdAt: data.created_at, expiresAt: data.expires_at, status: data.status }
}

/** Liga o PC à conta de `userId` (quem chama já confirmou a sessão). Valida aqui a investidura. */
export async function approveLink(codeInput: unknown, userId: string): Promise<{ linkId: string } | Fail> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return { error: 'Código inválido.', status: 400 }

  const db = createServiceClient()
  const { data: profile } = await db.from('profiles').select('role, is_invested').eq('id', userId).maybeSingle()
  const refusal = appLocalLinkRefusal(profile)
  if (refusal) return { error: refusal, status: 403 }

  const { data: row } = await db
    .from('app_local_link_codes')
    .select('code, device_public_key, device_name, app_version, status, expires_at')
    .eq('code', code)
    .maybeSingle()
  if (!row || row.status !== 'pending') return { error: 'Este código já não está à espera de confirmação.', status: 409 }
  if (Date.parse(row.expires_at) <= Date.now()) return { error: 'O código expirou. Pede um novo na app.', status: 410 }

  const { data: existing } = await db
    .from('app_local_account_links')
    .select('id')
    .eq('public_key', row.device_public_key)
    .maybeSingle()
  // A app gera uma chave nova em cada ligação: a mesma chave outra vez não é normal.
  if (existing) return { error: 'Este pedido já foi usado. Na app, pede um código novo.', status: 409 }

  const { data: created, error } = await db
    .from('app_local_account_links')
    .insert({ user_id: userId, public_key: row.device_public_key, device_name: row.device_name, app_version: row.app_version })
    .select('id')
    .single()
  if (error || !created) return { error: 'Não foi possível ligar a conta.', status: 500 }

  const { data: updated } = await db
    .from('app_local_link_codes')
    .update({ status: 'approved', link_id: created.id, user_id: userId })
    .eq('code', code)
    .eq('status', 'pending')
    .select('code')
    .maybeSingle()
  if (!updated) return { error: 'Este código já não está à espera de confirmação.', status: 409 }
  return { linkId: created.id }
}

export async function rejectLink(codeInput: unknown, userId: string): Promise<{ ok: true } | Fail> {
  const code = normalizeActivationCode(codeInput)
  if (!code) return { error: 'Código inválido.', status: 400 }
  await createServiceClient()
    .from('app_local_link_codes')
    .update({ status: 'rejected', user_id: userId })
    .eq('code', code)
    .eq('status', 'pending')
  return { ok: true }
}

// ── 4. Pedidos assinados da app ──────────────────────────────────────

type LinkRow = { id: string; user_id: string; public_key: string; revoked_at: string | null }

async function verifiedLink(body: unknown, tipo: string): Promise<{ link: LinkRow; data: Record<string, unknown> } | Fail> {
  const req = parseSignedRequest<Record<string, unknown>>(body, tipo, Date.now())
  if (!req) return { error: 'Pedido inválido ou com a hora errada (confirma o relógio do PC).', status: 400 }
  const { data: link } = await createServiceClient()
    .from('app_local_account_links')
    .select('id, user_id, public_key, revoked_at')
    .eq('id', req.data.dispositivoId)
    .maybeSingle()
  if (!link || !verifyDeviceSignature(link.public_key, req.raw, req.assinatura)) {
    return { error: 'Esta ligação não existe. Liga a conta outra vez.', status: 401 }
  }
  return { link: link as LinkRow, data: req.data }
}

/** Ligação válida e a conta ainda cumpre a regra (para pedidos que mexem em conteúdo). */
async function activeLink(body: unknown, tipo: string): Promise<{ link: LinkRow; data: Record<string, unknown> } | Fail> {
  const v = await verifiedLink(body, tipo)
  if ('error' in v) return v
  if (v.link.revoked_at) return { error: 'Esta conta foi desligada deste PC.', status: 403 }
  const { data: profile } = await createServiceClient().from('profiles').select('role, is_invested').eq('id', v.link.user_id).maybeSingle()
  if (appLocalLinkRefusal(profile)) return { error: 'Esta conta já não pode estar ligada à app.', status: 403 }
  return v
}

/** A app confirma a ligação e recebe o nome a mostrar. Desligada no perfil = 403. */
export async function handleWhoAmI(body: unknown): Promise<{ nome: string; cargo: string | null } | Fail> {
  const v = await verifiedLink(body, 'conta')
  if ('error' in v) return v
  if (v.link.revoked_at) return { error: 'Esta conta foi desligada deste PC.', status: 403 }
  const db = createServiceClient()
  const { data: profile } = await db.from('profiles').select('full_name, role, is_invested').eq('id', v.link.user_id).maybeSingle()
  // Quem deixou de cumprir a regra (ex.: mudou de secção e perdeu a investidura) fica desligado.
  if (appLocalLinkRefusal(profile)) return { error: 'Esta conta já não pode estar ligada à app.', status: 403 }
  await db.from('app_local_account_links').update({ last_seen_at: new Date().toISOString() }).eq('id', v.link.id)
  return { nome: profile?.full_name?.trim() || 'Membro', cargo: profile?.role ?? null }
}

/** "Desligar a conta" na app também a desliga no site. */
export async function handleUnlinkFromApp(body: unknown): Promise<{ ok: true } | Fail> {
  const v = await verifiedLink(body, 'conta-desligar')
  if ('error' in v) return v
  await createServiceClient()
    .from('app_local_account_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', v.link.id)
    .is('revoked_at', null)
  return { ok: true }
}

// ── 5. VanaQuests (Fase 6) ─────────────────────────────────────────

/** "Enviar ao clube" na app: a quest fica nas sugestões, em nome da conta ligada. */
export async function handleSuggestFromApp(body: unknown): Promise<{ ok: true; titulo: string } | Fail> {
  const v = await activeLink(body, 'sugestao')
  if ('error' in v) return v
  const res = await createSuggestion(v.link.user_id, v.data.quest, 'app', v.link.id)
  if ('error' in res) return res
  return { ok: true, titulo: res.title }
}

/** Secção "Do clube" na app: as quests partilhadas com a comunidade, só para a conta ligada. */
export async function handleClubQuests(body: unknown): Promise<{ clube: { id: string; nome: string }; quests: SharedQuest[] } | Fail> {
  const v = await activeLink(body, 'quests-clube')
  if ('error' in v) return v
  return { clube: { id: APP_LOCAL_CLUB.id, nome: APP_LOCAL_CLUB.nome }, quests: await listSharedQuests() }
}

// ── 6. Perfil ────────────────────────────────────────────────────────

/** PCs ligados à conta e, para a coordenação, os PCs que ativou no modo Oficial. */
export async function listMyAppLocalPcs(userId: string, isCoordinator: boolean): Promise<MyAppLocalPc[] | null> {
  const db = createServiceClient()
  const { data: links, error } = await db
    .from('app_local_account_links')
    .select('id, device_name, created_at, last_seen_at, app_version')
    .eq('user_id', userId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
  if (error) return null // migração por correr
  const pcs: MyAppLocalPc[] = (links ?? []).map((l) => ({
    id: l.id, kind: 'conta', name: l.device_name, createdAt: l.created_at, lastSeenAt: l.last_seen_at, appVersion: l.app_version,
  }))
  if (isCoordinator) {
    const { data: devices } = await db
      .from('app_local_devices')
      .select('id, name, created_at, last_sync_at, app_version')
      .eq('activated_by', userId)
      .is('revoked_at', null)
      .order('created_at', { ascending: false })
    for (const d of devices ?? []) {
      pcs.push({ id: d.id, kind: 'oficial', name: d.name, createdAt: d.created_at, lastSeenAt: d.last_sync_at, appVersion: d.app_version })
    }
  }
  return pcs
}

/** O membro desliga um PC da conta dele (só os dele). */
export async function unlinkMyPc(linkId: string, userId: string): Promise<{ ok: true } | Fail> {
  const { data, error } = await createServiceClient()
    .from('app_local_account_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', linkId)
    .eq('user_id', userId)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle()
  if (error) return { error: 'Não foi possível desligar.', status: 500 }
  if (!data) return { error: 'Este PC já não está ligado à tua conta.', status: 404 }
  return { ok: true }
}
