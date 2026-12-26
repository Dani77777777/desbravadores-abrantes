'use client'

import { useState } from 'react'
import { Coins, History, Star, Trophy } from 'lucide-react'
import { Podium, RankList, sortRanking, type RankingRow, type RankingType } from './RankingParts'
import { CLUBE } from '@/clube.config'

type Season = { year: number; members_count: number; ended_at: string }

const dateFmt = new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: CLUBE.fuso })

/** Separador "Histórico" do Ranking: pódio e lista final de cada época fechada. */
export function SeasonHistory({
  seasons,
  rows,
  userId,
}: {
  seasons: Season[]
  rows: Record<number, RankingRow[]>
  userId?: string
}) {
  const [year, setYear] = useState<number | null>(seasons[0]?.year ?? null)
  const [type, setType] = useState<RankingType>('combined')

  if (seasons.length === 0 || year === null) {
    return (
      <div className="rounded-3xl border-2 border-dashed border-white/15 px-6 py-14 text-center text-blue-200/70">
        <History className="mx-auto mb-3 h-8 w-8 text-blue-200/40" />
        Ainda não há épocas terminadas. A classificação final de cada ano aparece aqui depois do reset de 1 de janeiro.
      </div>
    )
  }

  const season = seasons.find((s) => s.year === year) ?? seasons[0]
  const data = sortRanking(rows[season.year] ?? [], type)
  // A fronteira é exclusiva: a época acabou no instante anterior.
  const endedLabel = dateFmt.format(new Date(new Date(season.ended_at).getTime() - 1))

  return (
    <div className="space-y-8">
      <div className="flex flex-col items-center gap-4">
        <div role="radiogroup" aria-label="Época" className="flex flex-wrap justify-center gap-2">
          {seasons.map((s) => (
            <button
              key={s.year}
              type="button"
              role="radio"
              aria-checked={s.year === season.year}
              onClick={() => setYear(s.year)}
              className={`cursor-pointer rounded-full px-4 py-1.5 text-sm font-extrabold transition ${
                s.year === season.year
                  ? 'bg-yellow-400 text-blue-950'
                  : 'bg-white/[0.07] text-blue-100/80 ring-1 ring-inset ring-white/10 hover:text-white'
              }`}
            >
              Época {s.year}
            </button>
          ))}
        </div>

        <div role="radiogroup" aria-label="Ranking" className="inline-flex gap-1 rounded-full bg-white/[0.07] p-1 ring-1 ring-inset ring-white/10">
          {([
            { value: 'combined', label: 'Top Global', short: 'Global', icon: Star },
            { value: 'xp', label: 'XP da época', short: 'XP', icon: Trophy },
            { value: 'gold', label: 'Gold da época', short: 'Gold', icon: Coins },
          ] as const).map(({ value, label, short, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={type === value}
              onClick={() => setType(value)}
              className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                type === value ? 'bg-white text-blue-950' : 'text-blue-100/70 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="sm:hidden">{short}</span>
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        <p className="text-center text-sm text-blue-200/70">
          Classificação final da Época {season.year} · {season.members_count} membros · terminou a {endedLabel}
        </p>
      </div>

      {/* key: ao mudar de época ou de ranking, o pódio volta a animar */}
      <div key={`${season.year}-${type}`} className="space-y-8 pt-6">
        <Podium data={data} type={type} userId={userId} />
        <RankList data={data} type={type} userId={userId} />
      </div>
    </div>
  )
}
