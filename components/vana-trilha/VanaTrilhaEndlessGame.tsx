'use client'

// VanaTrilha Infinita: pergunta atrás de pergunta, de estações que não sejam a
// do dia. A sequência conta as respostas certas seguidas. Usa o cartão de
// pergunta do diário; a resposta certa só chega depois de responder.

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, BookOpen, Flame, HeartCrack, Infinity as InfinityIcon, Loader2, Sparkles, Target, Trophy, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { endlessRewardLabel, type EndlessSetting } from '@/utils/endless'
import {
  answerVanaTrilhaEndlessQuestion,
  startVanaTrilhaEndlessRound,
  type TrilhaAnswerResult,
} from '@/lib/actions/vana-trilha-endless'
import type { TrilhaRoundView } from '@/lib/vana-trilha-server'
import type { EndlessStatsView } from '@/lib/endless-server'
import QuestionCard from './QuestionCard'
import BibleReference from './BibleReference'
import './VanaTrilha.css'

interface Props {
  initialRound: TrilhaRoundView | null
  initialStats: EndlessStatsView
  initialTodayXp: number
  setting: EndlessSetting
}

export default function VanaTrilhaEndlessGame({ initialRound, initialStats, initialTodayXp, setting }: Props) {
  const [round, setRound] = useState<TrilhaRoundView | null>(initialRound)
  const [stats, setStats] = useState(initialStats)
  const [todayXp, setTodayXp] = useState(initialTodayXp)
  const [chosen, setChosen] = useState<number | null>(null)
  const [result, setResult] = useState<TrilhaAnswerResult | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [starting, setStarting] = useState(false)
  const [shakeKey, setShakeKey] = useState(0)

  const rewardsOn = setting.enabled && setting.xp_per_win > 0 && setting.daily_cap_xp > 0
  const capReached = rewardsOn && todayXp >= setting.daily_cap_xp

  const startRound = useCallback(async () => {
    setStarting(true)
    try {
      const res = await startVanaTrilhaEndlessRound()
      if (res.error || !res.round) {
        toast.error(res.error || 'Não foi possível começar a ronda.')
        return
      }
      setRound(res.round)
      setChosen(null)
      setResult(null)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      toast.error('Não foi possível começar a ronda.')
    } finally {
      setStarting(false)
    }
  }, [])

  const answer = useCallback(async (index: number) => {
    if (!round || submitting || result) return
    setChosen(index)
    setSubmitting(true)
    try {
      const res = await answerVanaTrilhaEndlessQuestion(round.id, index)
      if (res.error) {
        toast.error(res.error)
        setChosen(null)
        return
      }
      setResult(res)
      if (res.stats) setStats(res.stats)
      if (res.reward) setTodayXp(res.reward.todayXp)
      if (!res.correct) setShakeKey((k) => k + 1)
    } catch {
      toast.error('Não foi possível guardar a resposta.')
      setChosen(null)
    } finally {
      setSubmitting(false)
    }
  }, [round, submitting, result])

  const statsBar = (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm font-bold">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-orange-700">
        <Flame className="h-4 w-4" /> {stats.currentStreak} seguida{stats.currentStreak === 1 ? '' : 's'}
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-amber-700">
        <Trophy className="h-4 w-4" /> Recorde {stats.bestStreak}
      </span>
      {stats.rounds > 0 && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-slate-600">
          <Target className="h-4 w-4" /> {stats.wins}/{stats.rounds} certas ({Math.round((stats.wins / stats.rounds) * 100)}%)
        </span>
      )}
      {rewardsOn && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-blue-700">
          <Zap className="h-4 w-4" /> {Math.min(todayXp, setting.daily_cap_xp)}/{setting.daily_cap_xp} XP hoje
        </span>
      )}
    </div>
  )

  if (!round) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-6 rounded-[2.5rem] border border-amber-100 bg-white p-8 text-center shadow-sm">
        <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-[#1E3A5F]">
          <InfinityIcon className="h-12 w-12 text-amber-400" />
        </div>
        <div>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-black uppercase tracking-wider text-amber-800">
            Só para experts
          </span>
          <h1 className="mt-3 text-3xl font-black text-slate-800">VanaTrilha Infinita</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Pergunta atrás de pergunta, de toda a Rota da Promessa (menos a estação de hoje). Um erro acaba a sequência.
          </p>
          <p className="mt-2 text-xs font-bold text-slate-400">{endlessRewardLabel(setting)}</p>
        </div>
        {statsBar}
        <button
          type="button"
          onClick={startRound}
          disabled={starting}
          className="w-full rounded-2xl bg-[#1E3A5F] py-4 font-bold text-white shadow-lg transition-all hover:bg-[#16304f] active:scale-95 disabled:opacity-60"
        >
          {starting ? 'A escolher a pergunta…' : 'COMEÇAR'}
        </button>
      </div>
    )
  }

  const answered = result !== null

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="rounded-full bg-[#1E3A5F] px-4 py-1 text-xs font-black uppercase tracking-widest text-amber-300">
          VanaTrilha — Infinita ∞
        </span>
        {statsBar}
      </div>

      <QuestionCard
        step={{ kind: 'question', question: round.question }}
        label={`Estação: ${round.stationName}`}
        onAnswer={answer}
        chosen={chosen}
        submitting={submitting}
        revealedCorrect={answered ? result.correctIndex ?? null : null}
        shakeKey={shakeKey}
      />

      {answered && (
        <div
          className={`vt-pop rounded-3xl border-2 p-4 sm:p-5 ${result.correct ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}
          aria-live="polite"
        >
          <div className="flex items-start gap-3">
            <div
              className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl text-white ${result.correct ? 'bg-emerald-500' : 'bg-rose-500'}`}
            >
              {result.correct ? <Sparkles className="h-6 w-6" /> : <HeartCrack className="h-6 w-6" />}
            </div>
            <div className="min-w-0">
              <p className="text-lg font-black text-slate-900">
                {result.correct ? `Certo! ${stats.currentStreak} seguida${stats.currentStreak === 1 ? '' : 's'}.` : 'Fim da sequência.'}
              </p>
              <p className="text-sm font-medium text-slate-700">
                {result.correct
                  ? rewardsOn
                    ? result.reward && result.reward.xp > 0
                      ? `+${result.reward.xp} XP (${Math.min(todayXp, setting.daily_cap_xp)}/${setting.daily_cap_xp} hoje)`
                      : capReached
                        ? `Já ganhaste os ${setting.daily_cap_xp} XP de hoje. Agora é pelo recorde!`
                        : 'Sem XP nesta pergunta.'
                    : `O teu recorde é ${stats.bestStreak}.`
                  : `O teu recorde é ${stats.bestStreak}. Recomeça já!`}
              </p>
            </div>
          </div>

          {!result.correct && result.correctAnswer && (
            <p className="mt-3 rounded-2xl bg-white/80 px-3 py-2 text-sm text-slate-700">
              A resposta certa era: <strong className="text-slate-900">{result.correctAnswer}</strong>
            </p>
          )}

          {result.explanation && (
            <div className="mt-3 rounded-2xl bg-white p-3">
              <p className="text-sm leading-relaxed text-slate-700">{result.explanation}</p>
              {result.reference && (
                <p className="mt-2 text-xs font-bold text-amber-700">
                  <BibleReference reference={result.reference} className="inline-flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5" /> {result.reference}
                  </BibleReference>
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={startRound}
            disabled={starting}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#1E3A5F] px-4 py-3 text-base font-bold text-white shadow-lg transition-all hover:bg-[#16304f] active:scale-[0.98] disabled:opacity-60"
          >
            {starting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <>
                {result.correct ? 'Próxima pergunta' : 'Nova sequência'} <ArrowRight className="h-5 w-5" />
              </>
            )}
          </button>
          <Link
            href="/jogos/vana-trilha"
            className="mt-2 flex min-h-11 w-full items-center justify-center rounded-2xl bg-white px-4 py-2.5 text-sm font-bold text-slate-600 ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50"
          >
            Voltar à VanaTrilha
          </Link>
        </div>
      )}
    </div>
  )
}
