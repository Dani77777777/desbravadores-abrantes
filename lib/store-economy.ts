// Shared economy helpers for the store: turns real club data (member gold
// balances, finished-event rewards, XP levels) into fair price/level guidance.
// Used by the admin Overview panel and the product creation dialog.

// Colunas de store_products que o browser pode ler: todas menos cost_price
// (escondida por permissões de coluna; ver supabase-migration-store-security-fix.sql).
// select('*') falha com "permission denied". Coluna nova na tabela = acrescentar aqui
// e voltar a correr o bloco de permissões da migração.
export const STORE_PRODUCT_COLUMNS =
  'id, name, description, price, type, stock, image_url, restrictions, is_active, min_level, created_at, updated_at, price_eur, max_discount_percent, is_preorder, preorder_deadline, ordered_at'

export interface PriceTier {
  key: string
  label: string
  value: number
  dot: string
  text: string
}

export interface LevelBucket {
  lvl: number
  label: string
  count: number
  atOrAbove: number
}

export interface StoreEconomy {
  goldN: number
  totalGold: number
  avgGold: number
  medianGold: number
  richestGold: number
  avgGoldPerEvent: number
  monthlyIncome: number
  weeklyIncome: number
  percentileGold: (p: number) => number
  affordCount: (price: number) => number
  weeksToSave: (price: number) => number | null
  priceTiers: PriceTier[]
  levelOf: (xp: number) => number
  levelBuckets: LevelBucket[]
  atOrAboveLevel: (lvl: number) => number
  maxBucket: number
}

const LEVEL_CAP = 5

// Nível = floor(XP/1000) + 1 — toda a gente registada começa no Nível 1.
// Assim, um artigo com min_level = 1 significa "qualquer membro registado"
// (convidados não têm nível). Igual em toda a app e no RPC process_purchase.
export const levelOf = (xp: number) => Math.floor((xp || 0) / 1000) + 1

// ---------------------------------------------------------------------------
// Loja V2 — preços fixos em € + Gold como desconto a taxa dinâmica.
// A taxa (gold por €) vem do RPC get_gold_rate_info e sobe/desce com o Gold
// em circulação no clube: o de desbravadores e dirigentes (cargo real), visíveis
// no ranking e com movimentos no points_log nos últimos 90 dias. Esse total
// (GoldRateInfo.total_gold) é o único a mostrar como "Gold em circulação".
// ---------------------------------------------------------------------------

export interface GoldRateInfo {
  gold_per_euro: number
  total_gold: number
  base_gold_per_euro: number
  reference_total_gold: number
  multiplier: number
}

export const formatEur = (value: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(value || 0)

// Desconto máximo em € de um artigo (preço fixo × % máxima), em cêntimos certos.
export const maxDiscountEur = (product: { price_eur?: number; max_discount_percent?: number }) =>
  Math.round((product.price_eur || 0) * (product.max_discount_percent || 0)) / 100

// Quanto Gold custa um desconto em € à taxa atual (arredondado para cima, como no servidor).
export const goldCostFor = (discountEur: number, goldPerEuro: number) =>
  Math.ceil((discountEur || 0) * (goldPerEuro || 1))

// Máximo que ESTE utilizador consegue descontar: limitado pelo artigo e pelo seu Gold.
export const userMaxDiscountEur = (
  product: { price_eur?: number; max_discount_percent?: number },
  userGold: number,
  goldPerEuro: number,
) => {
  const productMax = maxDiscountEur(product)
  const affordable = Math.floor(((userGold || 0) / (goldPerEuro || 1)) * 100) / 100
  return Math.max(0, Math.min(productMax, affordable))
}

// ---------------------------------------------------------------------------
// Artigos por encomenda — sem stock, reservas até ao prazo; a direção encomenda
// depois as unidades reservadas. O servidor (process_purchase) valida o prazo.
// ---------------------------------------------------------------------------

// Depois de "Encomendado" (ordered_at) já não se reserva, mesmo sem prazo.
export const isPreorderOpen = (product: { is_preorder?: boolean; preorder_deadline?: string | null; ordered_at?: string | null }) =>
  !!product.is_preorder && !product.ordered_at && (!product.preorder_deadline || new Date(product.preorder_deadline).getTime() > Date.now())

export const formatDeadline = (deadline: string) =>
  new Date(deadline).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })

// O prazo é escolhido como dia: fecha às 23:59 (hora local) desse dia.
export const deadlineFromDateInput = (date: string) => new Date(`${date}T23:59:59`).toISOString()

export const dateInputFromDeadline = (deadline: string | null | undefined) => {
  if (!deadline) return ''
  const d = new Date(deadline)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function computeStoreEconomy(members: any[], events: any[]): StoreEconomy {
  // Gold distribution (current balances) → suggests fair price points.
  const sortedGold = members.map(m => m.current_gold || 0).sort((a, b) => a - b)
  const goldN = sortedGold.length
  const totalGold = sortedGold.reduce((acc, g) => acc + g, 0)

  const percentileGold = (p: number) => {
    if (goldN === 0) return 0
    const idx = Math.min(goldN - 1, Math.max(0, Math.round((p / 100) * (goldN - 1))))
    return sortedGold[idx]
  }
  const avgGold = goldN > 0 ? Math.round(totalGold / goldN) : 0
  const medianGold = percentileGold(50)
  const richestGold = goldN > 0 ? sortedGold[goldN - 1] : 0
  const affordCount = (price: number) => sortedGold.filter(g => g >= price).length

  // Earning rate → how long it takes to save up for an item.
  const finishedEvents = events.filter(e => e.is_finished)
  const avgGoldPerEvent = finishedEvents.length > 0
    ? Math.round(finishedEvents.reduce((acc, e) => acc + (e.gold_reward || 0), 0) / finishedEvents.length)
    : 0
  const last30 = new Date(); last30.setDate(last30.getDate() - 30)
  const monthlyIncome = finishedEvents
    .filter(e => new Date(e.start_at) >= last30)
    .reduce((acc, e) => acc + (e.gold_reward || 0), 0)
  const weeklyIncome = monthlyIncome / 4
  const weeksToSave = (price: number) => (weeklyIncome > 0 ? Math.max(1, Math.ceil(price / weeklyIncome)) : null)

  // Suggested price tiers (priced at a percentile → that % roughly can't afford it).
  const priceTiers: PriceTier[] = [
    { key: 'acessivel', label: 'Acessível', value: percentileGold(25), dot: 'bg-emerald-500', text: 'text-emerald-600' },
    { key: 'equilibrado', label: 'Equilibrado', value: percentileGold(50), dot: 'bg-blue-500', text: 'text-blue-600' },
    { key: 'premium', label: 'Premium', value: percentileGold(75), dot: 'bg-amber-500', text: 'text-amber-600' },
    { key: 'exclusivo', label: 'Exclusivo', value: percentileGold(90), dot: 'bg-rose-500', text: 'text-rose-600' },
  ]

  // Level distribution → informs the "nível mínimo" of an item.
  const memberLevels = members.map(m => levelOf(m.total_xp))
  const atOrAboveLevel = (lvl: number) => memberLevels.filter(l => l >= lvl).length
  const levelBuckets: LevelBucket[] = Array.from({ length: LEVEL_CAP }, (_, i) => {
    const lvl = i + 1
    const isLast = lvl === LEVEL_CAP
    const count = memberLevels.filter(l => (isLast ? l >= lvl : l === lvl)).length
    return { lvl, label: isLast ? `${lvl}+` : `${lvl}`, count, atOrAbove: atOrAboveLevel(lvl) }
  })
  const maxBucket = Math.max(1, ...levelBuckets.map(b => b.count))

  return {
    goldN, totalGold, avgGold, medianGold, richestGold,
    avgGoldPerEvent, monthlyIncome, weeklyIncome,
    percentileGold, affordCount, weeksToSave, priceTiers,
    levelOf, levelBuckets, atOrAboveLevel, maxBucket,
  }
}

// ---------------------------------------------------------------------------
// Cancelar a própria encomenda (engano) — enquanto não houver dinheiro envolvido:
// por pagar, ou paga só com Gold e ainda por entregar. Igual a cancel_my_purchase.
// ---------------------------------------------------------------------------

export const canSelfCancel = (purchase: { status?: string; paid_at?: string | null; amount_due_eur?: number | string | null; gift_delivered?: number | null }) =>
  purchase.status === 'pending' && !purchase.gift_delivered && (!purchase.paid_at || Number(purchase.amount_due_eur || 0) <= 0)
