import { Suspense } from 'react'
import { createClient } from '@/utils/supabase/server'
import { Navbar } from '@/components/layout/Navbar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Trophy, Coins, Star, Sparkles, History, type LucideIcon } from 'lucide-react'
import { displayFont } from '@/components/landing/fonts'
import { SiteFooter } from '@/components/landing/SiteFooter'
import { Podium, RankList, delay, sortRanking, type RankingRow, type RankingType } from '@/components/leaderboard/RankingParts'
import { NationalPosition } from '@/components/leaderboard/NationalPosition'
import { SeasonHistory } from '@/components/leaderboard/SeasonHistory'
import { loadSeasonHistory, loadSeasonSettings, processRankingSeasonReset } from '@/lib/ranking-seasons-server'
import { CLUBE } from '@/clube.config'

const D = displayFont.className

/** Linha da vista pública `leaderboard`. */
type LeaderboardViewRow = {
  id: string
  full_name: string | null
  avatar_url: string | null
  section: string
  role: 'desbravador' | 'dirigente' | 'coordenador'
  total_xp: number
  current_gold: number
  combined_score: number
  is_invested: boolean
  /** XP da época (só existe depois de supabase-migration-ranking-seasons.sql). */
  season_xp?: number
  /** Gold da época (só existe depois de supabase-migration-ranking-seasons-gold.sql). */
  season_gold?: number
}

async function getLeaderboardData(): Promise<RankingRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('leaderboard')
    .select('*')

  if (error) {
    console.error('Error fetching leaderboard:', error)
    return []
  }
  // Antes das migrações das épocas, o ranking usa o XP total e o saldo de Gold (como antes).
  return ((data || []) as LeaderboardViewRow[]).map((m) => ({
    ...m,
    season_xp: m.season_xp ?? m.total_xp,
    season_gold: m.season_gold ?? m.current_gold,
  }))
}

const lisbonDateTime = new Intl.DateTimeFormat('pt-PT', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: CLUBE.fuso,
})

export default async function LeaderboardPage() {
  const supabase = await createClient()

  // Try to get current user for personal highlighting
  const { data: { user } } = await supabase.auth.getUser()
  let profile = null
  if (user) {
    const { data } = await supabase.from('profiles').select('*').eq('id', user.id).single()
    profile = data
  }

  // Sem pg_cron, abrir o ranking também fecha a época quando chega a hora do reset.
  await processRankingSeasonReset()

  const [allData, seasonSettings, history] = await Promise.all([
    getLeaderboardData(),
    loadSeasonSettings(supabase),
    loadSeasonHistory(supabase),
  ])

  const rankings: Record<RankingType, RankingRow[]> = {
    xp: sortRanking(allData, 'xp'),
    gold: sortRanking(allData, 'gold'),
    combined: sortRanking(allData, 'combined'),
  }

  const myPosition = user ? rankings.combined.findIndex((m) => m.id === user.id) + 1 : 0

  const tabs: { value: RankingType; label: string; short: string; icon: LucideIcon }[] = [
    { value: 'combined', label: 'Top Global', short: 'Global', icon: Star },
    { value: 'xp', label: 'Ranking XP', short: 'XP', icon: Trophy },
    { value: 'gold', label: 'Ranking Gold', short: 'Gold', icon: Coins },
  ]
  // Separador "Histórico": só depois de correr a migração das épocas.
  const triggers: { value: string; label: string; short: string; icon: LucideIcon }[] = [
    ...tabs,
    ...(history ? [{ value: 'history', label: 'Histórico', short: 'Histórico', icon: History }] : []),
  ]

  return (
    <div className="min-h-screen overflow-x-clip bg-blue-950">
      <Navbar user={user} profile={profile} />

      <main className="relative">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(40% 30% at 50% 0%, rgba(250,204,21,.22), transparent 70%), radial-gradient(40% 40% at 0% 40%, rgba(99,102,241,.25), transparent 70%), radial-gradient(40% 40% at 100% 70%, rgba(239,68,68,.15), transparent 70%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[600px] opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.8) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
            maskImage: 'radial-gradient(ellipse at top, black 20%, transparent 70%)',
            WebkitMaskImage: 'radial-gradient(ellipse at top, black 20%, transparent 70%)',
          }}
        />

        <div className="relative z-10 mx-auto max-w-4xl px-4 pb-24 pt-14 sm:px-6 md:pt-20 lg:px-8">
          <header className="text-center text-white">
            <div
              className="lp-rise inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-yellow-300 backdrop-blur"
              style={delay(0)}
            >
              <Trophy className="h-3.5 w-3.5" /> Ranking
            </div>
            <h1
              className={`${D} lp-rise mt-5 text-5xl font-extrabold leading-[0.95] tracking-tight sm:text-7xl`}
              style={delay(100)}
            >
              Conquista o{' '}
              <span className="lp-shimmer bg-clip-text text-transparent [background-image:linear-gradient(90deg,#fde047,#fb923c,#ef4444,#fb923c,#fde047)]">
                topo!
              </span>
            </h1>
            <p className="lp-rise mx-auto mt-5 max-w-md text-lg text-blue-100/80" style={delay(200)}>
              Os melhores Desbravadores do clube. Esforça-te e conquista o teu lugar lá em cima!
            </p>
            {seasonSettings && (
              <p className="lp-rise mx-auto mt-3 max-w-md text-sm text-blue-200/70" style={delay(250)}>
                Época {seasonSettings.current_year} · o XP e o Gold da época voltam a 0 a{' '}
                {lisbonDateTime.format(new Date(seasonSettings.next_reset_at))}
              </p>
            )}
            {myPosition > 0 && (
              <div
                className="lp-rise mt-6 inline-flex items-center gap-2 rounded-full bg-yellow-400 px-5 py-2 font-extrabold text-blue-950 shadow-[0_12px_30px_-10px_rgba(250,204,21,.7)]"
                style={delay(300)}
              >
                <Sparkles className="h-4 w-4" /> Estás em #{myPosition} no Top Global
              </div>
            )}
          </header>

          <Tabs defaultValue="combined" className="mt-10 w-full">
            <div className="lp-rise flex justify-center" style={delay(350)}>
              <TabsList className="h-auto justify-center gap-0.5 rounded-full sm:gap-1 bg-white/[0.07] p-1.5 ring-1 ring-inset ring-white/10 group-data-[orientation=horizontal]/tabs:h-auto">
                {triggers.map(({ value, label, short, icon: Icon }) => (
                  <TabsTrigger
                    key={value}
                    value={value}
                    className="cursor-pointer gap-2 rounded-full px-3.5 py-2.5 text-sm font-bold sm:text-base text-blue-100/80 hover:text-white data-[state=active]:bg-yellow-400 data-[state=active]:text-blue-950 data-[state=active]:shadow-lg sm:px-6"
                  >
                    {/* No telemóvel, com o Histórico, os ícones não cabem numa linha */}
                    <Icon className={`h-4 w-4 ${triggers.length > 3 ? 'hidden sm:block' : ''}`} />
                    <span className="sm:hidden">{short}</span>
                    <span className="hidden sm:inline">{label}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

            {tabs.map(({ value }) => (
              <TabsContent key={value} value={value} className="mt-14 space-y-8">
                {/* À parte do resto: se o hub demorar ou falhar, o ranking do clube abre na mesma. */}
                {value === 'xp' && user && (
                  <Suspense fallback={null}>
                    <NationalPosition userId={user.id} />
                  </Suspense>
                )}
                <Podium data={rankings[value]} type={value} userId={user?.id} />
                <RankList data={rankings[value]} type={value} userId={user?.id} />
              </TabsContent>
            ))}

            {history && (
              <TabsContent value="history" className="mt-10">
                <SeasonHistory seasons={history.seasons} rows={history.rows} userId={user?.id} />
              </TabsContent>
            )}
          </Tabs>
        </div>
      </main>

      <SiteFooter />
    </div>
  )
}
