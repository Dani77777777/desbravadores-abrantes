import { CLUBE } from '@/clube.config'

// Que festividade está em curso, no fuso do clube. O cartão do Painel aparece e
// desaparece sozinho por estas datas. Só funções puras, sem nada do ecrã.

export type FestividadeId = 'natal' | 'ano-novo'
export type DesenhoId = 'belem' | 'neve' | 'coroa' | 'acampamento' | 'amanhecer' | 'insignia'

export interface Frase {
  texto: string
  ref?: string
}

export interface Festividade {
  id: FestividadeId
  nome: string
  /** Período no Painel, com os dois dias incluídos. O fim pode já ser no ano seguinte. */
  inicio: { mes: number; dia: number }
  fim: { mes: number; dia: number }
  desenhos: { id: DesenhoId; nome: string }[]
  frases: Frase[]
  emoji: string
  /** O que vai a seguir a «Feliz»: «Natal» ou o ano que entra. */
  titulo: (ano: number) => string
}

export const FESTIVIDADES: Festividade[] = [
  {
    id: 'natal',
    nome: 'Natal',
    inicio: { mes: 12, dia: 20 },
    fim: { mes: 12, dia: 26 },
    desenhos: [
      { id: 'belem', nome: 'Noite de Belém' },
      { id: 'neve', nome: 'Acampamento na neve' },
      { id: 'coroa', nome: 'Coroa bordada' },
    ],
    frases: [
      { texto: '«Um menino nos nasceu, um filho se nos deu.»', ref: 'Isaías 9:6' },
      { texto: '«Glória a Deus nas alturas, paz na terra.»', ref: 'Lucas 2:14' },
      { texto: 'Que a luz de Jesus encha a tua casa neste Natal!' },
    ],
    emoji: '🎄',
    titulo: () => 'Natal',
  },
  {
    id: 'ano-novo',
    nome: 'Ano Novo',
    inicio: { mes: 12, dia: 28 },
    fim: { mes: 1, dia: 3 },
    desenhos: [
      { id: 'acampamento', nome: 'Noite de acampamento' },
      { id: 'amanhecer', nome: 'Amanhecer' },
      { id: 'insignia', nome: 'Insígnia bordada' },
    ],
    frases: [
      { texto: '«O Senhor te abençoe e te guarde.»', ref: 'Números 6:24' },
      { texto: '«Até aqui nos ajudou o Senhor.»', ref: '1 Samuel 7:12' },
      { texto: 'Que seja um ano de aventura, amizade e fé!' },
    ],
    emoji: '🎆',
    titulo: (ano) => String(ano),
  },
]

function diaEmLisboa(agora: Date) {
  const [ano, mes, dia] = new Intl.DateTimeFormat('en-CA', { timeZone: CLUBE.fuso, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(agora)
    .split('-')
    .map(Number)
  return { ano, md: mes * 100 + dia }
}

const md = (d: { mes: number; dia: number }) => d.mes * 100 + d.dia
const atravessaOAno = (f: Festividade) => md(f.fim) < md(f.inicio)

function emCurso(f: Festividade, hoje: number) {
  return atravessaOAno(f) ? hoje >= md(f.inicio) || hoje <= md(f.fim) : hoje >= md(f.inicio) && hoje <= md(f.fim)
}

/** Todas as que estão em curso. Os períodos não se sobrepõem, por isso é no máximo uma. */
export function festividadesEm(agora: Date): Festividade[] {
  const { md: hoje } = diaEmLisboa(agora)
  return FESTIVIDADES.filter((f) => emCurso(f, hoje))
}

/** Festividade em curso, ou null fora das épocas. */
export function festividadeAtual(agora: Date = new Date()): Festividade | null {
  return festividadesEm(agora)[0] ?? null
}

/**
 * Ano da época em curso ou, fora dela, da próxima. Quando a época atravessa a passagem
 * de ano, é o ano que entra: 2027 tanto a 28/12/2026 como a 3/1/2027.
 */
export function anoDaFestividade(f: Festividade, agora: Date = new Date()): number {
  const { ano, md: hoje } = diaEmLisboa(agora)
  return hoje <= md(f.fim) ? ano : ano + 1
}

/** A que está em curso ou, fora das épocas, a próxima. É a que a Gestão abre. */
export function festividadeSeguinte(agora: Date = new Date()): Festividade {
  const { md: hoje } = diaEmLisboa(agora)
  const falta = (f: Festividade) => (md(f.inicio) - hoje + 1300) % 1300
  return festividadeAtual(agora) ?? [...FESTIVIDADES].sort((a, b) => falta(a) - falta(b))[0]
}

/** «Feliz Natal!» ou «Feliz 2027!» */
export const saudacao = (f: Festividade, ano: number) => `Feliz ${f.titulo(ano)}!`

/** Assinatura da imagem do clube. */
export const assinaturaDoClube = (f: Festividade, ano: number) => `Os ${CLUBE.nome} desejam-te um feliz ${f.titulo(ano)}!`

/** «Pereira» passa a «Família Pereira», mas «Família Pereira» e «Os Pereiras» ficam como estão. */
export function nomeDaFamilia(nome: string): string {
  const n = nome.trim()
  return /^(fam[ií]lias?|os|as)\s/i.test(n) ? n : `Família ${n}`
}

/** Mensagem que segue com a imagem, antes de a pessoa a mudar. */
export function mensagemPadrao(f: Festividade, ano: number, frase: Frase, assinatura: string): string {
  return [`${f.emoji} ${saudacao(f, ano)}`, frase.ref ? `${frase.texto} (${frase.ref})` : frase.texto, assinatura].filter(Boolean).join('\n\n')
}
