// Sugestões de VanaQuests (Fase 6 do Vana Local): regras puras, partilhadas pela página
// "Sugerir uma VanaQuest", pela app Vana Local ("Enviar ao clube") e pela revisão na Gestão.
// Os limites dos campos são os da app (src/main/content.ts → sanitizeQuestion).

import { normalizeVanaQuestThemeId } from '@/components/vana-quest/themes'

export const SUGGESTION_MAX_QUESTIONS = 50
/** Sugestões por rever ao mesmo tempo, por membro (evita encher a Gestão). */
export const SUGGESTION_MAX_PENDING = 5
/** XP proposto ao aprovar (quem aprova pode mudar: 0 a SUGGESTION_MAX_XP). */
export const SUGGESTION_DEFAULT_XP = 50
export const SUGGESTION_MAX_XP = 500

export interface SuggestedQuestion {
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_option: 'A' | 'B' | 'C' | 'D'
  explanation: string | null
  time_seconds: number
  points_multiplier: number
}

export interface SuggestedQuest {
  title: string
  description: string | null
  theme: string
  questions: SuggestedQuestion[]
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * Quem pode sugerir: coordenação, dirigentes e desbravadores investidos
 * (a mesma regra das contas ligadas à app). Devolve null se pode, ou a frase a mostrar.
 */
export function suggestionRefusal(p: { role: string | null; is_invested: boolean | null } | null): string | null {
  if (!p) return 'Completa primeiro o teu perfil no site.'
  if (p.role === 'coordenador' || p.role === 'dirigente') return null
  if (p.role === 'desbravador') return p.is_invested ? null : 'Só os desbravadores investidos podem sugerir VanaQuests.'
  return 'Esta conta não pode sugerir VanaQuests.'
}

/** Valida uma pergunta. Lança um Error com a frase a mostrar. */
export function sanitizeSuggestedQuestion(input: unknown, n: number): SuggestedQuestion {
  const q = (input ?? {}) as Record<string, unknown>
  const correct = String(q.correct_option ?? '').toUpperCase()
  const time = parseInt(String(q.time_seconds ?? ''), 10) || 20
  const mult = parseInt(String(q.points_multiplier ?? ''), 10) || 1
  const out: SuggestedQuestion = {
    question_text: text(q.question_text, 300),
    option_a: text(q.option_a, 120),
    option_b: text(q.option_b, 120),
    option_c: text(q.option_c, 120),
    option_d: text(q.option_d, 120),
    correct_option: (['A', 'B', 'C', 'D'].includes(correct) ? correct : 'A') as SuggestedQuestion['correct_option'],
    explanation: text(q.explanation, 500) || null,
    time_seconds: Math.min(120, Math.max(5, time)),
    points_multiplier: Math.min(3, Math.max(1, mult)),
  }
  if (!['A', 'B', 'C', 'D'].includes(correct)) throw new Error(`Pergunta ${n}: escolhe a opção certa.`)
  if (!out.question_text) throw new Error(`Pergunta ${n}: falta o texto da pergunta.`)
  if (!out.option_a || !out.option_b || !out.option_c || !out.option_d) throw new Error(`Pergunta ${n}: preenche as quatro opções.`)
  return out
}

/** Valida a quest inteira (da página do site ou da app). Lança um Error com a frase a mostrar. */
export function sanitizeSuggestedQuest(input: unknown): SuggestedQuest {
  const q = (input ?? {}) as Record<string, unknown>
  const title = text(q.title, 120)
  if (!title) throw new Error('Dá um título à VanaQuest.')
  const list = Array.isArray(q.questions) ? q.questions : []
  if (list.length === 0) throw new Error('A VanaQuest precisa de pelo menos uma pergunta.')
  if (list.length > SUGGESTION_MAX_QUESTIONS) throw new Error(`No máximo ${SUGGESTION_MAX_QUESTIONS} perguntas.`)
  return {
    title,
    description: text(q.description, 500) || null,
    theme: normalizeVanaQuestThemeId(q.theme),
    questions: list.map((x, i) => sanitizeSuggestedQuestion(x, i + 1)),
  }
}

/**
 * Lê as quests de um ficheiro .vana exportado pela app (formato 'vana-local', tipo 'quests').
 * Lança um Error se não for um ficheiro de quests.
 */
export function questsFromVanaFile(raw: string): SuggestedQuest[] {
  let file: { formato?: unknown; tipo?: unknown; conteudo?: unknown }
  try {
    file = JSON.parse(raw)
  } catch {
    throw new Error('O ficheiro não é um .vana válido.')
  }
  if (!file || file.formato !== 'vana-local') throw new Error('O ficheiro não é um .vana válido.')
  if (file.tipo !== 'quests') throw new Error('Este ficheiro .vana não tem VanaQuests.')
  const list = Array.isArray(file.conteudo) ? file.conteudo : []
  if (list.length === 0) throw new Error('O ficheiro não tem quests.')
  return list.slice(0, 50).map((q) => sanitizeSuggestedQuest(q))
}

/** Clamp do XP escolhido por quem aprova. */
export function clampSuggestionXp(v: unknown): number {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return SUGGESTION_DEFAULT_XP
  return Math.min(SUGGESTION_MAX_XP, Math.max(0, n))
}
