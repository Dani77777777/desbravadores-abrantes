'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Copy, Download, Loader2, Share2 } from 'lucide-react'
import { Textarea } from '@/components/ui/textarea'
import { slug, toSmallDataUrl } from '@/components/share/imagem'
import { useShareImage } from '@/components/share/useShareImage'
import { CLUBE } from '@/clube.config'
import { DESENHOS, TAM, type Formato, type Foto } from './desenhos'
import { mensagemPadrao, saudacao, type DesenhoId, type Festividade } from './epoca'

const FORMATOS: [Formato, string][] = [
  ['square', 'Quadrado · grupo'],
  ['story', 'Vertical · estado'],
]

export const ROTULO = 'text-sm font-semibold text-stone-700'

/** Botões de escolher uma opção, todos com o mesmo aspeto. */
export function Opcoes<T extends string>({ opcoes, valor, onChange, rotulo }: { opcoes: [T, string][]; valor: T; onChange: (v: T) => void; rotulo: string }) {
  return (
    <div role="group" aria-label={rotulo} className="flex flex-wrap gap-1.5">
      {opcoes.map(([id, texto]) => (
        <button
          key={id}
          type="button"
          aria-pressed={valor === id}
          onClick={() => onChange(id)}
          className={`min-h-10 cursor-pointer rounded-xl border-2 px-3 py-1.5 text-sm font-bold transition-colors ${
            valor === id ? 'border-blue-950 bg-blue-950 text-white' : 'border-stone-200 bg-white text-stone-600 hover:border-blue-300'
          }`}
        >
          {texto}
        </button>
      ))}
    </div>
  )
}

/** O próprio desenho, em pequeno. */
function Miniatura({ desenho, festividade, ano, logo }: { desenho: DesenhoId; festividade: Festividade; ano: number; logo: string }) {
  const Desenho = DESENHOS[desenho]
  return (
    <span aria-hidden className="pointer-events-none block h-[72px] w-[72px] overflow-hidden rounded-lg">
      <span className="block origin-top-left" style={{ width: TAM.square.w, height: TAM.square.h, transform: `scale(${72 / TAM.square.w})` }}>
        <Desenho formato="square" ano={ano} frase={festividade.frases[0]} assinatura="" foto={null} logo={logo} />
      </span>
    </span>
  )
}

interface GeradorProps {
  festividade: Festividade
  ano: number
  assinatura: string
  /** Nome usado no ficheiro, quando não é a assinatura. */
  nomeFicheiro?: string
  foto: Foto
  /** Muda sempre que a foto (ou o mosaico) muda. */
  fotoId: string
  /** As fotos já carregaram. */
  pronto?: boolean
  /** Aviso por baixo da imagem (uma foto que falhou, por exemplo). */
  aviso?: ReactNode
  /** Na janela do Painel, a barra dos botões acompanha as margens da janela. */
  naJanela?: boolean
  /** Campos próprios de cada sítio: a assinatura e a foto no Painel, quem aparece na Gestão. */
  children?: ReactNode
}

/** Gerador das imagens festivas. O mesmo no Painel e na Gestão; usar com `key` por festividade. */
export function Gerador({ festividade, ano, assinatura, nomeFicheiro = assinatura, foto, fotoId, pronto = true, aviso, naJanela, children }: GeradorProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [formato, setFormato] = useState<Formato>('square')
  const [desenho, setDesenho] = useState<DesenhoId>(festividade.desenhos[0].id)
  const [fraseIdx, setFraseIdx] = useState(0)
  // null = ainda não foi mexida: acompanha a frase e a assinatura escolhidas.
  const [mensagemEscrita, setMensagemEscrita] = useState<string | null>(null)
  const [logo, setLogo] = useState<string | null>(null)

  useEffect(() => {
    let cancelado = false
    toSmallDataUrl(CLUBE.imagens.logo, 400, 'image/png')
      .catch(() => '')
      .then((l) => { if (!cancelado) setLogo(l) })
    return () => { cancelado = true }
  }, [])

  const frase = festividade.frases[fraseIdx]
  const mensagem = mensagemEscrita ?? mensagemPadrao(festividade, ano, frase, assinatura)
  const titulo = saudacao(festividade, ano)
  const { w, h } = TAM[formato]
  const Desenho = DESENHOS[desenho]

  const { image, failed, retry, download, share, copyMessage } = useShareImage({
    cardRef,
    imageKey: JSON.stringify([ano, formato, desenho, fraseIdx, assinatura, fotoId]),
    ready: logo !== null && pronto,
    width: w,
    height: h,
    fileName: `${slug(`${titulo} ${nomeFicheiro}`)}${formato === 'story' ? '-vertical' : ''}.jpg`,
    type: 'image/jpeg',
    delay: 350,
  })

  // Pesados de desenhar: não se refazem a cada letra.
  const miniaturas = useMemo(
    () => festividade.desenhos.map((d) => ({ ...d, imagem: logo === null ? <span className="block h-[72px] w-[72px] rounded-lg bg-stone-200" /> : <Miniatura desenho={d.id} festividade={festividade} ano={ano} logo={logo} /> })),
    [festividade, ano, logo],
  )

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1 text-sm font-bold">
        {FORMATOS.map(([f, texto]) => (
          <button
            key={f}
            type="button"
            aria-pressed={formato === f}
            onClick={() => setFormato(f)}
            className={`cursor-pointer rounded-lg px-2 py-1.5 transition-colors ${formato === f ? 'bg-white text-blue-950 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}
          >
            {texto}
          </button>
        ))}
      </div>

      <div className={`flex items-center justify-center rounded-2xl bg-stone-100 p-3 ${naJanela ? 'h-80' : 'h-96 sm:h-[28rem]'}`}>
        {image ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={image.dataUrl} alt={`${titulo} ${assinatura}`} className="max-h-full max-w-full rounded-xl shadow-lg" />
        ) : failed ? (
          <div className="text-center text-sm text-stone-600">
            <p>Não foi possível criar a imagem.</p>
            <button type="button" onClick={retry} className="mt-2 cursor-pointer font-bold text-blue-800 underline">
              Tentar outra vez
            </button>
          </div>
        ) : (
          <div role="status" className="flex flex-col items-center gap-2 text-sm font-semibold text-stone-500">
            <Loader2 className="h-7 w-7 animate-spin" />
            A preparar a imagem…
          </div>
        )}
      </div>
      {aviso && <div className="-mt-2 text-center text-xs text-stone-500">{aviso}</div>}

      <div className="space-y-1.5">
        <p className={ROTULO}>Desenho</p>
        <div className="flex flex-wrap gap-2">
          {miniaturas.map((d) => (
            <button
              key={d.id}
              type="button"
              aria-label={d.nome}
              aria-pressed={desenho === d.id}
              title={d.nome}
              onClick={() => setDesenho(d.id)}
              className={`cursor-pointer rounded-xl p-0.5 ring-2 transition-shadow ${desenho === d.id ? 'ring-blue-950' : 'ring-transparent hover:ring-blue-300'}`}
            >
              {d.imagem}
            </button>
          ))}
        </div>
      </div>

      {children}

      <fieldset className="space-y-1.5">
        <legend className={ROTULO}>Frase</legend>
        {festividade.frases.map((f, i) => (
          <label
            key={f.texto}
            className={`flex cursor-pointer items-start gap-2.5 rounded-xl border-2 px-3 py-2 text-sm transition-colors ${
              fraseIdx === i ? 'border-blue-950 bg-blue-50' : 'border-stone-200 hover:border-blue-300'
            }`}
          >
            <input type="radio" name="frase-festiva" checked={fraseIdx === i} onChange={() => setFraseIdx(i)} className="mt-0.5 accent-blue-950" />
            <span className="min-w-0 text-stone-700">
              {f.texto}
              {f.ref && <span className="block text-xs text-stone-500">{f.ref}</span>}
            </span>
          </label>
        ))}
      </fieldset>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="mensagem-festiva" className={ROTULO}>Mensagem</label>
          <button type="button" onClick={() => copyMessage(mensagem)} className="flex cursor-pointer items-center gap-1 text-xs font-bold text-blue-800 hover:underline">
            <Copy className="h-3.5 w-3.5" /> Copiar
          </button>
        </div>
        <Textarea id="mensagem-festiva" rows={5} value={mensagem} onChange={(e) => setMensagemEscrita(e.target.value)} />
      </div>

      {/* sempre à vista, mesmo em telemóveis pequenos */}
      <div className={`sticky z-10 grid grid-cols-2 gap-3 border-t border-stone-100 bg-background py-4 ${naJanela ? '-bottom-6 -mx-6 -mb-6 px-6' : 'bottom-0'}`}>
        <button
          type="button"
          onClick={download}
          disabled={!image}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-blue-100 py-3 text-sm font-bold text-blue-900 transition-colors hover:border-blue-400 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Download className="h-4 w-4" /> Descarregar
        </button>
        <button
          type="button"
          onClick={() => share(mensagem)}
          disabled={!image}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-950 py-3 text-sm font-bold text-white transition-colors hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Share2 className="h-4 w-4" /> Partilhar
        </button>
      </div>

      {/* cartão em tamanho real, fora do ecrã, só para a captura */}
      {logo !== null && (
        <div style={{ position: 'fixed', top: 0, left: -99999, pointerEvents: 'none' }} aria-hidden>
          <div ref={cardRef} style={{ width: w, height: h }}>
            <Desenho formato={formato} ano={ano} frase={frase} assinatura={assinatura} foto={foto} logo={logo} />
          </div>
        </div>
      )}
    </div>
  )
}
