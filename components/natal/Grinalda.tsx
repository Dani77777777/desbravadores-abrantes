import styles from './natal.module.css'

// Uma corda de acampamento com pinheiro e luzes nas cores do clube. No meio de cada
// vão pende uma peça de Desbravador. Tudo em SVG, repetido até encher o ecrã.
const LARGURA = 200
const LUZES = [
  { t: 0.14, cor: '#facc15' },
  { t: 0.32, cor: '#ef4444' },
  { t: 0.68, cor: '#60a5fa' },
  { t: 0.86, cor: '#fff7d6' },
]
const VAOS = 17 // ímpar: a estrela fica sempre ao centro. 17 × 170 px chega a ecrãs de 2890 px.

/** Ponto da corda (parábola entre os dois nós). */
const ponto = (t: number) => ({ x: +(t * LARGURA).toFixed(1), y: +(6 + 80 * t * (1 - t)).toFixed(1) })

// Agulhas do pinheiro em dois tons, para a corda parecer um ramo e não um risco.
const agulhas = (desvio: number) =>
  Array.from({ length: 56 }, (_, i) => {
    const { x, y } = ponto((i + desvio) / 56)
    return `M${x} ${y}l${i % 3 ? 5 : -5} ${(i % 2 ? 1 : -1) * (7 + ((i * 7) % 4))}`
  }).join('')
const AGULHAS_ESCURAS = agulhas(0.2)
const AGULHAS_CLARAS = agulhas(0.7)

function Estrela() {
  return (
    <>
      <path d="M100 33l4.6 12.4L117 50l-12.4 4.6L100 67l-4.6-12.4L83 50l12.4-4.6z" fill="#facc15" />
      <path d="M100 41l2 7 7 2-7 2-2 7-2-7-7-2 7-2z" fill="#fff7d6" />
    </>
  )
}

function Tenda() {
  return (
    <>
      <path d="M100 35L120 63H80z" fill="#d83a27" />
      <path d="M100 35L107 63H93z" fill="#fde68a" />
      <path d="M100 35L120 63h-6z" fill="#9f2417" />
      <path d="M97 38l3-5 3 5" fill="none" stroke="#e7c48f" strokeWidth="1.8" strokeLinecap="round" />
    </>
  )
}

function Lanterna() {
  return (
    <>
      <path d="M92 41a8 8 0 0116 0" fill="none" stroke="#cbd5e1" strokeWidth="2" />
      <rect x="90" y="40" width="20" height="5" rx="2" fill="#94a3b8" />
      <rect x="91.5" y="45" width="17" height="16" rx="3" fill="#fde68a" />
      <path d="M100 47c4 5 4 11 0 12-4-1-4-7 0-12z" fill="#f97316" />
      <rect x="89" y="61" width="22" height="5" rx="2" fill="#94a3b8" />
    </>
  )
}

function Bussola() {
  return (
    <>
      <circle cx="100" cy="50" r="15" fill="#f8fafc" stroke="#e0a82e" strokeWidth="3.5" />
      <path d="M106 40l-3 13-6-6z" fill="#d83a27" />
      <path d="M94 60l3-13 6 6z" fill="#1e3a8a" />
      <circle cx="100" cy="50" r="1.6" fill="#f8fafc" />
    </>
  )
}

const PECAS = [Estrela, Lanterna, Bussola, Tenda]

function Vao({ i }: { i: number }) {
  const Peca = PECAS[(((i - (VAOS - 1) / 2) % 4) + 4) % 4]
  return (
    <svg viewBox={`0 0 ${LARGURA} 74`} className={styles.vao}>
      <path d={AGULHAS_ESCURAS} stroke="#1f7a48" strokeWidth="2.6" strokeLinecap="round" />
      <path d={AGULHAS_CLARAS} stroke="#3fae6d" strokeWidth="2" strokeLinecap="round" />
      <path d="M0 6Q100 46 200 6" fill="none" stroke="#d9b27a" strokeWidth="3.4" />
      <path d="M0 6Q100 46 200 6" fill="none" stroke="#8f6636" strokeWidth="3.4" strokeDasharray="1.4 3.6" />
      {LUZES.map(({ t, cor }, n) => {
        const { x, y } = ponto(t)
        return (
          <g key={t} fill={cor}>
            <circle cx={x} cy={y + 11} r="10" className={styles.brilho} style={{ animationDelay: `${-((i * 4 + n) * 0.73) % 3.4}s` }} />
            <rect x={x - 2.2} y={y + 1} width="4.4" height="5" rx="1" fill="#14532d" />
            <ellipse cx={x} cy={y + 11} rx="4" ry="5.6" />
          </g>
        )
      })}
      <g className={styles.peca} style={{ animationDelay: `${-(i * 1.3) % 5}s` }}>
        <path d="M100 26v10" stroke="#d9b27a" strokeWidth="1.6" />
        <Peca />
      </g>
      {/* Nó entre vãos: metade em cada um. */}
      <circle cx="0" cy="6" r="5" fill="#d9b27a" stroke="#8f6636" strokeWidth="1.2" />
      <circle cx={LARGURA} cy="6" r="5" fill="#d9b27a" stroke="#8f6636" strokeWidth="1.2" />
    </svg>
  )
}

export function Grinalda() {
  return (
    <div aria-hidden className={styles.grinalda}>
      {Array.from({ length: VAOS }, (_, i) => <Vao key={i} i={i} />)}
    </div>
  )
}
