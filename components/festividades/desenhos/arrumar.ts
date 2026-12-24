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
