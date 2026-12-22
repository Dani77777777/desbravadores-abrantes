import { forwardRef, type ReactNode } from 'react'
import { Compass, Flag, Flame, Handshake, Sprout, Star, type LucideIcon } from 'lucide-react'
import { displayFont } from '@/components/landing/fonts'

/**
 * Cartão de parabéns para o grupo do clube: a foto numa moldura de corda com o
 * emblema, insígnias bordadas com o dia e a classe, e o acampamento à noite por trás.
 *
 * Só estilos inline e SVG: é capturado pelo html-to-image, como as outras imagens
 * de partilha. A foto e o emblema chegam já em data URL.
 */

export type BirthdayFormat = 'square' | 'story'

export const BIRTHDAY_SIZES: Record<BirthdayFormat, { w: number; h: number }> = {
  square: { w: 1080, h: 1080 },
  story: { w: 1080, h: 1920 },
}

// Cores do emblema
const RED = '#d93a27'
const YELLOW = '#f6ca16'
const NAVY = '#172554'
const CREAM = '#fff7df'

const DISPLAY = displayFont.style.fontFamily
const BODY = '"Inter", "Helvetica Neue", Arial, sans-serif'

const CLASSES: Record<string, { label: string; color: string; Icon: LucideIcon }> = {
  rebentos: { label: 'Rebentos', color: '#059669', Icon: Sprout },
  ticoes: { label: 'Tições', color: '#991b1b', Icon: Flame },
  exploradores: { label: 'Exploradores', color: '#b7791f', Icon: Compass },
  companheiros: { label: 'Companheiros', color: '#2563eb', Icon: Handshake },
  embaixadores: { label: 'Embaixadores', color: '#475569', Icon: Flag },
  lideres: { label: 'Líderes', color: '#7c3aed', Icon: Star },
}

export interface BirthdayCardProps {
  format: BirthdayFormat
  /** Nome como deve aparecer (primeiro e último). */
  name: string
  section?: string | null
  day: number
  month: string
  /** No próprio dia a insígnia diz «Hoje», com a data por baixo. */
  isToday?: boolean
  /** Só quando se escolhe mostrar a idade. */
  age?: number | null
  photo: string
  logo: string
}

// ─── Cenário ──────────────────────────────────────────────────────────────────

const STARS: [number, number, number][] = [
  [0.06, 0.2, 2.5], [0.13, 0.33, 3.5], [0.19, 0.16, 2], [0.09, 0.47, 2], [0.24, 0.26, 2.5], [0.31, 0.15, 3],
  [0.04, 0.6, 3], [0.69, 0.15, 2.5], [0.77, 0.25, 2], [0.84, 0.17, 3.5], [0.91, 0.3, 2.5], [0.96, 0.19, 2],
  [0.88, 0.45, 2], [0.95, 0.56, 3], [0.16, 0.57, 2], [0.82, 0.58, 2.5], [0.5, 0.13, 2],
]

function Pine({ x, base, height, fill }: { x: number; base: number; height: number; fill: string }) {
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
    </g>
  )
}

function Scene({ w, h }: { w: number; h: number }) {
  const g = h - 170 // linha do chão
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0 }}>
      <defs>
        <linearGradient id="bday-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0e1a45" />
          <stop offset="0.5" stopColor="#1e3a8a" />
          <stop offset="0.82" stopColor="#3f56ac" />
          <stop offset="1" stopColor="#e58a4e" />
        </linearGradient>
        <radialGradient id="bday-halo">
          <stop offset="0" stopColor="#7dd3fc" stopOpacity="0.5" />
          <stop offset="1" stopColor="#7dd3fc" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="bday-fire">
          <stop offset="0" stopColor="#ff9d3c" stopOpacity="0.75" />
          <stop offset="1" stopColor="#ff9d3c" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width={w} height={h} fill="url(#bday-sky)" />
      {STARS.map(([x, y, r], i) => (
        <circle key={i} cx={x * w} cy={y * h} r={r} fill="#fff" opacity={i % 3 === 0 ? 0.95 : 0.6} />
      ))}
      <circle cx={w / 2} cy={h * 0.32} r={h === w ? 480 : 620} fill="url(#bday-halo)" />

      {/* serras */}
      <path d={`M0 ${g - 120} L150 ${g - 235} L300 ${g - 130} L440 ${g - 205} L600 ${g - 110} L770 ${g - 225} L930 ${g - 125} L${w} ${g - 200} V${h} H0 Z`} fill="#24377a" />
      <path d={`M0 ${g - 45} Q200 ${g - 125} 420 ${g - 55} T820 ${g - 65} T${w} ${g - 85} V${h} H0 Z`} fill="#182a63" />

      {/* pinhal */}
      {([[20, 210], [92, 160], [155, 125], [925, 130], [990, 175], [1062, 225]] as const).map(([x, size]) => (
        <Pine key={x} x={x} base={g + 12} height={size} fill="#0f1d49" />
      ))}
      <path d={`M0 ${g - 5} Q${w * 0.25} ${g - 40} ${w * 0.5} ${g - 12} T${w} ${g - 12} V${h} H0 Z`} fill="#0b1535" />

      {/* tenda iluminada */}
      <g transform={`translate(150 ${g + 72})`}>
        <path d="M-105 0 L0 -108 L105 0 Z" fill={RED} />
        <path d="M0 -108 L105 0 H38 Z" fill="#a92a1b" />
        <path d="M0 -108 L34 0 H-34 Z" fill="#ffd45e" />
        <path d="M0 -108 L-34 0 H-58 Z" fill="#f2604c" />
        <path d="M0 -108 V-128" stroke={CREAM} strokeWidth="4" />
        <path d="M0 -128 L26 -119 L0 -110 Z" fill={YELLOW} />
      </g>

      {/* fogueira */}
      <g transform={`translate(${w - 150} ${g + 72})`}>
        <circle cx="0" cy="-36" r="150" fill="url(#bday-fire)" />
        <path d="M0 -104 C34 -66 44 -46 36 -24 C30 -4 -30 -4 -36 -24 C-44 -50 -14 -62 0 -104 Z" fill="#f97316" />
        <path d="M2 -70 C20 -46 24 -34 18 -20 C12 -8 -14 -8 -19 -20 C-24 -36 -6 -46 2 -70 Z" fill="#fde047" />
        <path d="M-50 2 L46 -18 M50 2 L-46 -18" stroke="#7c4a21" strokeWidth="14" strokeLinecap="round" />
      </g>
    </svg>
  )
}

/** Cordão de bandeirolas triangulares, como o emblema. */
function Pennants({ w }: { w: number }) {
  const n = 11
  const sag = (x: number) => 14 + 46 * (1 - ((x - w / 2) / (w / 2)) ** 2)
  const colors = [RED, YELLOW, '#ffffff', '#3b82f6']
  const step = w / n
  return (
    <svg width={w} height={170} viewBox={`0 0 ${w} 170`} style={{ position: 'absolute', top: 0, left: 0 }}>
      {Array.from({ length: n }, (_, i) => {
        const x1 = i * step + 10
        const x2 = (i + 1) * step - 10
        const mid = (x1 + x2) / 2
        return (
          <path
            key={i}
            d={`M${x1} ${sag(x1)} L${x2} ${sag(x2)} L${mid} ${sag(mid) + 78} Z`}
            fill={colors[i % colors.length]}
          />
        )
      })}
      <path
        d={`M0 ${sag(0)} ${Array.from({ length: 41 }, (_, i) => `L${(i * w) / 40} ${sag((i * w) / 40)}`).join(' ')}`}
        fill="none"
        stroke={CREAM}
        strokeWidth="5"
      />
    </svg>
  )
}

// ─── Foto ─────────────────────────────────────────────────────────────────────

const FRAME_W = 600
const FRAME_H = 640

/** Moldura de corda. O emblema fica por baixo da foto, para não tapar ninguém. */
function RopePhoto({ photo, logo, initials, scale }: { photo: string; logo: string; initials: string; scale: number }) {
  return (
    <div style={{ width: FRAME_W * scale, height: FRAME_H * scale, position: 'relative', flexShrink: 0 }}>
      <div style={{ position: 'absolute', top: 0, left: 0, width: FRAME_W, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
        <svg width={FRAME_W} height={FRAME_H} viewBox={`0 0 ${FRAME_W} ${FRAME_H}`} style={{ position: 'absolute', inset: 0 }}>
          <circle cx="300" cy="284" r="272" fill="rgba(5,10,35,0.35)" />
          <circle cx="300" cy="274" r="261" fill={RED} stroke="#8a5a24" strokeWidth="26" />
          <circle cx="300" cy="274" r="261" fill="none" stroke="#e3b572" strokeWidth="20" />
          {Array.from({ length: 72 }, (_, i) => (
            <path key={i} d="M290 4 Q304 11 310 22" transform={`rotate(${i * 5} 300 274)`} fill="none" stroke="#8a5a24" strokeWidth="4" strokeLinecap="round" />
          ))}
          <circle cx="300" cy="274" r="239" fill="none" stroke={YELLOW} strokeWidth="5" strokeDasharray="15 9" strokeLinecap="round" />
        </svg>
        <div style={{
          position: 'absolute', left: 70, top: 44, width: 460, height: 460, borderRadius: 999, overflow: 'hidden',
          background: NAVY, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          {photo ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={photo} alt="" style={{ width: 460, height: 460, objectFit: 'cover', display: 'block' }} />
          ) : (
            <span style={{ fontFamily: DISPLAY, fontSize: 200, fontWeight: 800, color: YELLOW, lineHeight: 1 }}>{initials}</span>
          )}
        </div>
        {logo && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={logo} alt="" style={{ position: 'absolute', left: 235, top: 498, width: 130, height: 135, objectFit: 'contain', filter: 'drop-shadow(0 5px 8px rgba(5,10,35,0.45))' }} />
        )}
      </div>
    </div>
  )
}

// ─── Insígnias ────────────────────────────────────────────────────────────────

function Patch({ size, color, tilt, style, children }: { size: number; color: string; tilt: number; style: React.CSSProperties; children: ReactNode }) {
  return (
    <div style={{ position: 'absolute', width: size, height: size, transform: `rotate(${tilt}deg)`, ...style }}>
      <svg width={size} height={size} viewBox="0 0 200 200" style={{ position: 'absolute', inset: 0 }}>
        <circle cx="100" cy="105" r="94" fill="rgba(5,10,35,0.35)" />
        <circle cx="100" cy="100" r="95" fill={CREAM} />
        <circle cx="100" cy="100" r="86" fill={color} />
        <circle cx="100" cy="100" r="78" fill="none" stroke={CREAM} strokeWidth="3" strokeDasharray="9 6" strokeLinecap="round" opacity="0.9" />
      </svg>
      <div style={{
        position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        color: '#fff', fontFamily: DISPLAY, fontWeight: 800, lineHeight: 1,
      }}>
        {children}
      </div>
    </div>
  )
}

// ─── Cartão ───────────────────────────────────────────────────────────────────

/** Tamanho do nome para caber numa linha (duas, se for mesmo comprido). */
const nameSize = (name: string, base: number) => {
  const n = name.length
  return Math.round(base * (n <= 12 ? 1 : n <= 16 ? 0.86 : n <= 21 ? 0.7 : 0.58))
}

export const BirthdayCard = forwardRef<HTMLDivElement, BirthdayCardProps>(function BirthdayCard(
  { format, name, section, day, month, isToday, age, photo, logo },
  ref,
) {
  const { w, h } = BIRTHDAY_SIZES[format]
  const story = format === 'story'
  const cls = section ? CLASSES[section] : undefined
  const initials = name.split(' ').map((p) => p.charAt(0)).join('').slice(0, 2).toUpperCase()
  const patch = story ? 236 : 212

  return (
    <div ref={ref} style={{ width: w, height: h, position: 'relative', overflow: 'hidden', boxSizing: 'border-box', background: NAVY, color: '#fff', fontFamily: BODY }}>
      <Scene w={w} h={h} />
      <Pennants w={w} />

      <div style={{ position: 'absolute', left: 0, right: 0, top: story ? 250 : 106, display: 'flex', justifyContent: 'center' }}>
        <RopePhoto photo={photo} logo={logo} initials={initials} scale={story ? 1.36 : 0.89} />
      </div>

      <Patch size={patch} color={RED} tilt={-9} style={{ left: story ? 40 : 56, top: story ? 890 : 430 }}>
        {isToday ? (
          <>
            <span style={{ fontSize: patch * 0.25, letterSpacing: -1, color: YELLOW, marginTop: -patch * 0.02 }}>Hoje!</span>
            <span style={{ fontSize: patch * 0.092, marginTop: patch * 0.04 }}>{day} {month}</span>
          </>
        ) : (
          <>
            <span style={{ fontSize: patch * 0.38, marginTop: -patch * 0.04 }}>{day}</span>
            <span style={{ fontSize: patch * 0.112, marginTop: patch * 0.01 }}>{month}</span>
          </>
        )}
      </Patch>
      {cls && (
        <Patch size={patch} color={cls.color} tilt={8} style={{ right: story ? 40 : 56, top: story ? 890 : 430 }}>
          <cls.Icon size={patch * 0.28} strokeWidth={2.3} style={{ marginTop: -patch * 0.06 }} />
          <span style={{ fontSize: patch * 0.092, marginTop: patch * 0.045 }}>{cls.label}</span>
        </Patch>
      )}
      {age != null && (
        <Patch size={patch * 0.88} color={NAVY} tilt={10} style={{ right: story ? 60 : 96, top: story ? 250 : 168 }}>
          <span style={{ fontSize: patch * 0.36, color: YELLOW }}>{age}</span>
          <span style={{ fontSize: patch * 0.125, marginTop: patch * 0.01 }}>{age === 1 ? 'ano' : 'anos'}</span>
        </Patch>
      )}

      <div style={{
        position: 'absolute', left: 60, right: 60, top: story ? 1150 : 678, display: 'flex', flexDirection: 'column',
        alignItems: 'center', textAlign: 'center', fontFamily: DISPLAY, fontWeight: 800, textShadow: '0 6px 22px rgba(5,10,35,0.55)',
      }}>
        <div style={{ fontSize: story ? 168 : 124, lineHeight: 1, letterSpacing: -4, color: YELLOW }}>Parabéns,</div>
        <div style={{ fontSize: nameSize(name, story ? 128 : 100), lineHeight: 1.08, letterSpacing: -2, marginTop: story ? 14 : 4 }}>{name}!</div>
      </div>

      <div style={{ position: 'absolute', left: 240, right: 240, bottom: story ? 64 : 40, textAlign: 'center' }}>
        <div style={{ fontFamily: DISPLAY, fontSize: story ? 32 : 30, whiteSpace: 'nowrap', fontWeight: 700, lineHeight: 1.2, color: CREAM }}>
          «O Senhor te abençoe e te guarde.»
        </div>
        <div style={{ fontSize: 21, fontWeight: 600, color: 'rgba(255,247,223,0.75)', marginTop: 8 }}>
          Números 6:24 · Desbravadores de Abrantes
        </div>
      </div>
    </div>
  )
})
