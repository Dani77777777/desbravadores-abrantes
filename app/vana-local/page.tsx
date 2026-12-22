import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { Download, MonitorSmartphone, QrCode, WifiOff } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { Navbar } from '@/components/layout/Navbar'
import { SiteFooter } from '@/components/landing/SiteFooter'
import { displayFont } from '@/components/landing/fonts'
import { VANA_LOCAL_RELEASES_URL, detectDevice, latestVanaLocal, type VanaLocalRelease } from '@/lib/app-local/download'

export const metadata: Metadata = {
  title: 'Descarregar o Vana Local',
  description: 'A app dos jogos ao vivo dos Desbravadores, com ou sem internet, para Windows e Android.',
}

const D = displayFont.className

const PLATFORMS = {
  windows: {
    name: 'Windows',
    needs: 'Windows de 64 bits',
    steps: [
      'Quando acabar de descarregar, abre o ficheiro e segue a instalação.',
      'Se aparecer «O Windows protegeu o seu PC», carrega em Mais informações e depois em Executar mesmo assim. Aparece porque a app ainda não tem assinatura digital.',
      'Se a Firewall do Windows perguntar, marca Redes privadas e carrega em Permitir acesso, para os telemóveis conseguirem entrar.',
    ],
    updates: 'Depois de instalada, a app atualiza-se sozinha.',
  },
  android: {
    name: 'Android',
    needs: 'Android 8 ou mais recente, de 64 bits',
    steps: [
      'Quando acabar de descarregar, abre o ficheiro.',
      'O Android pede autorização para instalar apps a partir do browser: autoriza e volta atrás.',
      'Carrega em Instalar e abre o Vana Local.',
    ],
    updates: 'Quando sair uma versão nova, a app avisa-te e instalas por cima, sem perder nada.',
  },
} as const

type Platform = keyof typeof PLATFORMS

/** Página pública: o servidor vê que dispositivo é e mostra só o ficheiro que lhe serve. */
export default async function VanaLocalPage() {
  const supabase = await createClient()
  const [{ data: { user } }, release, requestHeaders] = await Promise.all([supabase.auth.getUser(), latestVanaLocal(), headers()])
  const profile = user ? (await supabase.from('profiles').select('*').eq('id', user.id).single()).data : null
  const device = detectDevice(requestHeaders.get('user-agent') ?? '')

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-blue-950">
      <Navbar user={user} profile={profile} />

      <main className="relative flex-1 text-white">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(45% 40% at 85% 5%, rgba(250,204,21,.18), transparent 70%), radial-gradient(45% 40% at 5% 30%, rgba(99,102,241,.3), transparent 70%)',
          }}
        />
        <div className="relative mx-auto grid max-w-5xl grid-cols-1 gap-x-14 gap-y-8 px-4 pb-20 pt-10 sm:px-6 md:pt-20 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:px-8">
          <div>
            <img src="/images/VanaLocal.png" alt="" width={96} height={96} className="h-20 w-20 rounded-3xl shadow-2xl shadow-black/40" />
            <h1 className={`${D} mt-5 text-5xl font-extrabold leading-[0.95] tracking-tight sm:text-6xl`}>Vana Local</h1>
            <p className="mt-4 text-lg leading-relaxed text-blue-100/85">
              A app para organizares jogos ao vivo em qualquer lado, mesmo num acampamento sem internet.
            </p>
          </div>

          <div className="space-y-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {device === 'apple' ? (
              <NoApp />
            ) : device === 'other' ? (
              <>
                <p className="font-semibold text-blue-100">Não conseguimos perceber qual é o teu dispositivo. Escolhe a versão certa:</p>
                <DownloadCard platform="windows" release={release} />
                <DownloadCard platform="android" release={release} />
              </>
            ) : (
              <>
                <DownloadCard platform={device} release={release} />
                <p className="px-1 text-sm text-blue-100/75">
                  {device === 'windows'
                    ? 'Também há para Android: abre esta página no telemóvel.'
                    : 'Também há para PC: abre esta página num computador com Windows.'}
                </p>
              </>
            )}
          </div>

          <ul className="space-y-5">
            <Fact icon={MonitorSmartphone} title="Só quem organiza precisa da app">
              Um PC com Windows ou um telemóvel Android faz de anfitrião do jogo.
            </Fact>
            <Fact icon={QrCode} title="Os outros entram com um QR code">
              Jogam no browser de qualquer telemóvel, iPhone incluído, ligados à mesma rede Wi-Fi.
            </Fact>
            <Fact icon={WifiOff} title="Quatro jogos, com ou sem internet">
              VanaQuest, VanaCamp, VanaEspada e VanaWords. Os jogos do modo Comunidade não dão XP nem Gold.
            </Fact>
          </ul>
        </div>
      </main>

      <SiteFooter />
    </div>
  )
}

function Fact({ icon: Icon, title, children }: { icon: typeof QrCode; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-yellow-300 ring-1 ring-inset ring-white/10">
        <Icon className="h-5 w-5" />
      </span>
      <span>
        <strong className="block">{title}</strong>
        <span className="text-sm leading-relaxed text-blue-100/75">{children}</span>
      </span>
    </li>
  )
}

function DownloadCard({ platform, release }: { platform: Platform; release: VanaLocalRelease | null }) {
  const { name, needs, steps, updates } = PLATFORMS[platform]
  const file = release?.[platform]
  const button =
    'mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-yellow-400 px-4 py-4 text-lg font-extrabold text-blue-950 shadow-[0_12px_30px_-12px_rgba(250,204,21,.9)] transition hover:bg-yellow-300 active:scale-[0.98]'

  return (
    <section className="rounded-[1.75rem] bg-white p-6 text-gray-900 shadow-2xl shadow-black/30 sm:p-7">
      <h2 className={`${D} text-2xl font-extrabold text-blue-950`}>Vana Local para {name}</h2>
      {release && !file ? (
        <p className="mt-3 text-gray-600">A versão {release.version} ainda não está pronta para {name}. Volta daqui a pouco.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-gray-600">
            {[release && `Versão ${release.version}`, file?.size, needs].filter(Boolean).join(' · ')}
          </p>
          <a href={file?.url ?? VANA_LOCAL_RELEASES_URL} className={button}>
            <Download className="h-5 w-5" aria-hidden /> {file ? `Descarregar para ${name}` : 'Ver os ficheiros no GitHub'}
          </a>
          {!file && (
            <p className="mt-3 text-sm text-gray-600">
              Não conseguimos ver qual é a última versão. Nessa página, escolhe o ficheiro que acaba em {platform === 'windows' ? '.exe' : '.apk'}.
            </p>
          )}
          <ol className="mt-6 space-y-3 text-sm leading-relaxed text-gray-700">
            {steps.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-950 text-xs font-extrabold text-yellow-300">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
          <p className="mt-5 border-t border-stone-200 pt-4 text-sm text-gray-600">{updates}</p>
        </>
      )}
    </section>
  )
}

function NoApp() {
  return (
    <section className="rounded-[1.75rem] bg-white p-6 text-gray-900 shadow-2xl shadow-black/30 sm:p-7">
      <h2 className={`${D} text-2xl font-extrabold text-blue-950`}>Não há Vana Local para o teu dispositivo</h2>
      <p className="mt-3 leading-relaxed text-gray-700">A app só existe para Windows e Android. Não há versão para iPhone, iPad nem Mac.</p>
      <p className="mt-3 leading-relaxed text-gray-700">
        Podes jogar na mesma: quando alguém criar um jogo, lê o QR code e entras pelo browser. Para seres tu a organizar, abre esta página num PC com
        Windows ou num telemóvel Android.
      </p>
    </section>
  )
}
