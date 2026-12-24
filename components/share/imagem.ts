/** Encolhe uma imagem (até `max` no lado mais curto) e devolve-a em data URL. Tudo no aparelho. */
export async function blobToSmallDataUrl(blob: Blob, max: number, type: 'image/png' | 'image/jpeg'): Promise<string> {
  const objectUrl = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = objectUrl
    await img.decode()
    const ratio = Math.min(1, max / Math.min(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.naturalWidth * ratio)
    canvas.height = Math.round(img.naturalHeight * ratio)
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL(type, 0.92)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Descarrega a imagem e devolve-a encolhida em data URL. Assim a captura não
 * depende da rede nem do CORS, e o Safari não a deixa em branco por ser pesada.
 */
export async function toSmallDataUrl(url: string, max: number, type: 'image/png' | 'image/jpeg'): Promise<string> {
  const res = await fetch(url, { mode: 'cors' })
  if (!res.ok) throw new Error('A imagem não carregou')
  return blobToSmallDataUrl(await res.blob(), max, type)
}

/** «João Araújo» → «joao-araujo», para nomes de ficheiros. */
export const slug = (texto: string) =>
  texto.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
