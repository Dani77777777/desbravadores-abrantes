import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Navbar } from '@/components/layout/Navbar'
import Link from 'next/link'
import { roleName } from '@/utils/role-labels'
import { GoldTransferDialog } from '@/components/profile/GoldTransferDialog'
import { TaskCompleteButton } from '@/components/tasks/TaskCompleteButton'
import { AnnouncementsFeed } from '@/components/dashboard/AnnouncementsFeed'
import { EventDashboard } from '@/components/events/EventDashboard'
import { TripAssignments, type TripAssignmentRow } from '@/components/dashboard/TripAssignments'
import { pendingRsvpCount } from '@/utils/event-rsvp'
import { User, Trophy, Coins, Megaphone, History, ListChecks, CheckCircle2, Clock, ShieldCheck, Hourglass, CalendarCheck, AlertTriangle, Receipt, Ticket, Wallet } from 'lucide-react'
import { switchableAccounts } from '@/lib/family-accounts'
import { parentCardFor } from '@/lib/parent-account'
import { createServiceClient } from '@/utils/supabase/service'
import { ParentAccountCard } from '@/components/family/ParentAccountCard'
import { hasImplausibleBirthDate } from '@/utils/birth-date'
import { displayFont } from '@/components/landing/fonts'
import { SiteFooter } from '@/components/landing/SiteFooter'
import { WeeklyQuestionCard } from '@/components/perguntas/WeeklyQuestionCard'
import { FestividadeCard } from '@/components/festividades/FestividadeCard'
import { latestOpenQuestionFor } from '@/lib/perguntas/data'
import { QuotaCard } from '@/components/dashboard/QuotaCard'
import { processQuotaSync } from '@/lib/quotas-server'
import { formatCents } from '@/lib/cofre'
import { quotaMissingCents, quotaPeople, quotaView, type QuotaOverview } from '@/lib/quotas'

import { LandingPage } from '@/components/landing/LandingPage'
import { hubLigado } from '@/lib/hub-ligado'
import type { PublicEvent } from '@/components/landing/NextEventCard'
import { getJAEvents, filterJAEventsForSection } from '@/utils/ja-agenda'
import { hasJALink, jaSignupUrl, withoutLinkedJAEvents } from '@/utils/ja-link'
import { GAMES, activeMultiplier, fetchGameSettings, fetchPointCampaigns, gameVisibilityFor } from '@/utils/games'

const D = displayFont.className

const SECTION_COLORS = {
  rebentos: 'bg-emerald-600',
  ticoes: 'bg-red-800',
  exploradores: 'bg-yellow-500',
  companheiros: 'bg-blue-600',
  embaixadores: 'bg-slate-500',
  lideres: 'bg-violet-600',
}

const SECTION_LABELS = {
    rebentos: 'Rebentos',
    ticoes: 'Tições',
    exploradores: 'Exploradores',
    companheiros: 'Companheiros',
    embaixadores: 'Embaixadores',
    lideres: 'Líderes'
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ evento?: string }> }) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Link do convite por email (/?evento=<id>): abre o evento no Painel, entrando primeiro se for preciso.
  const { evento } = await searchParams
  const openEventId = evento && /^[0-9a-f-]{36}$/i.test(evento) ? evento : undefined

  if (!user) {
    if (openEventId) redirect(`/login?next=${encodeURIComponent(`/?evento=${openEventId}`)}`)
      const [gameSettings, campaigns] = await Promise.all([fetchGameSettings(supabase), fetchPointCampaigns(supabase)])
      const gameVisibility = Object.fromEntries(GAMES.map((g) => [g.id, gameVisibilityFor(gameSettings[g.id], null)]))
      // Próximo evento aberto a todo o clube (sem secção) para mostrar aos visitantes
      const nextEventQuery = (cols: string) => supabase
        .from('events')
        .select(cols)
        .is('target_section', null)
        .eq('is_finished', false)
        .gte('start_at', new Date().toISOString())
        .order('start_at', { ascending: true })
        .limit(1)
        .maybeSingle<PublicEvent>()
      const baseCols = 'id, title, description, location, start_at, end_at'
      // Com o ponto no mapa e se é online (o link fica só no Painel; o anon nem o consegue ler).
      // Sem essas migrações, cai para menos colunas.
      const coordCols = `${baseCols}, location_lat, location_lng`
      let result = await nextEventQuery(`${coordCols}, is_online`)
      if (result.error) result = await nextEventQuery(coordCols)
      if (result.error) result = await nextEventQuery(baseCols)
      const nextEvent = result.data
      const gameMultipliers = Object.fromEntries(GAMES.map((g) => [g.id, activeMultiplier(campaigns[g.id])]))
      return <LandingPage gameVisibility={gameVisibility} nextEvent={nextEvent} gameMultipliers={gameMultipliers} hubLigado={await hubLigado()} />
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single()

  // Caixa de entrada: os destinatários de cada comunicado são gravados no envio
  // (announcement_recipients), por isso mudar de classe não mistura avisos antigos.
  const { data: inbox } = await supabase
    .from('announcement_recipients')
    .select('read_at, created_at, announcements!inner(id, title, message, created_at, target_user_id, target_section, target_role, audience, author_name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(30)

  const announcements = (inbox || []).map((row: any) => ({
    ...row.announcements,
    is_read: !!row.read_at,
  }))

  // Só os avisos das últimas 3 semanas aparecem por defeito;
  // os mais antigos ficam atrás de um botão "Ver avisos antigos"
  const threeWeeksAgo = Date.now() - 21 * 24 * 60 * 60 * 1000
  const unreadAnnouncements = announcements.filter(a => !a.is_read).length
  const recentAnnouncements = announcements.filter(
    a => new Date(a.created_at).getTime() >= threeWeeksAgo
  )
  const olderAnnouncements = announcements.filter(
    a => new Date(a.created_at).getTime() < threeWeeksAgo
  )

  // Fetch Events
  const { data: events } = await supabase
    .from('events')
    .select('*')
    .or(`target_section.is.null,target_section.eq.${profile.section}`)
    .order('start_at', { ascending: true })

  if (!profile) return <div>Perfil não encontrado.</div>

  // Eventos públicos da Juventude Adventista (cache de 6h; [] se o site falhar).
  // Filtrados pela secção pessoal do membro, independentemente do cargo;
  // eventos sem secção reconhecida (ou perfis sem secção) aparecem sempre.
  const jaAgenda = await getJAEvents()
  // Os que já têm evento do clube ligado não aparecem em duplicado (fica só o do clube).
  const jaEvents = withoutLinkedJAEvents(filterJAEventsForSection(jaAgenda, profile.section), events || [])
  // Eventos do clube com inscrição na JA: link atual da agenda (ou o guardado) e o tipo para o selo.
  const clubEvents = (events || []).map((e) =>
    hasJALink(e)
      ? { ...e, ja_signup_url: jaSignupUrl(e, jaAgenda), ja_type: jaAgenda.find((j) => j.id === e.ja_event_id)?.type ?? null }
      : e,
  )

  const allEvents = [...clubEvents, ...jaEvents].sort(
    (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime()
  )

  // Fetch tasks for this user (global ones + their section's tasks)
  const { data: tasks } = await supabase
    .from('tasks')
    .select('*')
    .or(`target_section.is.null,target_section.eq.${profile.section}`)
    .order('created_at', { ascending: false })

  // Fetch this user's completions
  const { data: myCompletions } = await supabase
    .from('task_completions')
    .select('task_id, points_awarded')
    .eq('user_id', user.id)

  // Fetch visible surveys (RLS hides surveys older than deadline + 3 days for non-coords)
  const { data: surveys } = await supabase
    .from('surveys')
    .select('*, survey_options(*), survey_responses(id, option_id, user_id)')
    .order('created_at', { ascending: false })

  // Respostas "Vou / Não vou" do membro aos eventos que pedem confirmação
  const { data: rsvpRows } = await supabase.from('event_rsvps').select('event_id, going').eq('user_id', user.id)
  const myRsvps: Record<string, boolean> = Object.fromEntries((rsvpRows || []).map((r) => [r.event_id, r.going]))
  const pendingRsvps = pendingRsvpCount(events || [], new Set(Object.keys(myRsvps)))

  // Tenda/boleias publicadas das saídas em que o membro aparece (a RPC só devolve essas).
  const { data: tripRows } = await supabase.rpc('get_my_trip_assignments')

  // Quotas do membro e das crianças da sua família (supabase-migration-cofre-quotas.sql).
  // Sem pg_cron, abrir o Painel abre também o mês (ou ano) novo. null = migração por correr.
  await processQuotaSync()
  const { data: quotaData, error: quotaError } = await supabase.rpc('quota_my_overview')
  const quotaOverview = quotaError ? null : (quotaData as QuotaOverview | null)
  // Quotas e contribuições por evento são coisas à parte: um cartão e um aviso para cada.
  const quotasView = quotaView(quotaOverview, 'quotas')
  const feesView = quotaView(quotaOverview, 'contribuicoes')
  const quotaMissing = quotaMissingCents(quotasView, 'quotas')
  const feesMissing = quotaMissingCents(feesView, 'contribuicoes')
  const inscriptionsView = quotaView(quotaOverview, 'inscricoes')
  const inscriptionsMissing = quotaMissingCents(inscriptionsView, 'inscricoes')

  // Pergunta da Semana aberta (null se não houver nenhuma)
  const weeklyQuestion = await latestOpenQuestionFor(user.id)

  const completedTaskIds = new Set((myCompletions || []).map(c => c.task_id))
  const pendingAwardIds = new Set((myCompletions || []).filter(c => !c.points_awarded).map(c => c.task_id))

  const sectionColor = SECTION_COLORS[profile.section as keyof typeof SECTION_COLORS] || 'bg-blue-700'
  const sectionLabel = SECTION_LABELS[profile.section as keyof typeof SECTION_LABELS] || profile.section

  const openTasks = (tasks || []).filter(t => !completedTaskIds.has(t.id))
  const doneTasks = (tasks || []).filter(t => completedTaskIds.has(t.id))

  // Contas criadas antes de o onboarding perguntar o sexo (serve às tendas nas saídas)
  const missingGender = profile.gender !== 'm' && profile.gender !== 'f'

  // Crianças da família com um ano mal escrito (dá 0 anos ou menos): um adulto corrige no perfil.
  // Sem o cookie de voltar, só um adulto recebe a lista (as crianças da sua família).
  const familyAccounts = await switchableAccounts(user.id, null)
  const wrongBirthDateAccounts = familyAccounts.filter(
    (account) => account.relation === 'child' && hasImplausibleBirthDate(account.birthDate)
  )

  // Pedido da coordenação: a criança usa o email do pai ou da mãe, que cria aqui a conta dele.
  const parentCard = await parentCardFor(createServiceClient(), user)

  const level = Math.floor(profile.total_xp / 1000) + 1
  const xpInLevel = profile.total_xp % 1000

  return (
    <div className="min-h-screen overflow-x-clip bg-blue-950">
      <Navbar user={user} profile={profile} />

      {/* ── Cabeçalho ─────────────────────────────────────────── */}
      <section className="relative overflow-hidden pb-24 pt-10 text-white md:pt-14">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(40% 55% at 10% 30%, rgba(250,204,21,.16), transparent 70%), radial-gradient(45% 60% at 95% 20%, rgba(99,102,241,.3), transparent 70%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.8) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
            maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
            WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
          }}
        />

        <div className="relative z-10 mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:px-8">
          <div className="lp-rise flex flex-col items-center gap-5 text-center sm:flex-row sm:items-center sm:text-left">
            <div className="relative shrink-0">
              <div aria-hidden className="absolute -inset-3 rounded-full bg-yellow-400/25 blur-xl" />
              <div className="relative h-24 w-24 overflow-hidden rounded-full bg-blue-700 ring-4 ring-yellow-400 ring-offset-4 ring-offset-blue-950 sm:h-28 sm:w-28">
                {profile.avatar_url ? (
                  <img src={profile.avatar_url} alt="Avatar" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-white">
                    <User className="h-10 w-10" />
                  </div>
                )}
              </div>
              {profile.is_invested && (
                <span className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full bg-yellow-400 text-blue-950 shadow-md ring-4 ring-blue-950" title="Investido">
                  <ShieldCheck className="h-5 w-5" />
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-blue-100/70">Olá de novo 👋</p>
              <h1 className={`${D} text-4xl font-extrabold leading-[0.95] tracking-tight sm:text-5xl`}>
                {profile.full_name}
              </h1>
              <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
                <span className={`rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-white ${sectionColor}`}>
                  {sectionLabel}
                </span>
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-blue-100 ring-1 ring-inset ring-white/15">
                  {roleName(profile.role, profile.gender)}
                </span>
                {!profile.is_invested && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-500/90 px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">
                    <Hourglass className="h-3.5 w-3.5" /> A aguardar investidura
                  </span>
                )}
              </div>
              {(unreadAnnouncements > 0 || openTasks.length > 0 || missingGender || pendingRsvps > 0 || wrongBirthDateAccounts.length > 0 || quotaMissing > 0 || feesMissing > 0 || inscriptionsMissing > 0) && (
                <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
                  {unreadAnnouncements > 0 && (
                    <a href="#avisos" className="inline-flex items-center gap-1.5 rounded-full bg-yellow-400 px-3.5 py-1.5 text-sm font-extrabold text-blue-950 transition-transform hover:-translate-y-0.5">
                      <Megaphone className="h-4 w-4" /> {unreadAnnouncements} {unreadAnnouncements === 1 ? 'aviso novo' : 'avisos novos'}
                    </a>
                  )}
                  {openTasks.length > 0 && (
                    <a href="#tarefas" className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold text-white ring-1 ring-inset ring-white/20 transition-colors hover:bg-white/20">
                      <ListChecks className="h-4 w-4 text-yellow-300" /> {openTasks.length} {openTasks.length === 1 ? 'tarefa pendente' : 'tarefas pendentes'}
                    </a>
                  )}
                  {pendingRsvps > 0 && (
                    <a href="#agenda" className="inline-flex items-center gap-1.5 rounded-full bg-violet-500 px-3.5 py-1.5 text-sm font-extrabold text-white transition-transform hover:-translate-y-0.5">
                      <CalendarCheck className="h-4 w-4" /> {pendingRsvps} {pendingRsvps === 1 ? 'evento à espera da tua resposta' : 'eventos à espera da tua resposta'}
                    </a>
                  )}
                  {quotaMissing > 0 && (
                    <a href="#quotas" className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-3.5 py-1.5 text-sm font-extrabold text-white transition-transform hover:-translate-y-0.5">
                      <Receipt className="h-4 w-4" /> Quotas: {formatCents(quotaMissing)} em falta
                    </a>
                  )}
                  {feesMissing > 0 && (
                    <a href="#contribuicoes" className="inline-flex items-center gap-1.5 rounded-full bg-fuchsia-600 px-3.5 py-1.5 text-sm font-extrabold text-white transition-transform hover:-translate-y-0.5">
                      <Ticket className="h-4 w-4" /> Contribuições: {formatCents(feesMissing)} em falta
                    </a>
                  )}
                  {inscriptionsMissing > 0 && (
                    <a href="#inscricoes" className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-1.5 text-sm font-extrabold text-white transition-transform hover:-translate-y-0.5">
                      <Wallet className="h-4 w-4" /> Inscrições: {formatCents(inscriptionsMissing)} por pagar
                    </a>
                  )}
                  {missingGender && (
                    <Link href="/profile" className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold text-white ring-1 ring-inset ring-white/20 transition-colors hover:bg-white/20">
                      <User className="h-4 w-4 text-yellow-300" /> Completa o teu perfil
                    </Link>
                  )}
                  {wrongBirthDateAccounts.map((account) => (
                    <Link key={account.id} href="/profile#familia" className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3.5 py-1.5 text-sm font-extrabold text-white transition-transform hover:-translate-y-0.5">
                      <AlertTriangle className="h-4 w-4" /> Corrige a data de nascimento de {account.fullName.split(' ')[0]}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* XP e Gold */}
          <div className="lp-rise grid grid-cols-1 gap-3 sm:grid-cols-2" style={{ '--d': '150ms' } as React.CSSProperties}>
            <div className="relative overflow-hidden rounded-[1.5rem] bg-gradient-to-br from-indigo-500 to-violet-700 p-5 shadow-xl shadow-indigo-950/40">
              <Trophy aria-hidden className="absolute -bottom-5 -right-5 h-24 w-24 text-white/10" />
              <div className="flex items-end justify-between gap-2">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-100">Nível</p>
                  <p className={`${D} text-5xl font-extrabold leading-none`}>{level}</p>
                </div>
                <p className="text-sm font-bold text-indigo-100">{profile.total_xp} XP</p>
              </div>
              <div className="relative mt-4 h-2.5 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-yellow-300 via-orange-400 to-pink-400"
                  style={{ width: `${Math.max(3, xpInLevel / 10)}%` }}
                />
              </div>
              <p className="mt-1.5 text-right text-xs font-semibold text-indigo-100">Próximo nível em {1000 - xpInLevel} XP</p>
            </div>

            <div className="relative overflow-hidden rounded-[1.5rem] bg-yellow-400 p-5 text-blue-950 shadow-xl shadow-yellow-900/30">
              <Coins aria-hidden className="absolute -bottom-5 -right-5 h-24 w-24 text-amber-600/20" />
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-blue-950/70">Saldo Atual</p>
              <p className={`${D} text-5xl font-extrabold leading-none`}>{profile.current_gold}</p>
              <div className="relative mt-4 flex flex-wrap gap-2">
                <GoldTransferDialog
                  currentUserId={user.id}
                  currentGold={profile.current_gold}
                  triggerClassName="flex h-9 items-center gap-1.5 rounded-full border-none bg-blue-950 px-4 text-sm font-bold text-white hover:bg-blue-900 hover:text-white"
                />
                <Link
                  href="/points-history"
                  className="flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-blue-950 ring-1 ring-inset ring-blue-950/25 transition-colors hover:bg-blue-950/10"
                >
                  <History className="h-4 w-4" /> Histórico
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Conteúdo ──────────────────────────────────────────── */}
      <div className="relative -mt-10 rounded-t-[2.5rem] bg-stone-50 pb-20 pt-10">
        <main className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6 lg:px-8">
          {/* Sempre montado (mesmo sem pedido): a mensagem final fica no ecrã depois de criada a conta */}
          <ParentAccountCard email={parentCard?.email ?? null} childName={profile.full_name} displayClass={D} />

          {/* Tenda e boleias da próxima saída (só aparece depois de a liderança publicar) */}
          <TripAssignments rows={(tripRows || []) as TripAssignmentRow[]} userId={user.id} displayClass={D} />

          {quotasView && quotaPeople(quotasView, 'quotas').length > 0 && <QuotaCard overview={quotasView} kind="quotas" displayClass={D} />}
          {feesView && quotaPeople(feesView, 'contribuicoes').length > 0 && <QuotaCard overview={feesView} kind="contribuicoes" displayClass={D} />}
          {inscriptionsView && quotaPeople(inscriptionsView, 'inscricoes').length > 0 && <QuotaCard overview={inscriptionsView} kind="inscricoes" displayClass={D} />}

          {weeklyQuestion && (
            <WeeklyQuestionCard question={weeklyQuestion.question} othersToAnswer={weeklyQuestion.othersToAnswer} displayClass={D} />
          )}

          <FestividadeCard membro={{ nome: profile.full_name, avatarUrl: profile.avatar_url }} displayClass={D} />

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            {/* Avisos */}
            <div id="avisos" className="scroll-mt-24 space-y-4">
              <h2 className={`${D} flex items-center gap-2.5 text-2xl font-extrabold text-blue-950`}>
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md">
                  <Megaphone className="h-5 w-5" />
                </span>
                Avisos e Novidades
                {unreadAnnouncements > 0 && (
                  <span className="rounded-full bg-red-500 px-2.5 py-0.5 font-sans text-xs font-extrabold text-white">
                    {unreadAnnouncements} {unreadAnnouncements === 1 ? 'novo' : 'novos'}
                  </span>
                )}
              </h2>
              <AnnouncementsFeed recent={recentAnnouncements} older={olderAnnouncements} />
            </div>

            {/* Agenda e calendário */}
            <div id="agenda" className="scroll-mt-24">
              <EventDashboard events={allEvents} profile={profile} surveys={surveys || []} userId={user.id} rsvps={myRsvps} openEventId={openEventId} />
            </div>
          </div>

          {/* Tarefas */}
          {tasks && tasks.length > 0 && (
            <section id="tarefas" className="scroll-mt-24 space-y-4">
              <h2 className={`${D} flex flex-wrap items-center gap-2.5 text-2xl font-extrabold text-blue-950`}>
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-orange-500 text-white shadow-md">
                  <ListChecks className="h-5 w-5" />
                </span>
                As Minhas Tarefas
                {openTasks.length > 0 && (
                  <span className="rounded-full bg-blue-950 px-2.5 py-0.5 font-sans text-xs font-extrabold text-yellow-300">
                    {openTasks.length} pendentes
                  </span>
                )}
              </h2>

              {openTasks.length > 0 && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {openTasks.map(task => (
                    <div
                      key={task.id}
                      className="group flex items-start justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 transition-all hover:-translate-y-0.5 hover:shadow-md hover:ring-blue-200"
                    >
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-bold text-blue-950">{task.title}</h3>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {task.xp_reward > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-extrabold text-indigo-700">
                              <Trophy className="h-3 w-3" /> +{task.xp_reward}
                            </span>
                          )}
                          {task.gold_reward > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-extrabold text-amber-700">
                              <Coins className="h-3 w-3" /> +{task.gold_reward}
                            </span>
                          )}
                          {task.deadline && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-400">
                              <Clock className="h-3 w-3" /> até {new Date(task.deadline).toLocaleDateString('pt-PT')}
                            </span>
                          )}
                        </div>
                      </div>
                      <TaskCompleteButton taskId={task.id} userId={user.id} />
                    </div>
                  ))}
                </div>
              )}

              {doneTasks.length > 0 && (
                <details className="group rounded-2xl bg-white p-4 ring-1 ring-stone-200">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-bold text-stone-500 hover:text-blue-950">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    {doneTasks.length} tarefa{doneTasks.length !== 1 ? 's' : ''} concluída{doneTasks.length !== 1 ? 's' : ''}
                  </summary>
                  <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-3">
                    {doneTasks.map(task => (
                      <div key={task.id} className="flex items-center gap-2 rounded-xl bg-stone-50 p-2 px-3 text-xs text-stone-500">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        <span className="truncate">{task.title}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          )}
        </main>
      </div>

      <SiteFooter />
    </div>
  )
}
