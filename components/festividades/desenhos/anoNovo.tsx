import { useId } from 'react'
import { CREAM, NAVY, NightCamp, Pine, RED, YELLOW } from '@/components/share/cenario'
import { Mosaico } from './Mosaico'
import { Assinatura, Bloco, Cartao, DISPLAY, Faixa, FotoCorda, Fundo, Rodape, TAM, Tecido, Texto, rnd, type DesenhoProps } from './pecas'

function Fogo({ x, y, r, cor, n = 18 }: { x: number; y: number; r: number; cor: string; n?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} stroke={cor} strokeLinecap="round" fill={cor}>
      {Array.from({ length: n }, (_, i) => {
        const a = (i * 2 * Math.PI) / n,
          l = r * (i % 2 ? 0.72 : 1),
          c = Math.cos(a),
          s = Math.sin(a)
        return (
          <g key={i}>
            <path
              d={`M${c * l * 0.28} ${s * l * 0.28} Q${c * l * 0.65} ${s * l * 0.65} ${c * l * 0.88} ${s * l * 0.88 + r * 0.05}`}
              strokeWidth={r * 0.028}
              fill="none"
              opacity="0.9"
            />
            <circle cx={c * l} cy={s * l + r * 0.08} r={r * 0.032} stroke="none" />
          </g>
        )
      })}
      <circle r={r * 0.07} stroke="none" fill="#fff" />
    </g>
  )
}

export function Acampamento(p: DesenhoProps) {
  const id = useId()
  const { w, h } = TAM[p.formato],
    v = p.formato === 'story',
    g = v ? 1520 : 910,
    f = p.foto
  const sm = '0 6px 24px rgba(5,10,35,0.6)'
  return (
    <Cartao formato={p.formato} bg={NAVY}>
      <Fundo w={w} h={h}>
        <defs>
          <radialGradient id={`${id}fogo`}>
            <stop offset="0" stopColor="#ff9d3c" stopOpacity="0.75" />
            <stop offset="1" stopColor="#ff9d3c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}an-ceu`} x1="0" y1="0" x2="0" y2={g / h}>
            <stop offset="0" stopColor="#0a1238" />
            <stop offset="0.55" stopColor="#1e3a8a" />
            <stop offset="0.85" stopColor="#4a57ac" />
            <stop offset="1" stopColor="#e58a4e" />
          </linearGradient>
        </defs>
        <rect width={w} height={h} fill={`url(#${id}an-ceu)`} />
        {Array.from({ length: v ? 80 : 50 }, (_, i) => (
          <circle key={i} cx={rnd(i) * w} cy={rnd(i, 2) * g * 0.8} r={1.5 + rnd(i, 3) * 2} fill="#fff" opacity={0.4 + rnd(i, 4) * 0.5} />
        ))}
        <g opacity={f?.tipo === 'mosaico' ? 0.5 : 1}>
          {v ? (
            <>
              <Fogo x={210} y={f ? 150 : 300} r={f ? 150 : 210} cor={YELLOW} />
              <Fogo x={870} y={f ? 140 : 210} r={f ? 160 : 240} cor="#ff7a66" n={22} />
              <Fogo x={560} y={110} r={110} cor="#7dd3fc" n={14} />
              <Fogo x={985} y={f ? 1330 : 1130} r={f ? 90 : 150} cor="#7dd3fc" />
              <Fogo x={90} y={f ? 1300 : 1180} r={f ? 90 : 130} cor="#ff7a66" n={14} />
            </>
          ) : (
            <>
              <Fogo x={150} y={170} r={165} cor={YELLOW} />
              <Fogo x={925} y={160} r={185} cor="#ff7a66" n={22} />
              <Fogo x={995} y={560} r={95} cor="#7dd3fc" n={14} />
              <Fogo x={75} y={590} r={90} cor="#ff7a66" n={14} />
            </>
          )}
        </g>
        <NightCamp w={w} h={h} g={g} glow={`${id}fogo`} />
      </Fundo>
      {!f && (
        <Bloco y={v ? 520 : 105}>
          <Texto size={v ? 190 : 140} color={CREAM} sombra={sm}>
            Feliz
          </Texto>
          <Texto size={v ? 385 : 360} lh={0.88} color={YELLOW} sombra={sm}>
            {p.ano}!
          </Texto>
          <div style={{ height: v ? 60 : 44 }} />
          <Assinatura t={p.assinatura} w={v ? 940 : 900} base={v ? 82 : 66} color="#fff" sombra={sm} />
        </Bloco>
      )}
      {f?.tipo === 'perfil' && (
        <Bloco y={v ? 270 : 52}>
          <Texto size={v ? 185 : 142} color={YELLOW} sombra={sm}>
            Feliz {p.ano}!
          </Texto>
          <div style={{ height: v ? 50 : 24 }} />
          <FotoCorda src={f.src} posicao={f.posicao} d={v ? 700 : 470} />
          <div style={{ height: v ? 50 : 22 }} />
          <Assinatura t={p.assinatura} w={v ? 940 : 900} base={v ? 82 : 64} color="#fff" sombra={sm} />
        </Bloco>
      )}
      {f?.tipo === 'mosaico' && (
        <Mosaico
          p={p}
          pessoas={f.pessoas}
          titulo={String(p.ano)}
          cor1={CREAM}
          cor2={YELLOW}
          aros={[CREAM, YELLOW, '#ff7a66', '#7dd3fc']}
          sombra={sm}
          fim={v ? 1470 : 865}
        />
      )}
      <Rodape p={p} y={v ? 1498 : f?.tipo === 'mosaico' ? 875 : 895} w={520} color={CREAM} size={29} />
    </Cartao>
  )
}

function Placa({ x, y, s, t }: { x: number; y: number; s: number; t: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-9" y="-190" width="18" height="200" fill="#6b4423" />
      <path d="M-78 -176 H70 L104 -140 L70 -104 H-78 Z" fill="#a8713c" stroke="#6b4423" strokeWidth="6" strokeLinejoin="round" />
      <text x="4" y="-121" textAnchor="middle" fontFamily={DISPLAY} fontWeight="800" fontSize="54" fill={CREAM}>
        {t}
      </text>
    </g>
  )
}

export function Amanhecer(p: DesenhoProps) {
  const id = useId()
  const { w, h } = TAM[p.formato],
    v = p.formato === 'story',
    f = p.foto,
    g = v ? 1455 : 880
  const sol =
    f?.tipo === 'perfil'
      ? v
        ? { x: 540, y: 1035, r: 275 }
        : { x: 775, y: 575, r: 220 }
      : f?.tipo === 'mosaico'
        ? { x: 540, y: v ? 870 : 460, r: v ? 250 : 165 }
        : v
          ? { x: 720, y: 1185, r: 165 }
          : { x: 800, y: 620, r: 130 }
  return (
    <Cartao formato={p.formato} bg="#ffe3b8">
      <Fundo w={w} h={h}>
        <defs>
          <linearGradient id={`${id}am-ceu`} x1="0" y1="0" x2="0" y2={g / h}>
            <stop offset="0" stopColor="#bfe3f2" />
            <stop offset="0.4" stopColor="#ffeccb" />
            <stop offset="0.8" stopColor="#ffc27d" />
            <stop offset="1" stopColor="#ff9f68" />
          </linearGradient>
          <radialGradient id={`${id}am-halo`}>
            <stop offset="0" stopColor="#fff3c4" stopOpacity="1" />
            <stop offset="0.45" stopColor="#ffe08a" stopOpacity="0.6" />
            <stop offset="1" stopColor="#ffe08a" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width={w} height={h} fill={`url(#${id}am-ceu)`} />
        <circle cx={sol.x} cy={sol.y} r={sol.r * 2.4} fill={`url(#${id}am-halo)`} />
        {Array.from({ length: 24 }, (_, i) => (
          <path
            key={i}
            d={`M${-sol.r * 0.07} ${-sol.r * 1.14} L0 ${-sol.r * (i % 2 ? 1.36 : 1.62)} L${sol.r * 0.07} ${-sol.r * 1.14} Z`}
            transform={`translate(${sol.x} ${sol.y}) rotate(${i * 15})`}
            fill="#ffb52e"
            opacity="0.85"
          />
        ))}
        <circle cx={sol.x} cy={sol.y} r={sol.r * 1.04} fill="#ffc83d" />
        <path
          d={`M0 ${g - 150} L170 ${g - 260} L330 ${g - 165} L480 ${g - 235} L650 ${g - 120} L820 ${g - 200} L960 ${g - 150} L${w} ${g - 215} V${h} H0 Z`}
          fill="#c6a7bd"
        />
        <path d={`M0 ${g - 90} L120 ${g - 150} L290 ${g - 70} L520 ${g - 140} L720 ${g - 60} L900 ${g - 130} L${w} ${g - 85} V${h} H0 Z`} fill="#8a86ab" />
        <path d={`M0 ${g - 20} Q260 ${g - 95} 540 ${g - 30} T${w} ${g - 50} V${h} H0 Z`} fill="#4f7a6b" />
        {!(f?.tipo === 'mosaico' && !v) && (
          <path
            d={`M${w * 0.62} ${g - 38} Q${w * 0.5} ${g - 14} ${w * 0.66} ${g + 14} Q${w * 0.84} ${g + 44} ${w * 0.62} ${g + 80} L${w * 0.86} ${g + 80} Q${w * 0.95} ${g + 36} ${w * 0.72} ${g + 8} Q${w * 0.56} ${g - 14} ${w * 0.64} ${g - 38} Z`}
            fill="#f3d9a4"
          />
        )}
        {[
          [40, 150],
          [112, 110],
          [1040, 160],
          [972, 115],
        ].map(([x, s]) => (
          <Pine key={x} x={x} base={g + 26} height={s} fill="#2c5548" />
        ))}
        <path d={`M0 ${g + 34} Q300 ${g - 10} 560 ${g + 34} T${w} ${g + 26} V${h} H0 Z`} fill="#1f4338" />
        {!f && <Placa x={v ? 250 : 225} y={g + 46} s={v ? 1.35 : 1.05} t={String(p.ano)} />}
      </Fundo>
      {!f && (
        <Bloco x={64} w={940} y={v ? 270 : 58} align="left">
          <Texto size={v ? 190 : 130} color={NAVY}>
            Feliz
          </Texto>
          <Texto size={v ? 370 : 270} lh={0.9} color={RED}>
            {p.ano}!
          </Texto>
          <div style={{ height: v ? 44 : 22 }} />
          <Assinatura t={p.assinatura} w={v ? 940 : 900} base={v ? 82 : 62} color={NAVY} />
        </Bloco>
      )}
      {f?.tipo === 'perfil' && (
        <>
          <Bloco x={64} w={v ? 950 : 950} y={v ? 262 : 52} align="left">
            <Texto size={v ? 150 : 110} color={NAVY}>
              Feliz
            </Texto>
            <Texto size={v ? 270 : 228} lh={0.9} color={RED}>
              {p.ano}!
            </Texto>
          </Bloco>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={f.src}
            alt=""
            style={{
              position: 'absolute',
              left: sol.x - sol.r * 0.94,
              top: sol.y - sol.r * 0.94,
              width: sol.r * 1.88,
              height: sol.r * 1.88,
              borderRadius: 999,
              objectFit: 'cover',
              objectPosition: f.posicao,
              border: `${sol.r * 0.05}px solid #fff`,
              boxSizing: 'border-box',
            }}
          />
          {v ? (
            <Bloco y={1345}>
              <div style={{ background: 'rgba(255,247,223,0.94)', borderRadius: 24, padding: '14px 34px' }}>
                <Assinatura t={p.assinatura} w={900} base={72} color={NAVY} />
              </div>
            </Bloco>
          ) : (
            <Bloco x={64} w={430} y={410} align="left">
              <Assinatura t={p.assinatura} w={430} base={66} min={50} color={NAVY} />
            </Bloco>
          )}
        </>
      )}
      {f?.tipo === 'mosaico' && (
        <Mosaico p={p} pessoas={f.pessoas} titulo={String(p.ano)} cor1={NAVY} cor2={RED} aros={['#fff', '#fff', '#ffc83d']} fim={v ? 1480 : 888} />
      )}
      <Rodape p={p} y={v ? 1524 : f?.tipo === 'mosaico' ? 906 : 936} w={940} color={CREAM} size={30} />
    </Cartao>
  )
}

export function Insignia(p: DesenhoProps) {
  const id = useId()
  const { w, h } = TAM[p.formato],
    v = p.formato === 'story',
    f = p.foto,
    mosaico = f?.tipo === 'mosaico'
  const R = v ? 440 : 318,
    cy = v ? 730 : f ? 358 : 378,
    k = R / 440
  const cores = [RED, YELLOW, NAVY, '#fff']
  return (
    <Cartao formato={p.formato} bg="#d3ba8c">
      <Fundo w={w} h={h}>
        <Tecido id={`${id}tecido`} w={w} h={h} cor="#d6bf93" fio="rgba(120,86,40,0.16)" />
        <rect
          x="24"
          y="24"
          width={w - 48}
          height={h - 48}
          rx="30"
          fill="none"
          stroke="#8a6332"
          strokeOpacity="0.55"
          strokeWidth="5"
          strokeDasharray="20 13"
          strokeLinecap="round"
        />
        {v && (
          <g>
            {Array.from({ length: 9 }, (_, i) => (
              <path
                key={i}
                d={`M${i * 120 + 12} ${70 + 40 * Math.sin(((i + 0.1) / 9) * Math.PI)} L${i * 120 + 108} ${70 + 40 * Math.sin(((i + 0.9) / 9) * Math.PI)} L${i * 120 + 60} 185 Z`}
                fill={cores[i % 4]}
              />
            ))}
            <path d={`M0 68 Q540 148 1080 68`} fill="none" stroke="#8a5a24" strokeWidth="7" />
          </g>
        )}
        {!mosaico && (
          <g transform={`translate(540 ${cy}) scale(${k})`}>
            <circle cy="14" r="436" fill="rgba(60,40,10,0.3)" />
            <circle r="424" fill={RED} stroke="#8a5a24" strokeWidth="32" />
            <circle r="424" fill="none" stroke="#e3b572" strokeWidth="24" />
            {Array.from({ length: 90 }, (_, i) => (
              <path key={i} d="M-12 -437 Q4 -428 11 -412" transform={`rotate(${i * 4})`} fill="none" stroke="#8a5a24" strokeWidth="5" strokeLinecap="round" />
            ))}
            <circle r="372" fill={NAVY} />
            <circle r="390" fill="none" stroke={YELLOW} strokeWidth="6" strokeDasharray="18 11" strokeLinecap="round" />
            {!f && (
              <g>
                <clipPath id={`${id}in-c`}>
                  <circle r="366" />
                </clipPath>
                <g clipPath={`url(#${id}in-c)`}>
                  {[
                    [-255, -165],
                    [-180, -245],
                    [255, -165],
                    [180, -245],
                    [-215, 120],
                    [215, 120],
                    [0, -325],
                  ].map(([x, y], i) => (
                    <path
                      key={i}
                      d={`M${x} ${y - 20} L${x + 6} ${y - 6} L${x + 20} ${y} L${x + 6} ${y + 6} L${x} ${y + 20} L${x - 6} ${y + 6} L${x - 20} ${y} L${x - 6} ${y - 6} Z`}
                      fill={i % 2 ? YELLOW : '#fff'}
                    />
                  ))}
                  <path d="M-400 215 L-260 110 L-140 200 L0 105 L140 205 L270 110 L400 215 V400 H-400 Z" fill="#2f4fae" />
                  <path d="M-400 225 Q-120 165 0 215 T400 215 V400 H-400 Z" fill="#1f7a4d" />
                </g>
              </g>
            )}
          </g>
        )}
      </Fundo>
      {!f && (
        <>
          <Bloco y={cy - R * 0.67}>
            <Texto size={v ? 150 : 108} color={CREAM}>
              Feliz
            </Texto>
            <Texto size={v ? 270 : 196} lh={0.92} color={YELLOW} sombra="0 5px 0 rgba(0,0,0,0.35)">
              {p.ano}!
            </Texto>
          </Bloco>
          <Bloco y={cy + R * 0.56} x={30} w={1020}>
            <Faixa w={1000} h={v ? 150 : 116} cor={RED} escura="#8f2114">
              <Assinatura t={p.assinatura} w={770} base={v ? 76 : 62} min={36} color="#fff" />
            </Faixa>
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
              left: 540 - 360 * k,
              top: cy - 360 * k,
              width: 720 * k,
              height: 720 * k,
              borderRadius: 999,
              objectFit: 'cover',
              objectPosition: f.posicao,
            }}
          />
          <Bloco y={cy + R * 0.66} x={30} w={1020}>
            <Faixa w={v ? 960 : 820} h={v ? 150 : 108} cor={RED} escura="#8f2114">
              <Texto size={v ? 122 : 92} color="#fff">
                Feliz {p.ano}!
              </Texto>
            </Faixa>
          </Bloco>
          <Bloco y={v ? 1235 : 722}>
            <Assinatura t={p.assinatura} w={940} base={v ? 84 : 62} color={NAVY} />
          </Bloco>
        </>
      )}
      {f?.tipo === 'mosaico' && (
        <Mosaico p={p} pessoas={f.pessoas} titulo={String(p.ano)} cor1={NAVY} cor2={RED} aros={[RED, NAVY, YELLOW]} topo={v ? 258 : 52} fim={v ? 1470 : 862} />
      )}
      <Rodape p={p} y={f?.tipo === 'mosaico' ? (v ? 1490 : 878) : v ? 1465 : f ? 850 : 850} w={900} color={NAVY} size={v ? 40 : 34} />
    </Cartao>
  )
}
