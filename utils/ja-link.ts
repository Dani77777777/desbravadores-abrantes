// Eventos do clube ligados a eventos da agenda da Juventude Adventista
// (supabase-migration-event-ja-link.sql).
//
// • events.ja_event_id ('ja-358') liga o evento do clube a um evento da agenda.
// • events.ja_url é o link de inscrição guardado (vem da agenda ou é colado à mão).
//   Enquanto o evento estiver na agenda, usa-se o link ATUAL da agenda.
// • Quem carrega em «Inscrever no site da JA» e volta ao Painel é perguntado
//   «Vais?» — a resposta é o RSVP normal do evento do clube.

import type { JAEvent } from './ja-agenda'
import { CLUBE } from '@/clube.config'

export type JALinkedEvent = {
  id: string
  title: string
  start_at: string
  ja_event_id?: string | null
  ja_url?: string | null
}

/** O evento do clube tem inscrição na JA (ligado à agenda ou com link colado à mão). */
export function hasJALink(e: Partial<JALinkedEvent> | null | undefined): boolean {
  return !!(e && (e.ja_event_id || e.ja_url))
}

/** Link de inscrição: o atual da agenda (se o evento ainda lá estiver), senão o guardado. */
export function jaSignupUrl(e: JALinkedEvent, agenda: Pick<JAEvent, 'id' | 'url'>[]): string | null {
  if (e.ja_event_id) {
    const current = agenda.find((j) => j.id === e.ja_event_id)
    if (current) return current.url
  }
  return e.ja_url || null
}

/** Tira da agenda os eventos JA que já têm evento do clube ligado (sem duplicados no Painel). */
export function withoutLinkedJAEvents<T extends { id: string }>(agenda: T[], clubEvents: { ja_event_id?: string | null }[]): T[] {
  const linked = new Set(clubEvents.map((e) => e.ja_event_id).filter(Boolean))
  return agenda.filter((j) => !linked.has(j.id))
}

function normalizeTitle(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** "AAAA-MM-DD" do dia em Portugal continental. */
export function lisbonDay(iso: string): string {
  // As datas da agenda JA vêm sem fuso ("2027-02-06T00:00:00"): o dia é o que lá está.
  if (/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(iso)) return iso.slice(0, 10)
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: CLUBE.fuso })
}

function sameTitle(a: string, b: string): boolean {
  const x = normalizeTitle(a)
  const y = normalizeTitle(b)
  if (!x || !y) return false
  return x === y || x.includes(y) || y.includes(x)
}

export type JALinkStatus =
  | { kind: 'none' } // sem ligação à agenda (pode ter só um link colado à mão)
  | { kind: 'ok'; ja: JAEvent }
  | { kind: 'missing'; suggestion: JAEvent | null } // o evento ligado já não está na agenda

/**
 * Estado da ligação de um evento do clube à agenda.
 * Se o evento ligado desapareceu (ex.: a JA tirou-o e voltou a pô-lo com outro número),
 * sugere um evento da agenda com o mesmo título e o mesmo dia, que não esteja ligado a
 * outro evento do clube. Nunca liga sozinho: é só uma sugestão.
 * Com a agenda vazia (site da JA em baixo) não se diz que falta nada.
 */
export function jaLinkStatus(e: JALinkedEvent, agenda: JAEvent[], clubEvents: { id: string; ja_event_id?: string | null }[]): JALinkStatus {
  if (!e.ja_event_id) return { kind: 'none' }
  const current = agenda.find((j) => j.id === e.ja_event_id)
  if (current) return { kind: 'ok', ja: current }
  if (agenda.length === 0) return { kind: 'none' }
  const taken = new Set(clubEvents.filter((c) => c.id !== e.id).map((c) => c.ja_event_id).filter(Boolean))
  const day = lisbonDay(e.start_at)
  const suggestion =
    agenda.find((j) => !taken.has(j.id) && lisbonDay(j.start_at) === day && sameTitle(j.title, e.title)) ?? null
  return { kind: 'missing', suggestion }
}

/** Campos para preencher o formulário a partir de um evento da agenda. */
export function jaPrefill(j: JAEvent): {
  title: string
  description: string
  location: string
  /** "AAAA-MM-DDTHH:mm" para o datetime-local (a JA não publica hora: fica às 09:00). */
  startLocal: string
  /** Prazo do RSVP = fim do dia das inscrições da JA (ou '' se a JA não o publica). */
  rsvpDeadlineLocal: string
  url: string
} {
  const day = lisbonDay(j.start_at)
  const deadlineDay = j.deadline_at ? lisbonDay(j.deadline_at) : null
  return {
    title: j.title,
    description: j.description,
    location: j.location ?? '',
    startLocal: `${day}T09:00`,
    // Só se o prazo for antes do dia do evento (o RSVP tem de fechar antes do início).
    rsvpDeadlineLocal: deadlineDay && deadlineDay < day ? `${deadlineDay}T23:59` : '',
    url: j.url,
  }
}

// ── Regresso do site da JA ─────────────────────────────────────────────────

export const JA_RETURN_KEY = 'ja-signup-return'
/** Durante quanto tempo, depois de abrir o site da JA, ainda se pergunta «Vais?». */
export const JA_RETURN_MAX_MS = 12 * 60 * 60 * 1000
/** Menos do que isto fora do Painel não conta como «foi ao site da JA» (ex.: abriu e fechou logo). */
export const JA_RETURN_MIN_AWAY_MS = 3 * 1000

export function serializeJAReturn(eventId: string, at: number): string {
  return JSON.stringify({ eventId, at })
}

/** Lê a marca guardada ao abrir o site da JA. null se não houver, for inválida ou já tiver passado o prazo. */
export function parseJAReturn(raw: string | null, now: number): { eventId: string; at: number } | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    if (typeof v?.eventId !== 'string' || typeof v?.at !== 'number') return null
    if (now - v.at > JA_RETURN_MAX_MS || v.at > now + 60_000) return null
    return { eventId: v.eventId, at: v.at }
  } catch {
    return null
  }
}
