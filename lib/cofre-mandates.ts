// =============================================
// Cofre — mandatos da coordenação (supabase-migration-cofre-mandatos.sql).
// Quem esteve em que função e quando. O relatório do Cofre imprime as
// assinaturas de quem estava em funções no período do relatório.
// =============================================

import { formatDay } from './cofre'
import { inGender } from '../utils/role-labels'

export interface ClubMandate {
  id: string
  profile_id: string | null
  person_name: string
  title: string
  starts_on: string
  ends_on: string | null
  created_by: string | null
  created_at: string
}

/** Funções da lista, pela ordem em que aparecem nas assinaturas. Há também "Outro" (texto livre), que assina no fim. */
export const MANDATE_TITLES = ['Diretor', 'Vice-Diretor', 'Secretário', 'Tesoureiro'] as const

const titleRank = (title: string) => {
  const i = (MANDATE_TITLES as readonly string[]).indexOf(title)
  return i === -1 ? MANDATE_TITLES.length : i
}

/** Ordem das assinaturas: função (Diretor primeiro), depois quem começou primeiro, depois o nome. */
export const compareMandates = (a: ClubMandate, b: ClubMandate) =>
  titleRank(a.title) - titleRank(b.title)
  || a.starts_on.localeCompare(b.starts_on)
  || a.person_name.localeCompare(b.person_name, 'pt')

/** Mandato em funções em algum dia do período [from, to] (datas ISO, inclusivas). */
export const overlapsPeriod = (m: Pick<ClubMandate, 'starts_on' | 'ends_on'>, from: string, to: string) =>
  m.starts_on <= to && (m.ends_on === null || m.ends_on >= from)

/** Quem estava em funções no período, pela ordem das assinaturas. */
export const mandatesForPeriod = (mandates: ClubMandate[], from: string, to: string) =>
  mandates.filter(m => overlapsPeriod(m, from, to)).sort(compareMandates)

/** Em funções no dia `day`. */
export const isActiveOn = (m: Pick<ClubMandate, 'starts_on' | 'ends_on'>, day: string) => overlapsPeriod(m, day, day)

/**
 * Nota de datas para a assinatura, só quando o mandato não cobre o período todo
 * (ex.: "até 15/03/2026", "desde 16/03/2026", "de 01/02/2026 a 15/03/2026").
 */
export function mandateSpanNote(m: Pick<ClubMandate, 'starts_on' | 'ends_on'>, from: string, to: string): string | null {
  const startsInside = m.starts_on > from
  const endsInside = m.ends_on !== null && m.ends_on < to
  if (startsInside && endsInside) return `de ${formatDay(m.starts_on)} a ${formatDay(m.ends_on!)}`
  if (startsInside) return `desde ${formatDay(m.starts_on)}`
  if (endsInside) return `até ${formatDay(m.ends_on!)}`
  return null
}

/** "desde 01/01/2026" / "01/01/2026 – 15/03/2026", para a lista no Cofre. */
export const mandateRangeLabel = (m: Pick<ClubMandate, 'starts_on' | 'ends_on'>) =>
  m.ends_on ? `${formatDay(m.starts_on)} – ${formatDay(m.ends_on)}` : `desde ${formatDay(m.starts_on)}`

// ── Mudanças de cargo marcadas (supabase-migration-mudancas-cargo.sql) ──────

export interface ClubRoleChange {
  id: string
  profile_id: string
  effective_on: string
  new_role: 'desbravador' | 'dirigente' | 'coordenador'
  new_leadership_section: string | null
  new_title: string | null
  status: 'pendente' | 'feita' | 'cancelada' | 'falhou'
  error: string | null
  created_at: string
}

/** "Dirigente (Rebentos)", "Coordenador · Secretário", "Membro", no género da pessoa. */
export function roleChangeTarget(
  c: Pick<ClubRoleChange, 'new_role' | 'new_leadership_section' | 'new_title'>,
  roleLabels: Record<string, string>,
  sectionLabels: Record<string, string>,
  gender?: string | null,
): string {
  const role = inGender(roleLabels[c.new_role] || c.new_role, gender)
  if (c.new_role === 'dirigente' && c.new_leadership_section) return `${role} (${sectionLabels[c.new_leadership_section] || c.new_leadership_section})`
  if (c.new_role === 'coordenador' && c.new_title) return `${role} · ${inGender(c.new_title, gender)}`
  return role
}
