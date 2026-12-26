'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Download, EyeOff, ImageIcon, Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { RetroSlideView, peopleInSlides } from '@/components/retrospective/RetroSlideView'
import {
  RETRO_SIZES,
  buildRetroSlides,
  formatLisbonDateTime,
  retroFileName,
  type RetroFormat,
  type SeasonHighlights,
} from '@/utils/ranking-seasons'
import { CLUBE } from '@/clube.config'

type Retro = { year: number; closed: boolean; started_at: string | null; ended_at: string; highlights: SeasonHighlights }

const PREVIEW_W = 260

async function toDataUrl(url: string): Promise<string> {
  const res = await fetch(url, { mode: 'cors', cache: 'force-cache' })
  if (!res.ok) throw new Error('fetch failed')
  const blob = await res.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

/**
 * Gestão → Retrospetiva (só coordenação real): imagens da época para o Instagram.
 * Épocas fechadas usam os destaques guardados no fecho; a época aberta usa os
 * dados até agora (para testar o visual antes do reset).
 */
export function RetrospectivePanel() {
  const supabase = createClient()

  const [years, setYears] = useState<{ year: number; closed: boolean }[] | null>(null)
  const [year, setYear] = useState<number | null>(null)
  const [format, setFormat] = useState<RetroFormat>('post')
  const [hidePhotos, setHidePhotos] = useState(false)

  const [retro, setRetro] = useState<Retro | null>(null)
  const [loading, setLoading] = useState(false)
  const [avatars, setAvatars] = useState<Record<string, string>>({})
  const [logoDataUrl, setLogoDataUrl] = useState('')
  const [downloading, setDownloading] = useState<number | 'all' | null>(null)

  const captureRefs = useRef<(HTMLDivElement | null)[]>([])

  // Anos disponíveis: épocas fechadas + a aberta.
  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('ranking_season_settings').select('current_year').eq('id', 1).maybeSingle(),
      supabase.from('ranking_seasons').select('year').order('year', { ascending: false }),
    ]).then(([{ data: s, error }, { data: closed }]) => {
      if (cancelled) return
      if (error || !s) { setYears([]); return }
      const list = [
        { year: s.current_year as number, closed: false },
        ...((closed as { year: number }[]) || []).map((c) => ({ year: c.year, closed: true })),
      ]
      setYears(list)
      // Por omissão, a última época fechada (ou a aberta, se ainda não há nenhuma).
      setYear(list.find((y) => y.closed)?.year ?? list[0].year)
    })
    toDataUrl(window.location.origin + CLUBE.imagens.logo).then(setLogoDataUrl).catch(() => setLogoDataUrl(''))
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const slides = useMemo(() => (retro ? buildRetroSlides(retro.highlights ?? {}, format) : []), [retro, format])

  const generate = async () => {
    if (year === null) return
    setLoading(true)
    setRetro(null)
    const { data, error } = await supabase.rpc('ranking_season_retrospective', { p_year: year })
    if (error) { setLoading(false); return toast.error(error.message) }
    const r = data as Retro
    // Fotos descarregadas antes, para a captura não falhar nem ficar em branco.
    const people = peopleInSlides([...buildRetroSlides(r.highlights ?? {}, 'post'), ...buildRetroSlides(r.highlights ?? {}, 'story')])
    const urls = new Map<string, string>()
    for (const p of people) if (p.avatar_url && !urls.has(p.user_id)) urls.set(p.user_id, p.avatar_url)
    const entries = await Promise.all(
      [...urls].map(async ([id, url]) => {
        try { return [id, await toDataUrl(url)] as const } catch { return null }
      }),
    )
    setAvatars(Object.fromEntries(entries.filter((e): e is readonly [string, string] => !!e)))
    setRetro(r)
    setLoading(false)
  }

  const capture = async (i: number): Promise<string> => {
    const { toPng } = await import('html-to-image')
    const node = captureRefs.current[i]?.firstElementChild as HTMLElement | null | undefined
    if (!node) throw new Error('Imagem não pronta')
    await document.fonts?.ready
    return toPng(node, { pixelRatio: 1, cacheBust: true })
  }

  const save = (dataUrl: string, name: string) => {
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = name
    a.click()
  }

  const downloadOne = async (i: number) => {
    if (!retro) return
    setDownloading(i)
    try {
      save(await capture(i), retroFileName(retro.year, format, i))
    } catch {
      toast.error('Erro ao gerar a imagem.')
    } finally {
      setDownloading(null)
    }
  }

  const downloadAll = async () => {
    if (!retro) return
    setDownloading('all')
    try {
      for (let i = 0; i < slides.length; i++) {
        save(await capture(i), retroFileName(retro.year, format, i))
        await new Promise((r) => setTimeout(r, 300)) // alguns browsers bloqueiam downloads seguidos
      }
      toast.success(`${slides.length} imagens descarregadas.`)
    } catch {
      toast.error('Erro ao gerar as imagens.')
    } finally {
      setDownloading(null)
    }
  }

  if (years === null) {
    return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> A carregar…</div>
  }
  if (years.length === 0) {
    return (
      <div className="rounded-2xl bg-amber-50 p-5 text-amber-900 ring-1 ring-inset ring-amber-200">
        <p className="font-bold">As épocas do ranking ainda não estão na base de dados.</p>
        <p className="text-sm">Corre o ficheiro <code>supabase-migration-ranking-seasons.sql</code> no SQL Editor do Supabase.</p>
      </div>
    )
  }

  const size = RETRO_SIZES[format]
  const scale = PREVIEW_W / size.width
  const selected = years.find((y) => y.year === year)

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-yellow-50 text-yellow-600">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">Retrospetiva da época</h3>
            <p className="text-sm text-slate-500">
              Imagens com o pódio, o top 10, os números do clube e os destaques, para publicar no Instagram.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Época</p>
            <div className="flex flex-wrap gap-1.5">
              {years.map((y) => (
                <button
                  key={y.year}
                  type="button"
                  onClick={() => { setYear(y.year); setRetro(null) }}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm font-bold transition-colors ${
                    y.year === year ? 'bg-blue-950 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {y.year}{!y.closed && <span className="ml-1 text-[10px] font-semibold opacity-70">(até agora)</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Formato</p>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm font-bold">
              {(['post', 'story'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFormat(f)}
                  className={`cursor-pointer rounded-lg px-2 py-1.5 transition-colors ${format === f ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  {f === 'post' ? 'Publicação' : 'Story'}
                  <span className="block text-[10px] font-semibold opacity-60">{RETRO_SIZES[f].width}×{RETRO_SIZES[f].height}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Fotos</p>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <input type="checkbox" checked={hidePhotos} onChange={(e) => setHidePhotos(e.target.checked)} className="h-4 w-4 accent-blue-900" />
              <EyeOff className="h-4 w-4 text-slate-500" /> Esconder as fotos de perfil
            </label>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button onClick={generate} disabled={loading || year === null}>
            {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-1.5 h-4 w-4" />}
            Gerar imagem
          </Button>
          {retro && slides.length > 0 && (
            <Button variant="outline" onClick={downloadAll} disabled={downloading !== null}>
              {downloading === 'all' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
              Descarregar {slides.length > 1 ? `as ${slides.length} imagens` : 'PNG'}
            </Button>
          )}
          {selected && !selected.closed && (
            <p className="text-xs text-slate-500">Época aberta: os dados são os de agora e as imagens dizem &ldquo;Até agora&rdquo;.</p>
          )}
        </div>
      </div>

      {retro && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            <strong>{slides.length} {slides.length === 1 ? 'imagem' : 'imagens'}</strong>
            {slides.length > 1 && ' (carrossel)'} · Época {retro.year}
            {retro.closed ? `, fechada a ${formatLisbonDateTime(retro.ended_at)}` : ', dados até agora'}
          </p>
          <div className="flex flex-wrap gap-4">
            {slides.map((slide, i) => (
              <div key={`${format}-${i}`} className="space-y-2">
                <div
                  className="overflow-hidden rounded-xl shadow-lg ring-1 ring-black/5"
                  style={{ width: PREVIEW_W, height: size.height * scale }}
                  aria-label={`Pré-visualização da imagem ${i + 1}`}
                >
                  <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                    <RetroSlideView
                      slide={slide} year={retro.year} format={format} index={i} total={slides.length}
                      avatars={avatars} hidePhotos={hidePhotos} logoDataUrl={logoDataUrl} provisional={!retro.closed}
                    />
                  </div>
                </div>
                <Button variant="outline" size="sm" className="w-full" onClick={() => downloadOne(i)} disabled={downloading !== null}>
                  {downloading === i ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
                  PNG {i + 1}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* fora do ecrã: as imagens em tamanho real para a captura */}
      {retro && (
        <div style={{ position: 'fixed', top: -99999, left: -99999, pointerEvents: 'none', zIndex: -1 }} aria-hidden>
          {slides.map((slide, i) => (
            <div key={`${format}-${i}`} ref={(el) => { captureRefs.current[i] = el }}>
              <RetroSlideView
                slide={slide} year={retro.year} format={format} index={i} total={slides.length}
                avatars={avatars} hidePhotos={hidePhotos} logoDataUrl={logoDataUrl} provisional={!retro.closed}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
