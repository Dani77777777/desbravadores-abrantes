// =============================================
// Cofre — registo do dinheiro do clube (docs/Cofre.md)
//
// Regra: os euros nunca se somam como floats. Tudo passa a CÊNTIMOS INTEIROS
// logo à entrada (o Supabase devolve numeric como string ou number) e só volta
// a euros para mostrar (formatCents) ou para enviar a uma RPC (centsToParam).
// =============================================

import { formatEur } from './store-economy'

export type PaymentMethod = 'numerario' | 'mbway' | 'transferencia'
export type CashMovementKind =
  | 'venda' | 'reembolso' | 'entrada_outra' | 'despesa' | 'estorno' | 'abertura'
  | 'passagem_saida' | 'passagem_entrada' | 'pagamento_fornecedor' | 'sobra_fornecedor'
  // supabase-migration-cofre-quotas.sql
  | 'quota' | 'donativo' | 'juros'
  // supabase-migration-cofre-contribuicoes.sql
  | 'contribuicao'
  // supabase-migration-cofre-inscricoes.sql
  | 'inscricao'

/** De quem é o dinheiro: do clube, ou para o fornecedor de uma pré-venda (product_id). */
export type CashPool = 'clube' | 'fornecedor'

export interface CashMovement {
  id: string
  created_at: string
  occurred_on: string
  kind: CashMovementKind
  amount_eur: number | string
  method: PaymentMethod
  holder_id: string
  purchase_id: string | null
  description: string
  receipt_path: string | null
  created_by: string
  reverses_id: string | null
  // supabase-migration-store-preorder-costs.sql (antes dela não existem: conta como 'clube')
  pool?: CashPool
  product_id?: string | null
  transfer_id?: string | null
  // supabase-migration-cofre-quotas.sql
  quota_payment_id?: string | null
}

export interface HolderBalance {
  holder_id: string
  full_name: string | null
  avatar_url: string | null
  em_mao_eur: number | string
  em_numerario_eur: number | string
  na_conta_eur: number | string
  para_fornecedor_eur?: number | string
  ultimo_movimento: string | null
}

export type TransferStatus = 'pendente' | 'confirmada' | 'cancelada'

export interface CofreTransfer {
  id: string
  created_at: string
  created_by: string
  from_holder: string
  from_method: PaymentMethod
  to_holder: string
  to_method: PaymentMethod
  amount_eur: number | string
  pool: CashPool
  product_id: string | null
  note: string | null
  status: TransferStatus
}

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  numerario: 'Numerário',
  mbway: 'MB Way',
  transferencia: 'Transferência',
}

export const PAYMENT_METHODS: PaymentMethod[] = ['numerario', 'mbway', 'transferencia']

export const KIND_LABELS: Record<CashMovementKind, string> = {
  venda: 'Venda da loja',
  reembolso: 'Reembolso',
  entrada_outra: 'Outra entrada',
  despesa: 'Despesa',
  estorno: 'Estorno',
  abertura: 'Contagem inicial',
  passagem_saida: 'Passagem (saiu)',
  passagem_entrada: 'Passagem (entrou)',
  pagamento_fornecedor: 'Pago ao fornecedor',
  sobra_fornecedor: 'Sobra do fornecedor',
  quota: 'Quotas',
  contribuicao: 'Contribuições',
  inscricao: 'Inscrições',
  donativo: 'Donativo',
  juros: 'Juros',
}

/** Tipos para que uma "Outra entrada" (ou um donativo / juros) pode mudar (cofre_reclassify). */
export const RECLASSIFIABLE_KINDS: CashMovementKind[] = ['entrada_outra', 'donativo', 'juros']

/** Passagens: o dinheiro só muda de mãos, não entra nem sai do clube. */
export const isTransferKind = (k: CashMovementKind) => k === 'passagem_saida' || k === 'passagem_entrada'

export const poolOf = (m: Pick<CashMovement, 'pool'>): CashPool => m.pool ?? 'clube'

/** Euros (string ou number vindos da BD) → cêntimos inteiros. */
export function toCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

/** Cêntimos → "12,50 €". */
export const formatCents = (cents: number) => formatEur(cents / 100)

/** Cêntimos → valor para enviar a uma RPC numeric ("12.50"), sem floats pelo meio. */
export function centsToParam(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(cents))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/**
 * O que a pessoa escreve ("12,5", "12.50", "1 234,56 €") → cêntimos, ou null se não for
 * um valor válido maior que zero. Aceita vírgula ou ponto como separador decimal.
 */
export function parseEurInput(raw: string): number | null {
  let s = raw.replace(/[€\s]/g, '')
  if (!s) return null
  // "1.234,56" → separador decimal é o último , ou .
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  const decimalAt = Math.max(lastComma, lastDot)
  if (decimalAt >= 0 && s.length - decimalAt - 1 <= 2) {
    s = s.slice(0, decimalAt).replace(/[.,]/g, '') + '.' + s.slice(decimalAt + 1)
  } else {
    s = s.replace(/[.,]/g, '')
  }
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null
  const [int, dec = ''] = s.split('.')
  const cents = Number(int) * 100 + Number(dec.padEnd(2, '0'))
  return cents > 0 ? cents : null
}

/** NÃO MUDAR sem mudar o SQL: sinal de um movimento no "em mão", igual a public.cofre_sign. */
export function movementSign(kind: CashMovementKind, reversedKind?: CashMovementKind | null): number {
  const base = (k: CashMovementKind | null | undefined) =>
    k === 'venda' || k === 'entrada_outra' || k === 'abertura' || k === 'passagem_entrada' || k === 'sobra_fornecedor'
      || k === 'quota' || k === 'contribuicao' || k === 'inscricao' || k === 'donativo' || k === 'juros' ? 1
      : k === 'reembolso' || k === 'despesa' || k === 'passagem_saida' || k === 'pagamento_fornecedor' ? -1
        : 0
  return kind === 'estorno' ? 0 - base(reversedKind) : base(kind)
}

/** Cêntimos com sinal de cada movimento (o estorno precisa do movimento que anula). */
export function signedCents(movement: CashMovement, byId: Map<string, CashMovement>): number {
  const reversed = movement.reverses_id ? byId.get(movement.reverses_id)?.kind : null
  return movementSign(movement.kind, reversed) * toCents(movement.amount_eur)
}

export interface CofreTotals {
  inCents: number
  outCents: number
  byKind: Record<CashMovementKind, number>
}

/**
 * Entradas, saídas e totais por tipo (com sinal) do dinheiro DO CLUBE: o dinheiro
 * para o fornecedor das pré-vendas fica de fora, e as passagens (e os seus
 * estornos) não contam como entradas nem saídas, só mudam o dinheiro de mãos.
 */
export function summarize(movements: CashMovement[], byId: Map<string, CashMovement>): CofreTotals {
  const byKind = Object.fromEntries(Object.keys(KIND_LABELS).map(k => [k, 0])) as Record<CashMovementKind, number>
  let inCents = 0
  let outCents = 0
  for (const m of movements) {
    if (poolOf(m) !== 'clube') continue
    const c = signedCents(m, byId)
    byKind[m.kind] += c
    if (isTransferKind(m.kind)) continue
    if (c > 0) inCents += c
    else outCents += -c
  }
  return { inCents, outCents, byKind }
}

/**
 * Dinheiro para o fornecedor de cada pré-venda, por coordenador (cêntimos com
 * sinal). Depois de "Encomendado" o responsável fica negativo enquanto os
 * outros ainda lhe têm de passar o que receberam.
 */
export function supplierHoldings(movements: CashMovement[], byId: Map<string, CashMovement>): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  for (const m of movements) {
    if (poolOf(m) !== 'fornecedor' || !m.product_id) continue
    const byHolder = out.get(m.product_id) ?? new Map<string, number>()
    byHolder.set(m.holder_id, (byHolder.get(m.holder_id) ?? 0) + signedCents(m, byId))
    out.set(m.product_id, byHolder)
  }
  return out
}

// ── Períodos (datas de Lisboa, YYYY-MM-DD) ──────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')

/** Primeiro e último dia do mês de `date` (YYYY-MM-DD), com `offset` meses. */
export function monthRange(date: string, offset = 0): { from: string; to: string } {
  const [y, m] = date.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + offset, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0))
  const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  return { from: fmt(first), to: fmt(last) }
}

export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

/** "2026-11-04" → "04/11/2026" */
export const formatDay = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

/** Nome legível de um período: "novembro de 2026" ou "01/10/2026 a 15/11/2026". */
export function periodLabel(from: string, to: string): string {
  const whole = monthRange(from)
  if (whole.from === from && whole.to === to) {
    const [y, m] = from.split('-').map(Number)
    return `${MONTHS[m - 1]} de ${y}`
  }
  return `${formatDay(from)} a ${formatDay(to)}`
}

/** Há quantos dias (texto curto) a partir de um timestamp. */
export function sinceLabel(iso: string | null, now = Date.now()): string {
  if (!iso) return '—'
  const days = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000))
  return days === 0 ? 'hoje' : days === 1 ? 'há 1 dia' : `há ${days} dias`
}

// ── Comprovativos ───────────────────────────────────────────────────────────

export const RECEIPT_BUCKET = 'cofre-comprovativos'
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024
export const RECEIPT_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
}
