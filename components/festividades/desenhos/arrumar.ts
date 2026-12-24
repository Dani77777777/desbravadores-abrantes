/**
 * Arruma N fotos em filas à volta do título: filas inteiras em cima e em baixo e, se
 * couberem, colunas dos lados. Procura o maior tamanho em que cabem todas e reparte-as
 * por igual, com cada fila centrada, para nunca sobrarem buracos.
 */
export function arrumar(n: number, W: number, H: number, pw: number, ph: number, max: number) {
  const minFilas = n > 1 ? 2 : 1
  for (let d = max; d >= 40; d -= 2) {
    const g = Math.max(8, d * 0.1),
      c = d + g,
      cheia = Math.floor((W + g) / c),
      filas = Math.floor((H - ph) / c)
    if (filas < minFilas) continue
    const lado = Math.floor((W - pw) / 2 / c)
    for (const m of lado > 0 ? [0, Math.floor((ph + g) / c)] : [0]) {
      const lados = 2 * m * lado,
        resto = n - lados
      if (resto < filas || resto > filas * cheia) continue
      const a = Math.ceil(filas / 2),
        pos: { x: number; y: number }[] = []
      const livre = H - filas * c - ph,
        topo = Math.max(0, livre / 2)
      const fila = (k: number, y: number) => {
        const e = Math.min(k > 1 ? (W - d) / (k - 1) : 0, c * 1.18)
        for (let i = 0; i < k; i++) pos.push({ x: W / 2 - d / 2 + (i - (k - 1) / 2) * e, y })
      }
      const por = Array.from({ length: filas }, (_, i) => Math.floor(resto / filas) + (i < resto % filas ? 1 : 0))
      // as filas com mais uma foto ficam as de fora, em cima e em baixo à vez
      const cima: number[] = [],
        baixo: number[] = []
      por.forEach((k, i) => ((i % 2 === 0 && cima.length < a) || baixo.length >= filas - a ? cima.push(k) : baixo.unshift(k)))
      cima.forEach((k, i) => fila(k, topo + i * c))
      const py = topo + a * c
      if (m) {
        const y0 = py + (ph - m * c) / 2
        for (let r = 0; r < m; r++) for (let i = 0; i < lado; i++) pos.push({ x: i * c, y: y0 + r * c }, { x: W - d - i * c, y: y0 + r * c })
      }
      baixo.forEach((k, i) => fila(k, py + ph + i * c + g / 2))
      return { d, pos, py }
    }
  }
  return null
}

export interface Lugar {
  x: number
  y: number
  d: number
}

/** Quanto crescem a coordenação e os dirigentes, em relação aos membros. Só encolhe se não couberem. */
const DESTAQUES = [
  [1.75, 1.3],
  [1.5, 1.2],
  [1.3, 1.1],
  [1, 1],
]

/**
 * Como `arrumar`, mas com destaque: a coordenação em cima e maior, os dirigentes logo a
 * seguir e um pouco maiores, e os membros à volta do título. Os lugares saem por essa ordem.
 */
export function arrumarComDestaque(nc: number, nd: number, nm: number, W: number, H: number, pw: number, ph: number, max: number) {
  for (const [fc, fd] of DESTAQUES) {
    for (let d = max; d >= 40; d -= 2) {
      const espaco = (t: number) => t + Math.max(8, t * 0.1)
      const filasDe = (n: number, t: number) => {
        const k = Math.ceil(n / Math.floor((W + espaco(t) - t) / espaco(t)))
        return Array.from({ length: k }, (_, i) => ({ n: Math.floor(n / k) + (i < n % k ? 1 : 0), t }))
      }
      const chefia = [...filasDe(nc, Math.min(d * fc, max * 1.2)), ...filasDe(nd, Math.min(d * fd, max))]
      const c = espaco(d),
        lado = Math.floor((W - pw) / 2 / c),
        m = Math.floor((ph + c - d) / c)
      // com os lados do título cheios ou sem ninguém dos lados
      for (const lados of lado > 0 && 2 * m * lado <= nm ? [2 * m * lado, 0] : [0]) {
        const filas = filasDe(nm - lados, d)
        const alto = [...chefia, ...filas].reduce((s, f) => s + espaco(f.t), ph)
        if (alto > H) continue
        const topo = (H - alto) / 2,
          altoChefia = chefia.reduce((s, f) => s + espaco(f.t), 0)
        // filas de membros por cima do título: as que o deixarem mais perto do meio
        let cima = 0
        const desvio = (k: number) => Math.abs(topo + altoChefia + k * c + ph / 2 - H / 2)
        while (cima < filas.length && desvio(cima + 1) < desvio(cima)) cima++
        const pos: Lugar[] = []
        let y = topo
        const porFila = ({ n, t }: { n: number; t: number }) => {
          const e = Math.min(n > 1 ? (W - t) / (n - 1) : 0, espaco(t) * 1.18)
          for (let i = 0; i < n; i++) pos.push({ x: W / 2 - t / 2 + (i - (n - 1) / 2) * e, y, d: t })
          y += espaco(t)
        }
        chefia.forEach(porFila)
        filas.slice(0, cima).forEach(porFila)
        const py = y
        if (lados) {
          const y0 = py + (ph - m * c) / 2
          for (let r = 0; r < m; r++) for (let i = 0; i < lado; i++) pos.push({ x: i * c, y: y0 + r * c, d }, { x: W - d - i * c, y: y0 + r * c, d })
        }
        y = py + ph + (c - d) / 2
        filas.slice(cima).forEach(porFila)
        return { pos, py }
      }
    }
  }
  return null
}
