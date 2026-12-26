// App Vana Local (jogos ao vivo na rede local, sem internet): regras puras, sem I/O.
// Ver docs/VanaLocal.md e supabase-migration-app-local.sql.

import { isHiddenFromRanking } from '@/utils/ranking'

/** Versão da API /api/app-local. A app não envia nada se não souber falar esta versão. */
export const APP_LOCAL_API_VERSION = 1
/** Abaixo desta versão da app, o modo Oficial pede para atualizar (o Comunidade continua). */
export const APP_LOCAL_MIN_APP_VERSION = '0.2.0'
/** Ativação válida sem internet; cada pacote descarregado renova-a. */
export const APP_LOCAL_ACTIVATION_DAYS = 30
/** Validade do código curto mostrado na app. */
export const APP_LOCAL_CODE_TTL_MS = 10 * 60 * 1000
/** Diferença máxima entre a hora de um pedido assinado e a do servidor. */
export const APP_LOCAL_REQUEST_MAX_SKEW_MS = 5 * 60 * 1000
/** Máximo de códigos por confirmar ao mesmo tempo (trava contra abusos). */
export const APP_LOCAL_MAX_PENDING_CODES = 30

/** Os jogos que a app sabe hospedar (o VanaCoro fica de fora). */
export const APP_LOCAL_GAMES = ['vana-quest', 'vana-camp', 'vana-espada', 'vana-sketch', 'vana-words'] as const
export type AppLocalGame = (typeof APP_LOCAL_GAMES)[number]

// ── Código de ativação ───────────────────────────────────────────────

/** Sem I, O, 0 e 1 (confundem-se ao ler). 32 símbolos → sorteio sem enviesamento. */
export const ACTIVATION_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Código de 6 símbolos, guardado sem hífen (ex.: "QX7M4P"). */
export function generateActivationCode(randomBytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i++) code += ACTIVATION_CODE_ALPHABET[bytes[i] % ACTIVATION_CODE_ALPHABET.length]
  return code
}

/** "QX7M4P" → "QX7-M4P" (como aparece na app e no site). */
export function formatActivationCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code
}

/** O que a pessoa escreveu ("qx7 m4p", "QX7-M4P") → "QX7M4P", ou null se não for um código válido. */
export function normalizeActivationCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const code = input.toUpperCase().replace(/[\s-]/g, '')
  if (code.length !== 6) return null
  for (const ch of code) if (!ACTIVATION_CODE_ALPHABET.includes(ch)) return null
  return code
}

// ── Validação do que vem da app ──────────────────────────────────────

/** Nome do PC ("PC do Daniel"): espaços colapsados, 1–60 caracteres, sem controlos. */
export function sanitizeDeviceName(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const name = input.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60)
  return name.length > 0 ? name : null
}

/** Chave pública Ed25519: 32 bytes em base64. */
export function isValidPublicKey(input: unknown): input is string {
  if (typeof input !== 'string' || input.length > 64) return false
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input)) return false
  return base64ByteLength(input) === 32
}

function base64ByteLength(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return (b64.length * 3) / 4 - pad
}

/** Versão da app ("0.2.0"). Só números e pontos, até 20 caracteres. */
export function sanitizeAppVersion(input: unknown): string | null {
  return typeof input === 'string' && /^\d+(\.\d+){0,3}$/.test(input) && input.length <= 20 ? input : null
}

/** Compara versões "1.2.10" > "1.2.9". Devolve -1, 0 ou 1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

/** A hora de um pedido assinado está perto da do servidor? (evita repetir pedidos antigos) */
export function isFreshRequest(emitidoEm: unknown, nowMs: number): boolean {
  if (typeof emitidoEm !== 'string') return false
  const t = Date.parse(emitidoEm)
  return Number.isFinite(t) && Math.abs(nowMs - t) <= APP_LOCAL_REQUEST_MAX_SKEW_MS
}

// ── Dispositivos ─────────────────────────────────────────────────────

export type DeviceStatus = 'active' | 'expired' | 'revoked'

export function deviceStatus(d: { revoked_at: string | null; expires_at: string }, nowMs: number): DeviceStatus {
  if (d.revoked_at) return 'revoked'
  return Date.parse(d.expires_at) > nowMs ? 'active' : 'expired'
}

export const DEVICE_STATUS_LABELS: Record<DeviceStatus, string> = {
  active: 'Ativo',
  expired: 'Expirado',
  revoked: 'Revogado',
}

export function activationExpiry(nowMs: number): string {
  return new Date(nowMs + APP_LOCAL_ACTIVATION_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

// ── Contas ligadas a um PC ───────────────────────────────────────────

/**
 * Quem pode ligar a conta a um PC com a app Vana Local: coordenadores e dirigentes,
 * e desbravadores já investidos (para não haver contas fantasma ligadas à app).
 * Devolve null se pode, ou a frase a mostrar se não pode.
 */
export function appLocalLinkRefusal(p: { role: string | null; is_invested: boolean | null } | null): string | null {
  if (!p) return 'Completa primeiro o teu perfil no site.'
  if (p.role === 'coordenador' || p.role === 'dirigente') return null
  if (p.role === 'desbravador') return p.is_invested ? null : 'Para ligares a tua conta à app Vana Local tens de ser um desbravador investido.'
  return 'Esta conta não pode ser ligada à app Vana Local.'
}

// ── Pacote oficial ───────────────────────────────────────────────────

/**
 * Quem aparece na lista "Quem és tu?" da app: as regras do ranking (sem contas de
 * teste nem contas só com o email), mas com os coordenadores, porque também jogam.
 */
export function isPackMember(p: { role: string | null; full_name: string | null }): boolean {
  return (p.role === 'desbravador' || p.role === 'dirigente' || p.role === 'coordenador') && !isHiddenFromRanking(p.full_name)
}

/**
 * NÃO MUDAR: a app Vana Local (outro repositório) faz o mesmo; se diferir, as assinaturas falham.
 * JSON canónico: chaves ordenadas, sem espaços. É sobre este texto que se assina,
 * e a app verifica a assinatura sobre o texto tal como o recebe.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key]
      if (v !== undefined) out[key] = sortKeys(v)
    }
    return out
  }
  return value
}
