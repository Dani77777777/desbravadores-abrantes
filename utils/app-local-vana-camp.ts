// App Vana Local: recalcular no servidor um jogo de VanaCamp jogado sem internet.
// Regras puras, sem I/O. O site não confia no resultado que a app diz: volta a jogar
// o jogo noite a noite e voto a voto (resolveNight, tallyVotes, checkWinCondition — as
// mesmas regras do jogo ao vivo), confirma que chega ao mesmo fim, e só então calcula
// os prémios (vanaCampRewards, o mesmo cálculo do botão "Atribuir XP e Gold").

import { checkWinCondition, resolveNight, tallyVotes, validateRoleConfig } from '@/utils/vana-camp'
import { shortDisplayName } from '@/utils/display-name'
import { vanaCampRewards, vanaCampRewardDescription, type RewardEvent } from '@/utils/vana-camp-awards'
import type { AwardRow } from '@/utils/vana-quest-awards'
import type { Member } from '@/utils/app-local-vana-quest'
import type { VanaCampNightAction, VanaCampNightPhase, VanaCampRole, VanaCampSide, VanaCampVote } from '@/types/vana-camp'

/** Lote enviado pela app (`buildResultBatch` do módulo vana-camp da app). */
export interface VanaCampBatch {
  local_session_id: string
  game_id: string
  played_at: string
  content_ids: string[]
  participants: { local_id: string; user_id: string | null }[]
  actions: [{
    session: {
      chat_mode: string
      mayor_mode: string
      role_assignment_mode: string
      day_number: number
      winner_side: string | null
      ended_at: string | null
      is_test_session: boolean
    }
    players: {
      id: string
      user_id: string | null
      display_name: string
      role: string | null
      is_mayor: boolean
      is_alive: boolean
      is_bot: boolean
      eliminated_on_day: number | null
      eliminated_by: string | null
      joined_at: string
    }[]
    night_actions: { day_number: number; phase: string; actor_player_id: string; target_player_id: string; result: string | null; created_at: string }[]
    votes: { day_number: number; vote_type: string; voter_player_id: string; target_player_id: string; created_at: string }[]
    events?: unknown[]
  }]
}

export interface RecomputedCampBatch {
  session: {
    chat_mode: string
    mayor_mode: string
    role_assignment_mode: string
    day_number: number
    winner_side: VanaCampSide
    ended_at: string
  }
  players: {
    id: string
    user_id: string
    display_name: string
    role: VanaCampRole
    is_mayor: boolean
    is_alive: boolean
    eliminated_on_day: number | null
    eliminated_by: 'sabotage' | 'vote' | null
    joined_at: string
  }[]
  night_actions: { day_number: number; phase: VanaCampNightPhase; actor_player_id: string; target_player_id: string; result: 'fiel' | 'infiltrado' | null; created_at: string }[]
  votes: { day_number: number; vote_type: string; voter_player_id: string; target_player_id: string; created_at: string }[]
  /** Eventos refeitos pelo site (não os da app). */
  events: { day_number: number; event_type: string; payload: Record<string, unknown>; created_at: string }[]
  points: AwardRow[]
}

export type RecomputeCampResult = { ok: true; data: RecomputedCampBatch } | { ok: false; reason: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROLES: VanaCampRole[] = ['infiltrator', 'seer', 'guardian', 'villager']
const PHASE_ROLE: Record<string, VanaCampRole> = { infiltrators: 'infiltrator', seer: 'seer', guardian: 'guardian' }
const FUTURE_MARGIN_MS = 24 * 60 * 60 * 1000
const validDate = (s: unknown) => typeof s === 'string' && Number.isFinite(Date.parse(s))
const iso = (s: string) => new Date(Date.parse(s)).toISOString()

/**
 * Valida o lote e volta a jogar o jogo. `members` = membros válidos do clube (as regras do pacote), por id.
 */
export function recomputeVanaCampBatch(batch: VanaCampBatch, members: Map<string, Member>, nowMs: number): RecomputeCampResult {
  const fail = (reason: string): RecomputeCampResult => ({ ok: false, reason })
  if (!batch || batch.game_id !== 'vana-camp') return fail('Jogo desconhecido.')
  if (!UUID.test(batch.local_session_id ?? '')) return fail('Identificador do jogo inválido.')
  const played = Date.parse(batch.played_at)
  if (!Number.isFinite(played) || played > nowMs + FUTURE_MARGIN_MS) return fail('Data do jogo inválida.')
  const g = Array.isArray(batch.actions) ? batch.actions[0] : null
  if (!g || !g.session || !Array.isArray(g.players) || !Array.isArray(g.night_actions) || !Array.isArray(g.votes)) return fail('Lote incompleto.')
  const s = g.session
  if (s.is_test_session) return fail('Sessão de teste: não dá XP nem Gold.')
  if (!['presencial', 'remote'].includes(s.chat_mode) || !['none', 'auto', 'vote_day1', 'manual'].includes(s.mayor_mode)
    || !['auto', 'auto_custom', 'manual'].includes(s.role_assignment_mode)) return fail('Opções do jogo inválidas.')
  if (!Number.isInteger(s.day_number) || s.day_number < 1 || s.day_number > 50) return fail('O jogo não chegou a começar.')
  if (s.winner_side !== 'desbravadores' && s.winner_side !== 'infiltrators') return fail('O jogo não terminou.')
  if (g.players.length < 4 || g.players.length > 60) return fail('Número de jogadores inválido.')
  if (g.night_actions.length > 2000 || g.votes.length > 4000) return fail('Lote demasiado grande.')

  // ── Jogadores ──
  const byId = new Map<string, VanaCampBatch['actions'][0]['players'][number]>()
  const seenUser = new Set<string>()
  for (const p of g.players) {
    if (!UUID.test(p.id ?? '') || byId.has(p.id)) return fail('Jogadores repetidos ou inválidos.')
    if (p.is_bot) return fail('Há bots no jogo (só em sessões de teste).')
    if (!p.user_id || !members.has(p.user_id)) return fail('Há um jogador que não é membro do clube.')
    if (seenUser.has(p.user_id)) return fail('O mesmo membro aparece duas vezes.')
    if (!ROLES.includes(p.role as VanaCampRole)) return fail('Há um jogador sem papel.')
    if (!validDate(p.joined_at)) return fail('Lote inválido.')
    seenUser.add(p.user_id)
    byId.set(p.id, p)
  }
  const roleOf = (id: string) => byId.get(id)!.role as VanaCampRole
  // O nome vem do perfil (como quando se entra no site), não da app.
  const nameOf = (id: string) => shortDisplayName(members.get(byId.get(id)!.user_id as string)!.full_name)
  const count = (r: VanaCampRole) => g.players.filter((p) => p.role === r).length
  const roleErr = validateRoleConfig({ infiltrators: count('infiltrator'), seer: count('seer'), guardian: count('guardian'), villagers: count('villager') }, g.players.length)
  if (roleErr) return fail(`Papéis inválidos: ${roleErr}`)

  for (const a of g.night_actions) {
    if (!(a.phase in PHASE_ROLE) || !byId.has(a.actor_player_id) || !byId.has(a.target_player_id) || !Number.isInteger(a.day_number) || !validDate(a.created_at)) return fail('Ação da noite inválida.')
  }
  for (const v of g.votes) {
    if (!['mayor_election', 'day_expulsion'].includes(v.vote_type) || !byId.has(v.voter_player_id) || !byId.has(v.target_player_id) || !Number.isInteger(v.day_number) || !validDate(v.created_at)) return fail('Voto inválido.')
  }
  const dupKey = new Set<string>()
  for (const a of g.night_actions) { const k = `${a.day_number}|${a.phase}|${a.actor_player_id}`; if (dupKey.has(k)) return fail('Ação da noite repetida.'); dupKey.add(k) }
  for (const v of g.votes) { const k = `v|${v.day_number}|${v.vote_type}|${v.voter_player_id}`; if (dupKey.has(k)) return fail('Voto repetido.'); dupKey.add(k) }

  // ── Diretor do Clube ──
  const events: RecomputedCampBatch['events'] = []
  const mayors = g.players.filter((p) => p.is_mayor)
  if (mayors.length > 1) return fail('Há mais de um Diretor.')
  let mayorId: string | null = mayors[0]?.id ?? null
  const mayorVotes = g.votes.filter((v) => v.vote_type === 'mayor_election')
  if (s.mayor_mode === 'none' && (mayorId || mayorVotes.length)) return fail('Este jogo não tinha Diretor.')
  if ((s.mayor_mode === 'auto' || s.mayor_mode === 'manual') && !mayorId) return fail('Falta o Diretor do Clube.')
  if (s.mayor_mode !== 'vote_day1' && mayorVotes.length) return fail('Voto para Diretor num jogo sem eleição.')
  if (s.mayor_mode === 'vote_day1') {
    if (mayorVotes.some((v) => v.day_number !== 0)) return fail('Voto para Diretor inválido.')
    const tally = new Map<string, number>()
    for (const v of mayorVotes) tally.set(v.target_player_id, (tally.get(v.target_player_id) ?? 0) + 1)
    let elected: string | null = null
    if (tally.size > 0) {
      const sorted = [...tally.entries()].sort(([, a], [, b]) => b - a)
      if (sorted.length === 1 || sorted[0][1] > sorted[1][1]) elected = sorted[0][0]
    }
    if (elected !== mayorId) return fail('O Diretor eleito não bate certo com os votos.')
    mayorId = elected
    events.push({
      day_number: 0, event_type: 'mayor_elected',
      payload: { mayor_id: mayorId, mayor_name: mayorId ? nameOf(mayorId) : null, counts: Object.fromEntries(tally) },
      created_at: iso(batch.played_at),
    })
  }

  // ── Voltar a jogar, noite a noite e voto a voto ──
  const alive = new Set(g.players.map((p) => p.id))
  const elim = new Map<string, { day: number; by: 'sabotage' | 'vote' }>()
  const snapshot = () => g.players.map((p) => ({ id: p.id, role: roleOf(p.id), is_alive: alive.has(p.id) }))
  let winner: VanaCampSide | null = null
  let endDay = 0
  let lastAt = batch.played_at

  for (let day = 1; day <= s.day_number && !winner; day++) {
    // Noite
    const acts = g.night_actions.filter((a) => a.day_number === day).sort((a, b) => a.created_at.localeCompare(b.created_at))
    for (const a of acts) {
      if (!alive.has(a.actor_player_id) || !alive.has(a.target_player_id)) return fail(`Noite ${day}: ação de quem já não estava em jogo.`)
      if (roleOf(a.actor_player_id) !== PHASE_ROLE[a.phase]) return fail(`Noite ${day}: ação de um papel errado.`)
      if (a.phase === 'seer') {
        const truth = roleOf(a.target_player_id) === 'infiltrator' ? 'infiltrado' : 'fiel'
        if (a.result !== truth) return fail(`Noite ${day}: profecia com o resultado errado.`)
      } else if (a.result !== null && a.result !== undefined) return fail(`Noite ${day}: ação inválida.`)
      if (a.phase === 'guardian' && day > 1) {
        const prev = g.night_actions.find((x) => x.day_number === day - 1 && x.phase === 'guardian' && x.actor_player_id === a.actor_player_id)
        if (prev && prev.target_player_id === a.target_player_id) return fail(`Noite ${day}: o Conselheiro protegeu a mesma pessoa duas noites seguidas.`)
      }
      lastAt = a.created_at > lastAt ? a.created_at : lastAt
    }
    const night = resolveNight(acts as unknown as VanaCampNightAction[])
    if (night.killed_player_id) {
      alive.delete(night.killed_player_id)
      elim.set(night.killed_player_id, { day, by: 'sabotage' })
      events.push({ day_number: day, event_type: 'death', payload: { target_id: night.killed_player_id, target_name: nameOf(night.killed_player_id), cause: 'sabotage' }, created_at: iso(lastAt) })
    } else if (night.saved) {
      events.push({ day_number: day, event_type: 'save', payload: { protected_by_guardian: true }, created_at: iso(lastAt) })
    } else {
      events.push({ day_number: day, event_type: 'night_resolved', payload: { outcome: 'nobody_targeted' }, created_at: iso(lastAt) })
    }
    endDay = day
    winner = checkWinCondition(snapshot())
    if (winner) break

    // Assembleia
    const votes = g.votes.filter((v) => v.vote_type === 'day_expulsion' && v.day_number === day)
    for (const v of votes) {
      if (!alive.has(v.voter_player_id) || !alive.has(v.target_player_id)) return fail(`Dia ${day}: voto de (ou em) quem já não estava em jogo.`)
      if (v.voter_player_id === v.target_player_id) return fail(`Dia ${day}: voto em si próprio.`)
      lastAt = v.created_at > lastAt ? v.created_at : lastAt
    }
    const mayorAlive = mayorId && alive.has(mayorId) ? mayorId : null
    const tally = tallyVotes(votes as unknown as VanaCampVote[], mayorAlive)
    let eliminated: { id: string; role: VanaCampRole; name: string } | null = null
    if (tally.winner_id) {
      alive.delete(tally.winner_id)
      elim.set(tally.winner_id, { day, by: 'vote' })
      eliminated = { id: tally.winner_id, role: roleOf(tally.winner_id), name: nameOf(tally.winner_id) }
    }
    events.push({ day_number: day, event_type: 'vote_tally', payload: { counts: tally.counts, winner_id: tally.winner_id, mayor_tiebreak_used: tally.mayor_tiebreak_used, eliminated }, created_at: iso(lastAt) })
    winner = checkWinCondition(snapshot())
  }

  if (!winner) return fail('O jogo não chegou ao fim com estas noites e votos.')
  if (winner !== s.winner_side) return fail('O vencedor não bate certo com as noites e os votos.')
  if (endDay !== s.day_number) return fail('O número de dias não bate certo.')
  if (g.night_actions.some((a) => a.day_number < 1 || a.day_number > endDay) || g.votes.some((v) => v.vote_type === 'day_expulsion' && (v.day_number < 1 || v.day_number > endDay))) {
    return fail('Há ações depois do fim do jogo.')
  }
  for (const p of g.players) {
    if (p.is_alive !== alive.has(p.id)) return fail('Quem ficou em jogo não bate certo com as noites e os votos.')
  }
  const endedAt = validDate(s.ended_at) ? iso(s.ended_at as string) : iso(lastAt)
  events.push({ day_number: endDay, event_type: 'win', payload: { side: winner }, created_at: endedAt })

  // ── Prémios (o mesmo cálculo do site) ──
  const players: RecomputedCampBatch['players'] = g.players.map((p) => ({
    id: p.id,
    user_id: p.user_id as string,
    display_name: nameOf(p.id),
    role: roleOf(p.id),
    is_mayor: p.id === mayorId,
    is_alive: alive.has(p.id),
    eliminated_on_day: elim.get(p.id)?.day ?? null,
    eliminated_by: elim.get(p.id)?.by ?? null,
    joined_at: iso(p.joined_at),
  }))
  const nightActions: RecomputedCampBatch['night_actions'] = g.night_actions.map((a) => ({
    day_number: a.day_number, phase: a.phase as VanaCampNightPhase, actor_player_id: a.actor_player_id, target_player_id: a.target_player_id,
    result: a.phase === 'seer' ? (a.result as 'fiel' | 'infiltrado') : null, created_at: iso(a.created_at),
  }))
  const rewards = vanaCampRewards(
    winner,
    players.map((p) => ({ id: p.id, user_id: p.user_id, display_name: p.display_name, role: p.role, is_alive: p.is_alive, is_mayor: p.is_mayor, is_bot: false })),
    nightActions,
    events as RewardEvent[],
  )
  const points: AwardRow[] = rewards
    .filter((r) => r.user_id && (r.xp > 0 || r.gold > 0))
    .map((r) => ({ target_user_id: r.user_id as string, amount_xp: r.xp, amount_gold: r.gold, description: vanaCampRewardDescription(r) }))

  return {
    ok: true,
    data: {
      session: {
        chat_mode: s.chat_mode, mayor_mode: s.mayor_mode, role_assignment_mode: s.role_assignment_mode,
        day_number: endDay, winner_side: winner, ended_at: endedAt,
      },
      players,
      night_actions: nightActions,
      votes: g.votes.map((v) => ({ day_number: v.day_number, vote_type: v.vote_type, voter_player_id: v.voter_player_id, target_player_id: v.target_player_id, created_at: iso(v.created_at) })),
      events,
      points,
    },
  }
}
