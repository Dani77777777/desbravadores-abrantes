import { CheckCircle2, Clock, XCircle } from 'lucide-react'
import type { SuggestionRow } from '@/lib/vana-quest-suggestions-server'
import { CLUBE } from '@/clube.config'

const fmt = (iso: string) => new Date(iso).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric', timeZone: CLUBE.fuso })

/** As sugestões do membro e o que aconteceu a cada uma. */
export function MySuggestions({ suggestions }: { suggestions: SuggestionRow[] }) {
  if (suggestions.length === 0) return null
  return (
    <section className="bg-white rounded-2xl border shadow-sm p-4 sm:p-6 space-y-3">
      <h2 className="font-bold text-gray-900">As minhas sugestões</h2>
      <ul className="space-y-2">
        {suggestions.map((s) => (
          <li key={s.id} className="flex items-start gap-3 rounded-xl border p-3">
            {s.status === 'approved' ? <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
              : s.status === 'rejected' ? <XCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              : <Clock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />}
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 break-words">{s.title}</p>
              <p className="text-xs text-gray-500">
                {s.questions.length} pergunta{s.questions.length !== 1 ? 's' : ''} · enviada {s.source === 'app' ? 'pela app' : 'no site'} a {fmt(s.created_at)}
                {' · '}
                {s.status === 'approved' ? <b className="text-green-700">Aprovada{s.xp_awarded ? ` (+${s.xp_awarded} XP)` : ''}</b>
                  : s.status === 'rejected' ? <b className="text-red-600">Não aprovada</b>
                  : <b className="text-amber-600">À espera de revisão</b>}
              </p>
              {s.review_note && <p className="text-sm text-gray-600 mt-1">Nota: {s.review_note}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
