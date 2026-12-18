// Prémios de uma sessão do VanaQuest: quem recebe quanto. Regras puras, sem I/O.
//
// Extraído de awardSessionPoints (lib/actions/vana-quest.ts) para ser usado também pela
// app Vana Local (lotes de jogos sem internet). O botão do site dá exatamente o mesmo
// resultado de antes.

import { calcSessionRewards } from '@/utils/vana-quest'

export interface AwardParticipant {
  total_points: number | string | null
  is_guest: boolean
  user_id: string | null
  rewards_recipient_id: string | null
  rewards_skipped?: boolean | null
  display_name: string | null
}

export interface AwardRow {
  target_user_id: string
  amount_xp: number
  amount_gold: number
  description: string
}

export interface UnassignedGuest {
  guest_name: string
  xp: number
  gold: number
  description: string
}

/**
 * Linhas de prémios (points_log) de uma sessão. `label` é o início da descrição
 * ("VanaQuest" no site; "VanaQuest (offline, 18/12/2026)" na app).
 *
 * Os convidados que ainda não decidiram (nem destinatário nem "dispensar") não recebem
 * nada no site; a app guarda-os à parte (`unassigned`) para a coordenação atribuir.
 */
export function vanaQuestAwards(participants: AwardParticipant[], label = 'VanaQuest'): { rows: AwardRow[]; unassigned: UnassignedGuest[] } {
  // O melhor jogador define a escala: se ultrapassar o limite, todos os
  // prémios são reduzidos na mesma proporção (fica com exatamente o máximo).
  const topPoints = Math.max(0, ...participants.map((p) => Number(p.total_points) || 0))
  const rows: AwardRow[] = []
  const unassigned: UnassignedGuest[] = []

  for (const p of participants) {
    const totalPoints = Number(p.total_points) || 0
    if (totalPoints <= 0) continue
    const { gold, xp } = calcSessionRewards(totalPoints, topPoints)
    if (gold <= 0 && xp <= 0) continue
    const base = `${label} — ${totalPoints.toFixed(3)} pts`

    const targetUserId = p.is_guest ? p.rewards_recipient_id : p.user_id
    if (!targetUserId) {
      if (p.is_guest && !p.rewards_skipped) unassigned.push({ guest_name: p.display_name || 'Convidado', xp, gold, description: base })
      continue
    }
    rows.push({
      target_user_id: targetUserId,
      amount_xp: xp,
      amount_gold: gold,
      description: `${base}${p.is_guest ? ` (doado por ${p.display_name})` : ''}`,
    })
  }
  return { rows, unassigned }
}
