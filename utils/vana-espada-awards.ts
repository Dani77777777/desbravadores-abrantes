// Prémios de uma sessão do VanaEspada: quem recebe quanto. Regras puras, sem I/O.
//
// Extraído de awardSessionPoints (lib/actions/vana-espada.ts) para ser usado também pela
// app Vana Local (lotes de jogos sem internet). O botão do site dá exatamente o mesmo
// resultado de antes.

import { calcEspadaRewards } from '@/utils/vana-espada'
import type { AwardRow, UnassignedGuest } from '@/utils/vana-quest-awards'

export interface EspadaAwardPlayer {
  total_points: number | string | null
  is_guest: boolean
  user_id: string | null
  rewards_recipient_id: string | null
  rewards_skipped?: boolean | null
  display_name: string | null
}

/**
 * Linhas de prémios (points_log). `label` é o início da descrição ("VanaEspada" no site;
 * "VanaEspada (offline, 19/12/2026)" na app). O teto é individual (calcEspadaRewards).
 *
 * Convidados que não decidiram (nem destinatário nem "dispensar") não recebem nada no
 * site; a app guarda-os à parte (`unassigned`) para a coordenação atribuir.
 */
export function vanaEspadaAwards(players: EspadaAwardPlayer[], label = 'VanaEspada'): { rows: AwardRow[]; unassigned: UnassignedGuest[] } {
  const rows: AwardRow[] = []
  const unassigned: UnassignedGuest[] = []
  for (const player of players) {
    const totalPoints = Number(player.total_points) || 0
    if (totalPoints <= 0) continue
    const { gold, xp } = calcEspadaRewards(totalPoints)
    if (gold <= 0 && xp <= 0) continue
    const base = `${label} — ${totalPoints} pts`

    const targetUserId = player.is_guest ? player.rewards_recipient_id : player.user_id
    if (!targetUserId) {
      if (player.is_guest && !player.rewards_skipped) unassigned.push({ guest_name: player.display_name || 'Convidado', xp, gold, description: base })
      continue
    }
    rows.push({
      target_user_id: targetUserId,
      amount_xp: xp,
      amount_gold: gold,
      description: `${base}${player.is_guest ? ` (doado por ${player.display_name})` : ''}`,
    })
  }
  return { rows, unassigned }
}
