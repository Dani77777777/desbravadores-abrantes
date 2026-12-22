// Descarregar a app Vana Local: qual é a última versão publicada e que ficheiro serve a cada dispositivo.
// Os ficheiros estão nas GitHub Releases (repositório público). O PC e o Android saem sempre no mesmo
// Release, com o mesmo número. O número lê-se do latest.yml e não da API do GitHub, que sem chave só
// deixa fazer 60 pedidos por hora por IP (e os IPs do Vercel são partilhados).

const RELEASES = 'https://github.com/Dani77777777/vana-local/releases'
/** Página com todos os ficheiros: o recurso de quando não se consegue ler a última versão. */
export const VANA_LOCAL_RELEASES_URL = `${RELEASES}/latest`
/** Uma versão nova demora no máximo este tempo a aparecer no site. */
const REVALIDATE_SECONDS = 300

export type VanaLocalDevice = 'windows' | 'android' | 'apple' | 'other'

/** Um iPad apresenta-se como Mac e um tablet Android em «site para computador» como Linux (fica em 'other'). */
export function detectDevice(userAgent: string): VanaLocalDevice {
  if (/android/i.test(userAgent)) return 'android'
  if (/windows/i.test(userAgent)) return 'windows'
  if (/iphone|ipad|ipod|macintosh/i.test(userAgent)) return 'apple'
  return 'other'
}

export interface VanaLocalFile {
  url: string
  /** Tamanho para mostrar ("231 MB"), ou null se o servidor não o disser. */
  size: string | null
}

export interface VanaLocalRelease {
  version: string
  windows: VanaLocalFile | null
  android: VanaLocalFile | null
}

export function parseLatestVersion(yml: string): string | null {
  return /^version:\s*['"]?(\d+\.\d+\.\d+)['"]?\s*$/m.exec(yml)?.[1] ?? null
}

/** A última versão publicada; null se o GitHub não responder. Um ficheiro que não exista no Release fica a null. */
export async function latestVanaLocal(request: typeof fetch = fetch): Promise<VanaLocalRelease | null> {
  const options = () => ({ next: { revalidate: REVALIDATE_SECONDS }, signal: AbortSignal.timeout(8_000) })
  const file = async (version: string, name: string): Promise<VanaLocalFile | null> => {
    const url = `${RELEASES}/download/v${version}/${name}`
    const res = await request(url, { method: 'HEAD', ...options() })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`GitHub: ${res.status} em ${name}`)
    const bytes = Number(res.headers.get('content-length'))
    return { url, size: bytes > 0 ? `${Math.round(bytes / 1024 / 1024)} MB` : null }
  }
  try {
    const res = await request(`${RELEASES}/latest/download/latest.yml`, options())
    const version = res.ok ? parseLatestVersion(await res.text()) : null
    if (!version) throw new Error(`GitHub: ${res.status} ao ler a última versão`)
    const [windows, android] = await Promise.all([
      file(version, `Vana-Local-Setup-${version}.exe`),
      file(version, `Vana-Local-${version}.apk`),
    ])
    return { version, windows, android }
  } catch (e) {
    console.error('Vana Local (descarregar):', e)
    return null
  }
}
