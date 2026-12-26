// Épocas do ranking: tipos dos destaques (JSON de ranking_season_highlights),
// datas em hora de Lisboa e a divisão da retrospetiva em imagens. Lógica pura.

import { CLUBE } from '@/clube.config'

const TZ = CLUBE.fuso

// ── Datas (hora de Lisboa) ─────────────────────────────────────────────

/** Desvio de Lisboa em relação a UTC, em minutos, no instante `at` (0 ou 60). */
function lisbonOffsetMinutes(at: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at).map((x) => [x.type, x.value]),
  )
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000)
}

/** "YYYY-MM-DD" + "HH:MM" em hora de Lisboa → instante em ISO (UTC). null se inválido. */
export function lisbonLocalToIso(date: string, time: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const tm = /^(\d{2}):(\d{2})$/.exec(time)
  if (!dm || !tm) return null
  const [y, mo, d, h, mi] = [+dm[1], +dm[2], +dm[3], +tm[1], +tm[2]]
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const naive = Date.UTC(y, mo - 1, d, h, mi)
  // Duas passagens acertam o desvio perto da mudança de hora.
  let guess = naive - lisbonOffsetMinutes(new Date(naive)) * 60000
  guess = naive - lisbonOffsetMinutes(new Date(guess)) * 60000
  const check = new Date(guess)
  if (Number.isNaN(check.getTime())) return null
  return check.toISOString()
}

/** Instante ISO → data e hora em Lisboa ("YYYY-MM-DD", "HH:MM"). */
export function isoToLisbonLocal(iso: string): { date: string; time: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  )
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

/** "1 de janeiro de 2027, 00:00" (hora de Lisboa). */
export function formatLisbonDateTime(iso: string): string {
  return new Intl.DateTimeFormat('pt-PT', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ,
  }).format(new Date(iso))
}

// ── Destaques (JSON guardado em ranking_seasons.highlights) ───────────────

export type HighlightPerson = {
  user_id: string
  name: string | null
  avatar_url: string | null
  role?: string | null
  section?: string | null
}

export type HighlightTopEntry = HighlightPerson & {
  season_xp: number
  /** Gold da época (todo o Gold que entrou e saiu na época). */
  gold: number
  /** Saldo de Gold no fim (só nos destaques gerados depois do Gold da época). */
  balance?: number
  score: number
  rank: number
}

export type HighlightGame = {
  game_id: string
  label: string
  kind: 'solo' | 'live'
  plays: number
  players: number
  top: HighlightPerson & { count: number }
}

export type HighlightFamily = {
  family_id: string
  name: string
  average: number
  total: number
  members_count: number
  members: (HighlightPerson & { score: number })[]
}

export type SeasonHighlights = {
  generated_at?: string
  period?: { start: string | null; end: string }
  members_count?: number
  top?: HighlightTopEntry[]
  best_by_section?: (HighlightPerson & { section: string; score: number; season_xp: number })[]
  games?: HighlightGame[]
  most_plays?: (HighlightPerson & { count: number }) | null
  total_plays?: number
  daily_streak?: (HighlightPerson & { days: number; from: string; to: string }) | null
  weekly_questions?: (HighlightPerson & { count: number; questions: number }) | null
  family?: HighlightFamily | null
  families?: HighlightFamily[]
  attendance?: (HighlightPerson & { count: number }) | null
  vanaarca_best?: (HighlightPerson & { score: number }) | null
  vanaquest_streak?: (HighlightPerson & { streak: number }) | null
  club?: {
    members: number
    xp_earned: number
    gold_earned: number
    plays: number
    purchases: number
    items: number
    attendances: number
    events: number
  }
}

export const SECTION_LABELS: Record<string, string> = {
  rebentos: 'Rebentos',
  ticoes: 'Tições',
  exploradores: 'Exploradores',
  companheiros: 'Companheiros',
  embaixadores: 'Embaixadores',
  lideres: 'Líderes',
}

// ── Retrospetiva: divisão em imagens ─────────────────────────────────────

export type RetroFormat = 'post' | 'story'

export const RETRO_SIZES: Record<RetroFormat, { width: number; height: number; label: string }> = {
  post: { width: 1080, height: 1350, label: 'Publicação · 1080×1350' },
  story: { width: 1080, height: 1920, label: 'Story · 1080×1920' },
}

/** Um cartão de destaque individual ("Maior sequência", "Mais presenças", ...). */
export type RetroAward = {
  key: string
  title: string
  person: HighlightPerson
  value: string
  detail?: string
}

export type RetroSlide =
  | { kind: 'cover'; podium: HighlightTopEntry[] }
  | { kind: 'top10'; entries: HighlightTopEntry[] }
  | { kind: 'club'; stats: { label: string; value: number }[] }
  | { kind: 'awards'; title: string; awards: RetroAward[] }
  | { kind: 'family'; family: HighlightFamily }
  | { kind: 'sections'; entries: NonNullable<SeasonHighlights['best_by_section']> }

const nf = new Intl.NumberFormat('pt-PT')
const plural = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

const shortDate = (d: string) => {
  const [, m, day] = d.split('-').map(Number)
  return `${day}/${m}`
}

/** Destaques individuais com dados (os que não têm dados não aparecem). */
export function buildAwards(h: SeasonHighlights): RetroAward[] {
  const awards: RetroAward[] = []
  if (h.most_plays && h.most_plays.count > 0) {
    awards.push({ key: 'most_plays', title: 'Quem mais jogou', person: h.most_plays, value: plural(h.most_plays.count, 'partida', 'partidas'), detail: 'em todos os jogos' })
  }
  if (h.daily_streak && h.daily_streak.days > 1) {
    awards.push({
      key: 'daily_streak', title: 'Maior sequência nos diários', person: h.daily_streak,
      value: plural(h.daily_streak.days, 'dia seguido', 'dias seguidos'),
      detail: `de ${shortDate(h.daily_streak.from)} a ${shortDate(h.daily_streak.to)}`,
    })
  }
  if (h.weekly_questions && h.weekly_questions.count > 0) {
    awards.push({
      key: 'weekly_questions', title: 'Pergunta da Semana', person: h.weekly_questions,
      value: plural(h.weekly_questions.count, 'resposta', 'respostas'),
      detail: h.weekly_questions.questions ? `de ${plural(h.weekly_questions.questions, 'pergunta', 'perguntas')}` : undefined,
    })
  }
  if (h.attendance && h.attendance.count > 0) {
    awards.push({ key: 'attendance', title: 'Mais presenças', person: h.attendance, value: plural(h.attendance.count, 'evento', 'eventos') })
  }
  if (h.vanaarca_best && h.vanaarca_best.score > 0) {
    awards.push({ key: 'vanaarca_best', title: 'Recorde no VanaArca', person: h.vanaarca_best, value: `${nf.format(h.vanaarca_best.score)} pontos` })
  }
  if (h.vanaquest_streak && h.vanaquest_streak.streak > 1) {
    awards.push({ key: 'vanaquest_streak', title: 'VanaQuest em chamas', person: h.vanaquest_streak, value: `${h.vanaquest_streak.streak} certas seguidas` })
  }
  return awards
}

/** Mínimo de partidas de quem jogou mais para o jogo ter destaque (evita "VanaCamp · 1 partida"). */
export const MIN_GAME_AWARD_PLAYS = 5

/** Quem jogou mais em cada jogo, do jogo com mais partidas para o com menos. */
export function buildGameAwards(h: SeasonHighlights): RetroAward[] {
  return (h.games ?? [])
    .filter((g) => g.plays > 0 && g.top && g.top.count >= MIN_GAME_AWARD_PLAYS)
    .map((g) => ({
      key: `game-${g.game_id}`,
      title: g.label,
      person: g.top,
      value: plural(g.top.count, 'partida', 'partidas'),
      detail: `${plural(g.plays, 'partida', 'partidas')} no clube`,
    }))
}

/**
 * Imagens da retrospetiva, por ordem. Cada imagem tem um número de cartões que
 * cabe no formato; se forem mais, divide-se em várias (carrossel).
 */
export function buildRetroSlides(h: SeasonHighlights, format: RetroFormat): RetroSlide[] {
  const perSlide = format === 'story' ? 6 : 4
  const slides: RetroSlide[] = []
  const top = h.top ?? []

  slides.push({ kind: 'cover', podium: top.slice(0, 3) })
  if (top.length > 3) slides.push({ kind: 'top10', entries: top.slice(0, 10) })

  const c = h.club
  if (c) {
    const stats = [
      { label: 'XP ganho', value: c.xp_earned },
      { label: 'Gold ganho', value: c.gold_earned },
      { label: 'Partidas jogadas', value: c.plays },
      { label: 'Presenças em eventos', value: c.attendances },
      { label: 'Compras na loja', value: c.purchases },
      { label: 'Membros no ranking', value: c.members },
    ].filter((s) => s.value > 0)
    if (stats.length) slides.push({ kind: 'club', stats })
  }

  for (const part of chunk(buildAwards(h), perSlide)) {
    slides.push({ kind: 'awards', title: 'Destaques da época', awards: part })
  }
  for (const part of chunk(buildGameAwards(h), perSlide)) {
    slides.push({ kind: 'awards', title: 'Reis e rainhas dos jogos', awards: part })
  }

  if (h.family && h.family.members_count > 0) slides.push({ kind: 'family', family: h.family })
  const sections = (h.best_by_section ?? []).filter((s) => SECTION_LABELS[s.section])
  if (sections.length) slides.push({ kind: 'sections', entries: sections })

  return slides
}

/** Nome do ficheiro de cada imagem: retrospetiva-2026-post-01.png */
export function retroFileName(year: number, format: RetroFormat, index: number): string {
  return `retrospetiva-${year}-${format}-${String(index + 1).padStart(2, '0')}.png`
}

/** "Ana Silva Costa" → "Ana Costa" (primeiro e último nome, para caber nos cartões). */
export function shortName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'Membro'
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[parts.length - 1]}`
}
