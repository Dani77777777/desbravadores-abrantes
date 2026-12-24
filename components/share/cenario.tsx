/** Cenário de acampamento comum às imagens para partilhar (parabéns e festividades). */

// Cores do emblema
export const RED = '#d93a27'
export const YELLOW = '#f6ca16'
export const NAVY = '#172554'
export const CREAM = '#fff7df'

export function Pine({ x, base, height, fill, snow }: { x: number; base: number; height: number; fill: string; snow?: string }) {
  const w = height * 0.46
  const tiers = [
    [0, 0.42, 0.5],
    [0.22, 0.68, 0.76],
    [0.46, 0.94, 1],
  ]
  return (
    <g fill={fill}>
      <rect x={x - height * 0.03} y={base - height * 0.1} width={height * 0.06} height={height * 0.14} />
      {tiers.map(([top, bottom, width], i) => (
        <path
          key={i}
          d={`M${x} ${base - height * (1 - top)} L${x + (w * width) / 2} ${base - height * (1 - bottom)} L${x - (w * width) / 2} ${base - height * (1 - bottom)} Z`}
        />
      ))}
      {snow && tiers.map(([top, bottom, width], i) => {
        const y = base - height * (1 - top)
        const alt = height * (bottom - top)
        const meia = (w * width) / 2
        return (
          <path
            key={`neve-${i}`}
            fill={snow}
            d={`M${x} ${y} L${x + meia * 0.5} ${y + alt * 0.5} L${x + meia * 0.2} ${y + alt * 0.4} L${x} ${y + alt * 0.56} L${x - meia * 0.22} ${y + alt * 0.4} L${x - meia * 0.5} ${y + alt * 0.5} Z`}
          />
        )
      })}
    </g>
  )
}

export function Tent({ x, y, scale, snow }: { x: number; y: number; scale?: number; snow?: boolean }) {
  return (
    <g transform={`translate(${x} ${y})${scale ? ` scale(${scale})` : ''}`}>
      <path d="M-105 0 L0 -108 L105 0 Z" fill={RED} />
      <path d="M0 -108 L105 0 H38 Z" fill="#a92a1b" />
      <path d="M0 -108 L34 0 H-34 Z" fill="#ffd45e" />
      <path d="M0 -108 L-34 0 H-58 Z" fill="#f2604c" />
      {snow && <path d="M0 -114 L62 -52 Q50 -44 42 -56 Q32 -48 24 -66 Q12 -60 0 -84 Q-12 -60 -24 -66 Q-32 -48 -42 -56 Q-50 -44 -62 -52 Z" fill="#fff" />}
      <path d="M0 -108 V-128" stroke={snow ? NAVY : CREAM} strokeWidth="4" />
      <path d="M0 -128 L26 -119 L0 -110 Z" fill={YELLOW} />
    </g>
  )
}

/** Serras, pinhal, tenda iluminada e fogueira à noite. `g` é a linha do chão; `glow`, o id do brilho da fogueira. */
export function NightCamp({ w, h, g, glow }: { w: number; h: number; g: number; glow: string }) {
  return (
    <>
      {/* serras */}
      <path d={`M0 ${g - 120} L150 ${g - 235} L300 ${g - 130} L440 ${g - 205} L600 ${g - 110} L770 ${g - 225} L930 ${g - 125} L${w} ${g - 200} V${h} H0 Z`} fill="#24377a" />
      <path d={`M0 ${g - 45} Q200 ${g - 125} 420 ${g - 55} T820 ${g - 65} T${w} ${g - 85} V${h} H0 Z`} fill="#182a63" />

      {/* pinhal */}
      {([[20, 210], [92, 160], [155, 125], [925, 130], [990, 175], [1062, 225]] as const).map(([x, size]) => (
        <Pine key={x} x={x} base={g + 12} height={size} fill="#0f1d49" />
      ))}
      <path d={`M0 ${g - 5} Q${w * 0.25} ${g - 40} ${w * 0.5} ${g - 12} T${w} ${g - 12} V${h} H0 Z`} fill="#0b1535" />

      {/* tenda iluminada */}
      <Tent x={150} y={g + 72} />

      {/* fogueira */}
      <g transform={`translate(${w - 150} ${g + 72})`}>
        <circle cx="0" cy="-36" r="150" fill={`url(#${glow})`} />
        <path d="M0 -104 C34 -66 44 -46 36 -24 C30 -4 -30 -4 -36 -24 C-44 -50 -14 -62 0 -104 Z" fill="#f97316" />
        <path d="M2 -70 C20 -46 24 -34 18 -20 C12 -8 -14 -8 -19 -20 C-24 -36 -6 -46 2 -70 Z" fill="#fde047" />
        <path d="M-50 2 L46 -18 M50 2 L-46 -18" stroke="#7c4a21" strokeWidth="14" strokeLinecap="round" />
      </g>
    </>
  )
}
