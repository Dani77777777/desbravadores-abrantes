// Prémios de uma sessão do VanaCamp: quem recebe quanto. Regras puras, sem I/O.
//
// Extraído de computeRewards (lib/actions/vana-camp.ts) para ser usado também pela
// app Vana Local (lotes de jogos sem internet). O botão do site dá exatamente o mesmo
// resultado de antes.

import { resolveNight } from '@/utils/vana-camp'
import type { VanaCampNightAction, VanaCampRole, VanaCampSide } from '@/types/vana-camp'

export const VANA_CAMP_REWARDS = {
  winning_side: { xp: 30, gold: 15 },
  survived: { xp: 20, gold: 10 },
  seer_correct: { xp: 10, gold: 5 },
  guardian_save: { xp: 15, gold: 5 },
  mayor_tiebreak: { xp: 10, gold: 5 },
}

export interface VanaCampPlayerReward {
  player_id: string
  user_id: string | null
  display_name: string
  is_bot: boolean
  xp: number
  gold: number
  reasons: string[]
}

export interface RewardPlayer {
  id: string
  user_id: string | null
  display_name: string
  role: VanaCampRole | string | null
  is_alive: boolean
  is_mayor: boolean
  is_bot: boolean
}

export interface RewardEvent {
  event_type: string
  day_number: number
  payload: unknown
}

type NightActionLike = Pick<VanaCampNightAction, 'day_number' | 'phase' | 'actor_player_id' | 'target_player_id' | 'result' | 'created_at'>

/** Descrição no points_log (a mesma do botão "Atribuir XP e Gold" do site). */
export const vanaCampRewardDescription = (r: VanaCampPlayerReward) => `VanaCamp — ${r.reasons.join(' · ')}`

export function vanaCampRewards(
  winnerSide: VanaCampSide | null,
  players: RewardPlayer[],
  nightActions: NightActionLike[],
  allEvents: RewardEvent[],
): VanaCampPlayerReward[] {
  const REWARDS = VANA_CAMP_REWARDS
  const events = allEvents.filter((e) => e.event_type === 'save' || e.event_type === 'vote_tally')
  return players.map((p) => {
    const reward: VanaCampPlayerReward = {
      player_id: p.id,
      user_id: p.user_id,
      display_name: p.display_name,
      is_bot: p.is_bot,
      xp: 0,
      gold: 0,
      reasons: [],
    }
    if (!p.role) return reward

    const playerSide: VanaCampSide = p.role === 'infiltrator' ? 'infiltrators' : 'desbravadores'
    if (winnerSide && playerSide === winnerSide) {
      reward.xp += REWARDS.winning_side.xp
      reward.gold += REWARDS.winning_side.gold
      reward.reasons.push(`Lado vencedor (+${REWARDS.winning_side.xp} XP, +${REWARDS.winning_side.gold} gold)`)
    }
    if (p.is_alive) {
      reward.xp += REWARDS.survived.xp
      reward.gold += REWARDS.survived.gold
      reward.reasons.push(`Sobreviveu (+${REWARDS.survived.xp} XP, +${REWARDS.survived.gold} gold)`)
    }
    if (p.role === 'seer') {
      const correctIds = nightActions.filter(
        (a) => a.phase === 'seer' && a.actor_player_id === p.id && a.result === 'infiltrado',
      ).length
      if (correctIds > 0) {
        const xp = correctIds * REWARDS.seer_correct.xp
        const gold = correctIds * REWARDS.seer_correct.gold
        reward.xp += xp; reward.gold += gold
        reward.reasons.push(`Identificou ${correctIds} infiltrado(s) (+${xp} XP, +${gold} gold)`)
      }
    }
    if (p.role === 'guardian') {
      const guardianActions = nightActions.filter(
        (a) => a.phase === 'guardian' && a.actor_player_id === p.id,
      )
      // Só conta para o Conselheiro que protegeu mesmo o alvo dessa noite
      // (pode haver mais de um Conselheiro numa distribuição personalizada).
      const saves = guardianActions.filter((ga) => {
        const hadSave = events.some((e) => e.event_type === 'save' && e.day_number === ga.day_number)
        if (!hadSave) return false
        const night = resolveNight(
          nightActions.filter((a) => a.day_number === ga.day_number) as never,
        )
        return night.saved && night.sabotage_target_id === ga.target_player_id
      }).length
      if (saves > 0) {
        const xp = saves * REWARDS.guardian_save.xp
        const gold = saves * REWARDS.guardian_save.gold
        reward.xp += xp; reward.gold += gold
        reward.reasons.push(`Salvou ${saves} desbravador(es) (+${xp} XP, +${gold} gold)`)
      }
    }
    if (p.is_mayor) {
      // Por dia (um apuramento repetido não conta duas vezes).
      const tiebreaks = new Set(
        events
          .filter(
            (e) => e.event_type === 'vote_tally' && (e.payload as { mayor_tiebreak_used?: boolean })?.mayor_tiebreak_used,
          )
          .map((e) => e.day_number),
      ).size
      if (tiebreaks > 0) {
        const xp = tiebreaks * REWARDS.mayor_tiebreak.xp
        const gold = tiebreaks * REWARDS.mayor_tiebreak.gold
        reward.xp += xp; reward.gold += gold
        reward.reasons.push(`Desempate do Diretor ${tiebreaks}× (+${xp} XP, +${gold} gold)`)
      }
    }
    return reward
  })
}
