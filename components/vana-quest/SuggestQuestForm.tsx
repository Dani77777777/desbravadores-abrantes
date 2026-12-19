'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { FileUp, Plus, Send, Trash2 } from 'lucide-react'
import { submitVanaQuestSuggestion } from '@/lib/actions/vana-quest-suggestions'
import { questsFromVanaFile, SUGGESTION_MAX_QUESTIONS, type SuggestedQuest } from '@/utils/vana-quest-suggestions'
import { VANA_QUEST_THEMES } from './themes'

type Draft = {
  question_text: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_option: '' | 'A' | 'B' | 'C' | 'D'
  explanation: string
  time_seconds: number
  points_multiplier: number
}

const empty = (): Draft => ({ question_text: '', option_a: '', option_b: '', option_c: '', option_d: '', correct_option: '', explanation: '', time_seconds: 20, points_multiplier: 1 })
const OPTIONS = ['A', 'B', 'C', 'D'] as const
const input = 'w-full border rounded-xl px-3 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500'

/** Escrever as perguntas aqui, ou carregar o .vana exportado na app Vana Local. */
export function SuggestQuestForm() {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [theme, setTheme] = useState('normal')
  const [questions, setQuestions] = useState<Draft[]>([empty()])
  const [fromFile, setFromFile] = useState<SuggestedQuest[] | null>(null)
  const [pending, start] = useTransition()

  const set = (i: number, patch: Partial<Draft>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)))

  function load(q: SuggestedQuest) {
    setTitle(q.title)
    setDescription(q.description ?? '')
    setTheme(q.theme)
    setQuestions(q.questions.map((x) => ({ ...x, explanation: x.explanation ?? '' })))
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    try {
      const quests = questsFromVanaFile(await file.text())
      load(quests[0])
      setFromFile(quests.length > 1 ? quests : null)
      toast.success(quests.length > 1 ? `O ficheiro tem ${quests.length} quests: escolhe qual queres sugerir.` : 'Quest carregada. Revê e envia.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível ler o ficheiro.')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function submit() {
    start(async () => {
      try {
        const res = await submitVanaQuestSuggestion({ title, description, theme, questions })
        if (!res.ok) return void toast.error(res.error ?? 'Erro')
        toast.success('Sugestão enviada! Vais receber um aviso quando for revista.')
        setTitle('')
        setDescription('')
        setTheme('normal')
        setQuestions([empty()])
        setFromFile(null)
        router.refresh()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Erro')
      }
    })
  }

  return (
    <section className="bg-white rounded-2xl border shadow-sm p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-blue-50 border border-blue-100 p-3">
        <p className="flex-1 min-w-48 text-sm text-blue-900">
          Fizeste a quest na app Vana Local? Exporta-a para um ficheiro <b>.vana</b> e carrega-o aqui — ou, com a tua conta ligada à app, usa <b>Enviar ao clube</b> lá mesmo.
        </p>
        <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border text-sm font-semibold text-blue-800 hover:bg-blue-100">
          <FileUp className="w-4 h-4" /> Carregar .vana
        </button>
        <input ref={fileRef} type="file" accept=".vana,application/json" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      </div>

      {fromFile && (
        <label className="block text-sm font-semibold text-gray-700">Quest do ficheiro
          <select className={`${input} mt-1`} onChange={(e) => load(fromFile[Number(e.target.value)])}>
            {fromFile.map((q, i) => <option key={i} value={i}>{q.title} ({q.questions.length} perg.)</option>)}
          </select>
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block text-sm font-semibold text-gray-700">Título
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={`${input} mt-1`} placeholder="Ex.: Heróis da Bíblia" />
        </label>
        <label className="block text-sm font-semibold text-gray-700">Tema
          <select value={theme} onChange={(e) => setTheme(e.target.value)} className={`${input} mt-1`}>
            {VANA_QUEST_THEMES.map((t) => <option key={t.id} value={t.id}>{t.emoji} {t.name}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-sm font-semibold text-gray-700">Descrição (opcional)
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} className={`${input} mt-1`} />
      </label>

      <ol className="space-y-4">
        {questions.map((q, i) => (
          <li key={i} className="rounded-2xl border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-bold text-gray-900">Pergunta {i + 1}</p>
              {questions.length > 1 && (
                <button type="button" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50" aria-label={`Apagar a pergunta ${i + 1}`}>
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
            <textarea value={q.question_text} onChange={(e) => set(i, { question_text: e.target.value })} maxLength={300} rows={2} className={input} placeholder="Escreve a pergunta" />
            <div className="grid gap-2 sm:grid-cols-2">
              {OPTIONS.map((o) => {
                const key = `option_${o.toLowerCase()}` as 'option_a'
                const right = q.correct_option === o
                return (
                  <div key={o} className={`flex items-center gap-2 rounded-xl border px-2 ${right ? 'border-green-500 bg-green-50' : ''}`}>
                    <button type="button" onClick={() => set(i, { correct_option: o })} title="Marcar como a certa" className={`w-7 h-7 shrink-0 rounded-full text-xs font-black ${right ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600'}`}>{o}</button>
                    <input value={q[key]} onChange={(e) => set(i, { [key]: e.target.value } as Partial<Draft>)} maxLength={120} className="flex-1 min-w-0 py-2.5 text-base sm:text-sm bg-transparent focus:outline-none" placeholder={`Opção ${o}`} />
                  </div>
                )
              })}
            </div>
            <p className="text-xs text-gray-500">{q.correct_option ? `Resposta certa: ${q.correct_option}` : 'Carrega na letra da resposta certa.'}</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
              <input value={q.explanation} onChange={(e) => set(i, { explanation: e.target.value })} maxLength={500} className={input} placeholder="Explicação (opcional)" />
              <select value={q.time_seconds} onChange={(e) => set(i, { time_seconds: Number(e.target.value) })} className={input} aria-label="Tempo">
                {[10, 20, 30, 45, 60, 90, 120].map((t) => <option key={t} value={t}>{t} s</option>)}
              </select>
              <select value={q.points_multiplier} onChange={(e) => set(i, { points_multiplier: Number(e.target.value) })} className={input} aria-label="Pontos">
                {[1, 2, 3].map((m) => <option key={m} value={m}>×{m} pontos</option>)}
              </select>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          disabled={questions.length >= SUGGESTION_MAX_QUESTIONS}
          onClick={() => setQuestions((qs) => [...qs, empty()])}
          className="flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl border font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <Plus className="w-4 h-4" /> Mais uma pergunta
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={submit}
          className="sm:ml-auto flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-blue-900 text-white font-bold hover:bg-blue-800 disabled:opacity-50"
        >
          <Send className="w-4 h-4" /> {pending ? 'A enviar…' : 'Enviar sugestão'}
        </button>
      </div>
    </section>
  )
}
