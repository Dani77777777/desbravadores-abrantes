import { createClient } from '@/utils/supabase/server'
import { Navbar } from '@/components/layout/Navbar'
import { redirect } from 'next/navigation'
import { MemberList } from './components/MemberList'
import { TaskPanel } from './components/TaskPanel'
import { OverviewPanel } from './components/OverviewPanel'
import { AnnouncementPanel } from './components/AnnouncementPanel'
import { SuggestionPanel } from './components/SuggestionPanel'
import { EventPanel } from './components/EventPanel'
import { StorePanel } from './components/StorePanel'
import { QrPanel } from './components/QrPanel'
import { SurveyPanel } from './components/SurveyPanel'
import { AuditPanel } from './components/AuditPanel'
import { GamesPanel } from './components/GamesPanel'
import { GameAnalyticsPanel } from './components/GameAnalyticsPanel'
import { ANALYTICS_PERIODS, buildGameAnalytics, lastDays, type AnalyticsPeriod, type GameAnalytics, type GamePlay } from '@/utils/game-analytics'
import { lisbonDateString } from '@/utils/vana-codigo/day'
import { ToolsPanel } from './components/ToolsPanel'
import { CofrePanel } from './components/cofre/CofrePanel'
import { QuotasPanel, type QuotasData } from './components/quotas/QuotasPanel'
import { SeasonsPanel } from './components/SeasonsPanel'
import { RetrospectivePanel } from './components/RetrospectivePanel'
import { VanaLocalPanel } from './components/VanaLocalPanel'
import { HubPanel, type HubEstado, type HubLojaEstado, type HubLotePontos } from './components/HubPanel'
import type { HubPremio } from './components/NationalAwardsList'
import { inicioDuelos, resumirDuelos, type DiaDuelos, type LoteDuelo } from '@/utils/hub-vanaduelo'
import { listDevices, type DeviceListItem } from '@/lib/app-local/server'
import { listAssignableMembers, listRejectedBatches, listUnassigned } from '@/lib/app-local/results'
import { processRankingSeasonReset } from '@/lib/ranking-seasons-server'
import { processRoleChanges } from '@/lib/role-changes-server'
import { processQuotaSync } from '@/lib/quotas-server'
import type { CashMovement, CofreTransfer, HolderBalance } from '@/lib/cofre'
import type { GiftRecipient } from '@/lib/store-gifts'
import type { ClubMandate, ClubRoleChange } from '@/lib/cofre-mandates'
import { Users, ListChecks, Megaphone, MessageSquare, LayoutDashboard, CalendarDays, ShoppingBag, QrCode, Gamepad2, ClipboardList, ScrollText, Wrench, Vault, CalendarClock, Sparkles, Receipt, MonitorSmartphone, Globe2 } from 'lucide-react'
import { effectiveRole, effectiveLeadershipSection, isHelper, helperLabel } from '@/utils/permissions'
import { fetchGameSettings, fetchPointCampaigns } from '@/utils/games'
import { fetchEndlessSettings } from '@/utils/endless'
import { buildEndlessAnalytics, type EndlessAnalytics, type EndlessPlay } from '@/utils/endless-analytics'
import { getJAEvents } from '@/utils/ja-agenda'
import { displayFont } from '@/components/landing/fonts'
import { STORE_PRODUCT_COLUMNS } from '@/lib/store-economy'
import { expireUnpaidStoreOrders } from '@/lib/store-maintenance'
import { groupTransfers, isOpenTransfer, splitFormerMembers, waitsForClub, type ClubTransfers } from '@/utils/club-transfer'
import type { FormerMember } from './components/FormerMembers'
import { deleteExpiredUnconfirmedAccounts, listUnconfirmedAccounts, type UnconfirmedAccount } from '@/lib/unconfirmed-accounts'

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single()

  // Cargo EFETIVO (considera ajudantes). As RLS na BD já usam o cargo efetivo;
  // aqui usamos o mesmo no scoping/gating para o ajudante ver o que o cargo vê.
  const effRole = effectiveRole(profile)
  const effLeadership = effectiveLeadershipSection(profile)

  if (!profile || (effRole !== 'coordenador' && effRole !== 'dirigente')) {
    redirect('/')
  }

  // Sem pg_cron, abrir a Gestão também fecha a época do ranking quando chega a hora.
  await processRankingSeasonReset()
  // ... e faz as mudanças de cargo marcadas cujo dia já chegou.
  await processRoleChanges()

  // Fetch members (coordenador sees all, dirigente sees their LEADERSHIP section)
  let membersQuery = supabase.from('profiles').select('*').order('full_name')
  if (effRole === 'dirigente') {
    const targetSection = effLeadership || profile.section
    membersQuery = membersQuery.eq('section', targetSection)
  }
  const { data: allProfiles } = await membersQuery
  // Quem mudou de clube fica à parte: não conta como membro nem aparece nas listas de escolha.
  const { active: members, former: formerProfiles } = splitFormerMembers(allProfiles)

  // Lista de TODOS os membros do clube — para o seletor de nomeação de ajudantes.
  // Só carregada para coordenador/dirigente REAIS (ajudantes não nomeiam ninguém).
  let clubMembers: any[] = []
  if (profile.role === 'coordenador' || profile.role === 'dirigente') {
    const { data: cm } = await supabase.rpc('list_club_members_for_assignment')
    clubMembers = cm || []
  }

  // Fetch tasks visible to this user
  let tasksQuery = supabase.from('tasks').select('*').order('created_at', { ascending: false })
  if (effRole === 'dirigente') {
    const targetSection = effLeadership || profile.section
    tasksQuery = tasksQuery.or(`target_section.is.null,target_section.eq.${targetSection}`)
  }
  const { data: tasks } = await tasksQuery

  // Fetch completions – Explicitly join the user who completed the task
  let completionsQuery = supabase
    .from('task_completions')
    .select(`
      *,
      profiles:user_id!inner(*),
      tasks:task_id!inner(*)
    `)
    .order('completed_at', { ascending: false })

  if (effRole === 'dirigente') {
    const targetSection = effLeadership || profile.section
    completionsQuery = completionsQuery.eq('profiles.section', targetSection)
  }

  const { data: completions } = await completionsQuery

  // Fetch announcements sent by ME
  const { data: sentAnnouncements } = await supabase
    .from('announcements')
    .select('*')
    .eq('author_id', profile.id)
    .order('created_at', { ascending: false })
    .limit(20)

  // Destinatários e estado de leitura dos comunicados enviados
  const sentIds = (sentAnnouncements || []).map((a) => a.id)
  const { data: sentRecipients } = sentIds.length
    ? await supabase
      .from('announcement_recipients')
      .select('announcement_id, user_id, read_at')
      .in('announcement_id', sentIds)
    : { data: [] as any[] }

  // Membros cuja idade sugere outra classe (só a coordenação recebe linhas)
  const { data: sectionSuggestions } = effRole === 'coordenador'
    ? await supabase.rpc('list_section_suggestions')
    : { data: [] as any[] }

  // Fetch suggestions
  let suggestionsQuery = supabase
    .from('suggestions')
    .select(`
      *,
      profiles:user_id(full_name, section)
    `)
    .order('created_at', { ascending: false })

  if (effRole === 'dirigente') {
    const targetSection = effLeadership || profile.section
    suggestionsQuery = suggestionsQuery
      .eq('target', 'dirigente')
      .eq('profiles.section', targetSection)
  }

  const { data: suggestions } = await suggestionsQuery

  // Fetch Events
  let eventsQuery = supabase.from('events').select('*').order('start_at', { ascending: false })
  if (effRole === 'dirigente') {
    const targetSection = effLeadership || profile.section
    eventsQuery = eventsQuery.or(`target_section.is.null,target_section.eq.${targetSection}`)
  }
  const { data: events } = await eventsQuery

  // Fetch Store Data
  let products: Record<string, unknown>[] = []
  let purchases = []
  let storeRateInfo = null
  let storeSettings = null
  let supplierMovements: CashMovement[] = []
  let giftRecipients: GiftRecipient[] = []
  let hubShare = false

  // Loja (dinheiro, preços e chaves): só coordenadores REAIS, nunca ajudantes.
  if (profile.role === 'coordenador') {
    await expireUnpaidStoreOrders()

    // cost_price não se lê da tabela: vem de get_store_product_costs (só coordenação real).
    const [{ data: storeProducts }, { data: costs }] = await Promise.all([
      supabase.from('store_products').select(STORE_PRODUCT_COLUMNS).order('created_at', { ascending: false }),
      supabase.rpc('get_store_product_costs'),
    ])
    // Responsável da pré-venda e valor pago ao fornecedor também vêm daqui
    // (supabase-migration-store-preorder-costs.sql; antes dela só há o custo).
    type ProductCost = { product_id: string; cost_price: number | null; preorder_owner_id?: string | null; supplier_paid_eur?: number | null; ordered_by?: string | null }
    const costById = new Map<string, ProductCost>((costs || []).map((c: ProductCost) => [c.product_id, c]))
    products = (storeProducts || []).map((p) => {
      const c = costById.get(p.id)
      return {
        ...p,
        cost_price: c?.cost_price ?? null,
        preorder_owner_id: c?.preorder_owner_id ?? null,
        supplier_paid_eur: c?.supplier_paid_eur ?? null,
        ordered_by: c?.ordered_by ?? null,
      }
    })

    // «Partilhar no Hub Nacional» (supabase-migration-hub-loja.sql). Lido à parte para a Loja
    // não partir antes de a migração correr; sem a coluna, a opção não aparece.
    const { data: hubRows, error: hubErr } = await supabase.from('store_products').select('id, hub_visible')
    if (!hubErr) {
      hubShare = true
      const shared = new Map((hubRows || []).map((r: { id: string; hub_visible: boolean }) => [r.id, r.hub_visible]))
      products = products.map((p) => ({ ...p, hub_visible: shared.get(p.id as string) ?? false }))
    }

    const { data: storePurchases } = await supabase
      .from('store_purchases')
      .select(`
        *,
        profiles:user_id(full_name, section, avatar_url),
        store_products:product_id(name, type, price_eur, max_discount_percent, is_preorder, ordered_at)
      `)
      .order('created_at', { ascending: false })
    purchases = storePurchases || []

    const [{ data: rateData }, { data: settingsData }] = await Promise.all([
      supabase.rpc('get_gold_rate_info'),
      supabase.from('store_settings').select('*').eq('id', true).maybeSingle(),
    ])
    storeRateInfo = rateData || null
    storeSettings = settingsData || null

    // Dinheiro para o fornecedor das pré-vendas (Cofre): quanto está reservado e com quem.
    const { data: supplierRows, error: supplierErr } = await supabase
      .from('club_cash_movements')
      .select('id, kind, amount_eur, holder_id, product_id, reverses_id, pool, method, occurred_on, created_at, created_by, purchase_id, description, receipt_path, transfer_id')
      .eq('pool', 'fornecedor')
    supplierMovements = supplierErr ? [] : ((supplierRows as CashMovement[]) || [])

    // Compras para oferecer: quem recebe cada unidade (supabase-migration-store-gifts.sql).
    const { data: giftRows } = await supabase
      .from('store_gift_recipients')
      .select('id, purchase_id, recipient_id, assigned_at, delivered_at')
      .order('assigned_at', { ascending: false })
    giftRecipients = (giftRows as GiftRecipient[]) || []
  }

  // Fetch Surveys (coord-only tab; load all surveys with options + responses)
  let surveys: any[] = []
  if (effRole === 'coordenador') {
    const { data: surveysData } = await supabase
      .from('surveys')
      .select('*, survey_options(*), survey_responses(id, option_id, user_id)')
      .order('created_at', { ascending: false })
    surveys = surveysData || []
  }

  // Perfil EFETIVO passado aos painéis — para um ajudante agir como o cargo que ajuda.
  const effProfile = isHelper(profile)
    ? { ...profile, role: effRole, leadership_section: effLeadership }
    : profile

  const resolvedParams = await searchParams
  const isCoordenador = effRole === 'coordenador'
  const isDirigente = effRole === 'dirigente'

  const defaultTab = isCoordenador ? 'overview' : 'members'
  let activeTab = resolvedParams?.tab || defaultTab

  // Security: If a dirigente tries to access coord-only tabs, redirect to default
  const coordOnlyTabs = ['overview', 'qr', 'store', 'surveys']
  if (isDirigente && coordOnlyTabs.includes(activeTab)) {
    redirect('/admin?tab=members')
  }
  // Auditoria e Loja: só coordenadores REAIS (ajudantes de coordenação não se auditam
  // a si próprios nem mexem em pagamentos, preços e chaves).
  const isRealCoordenador = profile.role === 'coordenador'
  if (['audit', 'store', 'cofre', 'quotas', 'epocas', 'retrospetiva', 'vana-local', 'hub'].includes(activeTab) && !isRealCoordenador) {
    redirect(`/admin?tab=${defaultTab}`)
  }

  // Agenda da Juventude Adventista (cache de 6h; [] se o site falhar), para ligar eventos do clube.
  const jaAgenda = activeTab === 'events' ? await getJAEvents() : []

  // Cofre (dinheiro do clube): só coordenadores REAIS. A RLS da tabela e da vista
  // também só deixa a coordenação real ler. null = migração por correr.
  let cofreMovements: CashMovement[] | null = null
  let cofreBalances: HolderBalance[] = []
  let cofreTransfers: CofreTransfer[] = []
  if (activeTab === 'cofre' && isRealCoordenador) {
    const rows: CashMovement[] = []
    let failed = false
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabase
        .from('club_cash_movements')
        .select('*')
        .order('occurred_on', { ascending: false })
        .order('created_at', { ascending: false })
        .range(page * 1000, page * 1000 + 999)
      if (error) { failed = true; break }
      rows.push(...(data as CashMovement[]))
      if (!data || data.length < 1000) break
    }
    if (!failed) {
      cofreMovements = rows
      const { data: bal } = await supabase.from('cofre_em_mao').select('*')
      cofreBalances = (bal as HolderBalance[]) || []
      // Passagens por confirmar (supabase-migration-store-preorder-costs.sql; antes dela: nenhuma).
      const { data: tr } = await supabase.from('cofre_transfers').select('*').eq('status', 'pendente').order('created_at')
      cofreTransfers = (tr as CofreTransfer[]) || []
    }
  }

  // Quotas (supabase-migration-cofre-quotas.sql): só coordenação real.
  // null = migração por correr. O número de "Já paguei" por confirmar vai para a aba.
  let quotasData: QuotasData | null = null
  let quotasPending = 0
  if (isRealCoordenador) {
    const { count } = await supabase.from('quota_payments').select('id', { count: 'exact', head: true }).eq('status', 'a_confirmar')
    quotasPending = count || 0
  }
  if (activeTab === 'quotas' && isRealCoordenador) {
    // Sem pg_cron, abrir a aba abre também os meses (ou anos) que já começaram.
    await processQuotaSync()
    const charges: QuotasData['charges'] = []
    let failed = false
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabase.from('quota_charges').select('*').order('created_at').range(page * 1000, page * 1000 + 999)
      if (error) { failed = true; break }
      charges.push(...(data as QuotasData['charges']))
      if (!data || data.length < 1000) break
    }
    if (!failed) {
      const [settingsRes, plansRes, periodsRes, paymentsRes, exemptionsRes] = await Promise.all([
        supabase.from('quota_settings').select('*').maybeSingle(),
        supabase.from('quota_plans').select('*').order('starts_on'),
        supabase.from('quota_periods').select('*').order('starts_on'),
        supabase.from('quota_payments').select('*').order('created_at', { ascending: false }).limit(1000),
        supabase.from('quota_exemptions').select('*'),
      ])
      quotasData = {
        settings: settingsRes.data ?? null,
        plans: (plansRes.data as QuotasData['plans']) || [],
        periods: (periodsRes.data as QuotasData['periods']) || [],
        charges,
        payments: (paymentsRes.data as QuotasData['payments']) || [],
        exemptions: (exemptionsRes.data as QuotasData['exemptions']) || [],
        events: [],
        eventExemptions: [],
      }
      // Contribuições por evento (supabase-migration-cofre-contribuicoes.sql; antes dela: nenhuma):
      // os eventos que pedem contribuição e os que já tiveram contribuições.
      // Com a migração das inscrições também os eventos pagos (price_eur); sem ela, só as contribuições.
      let EVENT_COLS = 'id, title, start_at, fee_eur, price_eur, target_section'
      let { data: feeEvents, error: feeError } = await supabase.from('events').select(EVENT_COLS).or('fee_eur.not.is.null,price_eur.not.is.null')
      if (feeError) {
        EVENT_COLS = 'id, title, start_at, fee_eur, target_section'
        ;({ data: feeEvents, error: feeError } = await supabase.from('events').select(EVENT_COLS).not('fee_eur', 'is', null))
      }
      if (!feeError) {
        const events = (feeEvents as unknown as QuotasData['events']) || []
        const known = new Set(events.map(e => e.id))
        const missing = [...new Set(charges.map(c => c.event_id).filter((id): id is string => !!id && !known.has(id)))]
        if (missing.length) {
          const { data: more } = await supabase.from('events').select(EVENT_COLS).in('id', missing)
          events.push(...((more as unknown as QuotasData['events']) || []))
        }
        quotasData.events = events
        const { data: feeExemptions } = await supabase.from('event_fee_exemptions').select('*')
        quotasData.eventExemptions = (feeExemptions as QuotasData['eventExemptions']) || []
      }
    }
  }

  // Contribuições por evento no formulário dos eventos (null = desligadas ou migração por correr).
  let eventFees: { enabled: boolean; defaultCents: number } | null = null
  if (activeTab === 'events') {
    const { data: qs, error: qsError } = await supabase.from('quota_settings').select('event_fees_enabled, event_fee_default_eur').maybeSingle()
    if (!qsError && qs?.event_fees_enabled) eventFees = { enabled: true, defaultCents: Math.round(Number(qs.event_fee_default_eur) * 100) || 100 }
  }

  // Contas por confirmar (só a coordenação real vê os emails). Primeiro apaga as que
  // já expiraram, para a lista e o pg_cron dizerem o mesmo. null = migração por correr.
  let unconfirmedAccounts: UnconfirmedAccount[] | null = null
  // Mandatos da coordenação (funções e datas; assinaturas do relatório do Cofre).
  // Só a coordenação real. null = migração supabase-migration-cofre-mandatos.sql por correr.
  let mandates: ClubMandate[] | null | undefined
  // Mudanças de cargo marcadas (pendentes ou que falharam). null = migração supabase-migration-mudancas-cargo.sql por correr.
  let roleChanges: ClubRoleChange[] | null | undefined
  let formerMembers: FormerMember[] = []
  if (activeTab === 'members' && isRealCoordenador) {
    if (formerProfiles.length) {
      const { data: saidas } = await supabase.from('hub_transferencias').select('user_id, outro_clube, concluido_em')
        .eq('sentido', 'saida').eq('estado', 'concluida').order('concluido_em')
      const saidaDe = new Map((saidas || []).map((s) => [s.user_id, s]))
      formerMembers = formerProfiles.map((p) => ({
        id: p.id, full_name: p.full_name, section: p.section, role: p.role,
        clube: saidaDe.get(p.id)?.outro_clube ?? null, saiu_em: saidaDe.get(p.id)?.concluido_em ?? null,
      }))
    }
    await deleteExpiredUnconfirmedAccounts()
    unconfirmedAccounts = await listUnconfirmedAccounts()
    const { data: md, error: mdError } = await supabase.from('club_mandates').select('*').order('starts_on', { ascending: false })
    mandates = mdError ? null : ((md as ClubMandate[]) || [])
    const { data: rc, error: rcError } = await supabase.from('club_role_changes').select('*').in('status', ['pendente', 'falhou']).order('effective_on')
    roleChanges = rcError ? null : ((rc as ClubRoleChange[]) || [])
  }

  // Hub Nacional (null = migração supabase-migration-hub-nacional.sql por correr).
  let hubEstado: HubEstado | null = null
  // Loja no hub (null = migração supabase-migration-hub-loja.sql por correr).
  let hubLoja: HubLojaEstado | null = null
  // Pontos de jogos nacionais (null = migração supabase-migration-hub-jogos-nacionais.sql por correr).
  let hubLotes: HubLotePontos[] | null = null
  // Prémios nacionais (null = migração supabase-migration-hub-premios.sql por correr).
  let hubPremios: HubPremio[] | null = null
  // Pontos do VanaDuelo, por dia (null = migração supabase-migration-hub-vanaduelo.sql por correr).
  let hubDuelos: DiaDuelos[] | null = null
  // Mudanças de clube (null = migração supabase-migration-hub-transferencias.sql por correr).
  // Lidas em todas as abas por causa do contador de pedidos por decidir.
  let clubTransfers: ClubTransfers | null = null
  if (isRealCoordenador) {
    const { data } = await supabase.rpc('hub_transferencias_painel')
    clubTransfers = (data as ClubTransfers | null) ?? null
  }
  const transfersPending = groupTransfers((clubTransfers?.pedidos || []).filter(isOpenTransfer)).filter(waitsForClub).length
  if (activeTab === 'hub' && isRealCoordenador) {
    const [{ data: hubData }, { data: lojaData }, { data: lotesData }, { data: rotuloDuelo }, { data: duelosData }, { data: premiosData }] = await Promise.all([
      supabase.rpc('hub_estado'),
      supabase.rpc('hub_loja_estado'),
      supabase.from('hub_lotes_pontos').select('id, jogo, evento, percentagem, jogado_em, recebido_em, aplicados, ignorados')
        .neq('jogo', 'vana-duelo').order('recebido_em', { ascending: false }).limit(50),
      supabase.rpc('ranking_game_label', { p_game: 'vana-duelo' }),
      supabase.from('hub_lotes_pontos').select('jogado_em, aplicados, ignorados').eq('jogo', 'vana-duelo')
        .gte('jogado_em', inicioDuelos())
        .order('jogado_em', { ascending: false }).limit(1000),
      supabase.from('hub_premios_recebidos').select('id, tipo, evento, motivo, xp, dado_em, recebido_em, aplicados, ignorados, membros:conteudo->membros')
        .order('recebido_em', { ascending: false }).limit(50),
    ])
    hubEstado = (hubData as HubEstado | null) ?? null
    hubLoja = (lojaData as HubLojaEstado | null) ?? null
    hubLotes = (lotesData as HubLotePontos[] | null) ?? null
    hubPremios = (premiosData as unknown as HubPremio[] | null) ?? null
    // Só a migração do VanaDuelo dá nome ao jogo: é assim que se sabe se já correu.
    if (rotuloDuelo === 'VanaDuelo' && duelosData) hubDuelos = resumirDuelos(duelosData as LoteDuelo[])
  }

  // Disponibilidade dos jogos (aba "Jogos")
  // App Vana Local: PCs ativados (null = migração supabase-migration-app-local.sql por correr).
  const appLocalDevices: DeviceListItem[] | null = activeTab === 'vana-local' && isRealCoordenador ? await listDevices() : null
  const [appLocalUnassigned, appLocalRejected, appLocalMembers] = activeTab === 'vana-local' && isRealCoordenador
    ? await Promise.all([listUnassigned(), listRejectedBatches(), listAssignableMembers()])
    : [null, null, []]

  const gameSettings = activeTab === 'games' ? await fetchGameSettings(supabase) : null
  const pointCampaigns = activeTab === 'games' ? await fetchPointCampaigns(supabase) : {}
  const endlessSettings = activeTab === 'games' ? await fetchEndlessSettings(supabase) : {}

  // Analítica dos jogos a solo: 7 e 30 dias, cada um comparado com o período anterior
  // (por isso 60 dias de dados). A RLS já limita o dirigente à sua classe.
  // null = tabela por criar (migração por correr).
  let gameAnalytics: Record<AnalyticsPeriod, GameAnalytics> | null = null
  let sentinelaGuestRounds: Record<AnalyticsPeriod, number> | null = null
  let endlessAnalytics: Record<AnalyticsPeriod, EndlessAnalytics> | null = null
  if (activeTab === 'games') {
    const from = lastDays(lisbonDateString(), 60)[0]
    const rows: GamePlay[] = []
    let failed = false
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabase
        .from('game_plays')
        .select('*') // '*': points_total (VanaArca) só existe depois de supabase-migration-game-analytics-vana-arca.sql
        .gte('play_date', from)
        .order('id')
        .range(page * 1000, page * 1000 + 999)
      if (error) { failed = true; break }
      rows.push(...(data as GamePlay[]))
      if (!data || data.length < 1000) break
    }
    gameAnalytics = failed
      ? null
      : (Object.fromEntries(ANALYTICS_PERIODS.map((p) => [p, buildGameAnalytics(rows, new Date(), p)])) as Record<AnalyticsPeriod, GameAnalytics>)

    // Modo Infinito: tabela à parte (uma linha por jogo + pessoa + dia). null = migração por correr.
    const endlessRows: EndlessPlay[] = []
    let endlessFailed = false
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabase
        .from('endless_plays')
        .select('game_id, user_id, play_date, rounds, wins, attempts_won, best_streak, xp, hit_cap')
        .gte('play_date', from)
        .order('play_date')
        .order('user_id')
        .order('game_id')
        .range(page * 1000, page * 1000 + 999)
      if (error) { endlessFailed = true; break }
      endlessRows.push(...(data as EndlessPlay[]))
      if (!data || data.length < 1000) break
    }
    endlessAnalytics = endlessFailed
      ? null
      : (Object.fromEntries(ANALYTICS_PERIODS.map((p) => [p, buildEndlessAnalytics(endlessRows, new Date(), p)])) as Record<AnalyticsPeriod, EndlessAnalytics>)

    // Rondas de convidados (sem conta) no VanaSentinela — não entram em game_plays.
    // Só a coordenação as consegue ler (RLS da tabela de pontuações).
    if (isCoordenador) {
      const counts = await Promise.all(
        ANALYTICS_PERIODS.map(async (p) => {
          const { count, error } = await supabase
            .from('vana_sentinela_scores')
            .select('id', { count: 'exact', head: true })
            .is('user_id', null)
            .gte('created_at', `${lastDays(lisbonDateString(), p)[0]}T00:00:00Z`)
          return error ? null : count ?? 0
        }),
      )
      if (counts.every((c) => c !== null)) {
        sentinelaGuestRounds = Object.fromEntries(ANALYTICS_PERIODS.map((p, i) => [p, counts[i]])) as Record<AnalyticsPeriod, number>
      }
    }
  }

  // Presenças dos últimos eventos concluídos (taxas de presença na Visão Geral e nos Eventos).
  // Limitado aos 15 mais recentes para ficar bem abaixo do limite de 1000 linhas por pedido.
  let attendance: any[] = []
  if (activeTab === 'overview' || activeTab === 'events') {
    const recentFinishedIds = (events || []).filter((e) => e.is_finished).slice(0, 15).map((e) => e.id)
    if (recentFinishedIds.length) {
      const { data: att } = await supabase
        .from('event_attendance')
        .select('event_id, user_id, status')
        .in('event_id', recentFinishedIds)
      attendance = att || []
    }
  }

  // Respostas "Vou / Não vou" dos eventos por fechar que pedem confirmação
  let rsvps: any[] = []
  if (activeTab === 'events') {
    const rsvpIds = (events || []).filter((e) => e.rsvp_enabled && !e.is_finished).map((e) => e.id)
    if (rsvpIds.length) {
      const { data: rs } = await supabase.from('event_rsvps').select('event_id, user_id, going').in('event_id', rsvpIds)
      rsvps = rs || []
    }
  }

  const SECTION_LABELS: Record<string, string> = {
    rebentos: 'Rebentos', ticoes: 'Tições', exploradores: 'Exploradores',
    companheiros: 'Companheiros', embaixadores: 'Embaixadores', lideres: 'Líderes',
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <Navbar user={user} profile={profile} />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className={`${displayFont.className} text-3xl font-extrabold tracking-tight text-blue-950`}>Painel de Gestão</h1>
            <p className="text-stone-500">
              {isHelper(profile) && <span className="font-bold text-blue-700">{helperLabel(profile)} • </span>}
              {isCoordenador
                ? `Coordenação • Todos os membros (${members?.length || 0})`
                : `Classes: ${SECTION_LABELS[effLeadership || profile.section] || profile.section} • (${members?.length || 0} membros)`}
            </p>
          </div>
        </div>

        {/* Tab navigation */}
        <div className="bg-white p-1.5 rounded-2xl border border-gray-200 shadow-sm overflow-x-auto no-scrollbar scroll-smooth flex gap-1 mb-2">
          {([
            { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard, coordOnly: true, count: 0, countColor: 'blue' },
            { id: 'members', label: 'Membros', icon: Users, coordOnly: false, count: 0, countColor: 'blue' },
            { id: 'tasks', label: 'Tarefas', icon: ListChecks, coordOnly: false, count: 0, countColor: 'blue' },
            { id: 'events', label: 'Eventos', icon: CalendarDays, coordOnly: false, count: 0, countColor: 'blue' },
            { id: 'announcements', label: 'Comunicados', icon: Megaphone, coordOnly: false, count: sentAnnouncements?.length || 0, countColor: 'blue' },
            { id: 'suggestions', label: 'Sugestões', icon: MessageSquare, coordOnly: false, count: suggestions?.filter(s => !s.is_read).length || 0, countColor: 'red' },
            { id: 'qr', label: 'Questões / QR', icon: QrCode, coordOnly: true, count: 0, countColor: 'blue' },
            { id: 'surveys', label: 'Inquéritos', icon: ClipboardList, coordOnly: true, count: 0, countColor: 'blue' },
            { id: 'games', label: 'Jogos', icon: Gamepad2, coordOnly: false, count: 0, countColor: 'blue' },
            { id: 'tools', label: 'Ferramentas', icon: Wrench, coordOnly: false, count: 0, countColor: 'blue' },
            { id: 'store', label: 'Loja', icon: ShoppingBag, coordOnly: true, realCoordOnly: true, count: purchases?.filter(p => p.status === 'pending').length || 0, countColor: 'orange' },
            { id: 'cofre', label: 'Cofre', icon: Vault, coordOnly: true, realCoordOnly: true, count: 0, countColor: 'blue' },
            { id: 'quotas', label: 'Quotas', icon: Receipt, coordOnly: true, realCoordOnly: true, count: quotasPending, countColor: 'orange' },
            { id: 'epocas', label: 'Épocas', icon: CalendarClock, coordOnly: true, realCoordOnly: true, count: 0, countColor: 'blue' },
            { id: 'retrospetiva', label: 'Retrospetiva', icon: Sparkles, coordOnly: true, realCoordOnly: true, count: 0, countColor: 'blue' },
            { id: 'vana-local', label: 'Vana Local', icon: MonitorSmartphone, coordOnly: true, realCoordOnly: true, count: 0, countColor: 'blue' },
            { id: 'hub', label: 'Hub Nacional', icon: Globe2, coordOnly: true, realCoordOnly: true, count: transfersPending, countColor: 'orange' },
            { id: 'audit', label: 'Auditoria', icon: ScrollText, coordOnly: true, realCoordOnly: true, count: 0, countColor: 'blue' }
          ] as { id: string, label: string, icon: any, coordOnly: boolean, realCoordOnly?: boolean, count: number, countColor: string, href?: string }[])
            .filter(tab => (!tab.coordOnly || isCoordenador) && (!tab.realCoordOnly || isRealCoordenador))
            .map((tab) => (
              <a
                key={tab.id}
                href={tab.href || `/admin?tab=${tab.id}`}
                className={`flex items-center gap-2 px-5 py-2.5 text-sm font-bold rounded-xl transition-all whitespace-nowrap ${activeTab === tab.id
                    ? 'bg-blue-950 text-white shadow-md'
                    : 'text-gray-500 hover:bg-gray-100'
                  }`}
              >
                <tab.icon className="w-4 h-4" /> {tab.label}
                {tab.count !== undefined && tab.count > 0 && (
                  <span className={`ml-1 text-[10px] font-black rounded-full px-1.5 py-0.5 ${activeTab === tab.id
                      ? 'bg-white/20 text-white'
                      : tab.countColor === 'red' ? 'bg-red-100 text-red-700' :
                        tab.countColor === 'orange' ? 'bg-orange-100 text-orange-700' : 'bg-blue-100 text-blue-700'
                    }`}>
                    {tab.count}
                  </span>
                )}
              </a>
            ))}
        </div>

        {/* Overview tab */}
        {activeTab === 'overview' && isCoordenador && (
          <OverviewPanel
            profile={effProfile}
            members={members || []}
            events={events || []}
            purchases={purchases || []}
            rateInfo={storeRateInfo}
            canManageStore={isRealCoordenador}
            attendance={attendance}
            suggestions={suggestions || []}
            tasks={tasks || []}
            completions={completions || []}
            sectionSuggestions={sectionSuggestions || []}
          />
        )}

        {/* Members tab */}
        {activeTab === 'members' && (
          <MemberList
            members={members || []}
            currentUserRole={profile.role}
            adminProfile={profile}
            clubMembers={clubMembers}
            sectionSuggestions={sectionSuggestions || []}
            events={events || []}
            unconfirmedAccounts={unconfirmedAccounts || []}
            formerMembers={formerMembers}
            mandates={mandates}
            roleChanges={roleChanges}
            today={lisbonDateString()}
          />
        )}

        {/* Tasks tab */}
        {activeTab === 'tasks' && (
          <TaskPanel
            profile={effProfile}
            tasks={tasks || []}
            completions={completions || []}
            members={members || []}
          />
        )}

        {/* Announcements tab */}
        {activeTab === 'events' && (
          <EventPanel
            profile={effProfile}
            members={members || []}
            events={events || []}
            attendance={attendance}
            rsvps={rsvps}
            eventFees={eventFees}
            jaAgenda={jaAgenda}
          />
        )}

        {/* Announcements tab */}
        {activeTab === 'announcements' && (
          <AnnouncementPanel
            profile={effProfile}
            members={members || []}
            sentAnnouncements={sentAnnouncements || []}
            sentRecipients={sentRecipients || []}
          />
        )}

        {activeTab === 'suggestions' && (
          <SuggestionPanel
            profile={effProfile}
            initialSuggestions={suggestions || []}
          />
        )}

        {/* QR tab */}
        {activeTab === 'qr' && isCoordenador && (
          <QrPanel profile={effProfile} />
        )}

        {/* Games tab: analítica dos jogos a solo + disponibilidade */}
        {activeTab === 'games' && (
          <GameAnalyticsPanel
            analytics={gameAnalytics}
            endless={endlessAnalytics}
            sentinelaGuestRounds={sentinelaGuestRounds}
            memberNames={Object.fromEntries((members || []).map((m) => [m.id, m.full_name || 'Membro']))}
            totalMembers={members?.length || 0}
            scopeLabel={isCoordenador ? 'todo o clube' : `classe ${SECTION_LABELS[effLeadership || profile.section] || profile.section}`}
          />
        )}
        {activeTab === 'games' && gameSettings && (
          <GamesPanel
            initialSettings={gameSettings}
            initialCampaigns={pointCampaigns}
            initialEndless={endlessSettings}
            canEdit={isCoordenador}
            isCoordenador={isCoordenador}
          />
        )}

        {/* Tools tab */}
        {activeTab === 'tools' && <ToolsPanel isCoordenador={isCoordenador} isRealCoordenador={isRealCoordenador} />}

        {/* Épocas do ranking e retrospetiva (só coordenação real) */}
        {activeTab === 'epocas' && isRealCoordenador && <SeasonsPanel />}
        {activeTab === 'retrospetiva' && isRealCoordenador && <RetrospectivePanel />}
        {activeTab === 'vana-local' && isRealCoordenador && <VanaLocalPanel devices={appLocalDevices} unassigned={appLocalUnassigned} rejected={appLocalRejected} members={appLocalMembers} />}

        {/* Audit tab */}
        {activeTab === 'hub' && isRealCoordenador && <HubPanel estado={hubEstado} loja={hubLoja} lotes={hubLotes} premios={hubPremios} duelos={hubDuelos} mudancas={clubTransfers} />}
        {activeTab === 'audit' && isRealCoordenador && (
          <AuditPanel members={allProfiles || []} />
        )}

        {activeTab === 'surveys' && isCoordenador && (
          <SurveyPanel profile={effProfile} surveys={surveys} />
        )}

        {/* Cofre tab */}
        {activeTab === 'cofre' && isRealCoordenador && (
          cofreMovements === null ? (
            <div className="rounded-2xl bg-amber-50 p-5 text-amber-900 ring-1 ring-inset ring-amber-200">
              <p className="font-bold">O Cofre ainda não está na base de dados.</p>
              <p className="text-sm">Corre o ficheiro <code>supabase-migration-cofre.sql</code> no SQL Editor do Supabase.</p>
            </div>
          ) : (
            <CofrePanel
              movements={cofreMovements}
              balances={cofreBalances}
              coordinators={(members || []).filter(m => m.role === 'coordenador').map(m => ({ id: m.id, full_name: m.full_name }))}
              currentUserId={profile.id}
              today={lisbonDateString()}
              unregisteredPaidCount={purchases.filter((p: any) => p.paid_at && p.status !== 'refunded' && Number(p.amount_due_eur) > 0 && !p.received_by).length}
              transfers={cofreTransfers}
              products={products.map(p => ({ id: String(p.id), name: String(p.name ?? ''), preorder_owner_id: (p.preorder_owner_id as string | null) ?? null, ordered_at: (p.ordered_at as string | null) ?? null }))}
              paidOrders={purchases
                .filter(p => p.paid_at && p.status !== 'refunded')
                .map(p => ({
                  id: String(p.id),
                  ref: p.payment_ref ?? null,
                  label: `${p.store_products?.name || 'Artigo'}${(p.quantity || 1) > 1 ? ` ×${p.quantity}` : ''} · ${p.profiles?.full_name || p.buyer_name || 'Comprador'}`,
                  paidOn: lisbonDateString(new Date(p.paid_at)),
                }))}
            />
          )
        )}

        {/* Quotas tab */}
        {activeTab === 'quotas' && isRealCoordenador && (
          quotasData === null ? (
            <div className="rounded-2xl bg-amber-50 p-5 text-amber-900 ring-1 ring-inset ring-amber-200">
              <p className="font-bold">As quotas ainda não estão na base de dados.</p>
              <p className="text-sm">Corre o ficheiro <code>supabase-migration-cofre-quotas.sql</code> no SQL Editor do Supabase.</p>
            </div>
          ) : (
            <QuotasPanel
              data={quotasData}
              members={(allProfiles || []).map(m => ({ id: m.id, full_name: m.full_name, section: m.section, role: m.role }))}
              coordinators={(members || []).filter(m => m.role === 'coordenador').map(m => ({ id: m.id, full_name: m.full_name }))}
              currentUserId={profile.id}
              today={lisbonDateString()}
            />
          )
        )}

        {/* Store tab */}
        {activeTab === 'store' && isRealCoordenador && (
          <StorePanel
            profile={effProfile}
            products={products}
            initialPurchases={purchases}
            members={members || []}
            formerMembers={formerProfiles}
            events={events || []}
            rateInfo={storeRateInfo}
            settings={storeSettings}
            supplierMovements={supplierMovements}
            giftRecipients={giftRecipients}
            hubShare={hubShare}
          />
        )}
      </main>
    </div>
  )
}
