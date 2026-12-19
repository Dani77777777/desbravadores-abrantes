// Prémios de uma sessão do VanaWords: quem recebe quanto. Regras puras, sem I/O.
//
// Extraído de awardVanaWordsPoints (lib/actions/vana-words.ts) para ser usado também pela
// app Vana Local (lotes de jogos sem internet). O botão do site dá exatamente o mesmo
// resultado de antes.

import type { AwardRow } from '@/utils/vana-quest-awards'

export const VANA_WORDS_REWARDS = {
  win: { xp: 100, gold: 50 },
  lose: { xp: 40, gold: 20 },
}

export interface WordsAwardPlayer {
  user_id: string | null
  team: string | null
}

/**
 * Linhas de prémios (points_log). Bots e jogadores sem conta (user_id null) não recebem
 * nada, nem quem ficou sem equipa. Vencedores: 100 XP + 50 Gold; quem perde: 40 XP + 20 Gold.
 * `suffix` vai no fim da descrição (" (offline, 19/12/2026)" na app Vana Local).
 */
export function vanaWordsAwards(players: WordsAwardPlayer[], winnerTeam: string, suffix = ''): AwardRow[] {
  return players
    .filter((p): p is WordsAwardPlayer & { user_id: string; team: string } => !!p.user_id && !!p.team)
    .map((p) => {
      const won = p.team === winnerTeam
      const r = won ? VANA_WORDS_REWARDS.win : VANA_WORDS_REWARDS.lose
      return {
        target_user_id: p.user_id,
        amount_xp: r.xp,
        amount_gold: r.gold,
        description: `${won ? 'Vitória no VanaWords' : 'Participação no VanaWords'}${suffix}`,
      }
    })
}
