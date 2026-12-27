// =============================================
// Tabela de pontos: sugerir XP e Gold a partir do motivo escrito
// =============================================
// Sem IA nem chamadas a serviços: compara as palavras do motivo com a tabela de
// docs/Tabela-de-pontos.md (sinónimos, sem acentos e com tolerância a um erro de escrita).
// Só sugere; quem dá os pontos é que decide.
//
// NÃO MUDAR um valor só aqui: o points-guide.test.ts confirma que é igual ao da tabela do
// documento. O resumo no README muda-se também, à mão.

import { levenshtein } from '@/utils/vana-coro/normalize'
import { normalizeText } from '@/utils/text-normalization'

export type GuideLevel = 'menos' | 'normal' | 'mais'

/**
 * Como se reconhece uma regra. `all`: tem de haver uma palavra de CADA grupo.
 * Um termo é o começo de uma palavra ("arrum" apanha arrumar e arrumou); com "$" no fim é
 * a palavra inteira; com um espaço é uma expressão. Tudo sem acentos.
 */
interface GuidePattern {
  all: string[][]
  /** Desempate entre regras: por omissão, 10 por cada grupo. */
  weight?: number
  not?: string[]
}

export interface GuideRule {
  id: string
  /** Texto exato da primeira coluna da tabela no documento (sem negritos). */
  row: string
  label: string
  min: number
  xp: number
  max: number
  gold: number
  /** Aviso quando estes pontos costumam ser dados noutro sítio do site. */
  note?: string
  patterns: GuidePattern[]
}

const NOTE_EVENT = 'Se é a presença, marca-a no evento, para não pagar duas vezes.'
const NOTE_QR = 'Se usou o código no site, já recebeu estes pontos.'

const PRESENT = ['apresent', 'meditac', 'devocion', 'oracao', 'orou$', 'orar$', 'ensin', 'dirigiu$', 'dirigir$', 'explic', 'pregou$', 'pregar$', 'pregac', 'testemunh', 'palestr', 'cantou$', 'cantar$', 'louvor']
const HELP = ['ajud', 'arrum', 'montar$', 'montou$', 'montagem$', 'desmont', 'limp', 'lavar$', 'lavou$', 'carreg', 'prepar', 'colabor', 'organiz', 'varr', 'cozinhou$', 'cozinhar$']
const MEMORIZE = ['decorou$', 'decorar$', 'memoriz', 'recit', 'de cor']
const LONG_TEXT = ['passag', 'capitul', 'salmo', 'trecho', 'comprid', 'long']
const CONTEST = ['lugar', 'concurs', 'competi', 'torneio', 'prova$', 'desafio', 'gincana', 'equipa', 'jogo', 'classific']
const SERVICE = ['comunitar', 'comunidad', 'missionar', 'missao$', 'solidari', 'voluntari', 'banco alimentar', 'evangel', 'recolha']
const WHOLE_DAY = ['dia inteiro', 'todo o dia', 'o dia todo']
const TASK = ['tarefa']

export const GUIDE_RULES: GuideRule[] = [
  // Durante a reunião
  { id: 'material', row: 'Trazer a Bíblia e o material', label: 'Bíblia e material', min: 5, xp: 5, max: 5, gold: 0, patterns: [{ all: [['bibli', 'materia', 'cadern', 'lenco$']] }] },
  { id: 'uniforme', row: 'Uniforme completo e cuidado', label: 'Uniforme completo', min: 5, xp: 10, max: 10, gold: 0, patterns: [{ all: [['uniform', 'farda']], not: ['incomplet'] }] },
  {
    id: 'ajudar', row: 'Ajudar a montar ou a arrumar', label: 'Ajudar a montar ou a arrumar', min: 10, xp: 15, max: 25, gold: 5,
    patterns: [
      { all: [HELP], weight: 14 },
      { all: [['decorou$', 'decorar$', 'decorac', 'enfeit'], ['sala$', 'igrej', 'mesa', 'espaco', 'palco', 'festa']], weight: 22 },
    ],
  },
  {
    id: 'apresentar', row: 'Apresentar algo ao grupo (meditação, ensinar um nó)', label: 'Apresentar algo ao grupo', min: 15, xp: 25, max: 40, gold: 5,
    patterns: [{ all: [PRESENT], weight: 13 }, { all: [['leu$', 'ler$', 'leitura'], ['bibli', 'grupo', 'todos', 'igrej']] }],
  },
  {
    id: 'visita', row: 'Trazer uma visita pela primeira vez', label: 'Trazer uma visita', min: 20, xp: 25, max: 30, gold: 5,
    patterns: [
      { all: [['trouxe$', 'trazer$', 'convid'], ['visit', 'amig', 'coleg', 'primo$', 'prima$', 'vizinh', 'pessoa', 'convidad']] },
      { all: [['visitante', 'convidou$']] },
    ],
  },
  // Tarefas
  { id: 'tarefa-simples', row: 'Simples (menos de meia hora)', label: 'Tarefa simples', min: 5, xp: 10, max: 15, gold: 0, patterns: [{ all: [TASK], weight: 9 }, { all: [TASK, ['simples$', 'pequen', 'facil', 'rapid']] }] },
  { id: 'tarefa-media', row: 'Média (uma ou duas horas)', label: 'Tarefa média', min: 20, xp: 25, max: 40, gold: 5, patterns: [{ all: [TASK], weight: 8 }, { all: [TASK, ['media$', 'medio$', 'hora']] }] },
  { id: 'tarefa-grande', row: 'Grande (projeto de várias semanas)', label: 'Tarefa grande', min: 50, xp: 75, max: 100, gold: 15, patterns: [{ all: [TASK], weight: 7 }, { all: [TASK, ['grande', 'semanas$', 'dificil']] }, { all: [['projeto', 'projecto']] }] },
  // Aprender e crescer
  { id: 'versiculo', row: 'Decorar um versículo', label: 'Decorar um versículo', min: 5, xp: 10, max: 15, gold: 0, patterns: [{ all: [MEMORIZE], weight: 11 }, { all: [['versicul']] }, { all: [MEMORIZE, ['versicul']] }] },
  { id: 'passagem', row: 'Decorar uma passagem comprida', label: 'Decorar uma passagem comprida', min: 20, xp: 25, max: 40, gold: 5, patterns: [{ all: [MEMORIZE, LONG_TEXT], weight: 25 }] },
  { id: 'insignia', row: 'Concluir uma insígnia ou especialidade', label: 'Insígnia ou especialidade', min: 40, xp: 50, max: 75, gold: 10, patterns: [{ all: [['insign', 'especialid', 'distintiv']], weight: 15 }] },
  { id: 'investidura', row: 'Ser investido na sua classe', label: 'Investidura na classe', min: 100, xp: 150, max: 200, gold: 30, patterns: [{ all: [['investid']], weight: 13 }] },
  // Concursos
  {
    id: 'lugar-1', row: '1.º', label: '1.º lugar', min: 20, xp: 30, max: 50, gold: 10,
    patterns: [{ all: [['primeiro$', 'primeira$'], CONTEST] }, { all: [['ganhou$', 'ganhar$', 'venceu$', 'vencer$', 'vencedor', 'campe'], CONTEST], not: ['segund', 'terceir'] }, { all: [['vencedor']], not: ['segund', 'terceir'] }],
  },
  { id: 'lugar-2', row: '2.º', label: '2.º lugar', min: 15, xp: 20, max: 30, gold: 5, patterns: [{ all: [['segundo$', 'segunda$'], CONTEST], not: ['segundo o ', 'segundo a '] }] },
  { id: 'lugar-3', row: '3.º', label: '3.º lugar', min: 5, xp: 10, max: 20, gold: 0, patterns: [{ all: [['terceiro$', 'terceira$'], CONTEST] }] },
  // QR codes, ideias e perguntas
  { id: 'qr-pergunta', row: 'QR code com pergunta', label: 'QR code com pergunta', min: 10, xp: 15, max: 20, gold: 0, note: NOTE_QR, patterns: [{ all: [['qr$'], ['pergunta', 'respond']] }] },
  { id: 'qr', row: 'QR code simples', label: 'QR code', min: 5, xp: 10, max: 15, gold: 0, note: NOTE_QR, patterns: [{ all: [['qr$']] }] },
  { id: 'caca-tesouro', row: 'Caça ao tesouro (soma de todos os códigos)', label: 'Caça ao tesouro (tudo somado)', min: 30, xp: 50, max: 60, gold: 10, note: NOTE_QR, patterns: [{ all: [['tesouro']], weight: 21 }] },
  { id: 'inquerito', row: 'Responder a um inquérito', label: 'Responder a um inquérito', min: 0, xp: 5, max: 10, gold: 0, note: 'Se respondeu no site, já recebeu estes pontos.', patterns: [{ all: [['inquerit', 'questionari']] }] },
  { id: 'quest', row: 'VanaQuest sugerida e aprovada', label: 'VanaQuest sugerida', min: 30, xp: 50, max: 100, gold: 0, note: 'Ao aprovar a quest, o site já dá o XP ao autor.', patterns: [{ all: [['vanaquest', 'quest$', 'quiz'], ['suger', 'sugest', 'criou$', 'criar$', 'aprovad', 'escrev']], weight: 25 }] },
  { id: 'sugestao', row: 'Sugestão que o clube vai usar', label: 'Boa sugestão', min: 15, xp: 25, max: 50, gold: 5, note: 'Se veio da Caixa de sugestões, premeia-a lá.', patterns: [{ all: [['sugest', 'sugeri', 'ideia']] }] },
  { id: 'sorteio', row: 'Prémio do sorteio da Pergunta da Semana', label: 'Prémio de sorteio', min: 25, xp: 50, max: 100, gold: 10, note: 'O Sorteador das Ferramentas já dá os pontos.', patterns: [{ all: [['sorteio', 'sortead']] }] },
  // Presenças: dão-se no evento, por isso só ganham quando não há mais nada no motivo
  { id: 'servico-dia', row: 'Serviço à comunidade ou missionário, dia inteiro', label: 'Serviço, dia inteiro', min: 120, xp: 150, max: 180, gold: 30, note: NOTE_EVENT, patterns: [{ all: [SERVICE, WHOLE_DAY], weight: 24 }] },
  { id: 'servico', row: 'Serviço à comunidade ou missionário, meio dia', label: 'Serviço, meio dia', min: 80, xp: 100, max: 120, gold: 20, note: NOTE_EVENT, patterns: [{ all: [SERVICE], weight: 12 }] },
  { id: 'acampamento', row: 'Acampamento, por cada dia', label: 'Acampamento', min: 80, xp: 100, max: 120, gold: 20, note: NOTE_EVENT, patterns: [{ all: [['acampament', 'acampar$', 'acampou$']], weight: 5 }] },
  { id: 'dia-inteiro', row: 'Atividade de dia inteiro (caminhada, convívio)', label: 'Atividade de dia inteiro', min: 80, xp: 100, max: 120, gold: 20, note: NOTE_EVENT, patterns: [{ all: [['caminhada', 'convivio', ...WHOLE_DAY]], weight: 4 }] },
  { id: 'meio-dia', row: 'Atividade de meio dia (passeio, visita)', label: 'Atividade de meio dia', min: 60, xp: 75, max: 90, gold: 15, note: NOTE_EVENT, patterns: [{ all: [['passeio', 'museu', 'visita$', 'meio dia']], weight: 3 }] },
  { id: 'online', row: 'Encontro online', label: 'Encontro online', min: 20, xp: 30, max: 40, gold: 5, note: NOTE_EVENT, patterns: [{ all: [['online$', 'zoom$', 'videochamad']], weight: 3 }] },
  { id: 'reuniao', row: 'Reunião normal (até 3 h)', label: 'Reunião normal', min: 40, xp: 50, max: 60, gold: 10, note: NOTE_EVENT, patterns: [{ all: [['reuniao', 'reunioes']], weight: 2 }] },
]

/** Teto de um acampamento inteiro (docs/Tabela-de-pontos.md, ponto 5). */
export const CAMP_MAX_XP = 400
export const CAMP_MAX_GOLD = 80

// Quando dar mais ou menos (docs/Tabela-de-pontos.md, ponto 3). Na dúvida, normal.
const MORE_WORDS = ['iniciativ', 'chuva', 'dificil', 'dificuldad', 'sozinh', 'sem ninguem pedir', 'sem lhe pedirem', 'a noite toda']
const LESS_WORDS = ['um pouco', 'um bocad', 'uma parte', 'metade', 'com ajuda', 'com muita ajuda']

const NUMBERS: Record<string, number> = { um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 }

export interface GuideSuggestion {
  id: string
  label: string
  min: number
  xp: number
  max: number
  gold: number
  /** O valor que as palavras do motivo pedem (quase sempre o normal). */
  level: GuideLevel
  note?: string
}

export interface GuideResult {
  suggestions: GuideSuggestion[]
  /** Quando o motivo junta coisas diferentes ("uniforme e Bíblia"): a soma dos valores sugeridos. */
  total: { xp: number; gold: number; count: number } | null
  /** Motivos que não devem dar pontos à mão. */
  warning: string | null
}

const MAX_SUGGESTIONS = 3

/** Minúsculas, sem acentos, e "2.º" ou "2o" escrito por extenso. */
function clean(text: string): string {
  return normalizeText(text)
    .replace(/(^|[^\d])([123])\.?(?:\s*[ºª°]|[oa](?![a-z]))/g, (_, before: string, n: string) => `${before} ${['primeiro', 'segundo', 'terceiro'][Number(n) - 1]} `)
    .replace(/[^a-z0-9,;+]+/g, ' ')
    .trim()
}

/** Palavras que contam: tira o que vem negado ("sem uniforme", "não trouxe a Bíblia"). */
function wordsOf(part: string): string[] {
  const out: string[] = []
  let skip = 0
  for (const w of part.split(/[^a-z0-9]+/).filter(Boolean)) {
    if (w === 'nao' || w === 'esqueceu') skip = 3
    else if (w === 'sem') skip = 1
    else if (skip > 0) skip--
    else out.push(w)
  }
  return out
}

function hasTerm(term: string, words: string[], text: string): boolean {
  if (term.includes(' ')) return ` ${text} `.includes(` ${term}`)
  if (term.endsWith('$')) return words.includes(term.slice(0, -1))
  return words.some((w) => {
    if (w.startsWith(term)) return true
    // Um erro de escrita, só em começos compridos e com a primeira letra certa.
    return term.length >= 6 && w[0] === term[0] && [term.length - 1, term.length, term.length + 1].some((n) => w.length >= n && levenshtein(w.slice(0, n), term) === 1)
  })
}

function ruleScore(rule: GuideRule, words: string[], text: string): number {
  let best = 0
  for (const p of rule.patterns) {
    if (p.not?.some((t) => hasTerm(t, words, text))) continue
    if (p.all.every((group) => group.some((t) => hasTerm(t, words, text)))) best = Math.max(best, p.weight ?? p.all.length * 10)
  }
  return best
}

/** "3 dias", "dois dias" ou "fim de semana" → número de dias (1 se não disser). */
function daysIn(text: string): number {
  const m = text.match(/\b(\d{1,2}|[a-z]+) dias\b/)
  const n = m ? (/^\d/.test(m[1]) ? Number(m[1]) : NUMBERS[m[1]]) : undefined
  if (n && n >= 1) return n
  return /\bfim de semana\b/.test(text) ? 2 : 1
}

function toSuggestion(rule: GuideRule, text: string, level: GuideLevel): GuideSuggestion {
  const base = { id: rule.id, label: rule.label, min: rule.min, xp: rule.xp, max: rule.max, gold: rule.gold, level, note: rule.note }
  if (rule.id !== 'acampamento') return base
  const days = daysIn(text)
  const cap = (n: number) => Math.min(CAMP_MAX_XP, n * days)
  return {
    ...base,
    label: days === 1 ? 'Acampamento, 1 dia' : `Acampamento, ${days} dias`,
    min: cap(rule.min), xp: cap(rule.xp), max: cap(rule.max), gold: Math.min(CAMP_MAX_GOLD, rule.gold * days),
  }
}

/** O XP de uma sugestão no nível pedido. O Gold é o mesmo nos três. */
export function xpAt(s: Pick<GuideSuggestion, 'min' | 'xp' | 'max'>, level: GuideLevel): number {
  return level === 'menos' ? s.min : level === 'mais' ? s.max : s.xp
}

function warningFor(words: string[], text: string): string | null {
  if (hasTerm('quota', words, text) || hasTerm('inscri', words, text)) {
    return 'Pagar quotas ou inscrições não dá pontos.'
  }
  if (words.some((w) => w.startsWith('vana') || w === 'vantur')) return 'Os jogos do site já dão os seus pontos.'
  return null
}

/** Sugestões para um motivo, da mais provável para a menos provável. */
export function suggestPoints(reason: string): GuideResult {
  const none: GuideResult = { suggestions: [], total: null, warning: null }
  const text = clean(reason)
  if (text.length < 2) return none

  const words = wordsOf(text)
  const rank = (ws: string[], t: string) =>
    GUIDE_RULES.map((rule) => ({ rule, score: ruleScore(rule, ws, t) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)

  let ranked = rank(words, text)
  const quest = ranked.find((r) => r.rule.id === 'quest')
  const warning = quest ? null : warningFor(words, text)
  if (warning) return { ...none, warning }

  // Uma tarefa com tamanho ("tarefa grande") já não mostra os outros dois.
  const sized = ranked.find((r) => r.rule.id.startsWith('tarefa-') && r.score >= 10)
  if (sized) ranked = ranked.filter((r) => r === sized || !r.rule.id.startsWith('tarefa-'))
  // As presenças só interessam se o motivo não disser mais nada.
  if (ranked.some((r) => r.score > 5)) ranked = ranked.filter((r) => r.score > 5)

  const level: GuideLevel = LESS_WORDS.some((t) => hasTerm(t, words, text)) ? 'menos' : MORE_WORDS.some((t) => hasTerm(t, words, text)) ? 'mais' : 'normal'

  // Coisas diferentes ligadas por "e", vírgula ou "+": a melhor de cada parte.
  const parts = text.split(/\s*[,;+]\s*|\s+e\s+/).filter(Boolean)
  const perPart: GuideRule[] = []
  for (const part of parts) {
    const best = rank(wordsOf(part), part)[0]
    if (best && ranked.some((r) => r.rule === best.rule) && !perPart.includes(best.rule)) perPart.push(best.rule)
  }

  const ordered = perPart.length > 1 ? [...perPart, ...ranked.map((r) => r.rule).filter((r) => !perPart.includes(r))] : ranked.map((r) => r.rule)
  const shown = Math.max(MAX_SUGGESTIONS, perPart.length > 1 ? perPart.length : 0)
  const suggestions = ordered.slice(0, shown).map((r) => toSuggestion(r, text, level))

  const summed = perPart.length > 1 ? suggestions.slice(0, perPart.length) : []
  const total = summed.length > 1
    ? { xp: summed.reduce((n, s) => n + xpAt(s, s.level), 0), gold: summed.reduce((n, s) => n + s.gold, 0), count: summed.length }
    : null

  return { suggestions, total, warning: null }
}
