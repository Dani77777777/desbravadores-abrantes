import { createServiceClient } from '@/utils/supabase/service'
import type { RankingRow } from '@/components/leaderboard/RankingParts'

/** Cliente do Supabase do servidor (sessão do utilizador ou service role): só se usa o `.from`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = { from: (table: string) => any }

// Épocas do ranking: tarefas que só o servidor faz. Só importar em código de
// servidor (páginas / server actions). NÃO é 'use server'.

/**
 * Rede de segurança sem pg_cron: fecha a época se já passou a hora do reset.
 * A função SQL decide se é hora e nunca fecha a mesma época duas vezes.
 */
export async function processRankingSeasonReset(): Promise<void> {
  try {
    const { error } = await createServiceClient().rpc('ranking_process_season_reset')
    // Antes de correr a migração a função não existe: não é um erro da página.
    if (error && error.code !== 'PGRST202' && error.code !== '42883') {
      console.warn('ranking_process_season_reset:', error.message)
    }
  } catch (error) {
    console.warn('ranking_process_season_reset:', error)
  }
}

export type SeasonSummary = {
  year: number
  members_count: number
  ended_at: string
}

export type SeasonHistory = {
  seasons: SeasonSummary[]
  /** Linhas por ano, já no formato do ranking (XP e Gold da época, combined_score = Top Global). */
  rows: Record<number, RankingRow[]>
}

type HistoryRow = {
  year: number
  user_id: string
  full_name: string | null
  avatar_url: string | null
  role: string
  section: string | null
  season_xp: number
  season_gold?: number
  gold: number
  score: number
  rank_global: number
}

/** Histórico público das épocas fechadas (null = migração por correr). */
export async function loadSeasonHistory(
  supabase: DbClient,
): Promise<SeasonHistory | null> {
  const { data: seasons, error } = await supabase
    .from('ranking_seasons')
    .select('year, members_count, ended_at')
    .order('year', { ascending: false })
  if (error) return null

  const rows: Record<number, RankingRow[]> = {}
  if (seasons && seasons.length) {
    const all: HistoryRow[] = []
    for (let page = 0; page < 20; page++) {
      const { data, error: e } = await supabase
        .from('ranking_season_history')
        .select('*')
        .order('year', { ascending: false })
        .order('rank_global', { ascending: true })
        .order('full_name', { ascending: true })
        .range(page * 1000, page * 1000 + 999)
      if (e) return null
      all.push(...((data ?? []) as HistoryRow[]))
      if (!data || data.length < 1000) break
    }
    for (const r of all) {
      ;(rows[r.year] ??= []).push({
        id: r.user_id,
        full_name: r.full_name,
        avatar_url: r.avatar_url,
        section: r.section,
        role: r.role,
        season_xp: r.season_xp,
        // Antes da migração do Gold da época, o retrato só tinha o saldo.
        season_gold: r.season_gold ?? r.gold,
        combined_score: r.score,
        is_invested: false,
      })
    }
  }

  return { seasons: (seasons ?? []) as SeasonSummary[], rows }
}

export type SeasonSettings = {
  current_year: number
  season_started_at: string | null
  next_reset_at: string
}

export async function loadSeasonSettings(
  supabase: DbClient,
): Promise<SeasonSettings | null> {
  const { data, error } = await supabase
    .from('ranking_season_settings')
    .select('current_year, season_started_at, next_reset_at')
    .eq('id', 1)
    .maybeSingle()
  if (error || !data) return null
  return data as SeasonSettings
}
