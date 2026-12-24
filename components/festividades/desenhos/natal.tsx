import { useId } from 'react'
import { CREAM, NAVY, Pine, RED, Tent, YELLOW } from '@/components/share/cenario'
import { Mosaico } from './Mosaico'
import { Assinatura, Bloco, Cartao, Faixa, FotoCorda, Fundo, Rodape, TAM, Tecido, Texto, rnd, type DesenhoProps } from './pecas'

function Estrela({ id, x, y, s, raio = 0 }: { id: string; x: number; y: number; s: number; raio?: number }) {
  const ponta = (l: number, k: number) => `M0 ${-l} L${k} ${-k} L${l} 0 L${k} ${k} L0 ${l} L${-k} ${k} L${-l} 0 L${-k} ${-k} Z`
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <radialGradient id={`${id}be-brilho`}>
        <stop offset="0" stopColor="#fff3b0" stopOpacity="0.95" />
        <stop offset="0.3" stopColor="#ffe27a" stopOpacity="0.4" />
        <stop offset="1" stopColor="#ffe27a" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}be-raio`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffe9a0" stopOpacity="0.55" />
        <stop offset="1" stopColor="#ffe9a0" stopOpacity="0.05" />
      </linearGradient>
      {raio > 0 && <path d={`M-8 0 L${-raio * 0.16} ${raio} H${raio * 0.16} L8 0 Z`} fill={`url(#${id}be-raio)`} />}
      <circle r="210" fill={`url(#${id}be-brilho)`} />
      <path d={ponta(70, 13)} transform="rotate(45)" fill="#ffe27a" />
      <path d={ponta(130, 15)} fill="#fff6cf" />
      <path d="M0 0 L9 0 L0 215 L-9 0 Z" fill="#fff6cf" />
    </g>
  )
}
/** Estábulo com a manjedoura iluminada, José e Maria em silhueta simples. */
function Estabulo({ id, x, y, s }: { id: string; x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <radialGradient id={`${id}be-luz`} cx="0.5" cy="0.75" r="0.75">
        <stop offset="0" stopColor="#ffe9a3" />
        <stop offset="0.6" stopColor="#f3a64a" />
        <stop offset="1" stopColor="#a65a26" />
      </radialGradient>
      <rect x="-120" y="-130" width="240" height="130" fill={`url(#${id}be-luz)`} />
      <path d="M-158 -118 L0 -205 L158 -118 L146 -98 L0 -178 L-146 -98 Z" fill="#4a2c17" />
      <path d="M-120 -112 L0 -178 L120 -112 V-104 H-120 Z" fill="#6b4323" />
      <rect x="-126" y="-116" width="15" height="116" fill="#4a2c17" />
      <rect x="111" y="-116" width="15" height="116" fill="#4a2c17" />
      {/* Maria */}
      <path d="M-80 0 C-84 -34 -76 -66 -56 -72 C-38 -68 -30 -36 -28 0 Z" fill="#2b57b8" />
      <circle cx="-53" cy="-73" r="17" fill="#2b57b8" />
      <circle cx="-48" cy="-71" r="11" fill="#e9b98d" />
      {/* José */}
      <path d="M32 0 C32 -46 40 -82 58 -88 C78 -82 86 -44 86 0 Z" fill="#7a3f22" />
      <circle cx="56" cy="-92" r="17" fill="#8f5a30" />
      <circle cx="51" cy="-89" r="11" fill="#e0a878" />
      <path d="M41 -86 Q50 -68 60 -83 Z" fill="#4a2c17" />
      <path d="M97 0 V-104 Q97 -118 86 -114" fill="none" stroke="#4a2c17" strokeWidth="5" strokeLinecap="round" />
      {/* manjedoura */}
      <circle cy="-34" r="34" fill="#fff6cf" opacity="0.75" />
      <path d="M-22 -26 Q0 -44 24 -26 Z" fill="#fff" />
      <circle cx="-11" cy="-33" r="8" fill="#e9b98d" />
      <path d="M-27 -26 H27 L18 -8 H-18 Z" fill="#8a5a2c" />
      <path d="M-18 0 L14 -14 M18 0 L-14 -14" stroke="#5f3a1b" strokeWidth="5" />
    </g>
  )
}
const Ovelha = ({ x, y, s, m }: { x: number; y: number; s: number; m?: boolean }) => (
  <g transform={`translate(${x} ${y}) scale(${m ? -s : s} ${s})`}>
    <path d="M-14 0 V-14 M-5 0 V-14 M8 0 V-14 M16 0 V-14" stroke="#2a2340" strokeWidth="4" />
    <ellipse cy="-23" rx="25" ry="15" fill="#e8e2f0" />
    <circle cx="-14" cy="-31" r="9" fill="#e8e2f0" />
    <circle cx="6" cy="-34" r="10" fill="#e8e2f0" />
    <ellipse cx="27" cy="-32" rx="10" ry="7" fill="#2a2340" />
  </g>
)

export function Belem(p: DesenhoProps) {
  const id = useId()
  const { w, h } = TAM[p.formato],
    v = p.formato === 'story',
    f = p.foto,
    g = v ? 1450 : 880,
    sm = '0 5px 22px rgba(8,8,40,0.6)'
  const cx = f ? (v ? 890 : 880) : 540
  const est = !f
    ? v
      ? { x: 540, y: 370, s: 1.1 }
      : { x: 540, y: 135, s: 0.72 }
    : f.tipo === 'perfil'
      ? v
        ? { x: 945, y: 560, s: 0.62 }
        : { x: 925, y: 300, s: 0.62 }
      : { x: 860, y: 165, s: 0.7 }
  const casa = (x: number, l: number, a: number, i: number) => (
    <g key={i}>
      <rect x={x} y={g - 20 - a} width={l} height={a + 40} fill="#1d1a4a" />
      {i % 3 === 1 && <path d={`M${x + l * 0.15} ${g - 20 - a} a${l * 0.35} ${l * 0.35} 0 0 1 ${l * 0.7} 0 Z`} fill="#1d1a4a" />}
      <rect x={x + l * 0.3} y={g - a} width="10" height="15" fill="#ffcf6b" />
      {l > 60 && <rect x={x + l * 0.65} y={g + 6 - a} width="10" height="15" fill="#ffcf6b" />}
    </g>
  )
  return (
    <Cartao formato={p.formato} bg="#120f3a">
      <Fundo w={w} h={h}>
        <defs>
          <linearGradient id={`${id}be-ceu`} x1="0" y1="0" x2="0" y2={g / h}>
            <stop offset="0" stopColor="#0c0a33" />
            <stop offset="0.55" stopColor="#2a2470" />
            <stop offset="0.86" stopColor="#6b4a94" />
            <stop offset="1" stopColor="#d98a7a" />
          </linearGradient>
        </defs>
        <rect width={w} height={h} fill={`url(#${id}be-ceu)`} />
        {Array.from({ length: v ? 110 : 70 }, (_, i) => (
          <circle key={i} cx={rnd(i, 5) * w} cy={rnd(i, 6) * g * 0.86} r={1.4 + rnd(i, 7) * 2.2} fill="#fff" opacity={0.35 + rnd(i, 8) * 0.55} />
        ))}
        {!(f?.tipo === 'mosaico' && !v) && <Estrela id={id} {...est} raio={f ? 0 : (g - est.y) / est.s} />}
        <path d={`M0 ${g - 70} Q240 ${g - 150} 520 ${g - 70} T${w} ${g - 95} V${h} H0 Z`} fill="#3a2f78" />
        {[
          [10, 70, 46],
          [74, 54, 74],
          [122, 80, 40],
          [196, 50, 58],
          ...(f
            ? [
                [250, 76, 38],
                [330, 56, 62],
                [390, 70, 36],
                [470, 50, 50],
              ]
            : [
                [800, 60, 44],
                [856, 80, 70],
                [930, 52, 42],
                [984, 84, 60],
              ]),
        ].map(([x, l, a], i) => casa(x, l, a, i))}
        <path d={`M0 ${g} Q270 ${g - 36} 540 ${g - 8} T${w} ${g - 14} V${h} H0 Z`} fill="#17123f" />
        {f?.tipo !== 'mosaico' && (
          <>
            <Estabulo id={id} x={cx} y={g + 6} s={!f ? (v ? 1.5 : 1.22) : v ? 0.82 : 0.86} />
            {!f ? (
              <>
                <Ovelha x={v ? 190 : 270} y={g + 26} s={v ? 1.5 : 1.1} />
                <Ovelha x={v ? 105 : 195} y={g + 36} s={v ? 1.2 : 0.9} />
                <Ovelha x={v ? 905 : 815} y={g + 28} s={v ? 1.4 : 1.1} m />
              </>
            ) : (
              <Ovelha x={v ? 620 : 640} y={g + 14} s={0.95} />
            )}
          </>
        )}
      </Fundo>
      {!f && (
        <Bloco y={v ? 560 : 262}>
          {v ? (
            <>
              <Texto size={170} color={CREAM} sombra={sm}>
                Feliz
              </Texto>
              <Texto size={290} lh={0.92} color="#ffe27a" sombra={sm}>
                Natal!
              </Texto>
            </>
          ) : (
            <Texto size={164} color="#ffe27a" sombra={sm}>
              Feliz Natal!
            </Texto>
          )}
          <div style={{ height: v ? 36 : 20 }} />
          <Assinatura t={p.assinatura} w={940} base={v ? 80 : 62} color="#fff" sombra={sm} />
        </Bloco>
      )}
      {f?.tipo === 'perfil' && (
        <Bloco y={v ? 262 : 45}>
          <Texto size={v ? 176 : 138} color="#ffe27a" sombra={sm}>
            Feliz Natal!
          </Texto>
          <div style={{ height: v ? 46 : 20 }} />
          <FotoCorda src={f.src} posicao={f.posicao} d={v ? 660 : 440} aro="#3a2f78" />
          <div style={{ height: v ? 40 : 16 }} />
          <Assinatura t={p.assinatura} w={940} base={v ? 80 : 60} color="#fff" sombra={sm} />
        </Bloco>
      )}
      {f?.tipo === 'mosaico' && (
        <Mosaico p={p} pessoas={f.pessoas} titulo={'Natal'} cor1={CREAM} cor2="#ffe27a" aros={['#ffe27a', CREAM, '#b79be0']} sombra={sm} fim={v ? 1480 : 878} />
      )}
      <Rodape p={p} y={v ? 1510 : f?.tipo === 'mosaico' ? 898 : 915} w={940} color={CREAM} size={v ? 36 : 31} />
    </Cartao>
  )
}

function Arvore({ x, y, a }: { x: number; y: number; a: number }) {
  const s = a / 600,
    luz = [YELLOW, RED, '#fff', '#5bc0eb']
  const n = [
    [0, 200, 120],
    [120, 350, 180],
    [260, 520, 240],
  ]
  return (
    <g transform={`translate(${x} ${y}) scale(${s}) translate(0 -580)`}>
      <rect x="-26" y="500" width="52" height="80" fill="#6b4323" />
      <ellipse cy="582" rx="190" ry="20" fill="#b9d3e6" />
      {[...n].reverse().map(([t, b, l], i) => (
        <path
          key={i}
          d={`M0 ${t} L${l} ${b} Q${l * 0.75} ${b + 22} ${l * 0.5} ${b + 4} Q${l * 0.25} ${b + 26} 0 ${b + 6} Q${-l * 0.25} ${b + 26} ${-l * 0.5} ${b + 4} Q${-l * 0.75} ${b + 22} ${-l} ${b} Z`}
          fill={['#1c6b45', '#23804f', '#2c955c'][i]}
        />
      ))}
      {n.map(([t, b, l], j) => {
        const y0 = t + (b - t) * 0.62,
          m = l * 0.6
        return (
          <g key={j}>
            <path d={`M${-m} ${y0} Q0 ${y0 + 62} ${m} ${y0 - 6}`} fill="none" stroke="#fff3c4" strokeWidth="4" />
            {Array.from({ length: 5 + j }, (_, i) => {
              const u = (i + 0.5) / (5 + j)
              return <circle key={i} cx={-m + 2 * m * u} cy={y0 + 4 * 31 * u * (1 - u) + 6} r="11" fill={luz[(i + j) % 4]} />
            })}
          </g>
        )
      })}
      <path
        d="M0 -56 L13 -18 L52 -18 L21 6 L32 44 L0 21 L-32 44 L-21 6 L-52 -18 L-13 -18 Z"
        fill={YELLOW}
        stroke="#d99a00"
        strokeWidth="4"
        strokeLinejoin="round"
      />
    </g>
  )
}
export function Neve(p: DesenhoProps) {
  const id = useId()
  const { w, h } = TAM[p.formato],
    v = p.formato === 'story',
    f = p.foto,
    g = v ? 1450 : 870,
    VERM = '#c4261a'
  const luz = [YELLOW, RED, '#2c955c', '#2b7fd0'],
    fy = v ? 120 : 14
  return (
    <Cartao formato={p.formato} bg="#cfe7f5">
      <Fundo w={w} h={h}>
        <defs>
          <linearGradient id={`${id}ne-ceu`} x1="0" y1="0" x2="0" y2={g / h}>
            <stop offset="0" stopColor="#8cc7e8" />
            <stop offset="0.6" stopColor="#d3ecf8" />
            <stop offset="1" stopColor="#fdeedd" />
          </linearGradient>
        </defs>
        <rect width={w} height={h} fill={`url(#${id}ne-ceu)`} />
        <path
          d={`M0 ${g - 130} L160 ${g - 270} L330 ${g - 140} L500 ${g - 240} L690 ${g - 120} L860 ${g - 250} L1000 ${g - 150} L${w} ${g - 210} V${h} H0 Z`}
          fill="#a9cbe2"
        />
        <path
          d={`M160 ${g - 270} L215 ${g - 228} L185 ${g - 226} L160 ${g - 206} L138 ${g - 226} L112 ${g - 228} Z M860 ${g - 250} L910 ${g - 214} L880 ${g - 212} L858 ${g - 192} L838 ${g - 212} L812 ${g - 207} Z M500 ${g - 240} L552 ${g - 210} L522 ${g - 206} L500 ${g - 190} L478 ${g - 206} L444 ${g - 210} Z`}
          fill="#fff"
        />
        <path d={`M0 ${g - 60} Q220 ${g - 130} 460 ${g - 60} T${w} ${g - 80} V${h} H0 Z`} fill="#dcecf6" />
        {(f
          ? [
              [40, 190],
              [120, 140],
              [200, 105],
              [880, 105],
              [960, 145],
              [1040, 195],
            ]
          : [
              [36, 170],
              [104, 125],
              [1050, 150],
              [430, 95],
              [490, 120],
            ]
        ).map(([x, s]) => (
          <Pine key={x} x={x} base={g + 8} height={s} fill="#2f7a5a" snow="#fff" />
        ))}
        <path d={`M0 ${g - 6} Q270 ${g - 40} 540 ${g - 4} T${w} ${g - 16} V${h} H0 Z`} fill="#fff" />
        <path d={`M0 ${g + 90} Q300 ${g + 40} 620 ${g + 84} T${w} ${g + 70} V${h} H0 Z`} fill="#eaf4fb" />
        {!f && (
          <>
            <Arvore x={v ? 770 : 815} y={g + 24} a={v ? 640 : 560} />
            <Tent x={v ? 270 : 235} y={g + 30} scale={v ? 1.6 : 1.15} snow />
          </>
        )}
        {Array.from({ length: v ? 130 : 80 }, (_, i) => (
          <circle key={i} cx={rnd(i, 11) * w} cy={rnd(i, 12) * g} r={2.5 + rnd(i, 13) * 5} fill="#fff" opacity="0.85" />
        ))}
        <path d={`M0 ${fy} Q270 ${fy + (v ? 90 : 56)} 540 ${fy + 14} T${w} ${fy}`} fill="none" stroke="#33505f" strokeWidth="5" />
        {Array.from({ length: 13 }, (_, i) => {
          const x = 45 + i * 82,
            u = (x % 540) / 540,
            y =
              x < 540
                ? (1 - u) ** 2 * fy + 2 * u * (1 - u) * (fy + (v ? 90 : 56)) + u * u * (fy + 14)
                : (1 - u) ** 2 * (fy + 14) + 2 * u * (1 - u) * (fy - (v ? 62 : 28)) + u * u * fy
          return (
            <g key={i} transform={`translate(${x} ${y})`}>
              <rect x="-7" y="-4" width="14" height="14" rx="3" fill="#33505f" />
              <ellipse cy="26" rx="13" ry="18" fill={luz[i % 4]} />
              <ellipse cx="-4" cy="20" rx="3" ry="6" fill="#fff" opacity="0.7" />
            </g>
          )
        })}
      </Fundo>
      {!f && (
        <Bloco x={64} w={v ? 950 : 640} y={v ? 270 : 118} align="left">
          <Texto size={v ? 200 : 140} color={NAVY}>
            Feliz
          </Texto>
          <Texto size={v ? 330 : 208} lh={0.9} color={VERM}>
            Natal!
          </Texto>
          <div style={{ height: v ? 40 : 26 }} />
          <Assinatura t={p.assinatura} w={v ? 940 : 520} base={v ? 80 : 62} min={46} color={NAVY} />
        </Bloco>
      )}
      {f?.tipo === 'perfil' && (
        <Bloco y={v ? 262 : 96}>
          <Texto size={v ? 176 : 136} color={VERM}>
            <span style={{ color: NAVY }}>Feliz</span> Natal!
          </Texto>
          <div style={{ height: v ? 46 : 16 }} />
          <FotoCorda src={f.src} posicao={f.posicao} d={v ? 700 : 440} aro={RED} />
          <div style={{ height: v ? 44 : 14 }} />
          <Assinatura t={p.assinatura} w={940} base={v ? 82 : 60} color={NAVY} />
        </Bloco>
      )}
      {f?.tipo === 'mosaico' && (
        <Mosaico p={p} pessoas={f.pessoas} titulo={'Natal'} cor1={NAVY} cor2={VERM} aros={['#fff', RED, '#2c955c']} topo={v ? 258 : 100} fim={v ? 1480 : 878} />
      )}
      <Rodape p={p} y={v ? 1510 : f?.tipo === 'mosaico' ? 898 : 915} w={940} color={NAVY} size={v ? 36 : 31} />
    </Cartao>
  )
}

/** Raminhos de pinheiro ao longo de pontos com direção. */
function Ramos({ pts, l }: { pts: [number, number, number][]; l: number }) {
  return (
    <g strokeLinecap="round">
      {['#14512f', '#1f7a45', '#37a05f'].map((c, k) => (
        <g key={c} stroke={c} strokeWidth={l * 0.09}>
          {pts.map(([x, y, a], i) => {
            const b = a + (rnd(i, k + 20) - 0.5) * 190,
              t = l * (1 - k * 0.17) * (0.7 + rnd(i, k + 30) * 0.45)
            return <path key={i} d={`M${x} ${y} l${Math.cos((b * Math.PI) / 180) * t} ${Math.sin((b * Math.PI) / 180) * t}`} />
          })}
        </g>
      ))}
    </g>
  )
}
const Bagas = ({ x, y, s }: { x: number; y: number; s: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    {[
      [-14, 4],
      [13, 6],
      [0, -15],
    ].map(([a, b], i) => (
      <g key={i}>
        <circle cx={a} cy={b} r="15" fill="#e23b2a" stroke="#8f1a10" strokeWidth="3" />
        <circle cx={a - 4} cy={b - 5} r="4" fill="#fff" opacity="0.8" />
      </g>
    ))}
  </g>
)

export function Coroa(p: DesenhoProps) {
  const id = useId()
  const { w, h } = TAM[p.formato],
    v = p.formato === 'story',
    f = p.foto,
    mos = f?.tipo === 'mosaico'
  const R = v ? 385 : 272,
    cy = v ? 740 : 366,
    l = v ? 84 : 62,
    CREME = '#fdf3dc'
  const N = 420,
    circ = Array.from({ length: N }, (_, i) => {
      const a = (i * 360) / N,
        r = R + (rnd(i, 40) - 0.5) * l * 0.7,
        q = (a * Math.PI) / 180
      return [540 + Math.cos(q) * r, cy + Math.sin(q) * r, a + 100] as [number, number, number]
    })
  return (
    <Cartao formato={p.formato} bg="#a81f17">
      <Fundo w={w} h={h}>
        <Tecido id={`${id}tecido`} w={w} h={h} cor="#ad231a" fio="rgba(60,0,0,0.2)" />
        <rect
          x="24"
          y="24"
          width={w - 48}
          height={h - 48}
          rx="30"
          fill="none"
          stroke={CREME}
          strokeOpacity="0.8"
          strokeWidth="5"
          strokeDasharray="20 13"
          strokeLinecap="round"
        />
        {(v
          ? [
              [120, 180, 60],
              [960, 170, 70],
              [540, 120, 40],
              [90, 1290, 45],
              [1000, 1300, 50],
              [130, 1780, 60],
              [940, 1790, 70],
              [540, 1810, 45],
            ]
          : [
              [110, 120, 48],
              [975, 130, 54],
              [80, 520, 34],
              [1000, 560, 38],
              [100, 960, 40],
              [985, 960, 44],
            ]
        ).map(([x, y, s], i) => (
          <g key={i} transform={`translate(${x} ${y})`} stroke={CREME} strokeWidth="5" strokeLinecap="round" strokeDasharray="11 7" opacity="0.75">
            {[0, 60, 120, 180, 240, 300].map((a) => (
              <path key={a} transform={`rotate(${a})`} d={`M0 0 V${-s} M0 ${-s * 0.6} l${s * 0.25} ${-s * 0.22} M0 ${-s * 0.6} l${-s * 0.25} ${-s * 0.22}`} />
            ))}
          </g>
        ))}
        {!mos && (
          <>
            <circle cx="540" cy={cy + 14} r={R + l * 0.7} fill="rgba(50,0,0,0.3)" />
            <circle cx="540" cy={cy} r={R} fill={CREME} />
            <circle cx="540" cy={cy} r={R} fill="none" stroke="#14512f" strokeWidth={l * 0.8} />
            <Ramos pts={circ} l={l} />
            {[20, 62, 118, 160, 205, 335, 292, 248].map((a) => (
              <Bagas key={a} x={540 + Math.cos((a * Math.PI) / 180) * (R + 6)} y={cy + Math.sin((a * Math.PI) / 180) * (R + 6)} s={v ? 1.2 : 0.9} />
            ))}
            <path
              transform={`translate(540 ${cy - R - 4}) scale(${v ? 1.5 : 1.1})`}
              d="M0 -56 L13 -18 L52 -18 L21 6 L32 44 L0 21 L-32 44 L-21 6 L-52 -18 L-13 -18 Z"
              fill={YELLOW}
              stroke="#c98a00"
              strokeWidth="4"
              strokeLinejoin="round"
            />
          </>
        )}
      </Fundo>
      {!f && (
        <>
          <Bloco y={cy - R * 0.5}>
            <Texto size={v ? 150 : 106} color="#14512f">
              Feliz
            </Texto>
            <Texto size={v ? 205 : 146} lh={0.95} color="#b3261a">
              Natal!
            </Texto>
          </Bloco>
          <Bloco y={v ? 1225 : 700}>
            <Assinatura t={p.assinatura} w={800} base={v ? 86 : 64} color="#fff" />
          </Bloco>
        </>
      )}
      {f?.tipo === 'perfil' && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={f.src}
            alt=""
            style={{
              position: 'absolute',
              left: 540 - R + l * 0.72,
              top: cy - R + l * 0.72,
              width: (R - l * 0.72) * 2,
              height: (R - l * 0.72) * 2,
              borderRadius: 999,
              objectFit: 'cover',
              objectPosition: f.posicao,
            }}
          />
          <Bloco y={cy + R * 0.8} x={30} w={1020}>
            <Faixa w={v ? 940 : 760} h={v ? 146 : 104} cor="#1f6b40" escura="#0f3f24">
              <Texto size={v ? 118 : 86} color="#fff">
                Feliz Natal!
              </Texto>
            </Faixa>
          </Bloco>
          <Bloco y={v ? 1255 : 724}>
            <Assinatura t={p.assinatura} w={800} base={v ? 82 : 62} color="#fff" />
          </Bloco>
        </>
      )}
      {f?.tipo === 'mosaico' && (
        <Mosaico
          p={p}
          pessoas={f.pessoas}
          titulo={'Natal'}
          cor1={CREME}
          cor2={YELLOW}
          aros={[CREME, '#1f6b40', YELLOW]}
          topo={v ? 258 : 52}
          fim={v ? 1470 : 862}
        />
      )}
      <Rodape p={p} y={mos ? (v ? 1490 : 878) : v ? 1470 : 838} w={900} color={CREME} size={v ? 40 : 34} />
    </Cartao>
  )
}
