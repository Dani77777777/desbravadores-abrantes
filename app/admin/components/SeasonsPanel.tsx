'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertTriangle, CalendarClock, Eye, History, Loader2, Pencil, RotateCcw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import {
  SECTION_LABELS,
  buildAwards,
  buildGameAwards,
  formatLisbonDateTime,
  isoToLisbonLocal,
  lisbonLocalToIso,
  type SeasonHighlights,
} from '@/utils/ranking-seasons'

const CONFIRM_WORD = 'RESETAR'
const nf = new Intl.NumberFormat('pt-PT')

type Settings = { current_year: number; season_started_at: string | null; next_reset_at: string }
type ClosedSeason = { year: number; ended_at: string; closed_at: string; manual: boolean; members_count: number }
type PreviewRow = {
  user_id: string
  full_name: string | null
  avatar_url: string | null
  role: string
  section: string | null
  season_xp: number
  season_gold: number
  gold: number
  score: number
  rank_global: number
  rank_xp: number
}
type Preview = {
  year: number
  started_at: string | null
  until: string
  next_reset_at: string
  standings: PreviewRow[]
  highlights: SeasonHighlights
}

/**
 * Gestão → Épocas (só coordenação real): próximo reset (editável), pré-visualização
 * do que fica no histórico e fecho manual da época. O reset automático é do pg_cron.
 */
export function SeasonsPanel() {
  const router = useRouter()
  const supabase = createClient()

  const [settings, setSettings] = useState<Settings | null>(null)
  const [seasons, setSeasons] = useState<ClosedSeason[]>([])
  const [missing, setMissing] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  const [editOpen, setEditOpen] = useState(false)
  const [editDate, setEditDate] = useState('')
  const [editTime, setEditTime] = useState('00:00')
  const [saving, setSaving] = useState(false)

  const [previewOpen, setPreviewOpen] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  const [closeOpen, setCloseOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('ranking_season_settings').select('current_year, season_started_at, next_reset_at').eq('id', 1).maybeSingle(),
      supabase.from('ranking_seasons').select('year, ended_at, closed_at, manual, members_count').order('year', { ascending: false }),
    ]).then(([{ data: s, error }, { data: list }]) => {
      if (cancelled) return
      if (error || !s) { setMissing(true); return }
      setMissing(false)
      setSettings(s as Settings)
      setSeasons((list as ClosedSeason[]) || [])
    })
    return () => { cancelled = true }
  }, [reloadKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const openEdit = () => {
    if (!settings) return
    const local = isoToLisbonLocal(settings.next_reset_at)
    setEditDate(local.date)
    setEditTime(local.time)
    setEditOpen(true)
  }

  const saveEdit = async () => {
    const iso = lisbonLocalToIso(editDate, editTime)
    if (!iso) return toast.error('Data ou hora inválida.')
    setSaving(true)
    const { error } = await supabase.rpc('ranking_set_next_reset', { p_at: iso })
    setSaving(false)
    if (error) return toast.error(error.message)
    toast.success(`Próximo reset: ${formatLisbonDateTime(iso)}.`)
    setEditOpen(false)
    setReloadKey((k) => k + 1)
  }

  const openPreview = async () => {
    setPreview(null)
    setPreviewOpen(true)
    setPreviewLoading(true)
    const { data, error } = await supabase.rpc('ranking_preview_season')
    setPreviewLoading(false)
    if (error) { setPreviewOpen(false); return toast.error(error.message) }
    setPreview(data as Preview)
  }

  const runClose = async () => {
    if (!settings) return
    setClosing(true)
    const { data, error } = await supabase.rpc('ranking_close_season_now', {
      p_year: settings.current_year,
      p_confirm: confirmText.trim().toUpperCase(),
    })
    setClosing(false)
    if (error) return toast.error(error.message)
    if (!data?.closed) {
      toast.info(`A Época ${settings.current_year} já estava fechada.`)
    } else {
      toast.success(`Época ${data.year} fechada: ${data.members} membros guardados no histórico.`)
    }
    setCloseOpen(false)
    setConfirmText('')
    setReloadKey((k) => k + 1)
    router.refresh()
  }

  if (missing) {
    return (
      <div className="rounded-2xl bg-amber-50 p-5 text-amber-900 ring-1 ring-inset ring-amber-200">
        <p className="font-bold">As épocas do ranking ainda não estão na base de dados.</p>
        <p className="text-sm">Corre o ficheiro <code>supabase-migration-ranking-seasons.sql</code> no SQL Editor do Supabase.</p>
      </div>
    )
  }
  if (!settings) {
    return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> A carregar…</div>
  }

  const year = settings.current_year

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <CalendarClock className="h-5 w-5" />
          </div>
          <div className="flex-1 space-y-1">
            <h3 className="font-semibold text-slate-900">Época {year}</h3>
            <p className="text-sm text-slate-500">
              {settings.season_started_at
                ? <>Começou a {formatLisbonDateTime(settings.season_started_at)}.</>
                : <>Primeira época: conta todo o XP ganho até agora.</>}
            </p>
            <p className="text-sm text-slate-700">
              Próximo reset: <strong>{formatLisbonDateTime(settings.next_reset_at)}</strong> <span className="text-slate-400">(hora de Lisboa)</span>
            </p>
            <p className="pt-1 text-xs text-slate-500">
              No reset, a classificação final e os destaques ficam guardados no histórico, e o XP e o Gold da época de todos
              voltam a 0 (Top Global, Ranking XP e Ranking Gold). O XP total, os níveis, o saldo de Gold para a loja e as compras não mudam.
              O Gold da época conta tudo o que entra e sai (ganhos, loja, transferências), por isso pode ficar negativo.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={openEdit} className="shrink-0">
            <Pencil className="mr-1.5 h-3.5 w-3.5" /> Alterar data
          </Button>
        </div>
        <div className="flex flex-wrap gap-2 border-t bg-slate-50/60 px-5 py-3">
          <Button variant="outline" onClick={openPreview}>
            <Eye className="mr-1.5 h-4 w-4" /> Pré-visualizar
          </Button>
          <Button variant="outline" asChild>
            <a href="/admin?tab=retrospetiva"><Sparkles className="mr-1.5 h-4 w-4" /> Retrospetiva</a>
          </Button>
          <Button
            variant="outline"
            onClick={() => { setConfirmText(''); setCloseOpen(true) }}
            className="ml-auto border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800"
          >
            <RotateCcw className="mr-1.5 h-4 w-4" /> Fechar a época agora…
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center gap-2 px-5 pt-4 pb-2">
          <History className="h-4 w-4 text-slate-500" />
          <h3 className="font-semibold text-slate-900">Épocas fechadas</h3>
          <a href="/leaderboard" className="ml-auto text-xs font-semibold text-blue-700 hover:underline">Ver no Ranking → Histórico</a>
        </div>
        {seasons.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">Ainda nenhuma. A primeira fecha a {formatLisbonDateTime(settings.next_reset_at)}.</p>
        ) : (
          <ul className="divide-y">
            {seasons.map((s) => (
              <li key={s.year} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
                <span className="font-semibold text-slate-900">Época {s.year}</span>
                <span className="text-xs text-slate-500">{s.members_count} membros</span>
                <span className="text-xs text-slate-500">
                  fechada a {formatLisbonDateTime(s.closed_at)} · {s.manual ? 'manualmente' : 'automaticamente'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Alterar a data do próximo reset */}
      <Dialog open={editOpen} onOpenChange={(o) => !saving && setEditOpen(o)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Data do próximo reset</DialogTitle>
            <DialogDescription>Hora de Lisboa. Depois deste reset, o seguinte volta a ser a 1 de janeiro às 00:00.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="reset-date">Dia</Label>
              <Input id="reset-date" type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reset-time">Hora</Label>
              <Input id="reset-time" type="time" value={editTime} onChange={(e) => setEditTime(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditOpen(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={saveEdit} disabled={saving || !editDate || !editTime}>{saving ? 'A gravar…' : 'Gravar'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pré-visualização: não grava nada */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Pré-visualização · Época {year}</DialogTitle>
            <DialogDescription>
              O que ficaria guardado no histórico se o reset fosse agora. Nada é gravado nem apagado.
            </DialogDescription>
          </DialogHeader>
          {previewLoading || !preview ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> A calcular…</div>
          ) : (
            <PreviewBody preview={preview} />
          )}
        </DialogContent>
      </Dialog>

      {/* Fechar a época manualmente */}
      <Dialog open={closeOpen} onOpenChange={(o) => !closing && setCloseOpen(o)}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <div className="mx-auto mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600 sm:mx-0">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle>Fechar a Época {year} agora?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-slate-600">
                <p>Normalmente não é preciso: a época fecha sozinha a {formatLisbonDateTime(settings.next_reset_at)}.</p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>A classificação final e os destaques da Época {year} ficam guardados no histórico.</li>
                  <li>O XP e o Gold da época de todos voltam a 0 (Top Global, Ranking XP e Ranking Gold).</li>
                  <li>O XP total, os níveis, o saldo de Gold para a loja e as compras <strong>não mudam</strong>.</li>
                  <li>A Época {year + 1} começa já e fecha a 1 de janeiro de {year + 2} às 00:00.</li>
                </ul>
                <p>Não há botão para desfazer.</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-season-close" className="text-xs text-slate-600">
              Escreve <span className="font-mono font-bold text-red-600">{CONFIRM_WORD}</span> para confirmar
            </Label>
            <Input
              id="confirm-season-close"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
              autoFocus
              placeholder={CONFIRM_WORD}
              className="font-mono uppercase focus-visible:ring-red-500"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCloseOpen(false)} disabled={closing}>Cancelar</Button>
            <Button
              onClick={runClose}
              disabled={confirmText.trim().toUpperCase() !== CONFIRM_WORD || closing}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {closing ? 'A fechar…' : `Fechar a Época ${year}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function PreviewBody({ preview }: { preview: Preview }) {
  const h = preview.highlights
  const awards = [...buildAwards(h), ...buildGameAwards(h)]
  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-600">
        {preview.started_at ? `De ${formatLisbonDateTime(preview.started_at)}` : 'Desde o início'} até agora ·{' '}
        <strong>{preview.standings.length} membros</strong> com XP na época (desbravadores e dirigentes, sem contas de teste).
      </p>

      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left">#</th>
              <th className="px-3 py-2 text-left">Membro</th>
              <th className="px-3 py-2 text-right">XP época</th>
              <th className="hidden px-3 py-2 text-right sm:table-cell">Gold época</th>
              <th className="px-3 py-2 text-right">Top Global</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {preview.standings.map((r) => (
              <tr key={r.user_id}>
                <td className="px-3 py-2 tabular-nums text-slate-400">{r.rank_global}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Avatar className="h-6 w-6">
                      <AvatarImage src={r.avatar_url ?? undefined} className="object-cover" />
                      <AvatarFallback className="bg-slate-200 text-[9px] font-bold">{r.full_name?.charAt(0)}</AvatarFallback>
                    </Avatar>
                    <span className="min-w-0 truncate text-slate-800">{r.full_name}</span>
                    <span className="hidden text-xs text-slate-400 sm:inline">
                      {r.role === 'dirigente' ? 'Dirigente · ' : ''}{SECTION_LABELS[r.section ?? ''] ?? ''}
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{nf.format(r.season_xp)}</td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">{nf.format(r.season_gold ?? r.gold)}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{nf.format(r.score)}</td>
              </tr>
            ))}
            {preview.standings.length === 0 && (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Ninguém tem XP nesta época.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div>
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Destaques que ficam guardados</p>
        {awards.length === 0 && !h.family ? (
          <p className="text-sm text-slate-500">Sem destaques com dados.</p>
        ) : (
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
            {h.family && (
              <li className="rounded-lg bg-slate-50 px-3 py-2">
                <span className="text-slate-500">Família vencedora:</span> <strong>{h.family.name}</strong> ({nf.format(h.family.average)} de média)
              </li>
            )}
            {awards.map((a) => (
              <li key={a.key} className="rounded-lg bg-slate-50 px-3 py-2">
                <span className="text-slate-500">{a.title}:</span> <strong>{a.person.name}</strong> · {a.value}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
