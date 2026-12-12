'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { effectiveRole } from '@/utils/permissions'
import {
  GAME_ROLES,
  POINTS_MULTIPLIERS,
  getGame,
  isOpenToEveryone,
  fetchPointCampaigns,
  normalizeGameSetting,
  resolveMultiplierWindow,
  type GameRole,
  type GameSetting,
  type PointCampaign,
} from '@/utils/games'
import {
  isEndlessReady,
  normalizeEndlessSetting,
  validateEndlessInput,
  type EndlessSetting,
} from '@/utils/endless'

/** Colunas/tabela em falta: a migração ainda não foi corrida no Supabase. */
const MISSING_COLUMN_CODES = ['42P01', '42703', 'PGRST204', 'PGRST205']

/** Ativa/desativa um jogo, define quem pode entrar e se fica escondido. Só a coordenação (RLS garante o mesmo). */
export async function updateGameSetting(
  gameId: string,
  input: { enabled: boolean; allowed_roles: string[]; hidden: boolean },
): Promise<{ setting?: GameSetting; error?: string }> {
  if (!getGame(gameId)) return { error: 'Jogo desconhecido.' }

  const roles = GAME_ROLES.filter((r) => input.allowed_roles.includes(r)) as GameRole[]
  if (roles.length === 0) return { error: 'Escolhe pelo menos um grupo. Para bloquear todos, desativa o jogo.' }

  const enabled = !!input.enabled
  // Aberto a todos não há de quem esconder: limpa a opção para não voltar a esconder
  // o jogo de surpresa numa restrição futura.
  const hidden = !!input.hidden && !isOpenToEveryone({ enabled, allowed_roles: roles })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, helper_role')
    .eq('id', user.id)
    .maybeSingle()
  if (effectiveRole(profile) !== 'coordenador') {
    return { error: 'Só a coordenação pode alterar a disponibilidade dos jogos.' }
  }

  const { data, error } = await supabase
    .from('game_settings')
    .upsert(
      {
        game_id: gameId,
        enabled,
        allowed_roles: roles,
        hidden,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'game_id' },
    )
    .select('*')
    .single()

  if (error) {
    return {
      error: MISSING_COLUMN_CODES.includes(error.code)
        ? 'Falta correr supabase-migration-game-settings.sql no Supabase.'
        : error.message,
    }
  }

  revalidatePath('/')
  revalidatePath('/jogos')
  revalidatePath('/admin')
  return { setting: normalizeGameSetting(gameId, data as Partial<GameSetting>) }
}

// ── Multiplicador de pontos (campanhas em fila) ───────────────
// Só jogos singleplayer: nos jogos ao vivo é o anfitrião que paga no fim da
// sessão, com valores fixos, e não faz sentido multiplicá-los aqui.
// Cada campanha é uma linha de game_point_campaigns; podem estar várias em
// fila e, se se sobrepuserem, game_points_multiplier usa a maior.

type CampaignsResult = { campaigns?: PointCampaign[]; error?: string }

const MISSING_CAMPAIGNS_MESSAGE = 'Falta correr supabase-migration-game-point-campaigns.sql no Supabase.'

/** Cliente + garantia de que quem pede é da coordenação. */
async function coordinatorClient() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Sessão expirada. Volta a entrar.' as const }
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, helper_role')
    .eq('id', user.id)
    .maybeSingle()
  if (effectiveRole(profile) !== 'coordenador') {
    return { error: 'Só a coordenação pode mexer no multiplicador de pontos.' as const }
  }
  return { supabase, user }
}

async function afterCampaignChange(
  supabase: Awaited<ReturnType<typeof createClient>>,
  gameId: string,
  href: string,
): Promise<CampaignsResult> {
  revalidatePath('/')
  revalidatePath('/jogos')
  revalidatePath('/admin')
  revalidatePath(href)
  const map = await fetchPointCampaigns(supabase, gameId)
  return { campaigns: map[gameId] ?? [] }
}

/** Junta uma campanha à fila do jogo. startsAt null = começa já. */
export async function createPointCampaign(
  gameId: string,
  input: { multiplier: number; startsAt?: string | null; endsAt: string | null },
): Promise<CampaignsResult> {
  const game = getGame(gameId)
  if (!game) return { error: 'Jogo desconhecido.' }
  if (!game.singlePlayer) return { error: 'O multiplicador só existe nos jogos de um jogador.' }

  const multiplier = Number(input.multiplier)
  if (!(POINTS_MULTIPLIERS as readonly number[]).includes(multiplier) || multiplier <= 1) {
    return { error: 'Multiplicador inválido.' }
  }
  const window = resolveMultiplierWindow(input.startsAt, input.endsAt)
  if ('error' in window) return { error: window.error }

  const auth = await coordinatorClient()
  if ('error' in auth) return { error: auth.error }
  const { supabase, user } = auth

  const { error } = await supabase.from('game_point_campaigns').insert({
    game_id: gameId,
    multiplier,
    starts_at: window.startsAt.toISOString(),
    ends_at: window.endsAt.toISOString(),
    created_by: user.id,
  })
  if (error) {
    return { error: MISSING_COLUMN_CODES.includes(error.code) ? MISSING_CAMPAIGNS_MESSAGE : error.message }
  }
  return afterCampaignChange(supabase, gameId, game.href)
}

/**
 * Tira uma campanha da fila: se já começou termina agora (fica no histórico);
 * se ainda não começou, é apagada.
 */
export async function endPointCampaign(gameId: string, campaignId: string): Promise<CampaignsResult> {
  const game = getGame(gameId)
  if (!game) return { error: 'Jogo desconhecido.' }

  const auth = await coordinatorClient()
  if ('error' in auth) return { error: auth.error }
  const { supabase } = auth

  const { data: row, error: readError } = await supabase
    .from('game_point_campaigns')
    .select('id, starts_at, ends_at')
    .eq('id', campaignId)
    .eq('game_id', gameId)
    .maybeSingle()
  if (readError) {
    return { error: MISSING_COLUMN_CODES.includes(readError.code) ? MISSING_CAMPAIGNS_MESSAGE : readError.message }
  }
  if (!row) return afterCampaignChange(supabase, gameId, game.href)

  const now = new Date()
  // Estritamente depois do início: o CHECK exige ends_at > starts_at.
  const started = new Date(row.starts_at).getTime() < now.getTime()
  const ended = new Date(row.ends_at).getTime() <= now.getTime()
  if (!ended) {
    const { error } = started
      ? await supabase.from('game_point_campaigns').update({ ends_at: now.toISOString() }).eq('id', campaignId)
      : await supabase.from('game_point_campaigns').delete().eq('id', campaignId)
    if (error) return { error: error.message }
  }
  return afterCampaignChange(supabase, gameId, game.href)
}

// ── Modo Infinito ─────────────────────────────────────────────
// Um modo à parte nos jogos diários: só XP, até um máximo por dia.
// Ver utils/endless.ts e supabase-migration-modo-infinito.sql.

export async function updateEndlessSetting(
  gameId: string,
  input: { enabled: boolean; xp_per_win: number; daily_cap_xp: number },
): Promise<{ setting?: EndlessSetting; error?: string }> {
  if (!isEndlessReady(gameId)) return { error: 'Este jogo ainda não tem modo Infinito.' }

  const checked = validateEndlessInput(input)
  if (checked.error || !checked.value) return { error: checked.error }

  const ctx = await coordinatorClient()
  if ('error' in ctx) {
    return { error: ctx.error === 'Sessão expirada. Volta a entrar.' ? ctx.error : 'Só a coordenação pode mexer no modo Infinito.' }
  }

  const { data, error } = await ctx.supabase
    .from('game_endless_settings')
    .upsert(
      { game_id: gameId, ...checked.value, updated_by: ctx.user.id, updated_at: new Date().toISOString() },
      { onConflict: 'game_id' },
    )
    .select('*')
    .single()

  if (error) {
    return {
      error: MISSING_COLUMN_CODES.includes(error.code)
        ? 'Falta correr supabase-migration-modo-infinito.sql no Supabase.'
        : error.message,
    }
  }

  const game = getGame(gameId)
  revalidatePath('/admin')
  if (game) revalidatePath(game.href)
  return { setting: normalizeEndlessSetting(gameId, data as Partial<EndlessSetting>) }
}
