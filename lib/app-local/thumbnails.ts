// Miniaturas para o pacote da app Vana Local (fotos dos membros e logo do clube).
// Usa o sharp que vem com o Next. Uma foto que falhe fica sem miniatura (a app
// mostra a inicial do nome) — o pacote nunca falha por causa de uma imagem.

type Sharp = (input: Buffer) => {
  rotate: () => ReturnType<Sharp>
  resize: (w: number, h: number, o?: { fit?: string }) => { webp: (o?: { quality?: number }) => { toBuffer: () => Promise<Buffer> } }
}

let sharpPromise: Promise<Sharp | null> | null = null

function loadSharp(): Promise<Sharp | null> {
  sharpPromise ??= import('sharp')
    .then((m) => ((m as unknown as { default?: Sharp }).default ?? (m as unknown as Sharp)))
    .catch((e) => {
      console.error('Vana Local: sharp indisponível, pacote sem miniaturas', e)
      return null
    })
  return sharpPromise
}

const MAX_SOURCE_BYTES = 8 * 1024 * 1024

/** Descarrega uma imagem e devolve uma miniatura quadrada em webp (data URL), ou null. */
export async function thumbnailDataUrl(url: string | null | undefined, size: number, fit: 'cover' | 'contain' = 'cover'): Promise<string | null> {
  if (!url || !/^https?:\/\//.test(url)) return null
  const sharp = await loadSharp()
  if (!sharp) return null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0 || buf.length > MAX_SOURCE_BYTES) return null
    // rotate() sem argumentos endireita a foto pela etiqueta EXIF (fotos de telemóvel "deitadas"):
    // o browser fá-lo sozinho no site, mas o webp da miniatura perde a etiqueta.
    const out = await sharp(buf).rotate().resize(size, size, { fit }).webp({ quality: 72 }).toBuffer()
    return `data:image/webp;base64,${out.toString('base64')}`
  } catch {
    return null
  }
}

/** Corre `fn` sobre a lista com no máximo `limit` pedidos ao mesmo tempo. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}
