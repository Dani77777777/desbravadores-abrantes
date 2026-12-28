'use client'

import { useRef, useState, useSyncExternalStore } from 'react'
import { AppWindow, Clapperboard, Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ReleaseFile } from '@/lib/app-local/download'
import { createRetroAppEntryLink } from '../retro-app-actions'
import { RETRO_APP_LINK, RETRO_APP_RELEASES_URL, type Computer } from '@/lib/retrospetiva-app/download'
import { openingWait, watchOpening } from '@/lib/retrospetiva-app/opening'

const NAMES = { windows: 'Windows', mac: 'Mac' } as const

const noSubscription = () => () => {}
const hasTouchScreen = () => navigator.maxTouchPoints > 1

/** Quanto demorou a app a abrir neste computador da última vez (ms). */
const LAST_OPENING_KEY = 'retro-app-abertura-ms'

function waitForThisComputer(): number {
  let lastMs: number | null = null
  try { lastMs = Number(localStorage.getItem(LAST_OPENING_KEY)) || null } catch { /* sem armazenamento: conta só o PC */ }
  const { hardwareConcurrency: cores, deviceMemory: memoryGb } = navigator as Navigator & { deviceMemory?: number }
  return openingWait({ cores, memoryGb, lastMs })
}

/** Abre a app pelo link dela e espera até ela aparecer. */
async function openApp(link: string, signal: AbortSignal): Promise<boolean> {
  const opening = watchOpening(window, waitForThisComputer(), signal)
  let frame: HTMLIFrameElement | null = null
  if ('userAgentData' in navigator) {
    // Chrome e Edge: sem a app, não acontece nada.
    window.location.href = link
  } else {
    // Firefox e Safari trocavam a página por um erro; numa moldura escondida, o erro não se vê.
    frame = document.createElement('iframe')
    frame.style.display = 'none'
    frame.src = link
    document.body.appendChild(frame)
  }
  const { opened, ms } = await opening
  frame?.remove()
  if (ms) {
    try { localStorage.setItem(LAST_OPENING_KEY, String(Math.round(ms))) } catch { /* fica para a próxima */ }
  }
  return opened
}

export function RetrospectiveAppCard({ computer, version, file }: { computer: Computer; version: string | null; file: ReleaseFile | null }) {
  const [state, setState] = useState<'idle' | 'opening' | 'install'>('idle')
  const [notFound, setNotFound] = useState(false)
  const attempt = useRef<AbortController | null>(null)
  const isTouch = useSyncExternalStore(noSubscription, hasTouchScreen, () => false)

  // Um iPad apresenta-se como Mac, mas nenhum Mac tem ecrã tátil.
  if (computer === 'mac' && isTouch) return null

  async function open() {
    const current = new AbortController()
    attempt.current = current
    setNotFound(false)
    setState('opening')
    // Sem o código (falhou a rede, por exemplo) a app abre na mesma e pede o login.
    const link = await createRetroAppEntryLink().catch(() => null)
    if (current.signal.aborted) return
    const opened = await openApp(link ?? RETRO_APP_LINK, current.signal)
    if (current.signal.aborted) return
    setNotFound(!opened)
    setState(opened ? 'idle' : 'install')
  }

  function showInstall() {
    attempt.current?.abort()
    setState('install')
  }

  const name = NAMES[computer]

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-4 p-5">
        <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-900 to-blue-600">
          <Clapperboard className="h-8 w-8 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold text-gray-900">Retrospetiva em Vídeo</h3>
          <p className="text-sm text-gray-500">
            A app para {name} que faz o vídeo da época, com o pódio, os números do clube e as fotos dos eventos. Abre já com a tua conta.
          </p>
        </div>
      </div>

      <div className="mt-auto border-t border-gray-100 bg-gray-50/60 px-5 py-4" aria-live="polite">
        {state !== 'install' ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="button" onClick={open} disabled={state === 'opening'} className="bg-blue-700 font-bold text-white hover:bg-blue-800">
              {state === 'opening' ? <Loader2 className="h-4 w-4 animate-spin" /> : <AppWindow className="h-4 w-4" />}
              {state === 'opening' ? 'A abrir…' : 'Abrir a app'}
            </Button>
            <button type="button" onClick={showInstall} className="cursor-pointer text-sm font-semibold text-blue-700 hover:underline">
              Ainda não a tenho
            </button>
            {state === 'opening' && <p className="w-full text-sm text-gray-500">Num computador mais lento, a app pode demorar um pouco a aparecer.</p>}
          </div>
        ) : (
          <div className="space-y-3">
            {notFound && (
              <p className="text-sm text-gray-700">
                <b>A app não abriu.</b> Se ainda não a tens, instala-a. Se já a tens, abre-a pelo {computer === 'windows' ? 'menu Iniciar' : 'Launchpad'} e
                deixa-a atualizar: as versões antigas não abrem a partir do site.
              </p>
            )}
            {version && !file ? (
              <p className="text-sm text-gray-700">A versão {version} ainda não está pronta para {name}. Volta daqui a pouco.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Button asChild className="bg-blue-700 font-bold text-white hover:bg-blue-800">
                    <a href={file?.url ?? RETRO_APP_RELEASES_URL}>
                      <Download className="h-4 w-4" /> {file ? `Instalar para ${name}` : 'Ver os ficheiros no GitHub'}
                    </a>
                  </Button>
                  {version && <span className="text-xs text-gray-500">{['Versão ' + version, file?.size].filter(Boolean).join(' · ')}</span>}
                </div>
                <InstallSteps computer={computer} />
              </>
            )}
            <button type="button" onClick={open} className="cursor-pointer text-sm font-semibold text-blue-700 hover:underline">
              Já a instalei, abrir
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function InstallSteps({ computer }: { computer: Computer }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-gray-600">
      {computer === 'windows' ? (
        <>
          <li>Abre o ficheiro descarregado e segue a instalação.</li>
          <li>
            Se aparecer «O Windows protegeu o seu PC», carrega em <b>Mais informações</b> e depois em <b>Executar mesmo assim</b>. A app não tem um
            certificado pago.
          </li>
        </>
      ) : (
        <>
          <li>Abre o ficheiro descarregado e arrasta a app para <b>Aplicações</b>.</li>
          <li>
            A app não é assinada pela Apple, por isso o Mac bloqueia-a. Abre o <b>Terminal</b>, cola esta linha e carrega em Enter:
            <code className="mt-1 block select-all overflow-x-auto rounded-lg bg-gray-900 px-3 py-2 text-xs text-gray-100">
              xattr -cr /Applications/RetrospetivaVideo.app
            </code>
          </li>
          <li>Abre-a uma vez pelas Aplicações. A partir daí já abre por aqui.</li>
        </>
      )}
    </ol>
  )
}
