// Mudança de clube (supabase-migration-hub-transferencias.sql e -familia.sql). O Hub Nacional leva o pedido de um
// site para o outro; quem decide é a coordenação de cada clube, em Gestão → Hub Nacional.
// Sem React nem Supabase: só tipos e contas.

/** Página que a conta arquivada vê, em vez do site. */
export const FORMER_MEMBER_PATH = '/mudou-de-clube'

/** A pessoa mudou de clube e a conta ficou arquivada. */
export const isFormerMember = (profile: { role?: string | null } | null | undefined) => profile?.role === 'antigo'

/** Quem está no clube e quem já saiu. Separa-se aqui, e não na consulta: antes da migração, a base de dados não conhece 'antigo'. */
export function splitFormerMembers<T extends { role?: string | null }>(profiles: T[] | null | undefined): { active: T[]; former: T[] } {
  const active: T[] = []
  const former: T[] = []
  for (const p of profiles ?? []) (isFormerMember(p) ? former : active).push(p)
  return { active, former }
}

/** Só quem está no clube: para as listas onde se escolhe alguém. */
export const activeMembers = <T extends { role?: string | null }>(profiles: T[] | null | undefined): T[] => splitFormerMembers(profiles).active

// NÃO MUDAR: sem /oauth/, /login e /auth uma conta arquivada não consegue entrar no hub, e é por lá
// que a pessoa vê a mudança ou volta ao clube.
const OPEN_TO_FORMER = [FORMER_MEMBER_PATH, '/oauth', '/login', '/auth', '/api/hub', '/api/client-error', '/convites/sair', '/api/convites/sair', '/embed']

/** Uma conta arquivada pode abrir este caminho? */
export const openToFormerMember = (pathname: string) => OPEN_TO_FORMER.some((p) => pathname === p || pathname.startsWith(`${p}/`))

export type TransferState = 'por_decidir' | 'aceite' | 'recusada' | 'cancelada' | 'concluida' | 'desfeita'

export type TransferValues = { xp_total: number; xp_epoca: number; gold: number; gold_epoca: number }

/** Um pedido, como vem de hub_transferencias_painel(). */
export type ClubTransfer = {
  id: string
  /** O pedido do hub: uma família partilha o mesmo. Em falta: a migração das famílias ainda não correu. */
  grupo?: string
  papel?: 'adulto' | 'crianca' | null
  /** Nome de quem pediu, quando não é a própria pessoa (um adulto pela criança). */
  pedido_por?: string | null
  sentido: 'saida' | 'entrada'
  estado: TransferState
  nome: string
  classe: string | null
  outro_clube: string
  motivo: string | null
  criado_em: string
  decidido_em: string | null
  concluido_em: string | null
  user_id: string | null
  conta_nome: string | null
  conta_confirmada: boolean
  /** É o pedido de quem está a ver, ou da sua família: não o pode decidir. */
  proprio: boolean
  pendencias: { tipo: string; impede: boolean; aba: string; texto: string }[]
  valores: TransferValues | null
  /** XP da época já convertido pelos coeficientes (só nas entradas). */
  xp_convertido: number | null
  /** O que o Gold vale em descontos na loja, à taxa de agora (só nas entradas). */
  gold_eur: number | null
}

export type ClubTransfers = {
  gold_por_euro: number
  /** false: o clube está na primeira época e tem pontos de anos anteriores. */
  pode_receber: boolean
  pedidos: ClubTransfer[]
}

/** O pedido de quem tem a sessão, como vem de hub_transferencia_minha(). */
export type MyTransfer = { estado: TransferState; clube: string; site: string | null; concluido_em: string | null }

export const isOpenTransfer = (t: { estado: TransferState }) => t.estado === 'por_decidir' || t.estado === 'aceite'

/** Entrada aceite, com uma conta ligada cujo nome não bate certo. */
export const needsAccountCheck = (t: ClubTransfer) =>
  t.sentido === 'entrada' && t.estado === 'aceite' && !!t.user_id && !t.conta_confirmada

export const canLeave = (t: ClubTransfer) => !t.pendencias.some((p) => p.impede)

/** Junta as pessoas do mesmo pedido, pela ordem em que vieram. A coordenação decide o pedido inteiro. */
export function groupTransfers(pedidos: ClubTransfer[]): ClubTransfer[][] {
  const grupos = new Map<string, ClubTransfer[]>()
  for (const t of pedidos) {
    const chave = t.grupo ?? t.id
    grupos.set(chave, [...(grupos.get(chave) ?? []), t])
  }
  return [...grupos.values()]
}

/** O pedido está à espera da coordenação deste clube: por decidir, ou com uma conta por confirmar. */
export const waitsForClub = (g: ClubTransfer[]) => g.some((t) => t.estado === 'por_decidir' || needsAccountCheck(t))

/** «Ana, Rui e Eva». */
export const joinNames = (nomes: string[]) => (nomes.length < 2 ? nomes.join('') : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}`)

/** Nível com um total de XP (o mesmo do Painel). */
export const levelOf = (xp: number) => Math.floor(Math.max(0, xp) / 1000) + 1

/** XP total com que a pessoa fica no clube novo: o nível nunca desce. */
export const totalAfter = (t: ClubTransfer) => Math.max(t.valores?.xp_total ?? 0, t.xp_convertido ?? 0)

/** Resumo de um pedido fechado, para o histórico. */
export function historyLabel(t: ClubTransfer): string {
  const outro = t.outro_clube
  switch (t.estado) {
    case 'concluida': return t.sentido === 'saida' ? `Foi para ${outro}` : `Veio de ${outro}`
    case 'recusada': return t.sentido === 'saida' ? `Não foi para ${outro}: recusado` : `Não veio de ${outro}: recusado`
    case 'desfeita': return t.sentido === 'saida' ? `Ida para ${outro} desfeita` : `Vinda de ${outro} desfeita`
    default: return t.sentido === 'saida' ? `Ida para ${outro} cancelada` : `Vinda de ${outro} cancelada`
  }
}
