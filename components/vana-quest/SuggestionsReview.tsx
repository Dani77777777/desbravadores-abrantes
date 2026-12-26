'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, ChevronDown, ChevronRight, Lightbulb, X } from 'lucide-react'
import { approveVanaQuestSuggestion, rejectVanaQuestSuggestion } from '@/lib/actions/vana-quest-suggestions'
import { SUGGESTION_DEFAULT_XP, SUGGESTION_MAX_XP } from '@/utils/vana-quest-suggestions'
import type { PendingSuggestion } from '@/lib/vana-quest-suggestions-server'
import { CLUBE } from '@/clube.config'

const fmt = (iso: string) => new Date(iso).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', timeZone: CLUBE.fuso })

/** Gestão do VanaQuest: sugestões dos membros por rever (aprovar com XP ou recusar com nota). */
export function SuggestionsReview({ suggestions }: { suggestions: PendingSuggestion[] }) {
  if (suggestions.length === 0) return null
  return (
    <section className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 space-y-3">
      <h2 className="font-bold text-amber-950 flex items-center gap-2">
        <Lightbulb className="w-4 h-4" /> Sugestões dos membros ({suggestions.length})
      </h2>
      <p className="text-sm text-amber-900/80">
        Ao aprovar, a quest passa a ser do clube (podes corrigi-la depois em Perguntas) e o autor ganha o XP que escolheres.
      </p>
      <ul className="space-y-2">
        {suggestions.map((s) => <SuggestionItem key={s.id} s={s} />)}
      </ul>
    </section>
  )
}

function SuggestionItem({ s }: { s: PendingSuggestion }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [xp, setXp] = useState(SUGGESTION_DEFAULT_XP)
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()

  const approve = () => start(async () => {
    const res = await approveVanaQuestSuggestion(s.id, xp)
    if (!res.ok) return void toast.error(res.error ?? 'Erro')
    toast.success(`«${s.title}» aprovada${xp > 0 ? ` (+${xp} XP para ${s.author_name ?? 'o autor'})` : ''}.`)
    router.push(`/admin/vana-quest/${res.questId}`)
  })
  const reject = () => start(async () => {
    const res = await rejectVanaQuestSuggestion(s.id, note)
    if (!res.ok) return void toast.error(res.error ?? 'Erro')
    toast.success('Sugestão recusada. O autor recebe um aviso.')
    router.refresh()
  })

  return (
    <li className="bg-white rounded-xl border p-3 sm:p-4 space-y-3">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-start gap-2 text-left">
        {open ? <ChevronDown className="w-4 h-4 mt-1 shrink-0" /> : <ChevronRight className="w-4 h-4 mt-1 shrink-0" />}
        <span className="min-w-0">
          <span className="font-bold text-gray-900 break-words">{s.title}</span>
          <span className="block text-xs text-gray-500">
            {s.author_name ?? 'Membro'} · {s.questions.length} pergunta{s.questions.length !== 1 ? 's' : ''} · {s.source === 'app' ? 'pela app' : 'no site'} · {fmt(s.created_at)}
          </span>
        </span>
      </button>

      {open && (
        <div className="space-y-2">
          {s.description && <p className="text-sm text-gray-600">{s.description}</p>}
          <ol className="space-y-2">
            {s.questions.map((q, i) => (
              <li key={i} className="rounded-lg bg-gray-50 p-3 text-sm">
                <p className="font-semibold text-gray-900">{i + 1}. {q.question_text}</p>
                <ul className="mt-1 grid sm:grid-cols-2 gap-x-4">
                  {(['A', 'B', 'C', 'D'] as const).map((o) => (
                    <li key={o} className={q.correct_option === o ? 'font-bold text-green-700' : 'text-gray-600'}>
                      {o}) {q[`option_${o.toLowerCase()}` as 'option_a']}{q.correct_option === o ? ' ✓' : ''}
                    </li>
                  ))}
                </ul>
                {q.explanation && <p className="mt-1 text-xs text-gray-500">{q.explanation}</p>}
                <p className="mt-1 text-xs text-gray-400">{q.time_seconds} s · ×{q.points_multiplier}</p>
              </li>
            ))}
          </ol>
        </div>
      )}

      {rejecting ? (
        <div className="space-y-2">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="Nota para o autor (opcional): o que pode melhorar" className="w-full border rounded-xl px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <button disabled={pending} onClick={reject} className="px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-bold disabled:opacity-50">Recusar</button>
            <button disabled={pending} onClick={() => setRejecting(false)} className="px-4 py-2 rounded-xl text-sm font-semibold text-gray-600">Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700">
            XP para o autor
            <input type="number" min={0} max={SUGGESTION_MAX_XP} step={10} value={xp} onChange={(e) => setXp(Number(e.target.value))} className="w-24 border rounded-xl px-3 py-2" />
          </label>
          <button disabled={pending} onClick={approve} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-green-600 text-white text-sm font-bold hover:bg-green-500 disabled:opacity-50">
            <Check className="w-4 h-4" /> {pending ? 'A aprovar…' : 'Aprovar'}
          </button>
          <button disabled={pending} onClick={() => setRejecting(true)} className="flex items-center gap-1.5 px-4 py-2 rounded-xl border text-sm font-semibold text-red-700 hover:bg-red-50">
            <X className="w-4 h-4" /> Recusar…
          </button>
        </div>
      )}
    </li>
  )
}
