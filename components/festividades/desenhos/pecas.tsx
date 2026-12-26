import type { CSSProperties, ReactNode } from 'react'
import { displayFont } from '@/components/landing/fonts'
import { RED, YELLOW } from '@/components/share/cenario'
import { CLUBE } from '@/clube.config'
import type { Frase } from '../epoca'

/**
 * Peças comuns aos desenhos das festividades. Só estilos inline e SVG: são capturados
 * pelo html-to-image, como o cartão de parabéns. As fotos e o logo chegam em data URL.
 */

export const DISPLAY = displayFont.style.fontFamily
export const BODY = '"Inter", "Helvetica Neue", Arial, sans-serif'
export type Formato = 'square' | 'story'

export interface Pessoa {
  id: string
  /** Data URL. Sem foto, ficam as iniciais. */
  src?: string
  iniciais: string
  /** Na imagem do clube, a coordenação fica em grande destaque e os dirigentes num mais leve. */
  destaque?: 'coordenacao' | 'dirigente'
}

export type Foto =
  | { tipo: 'perfil'; src: string; /** `object-position`, para não cortar caras em fotos deitadas ou ao alto. */ posicao?: string }
  | { tipo: 'mosaico'; pessoas: Pessoa[] }
  | null

export interface DesenhoProps {
  formato: Formato
  /** Ano escrito na imagem (só o Ano Novo o usa). */
  ano: number
  frase: Frase
  assinatura: string
  foto: Foto
  logo: string
}

/** No vertical, o WhatsApp e o Instagram tapam cerca de 250 px em cima e em baixo: aí só há fundo. */
export const TAM: Record<Formato, { w: number; h: number }> = { square: { w: 1080, h: 1080 }, story: { w: 1080, h: 1920 } }
/** Pseudo-aleatório fixo: o desenho sai sempre igual. Arredondado, para o servidor e o browser darem o mesmo. */
export const rnd = (i: number, s = 1) => {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453
  return Math.round((x - Math.floor(x)) * 1e4) / 1e4
}

export const Fundo = ({ w, h, children }: { w: number; h: number; children: ReactNode }) => (
  <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0 }}>
    {children}
  </svg>
)

/** Foto redonda com moldura de corda. Sem foto, ficam as iniciais. */
export function FotoCorda({ src, iniciais, posicao, d, aro = RED }: { src?: string; iniciais?: string; posicao?: string; d: number; aro?: string }) {
  const dentro: CSSProperties = { position: 'absolute', left: d * 0.09, top: d * 0.09, width: d * 0.82, height: d * 0.82, borderRadius: 999 }
  return (
    <div style={{ width: d, height: d, position: 'relative', flexShrink: 0 }}>
      <svg width={d} height={d} viewBox="0 0 560 560" style={{ position: 'absolute', inset: 0 }}>
        <circle cx="280" cy="280" r="261" fill={aro} stroke="#8a5a24" strokeWidth="26" />
        <circle cx="280" cy="280" r="261" fill="none" stroke="#e3b572" strokeWidth="20" />
        {Array.from({ length: 72 }, (_, i) => (
          <path key={i} d="M270 10 Q284 17 290 28" transform={`rotate(${i * 5} 280 280)`} fill="none" stroke="#8a5a24" strokeWidth="4" strokeLinecap="round" />
        ))}
        <circle cx="280" cy="280" r="239" fill="none" stroke={YELLOW} strokeWidth="5" strokeDasharray="15 9" strokeLinecap="round" />
      </svg>
      {src ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={src} alt="" style={{ ...dentro, objectFit: 'cover', objectPosition: posicao }} />
      ) : (
        <div style={{ ...dentro, background: '#172554', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: d * 0.32, color: YELLOW }}>{iniciais}</span>
        </div>
      )}
    </div>
  )
}
export function Bloco({
  x = 50,
  w = 980,
  y,
  align = 'center',
  children,
  style,
}: {
  x?: number
  w?: number
  y: number
  align?: 'center' | 'left'
  children: ReactNode
  style?: CSSProperties
}) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        width: w,
        top: y,
        textAlign: align,
        display: 'flex',
        flexDirection: 'column',
        alignItems: align === 'center' ? 'center' : 'flex-start',
        ...style,
      }}
    >
      {children}
    </div>
  )
}
export const Texto = ({
  size,
  color,
  children,
  lh = 0.95,
  sombra,
  style,
}: {
  size: number
  color: string
  children: ReactNode
  lh?: number
  sombra?: string
  style?: CSSProperties
}) => (
  <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: size, lineHeight: lh, letterSpacing: -size * 0.03, color, textShadow: sombra, ...style }}>
    {children}
  </div>
)

/** Parte o texto no menor número de linhas, todas de tamanho parecido (o Safari antigo não tem text-wrap: balance). */
export function linhas(t: string, max: number): string[] {
  const ps = t.split(/\s+/),
    partir = (i: number, n: number): string[] | null => {
      if (n === 1) return [ps.slice(i).join(' ')]
      let melhor: string[] | null = null
      for (let j = i + 1; j <= ps.length - n + 1; j++) {
        const r = partir(j, n - 1)
        if (!r) continue
        const c = [ps.slice(i, j).join(' '), ...r]
        if (!melhor || Math.max(...c.map((x) => x.length)) < Math.max(...melhor.map((x) => x.length))) melhor = c
      }
      return melhor
    }
  for (let n = 1; n <= ps.length; n++) {
    const r = partir(0, n)
    if (r && Math.max(...r.map((x) => x.length)) <= max) return r
  }
  return ps
}
const Linhas = ({ t, max }: { t: string; max: number }) => (
  <>
    {linhas(t, max).map((l, i) => (
      <div key={i} style={{ whiteSpace: 'nowrap' }}>
        {l}
      </div>
    ))}
  </>
)

/** Assinatura: encolhe até `min` e só depois passa para outra linha. */
export function Assinatura({ t, w, base, min = 38, color, sombra }: { t: string; w: number; base: number; min?: number; color: string; sombra?: string }) {
  const size = Math.max(min, Math.min(base, w / (t.length * 0.53)))
  return (
    <div
      style={{ fontFamily: DISPLAY, fontWeight: 700, fontSize: size, lineHeight: 1.12, letterSpacing: -size * 0.015, color, textShadow: sombra, maxWidth: w }}
    >
      <Linhas t={t} max={w / (size * 0.53)} />
    </div>
  )
}
/** Frase, referência e clube com o logo. */
export function Rodape({
  p,
  y,
  w,
  color,
  x,
  size = 31,
  sombra,
}: {
  p: DesenhoProps
  y: number
  w: number
  x?: number
  color: string
  size?: number
  sombra?: string
}) {
  const mosaico = p.foto?.tipo === 'mosaico'
  // No mosaico, uma assinatura curta («Família Sousa») cabe numa linha e pode crescer; a do clube fica em duas.
  const larg = Math.min(w, 800),
    nome = Math.max(size * 1.12, Math.min(size * 1.8, larg / (p.assinatura.length * 0.6 || 1)))
  return (
    <Bloco x={x ?? (1080 - w) / 2} w={w} y={y} style={{ textShadow: sombra }}>
      {mosaico && (
        <div style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: nome, lineHeight: 1.1, color, marginBottom: 8 }}>
          <Linhas t={p.assinatura} max={larg / (nome * 0.535)} />
        </div>
      )}
      <div style={{ fontFamily: DISPLAY, fontWeight: 700, fontSize: size, lineHeight: 1.15, color }}>
        <Linhas t={p.frase.texto} max={w / (size * 0.53)} />
      </div>
      {p.frase.ref && <div style={{ fontFamily: BODY, fontWeight: 600, fontSize: 21, color, opacity: 0.8, marginTop: 5 }}>{p.frase.ref}</div>}
      {!mosaico && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
          {p.logo && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={p.logo} alt="" style={{ height: 56, width: 54, objectFit: 'contain' }} />
          )}
          <span style={{ fontFamily: DISPLAY, fontWeight: 700, fontSize: 27, color, whiteSpace: 'nowrap' }}>{CLUBE.nome}</span>
        </div>
      )}
    </Bloco>
  )
}
/** Faixa de tecido com as pontas dobradas. */
export function Faixa({ w, h, cor, escura, children }: { w: number; h: number; cor: string; escura: string; children: ReactNode }) {
  const t = 90
  return (
    <div style={{ width: w, height: h + 26, position: 'relative', flexShrink: 0 }}>
      <svg width={w} height={h + 26} viewBox={`0 0 ${w} ${h + 26}`} style={{ position: 'absolute', inset: 0 }}>
        <path d={`M0 26 H${t + 34} V${h + 26} H0 L34 ${h / 2 + 26} Z`} fill={escura} />
        <path d={`M${w} 26 H${w - t - 34} V${h + 26} H${w} L${w - 34} ${h / 2 + 26} Z`} fill={escura} />
        <path d={`M${t} ${h} L${t + 34} ${h} V${h + 26} Z M${w - t} ${h} L${w - t - 34} ${h} V${h + 26} Z`} fill="rgba(0,0,0,0.45)" />
        <rect x={t} width={w - 2 * t} height={h} rx="6" fill={cor} />
        <path
          d={`M${t + 12} 10 H${w - t - 12} M${t + 12} ${h - 10} H${w - t - 12}`}
          stroke="#fff"
          strokeOpacity="0.75"
          strokeWidth="3"
          strokeDasharray="12 8"
          strokeLinecap="round"
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          left: t,
          right: t,
          top: 0,
          height: h,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
        }}
      >
        {children}
      </div>
    </div>
  )
}
export const Tecido = ({ id, w, h, cor, fio }: { id: string; w: number; h: number; cor: string; fio: string }) => (
  <>
    <defs>
      <pattern id={id} width="12" height="12" patternUnits="userSpaceOnUse">
        <path d="M0 3 H6 M6 9 H12 M3 6 V12 M9 0 V6" stroke={fio} strokeWidth="2" />
      </pattern>
    </defs>
    <rect width={w} height={h} fill={cor} />
    <rect width={w} height={h} fill={`url(#${id})`} />
  </>
)
export const Cartao = ({ formato, bg, children }: { formato: Formato; bg: string; children: ReactNode }) => (
  <div style={{ width: TAM[formato].w, height: TAM[formato].h, position: 'relative', overflow: 'hidden', background: bg, fontFamily: BODY }}>{children}</div>
)
