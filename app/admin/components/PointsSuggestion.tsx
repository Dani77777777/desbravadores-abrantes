'use client'

import { Coins, Info, Lightbulb, Trophy } from 'lucide-react'
import { suggestPoints, xpAt, type GuideLevel } from '@/utils/points-guide'

const LEVELS: { id: GuideLevel; label: string }[] = [
  { id: 'menos', label: 'Menos' },
  { id: 'normal', label: 'Normal' },
  { id: 'mais', label: 'Mais' },
]

interface PointsSuggestionProps {
  reason: string
  xp: number
  gold: number
  onPick: (xp: number, gold: number) => void
}

/** XP e Gold sugeridos pela tabela de pontos enquanto se escreve o motivo. Nunca preenche sozinho. */
export function PointsSuggestion({ reason, xp, gold, onPick }: PointsSuggestionProps) {
  const { suggestions, total, warning } = suggestPoints(reason)

  if (warning) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        <Info className="h-4 w-4 shrink-0" /> {warning}
      </p>
    )
  }
  if (suggestions.length === 0) return null

  return (
    <div role="group" aria-label="Pontos sugeridos pela tabela" className="space-y-3 rounded-lg border border-blue-100 bg-blue-50/60 p-3">
      <p className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
        <Lightbulb className="h-3.5 w-3.5" /> Sugestão da tabela de pontos
      </p>

      {suggestions.map((s) => {
        // Valores iguais (ex.: 5/5/5) aparecem uma só vez, com o nome do normal.
        const options = LEVELS.filter(({ id }) => id === 'normal' || xpAt(s, id) !== s.xp)
        return (
          <div key={s.id} className="space-y-1.5">
            <p className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-slate-700">
              <span className="font-semibold">{s.label}</span>
              <span className="flex items-center gap-1 text-slate-500">
                <Coins className="h-3 w-3 text-yellow-600" /> {s.gold > 0 ? `${s.gold} Ouro` : 'sem Ouro'}
              </span>
            </p>
            <div className="flex gap-1.5">
              {options.map(({ id, label }) => {
                const value = xpAt(s, id)
                const picked = xp === value && gold === s.gold
                const advised = id === s.level
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={picked}
                    aria-label={`${s.label}, ${label}: ${value} XP e ${s.gold} Ouro`}
                    onClick={() => onPick(value, s.gold)}
                    className={`min-h-11 flex-1 rounded-md border px-2 py-1 text-xs transition-colors ${
                      picked
                        ? 'border-blue-800 bg-blue-800 text-white'
                        : advised
                          ? 'border-blue-400 bg-white text-blue-900 hover:bg-blue-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span className="block">{label}</span>
                    <span className="block font-bold">{value} XP</span>
                  </button>
                )
              })}
            </div>
            {s.note && <p className="text-xs text-slate-500">{s.note}</p>}
          </div>
        )
      })}

      {total && (
        <button
          type="button"
          aria-pressed={xp === total.xp && gold === total.gold}
          onClick={() => onPick(total.xp, total.gold)}
          className={`flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-bold transition-colors ${
            xp === total.xp && gold === total.gold
              ? 'border-blue-800 bg-blue-800 text-white'
              : 'border-blue-400 bg-white text-blue-900 hover:bg-blue-100'
          }`}
        >
          <Trophy className="h-3.5 w-3.5" /> Somar {total.count === 2 ? 'os dois' : `os ${total.count}`}: {total.xp} XP{total.gold > 0 && ` e ${total.gold} Ouro`}
        </button>
      )}
    </div>
  )
}
