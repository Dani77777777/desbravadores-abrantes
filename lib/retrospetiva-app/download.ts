// A app «Retrospetiva em Vídeo» (repositório retrospetiva-video, público): que computador a pode ter
// e que ficheiro lhe serve.

import { latestRelease, type ReleaseFile } from '@/lib/app-local/download'

const RELEASES = 'https://github.com/Dani77777777/retrospetiva-video/releases'
/** Página com todos os ficheiros: o recurso de quando não se consegue ler a última versão. */
export const RETRO_APP_RELEASES_URL = `${RELEASES}/latest`

/**
 * O link que abre a app instalada (a partir da versão 0.7.0).
 * NÃO MUDAR só aqui: é a app que o regista no computador (electron-builder.yml e build/installer.nsh).
 */
export const RETRO_APP_LINK = 'retrospetiva-video://abrir'

/** O mesmo, já com a conta (a partir da 1.0.0; as anteriores só abrem). A app conhece o clube pelo projeto do Supabase. */
export function retroAppEntryLink(supabaseUrl: string, code: string): string {
  return `retrospetiva-video://entrar?projeto=${new URL(supabaseUrl).host.split('.')[0]}&codigo=${code}`
}

export type Computer = 'windows' | 'mac'

/** null em telemóveis, tablets e Linux. Um iPad apresenta-se como Mac: isso só se vê no browser. */
export function detectComputer(userAgent: string): Computer | null {
  if (/android|iphone|ipad|ipod|mobile/i.test(userAgent)) return null
  if (/windows nt/i.test(userAgent)) return 'windows'
  if (/macintosh/i.test(userAgent)) return 'mac'
  return null
}

export type RetroAppRelease = { version: string } & Record<Computer, ReleaseFile | null>

/** A última versão da app; null se o GitHub não responder. */
export function latestRetroApp(request: typeof fetch = fetch): Promise<RetroAppRelease | null> {
  return latestRelease(
    RELEASES,
    'Retrospetiva em Vídeo',
    (v) => ({ windows: `RetrospetivaVideo-Setup-${v}.exe`, mac: `RetrospetivaVideo-${v}-mac-universal.dmg` }),
    request
  )
}
