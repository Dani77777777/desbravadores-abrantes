import { Bloco, DISPLAY, TAM, Texto, type DesenhoProps, type Pessoa } from './pecas'
import { arrumar } from './arrumar'

/** Fotos de perfil à volta do logo e do título. Sem nomes nem idades. */
export function Mosaico({
  p,
  pessoas,
  titulo,
  cor1,
  cor2,
  aros,
  sombra,
  topo,
  fim,
}: {
  p: DesenhoProps
  pessoas: Pessoa[]
  titulo: string
  cor1: string
  cor2: string
  aros: string[]
  sombra?: string
  topo?: number
  fim: number
}) {
  const v = p.formato === 'story',
    w = TAM[p.formato].w,
    mx = v ? 40 : 44,
    y0 = topo ?? (v ? 258 : 40),
    W = w - 2 * mx,
    H = fim - y0
  const pw = v ? 640 : 520,
    ph = v ? 560 : 345
  const r = arrumar(pessoas.length, W, H, pw, ph, v ? 330 : 240)
  if (!r) return null
  return (
    <>
      {pessoas.map((q, i) => {
        const { x, y } = r.pos[i],
          b = Math.max(4, r.d * 0.04)
        return (
          <div
            key={q.id}
            style={{
              position: 'absolute',
              left: mx + x,
              top: y0 + y,
              width: r.d,
              height: r.d,
              boxSizing: 'border-box',
              borderRadius: 999,
              border: `${b}px solid ${aros[i % aros.length]}`,
              background: '#172554',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(5,10,35,0.35)',
            }}
          >
            {q.src ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={q.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <span style={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: r.d * 0.38, color: '#f6ca16' }}>{q.iniciais}</span>
            )}
          </div>
        )
      })}
      <Bloco x={(w - pw) / 2} w={pw} y={y0 + r.py} style={{ height: ph, justifyContent: 'center' }}>
        {p.logo && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={p.logo} alt="" style={{ height: v ? 180 : 112, width: v ? 174 : 108, objectFit: 'contain' }} />
        )}
        <Texto size={v ? 120 : 76} color={cor1} sombra={sombra} style={{ marginTop: 6 }}>
          Feliz
        </Texto>
        <Texto size={v ? 218 : 158} lh={0.92} color={cor2} sombra={sombra}>
          {titulo}!
        </Texto>
      </Bloco>
    </>
  )
}
