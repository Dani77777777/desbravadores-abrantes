'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { CalendarClock, ChevronDown, ChevronUp } from 'lucide-react'
import { SECTION_LABELS } from '@/utils/permissions'

const nf = new Intl.NumberFormat('pt-PT')

type LegacySeason = {
  id: string
  label: string
  created_at: string
  performed_by_name: string | null
  members_count: number
  reset_xp: boolean
  reset_gold: boolean
  total_xp_removed: number
  total_gold_removed: number
}
type LegacyStanding = {
  user_id: string
  full_name: string | null
  avatar_url: string | null
  section: string | null
  xp: number
  gold: number
  rank: number | null
}

/**
 * Auditoria: o reset de época passou para Gestão → Épocas (XP da época, sem mexer
 * no XP total nem no Gold). Aqui fica só o arquivo, em leitura, dos resets feitos
 * com a ferramenta antiga (points_seasons), se houver algum.
 */
export function LegacyPointsSeasons() {
  const supabase = createClient()

  const [seasons, setSeasons] = useState<LegacySeason[]>([])
  const [expandedSeason, setExpandedSeason] = useState<string | null>(null)
  const [standings, setStandings] = useState<Record<string, LegacyStanding[]>>({})

  useEffect(() => {
    let cancelled = false
    supabase
      .from('points_seasons')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => { if (!cancelled) setSeasons((data as LegacySeason[]) || []) })
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleStandings = async (seasonId: string) => {
    if (expandedSeason === seasonId) return setExpandedSeason(null)
    setExpandedSeason(seasonId)
    if (standings[seasonId]) return
    const { data } = await supabase
      .from('points_season_standings')
      .select('*')
      .eq('season_id', seasonId)
      .not('rank', 'is', null)
      .order('rank', { ascending: true })
      .limit(10)
    setStandings((prev) => ({ ...prev, [seasonId]: (data as LegacyStanding[]) || [] }))
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-5">
        <div className="h-10 w-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
          <CalendarClock className="w-5 h-5" />
        </div>
        <div className="flex-1">
          <h3 className="font-semibold text-slate-900">Reset de época</h3>
          <p className="text-sm text-slate-500">
            Passou para <a href="/admin?tab=epocas" className="font-semibold text-blue-700 hover:underline">Gestão → Épocas</a>:
            o ranking recomeça todos os anos a 1 de janeiro sem mexer no XP total, nos níveis nem no Gold.
          </p>
        </div>
      </div>

      {seasons.length > 0 && (
        <div className="border-t">
          <p className="px-5 pt-3 pb-1 text-[11px] uppercase font-semibold tracking-wider text-slate-500">Arquivo do reset antigo</p>
          <ul className="divide-y">
            {seasons.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => toggleStandings(s.id)}
                  className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-left hover:bg-slate-50"
                >
                  <span className="font-medium text-slate-900">{s.label}</span>
                  <span className="text-xs text-slate-500">
                    {new Date(s.created_at).toLocaleDateString('pt-PT')} · {s.performed_by_name || 'Coordenação'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {s.members_count} membros
                    {s.reset_xp && ` · −${nf.format(s.total_xp_removed)} XP`}
                    {s.reset_gold && ` · −${nf.format(s.total_gold_removed)} Ouro`}
                  </span>
                  <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                    Classificação final {expandedSeason === s.id ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </button>
                {expandedSeason === s.id && (
                  <ol className="px-5 pb-4 space-y-1">
                    {(standings[s.id] || []).map((r) => (
                      <li key={r.user_id} className="flex items-center gap-3 text-sm">
                        <span className="w-5 text-right text-xs tabular-nums text-slate-400">{r.rank}</span>
                        <Avatar className="h-6 w-6">
                          <AvatarImage src={r.avatar_url ?? undefined} className="object-cover" />
                          <AvatarFallback className="text-[9px] font-bold bg-slate-200">{r.full_name?.charAt(0)}</AvatarFallback>
                        </Avatar>
                        <span className="flex-1 min-w-0 truncate text-slate-800">
                          {r.full_name} <span className="text-xs text-slate-400">{SECTION_LABELS[r.section ?? ''] || ''}</span>
                        </span>
                        <span className="text-xs tabular-nums text-slate-600">{nf.format(r.xp)} XP · {nf.format(r.gold)} Ouro</span>
                      </li>
                    ))}
                    {standings[s.id]?.length === 0 && <li className="text-xs text-slate-400">Sem desbravadores com pontos nesta época.</li>}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
