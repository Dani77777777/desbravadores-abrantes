import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { canAccessGame, fetchGameSetting, findGameByPath, isSpectatorPath } from '@/utils/games'
import { effectiveRole } from '@/utils/permissions'
import { FORMER_MEMBER_PATH, isFormerMember, openToFormerMember } from '@/utils/club-transfer'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // NÃO MUDAR: este pedido renova a sessão. Sem ele, ou se uma resposta sair sem as cookies
  // (ver withSessionCookies), as pessoas perdem a sessão ao acaso.
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Copy cookies from supabaseResponse to a redirect/rewrite response
  const withSessionCookies = (response: NextResponse) => {
    supabaseResponse.cookies.getAll().forEach(cookie => {
      response.cookies.set(cookie.name, cookie.value, cookie)
    })
    return response
  }

  const profile = user
    ? (await supabase
        .from('profiles')
        .select('birth_date, role, helper_role')
        .eq('id', user.id)
        .single()).data
    : null

  // Conta arquivada (a pessoa mudou de clube): só vê a página que o explica. Vem antes de tudo,
  // para também travar as server actions e a API com uma sessão antiga.
  if (isFormerMember(profile) && !openToFormerMember(request.nextUrl.pathname)) {
    if ((request.method !== 'GET' && request.method !== 'HEAD') || request.nextUrl.pathname.startsWith('/api/')) {
      return withSessionCookies(new NextResponse('Esta conta mudou de clube.', { status: 403 }))
    }
    const url = request.nextUrl.clone()
    url.pathname = FORMER_MEMBER_PATH
    url.search = ''
    return withSessionCookies(NextResponse.redirect(url))
  }

  // 0. Game availability (Gestão → Jogos). Corre antes do login: um jogo
  // indisponível mostra o aviso em vez de pedir para entrar na conta.
  const game = findGameByPath(request.nextUrl.pathname)
  if (game) {
    const setting = await fetchGameSetting(supabase, game.id)
    const allowed = isSpectatorPath(request.nextUrl.pathname)
      ? setting.enabled
      : canAccessGame(setting, effectiveRole(profile))

    if (!allowed) {
      // Server actions / pedidos que não são páginas: recusa simples.
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return withSessionCookies(new NextResponse('Jogo indisponível', { status: 403 }))
      }
      // Mantém o URL: quando o jogo voltar a estar disponível, basta recarregar.
      const url = request.nextUrl.clone()
      url.pathname = `/jogos/indisponivel/${game.id}`
      url.search = ''
      return withSessionCookies(NextResponse.rewrite(url))
    }
  }

  // 1. Protected Routes Protection
  // Lista das páginas públicas: uma página nova que se veja sem conta tem de entrar aqui.
  // NÃO MUDAR à pressa: tirar uma linha deixa de fora convidados, projetores, QR codes, a app
  // Vana Local ou o hub. Uma rota de API que entre aqui tem de verificar as permissões sozinha.
  if (
    !user &&
    request.nextUrl.pathname !== '/' &&
    !request.nextUrl.pathname.startsWith('/login') &&
    !request.nextUrl.pathname.startsWith('/auth') &&
    !request.nextUrl.pathname.startsWith('/leaderboard') &&
    !request.nextUrl.pathname.startsWith('/shop') &&
    !request.nextUrl.pathname.startsWith('/contacts') &&
    !request.nextUrl.pathname.startsWith('/codes') &&
    !request.nextUrl.pathname.startsWith('/jogos/vana-quest') &&
    !request.nextUrl.pathname.startsWith('/jogos/vana-espada') &&
    !request.nextUrl.pathname.startsWith('/jogos/vana-sentinela') &&
    !request.nextUrl.pathname.startsWith('/jogos/vana-coro') &&
    // Código curto dos QR (/j/ABCD): os convidados do VanaCoro entram sem conta
    !request.nextUrl.pathname.startsWith('/j/') &&
    // Pergunta da Semana: as páginas e a API verificam sozinhas a sessão ou o link de convite
    !request.nextUrl.pathname.startsWith('/perguntas') &&
    !request.nextUrl.pathname.startsWith('/api/perguntas') &&
    // A rota responde 401 sozinha (sem redirecionar para o login)
    !request.nextUrl.pathname.startsWith('/api/jogos/vana-sentinela') &&
    // Registo de erros do cliente: os convidados dos jogos também têm erros
    !request.nextUrl.pathname.startsWith('/api/client-error') &&
    !request.nextUrl.pathname.startsWith('/jogos/vana-trilha/como-jogar') &&
    !request.nextUrl.pathname.startsWith('/jogos/indisponivel') &&
    !request.nextUrl.pathname.startsWith('/embed') &&
    // Deixar de receber convites por email (link assinado, sem sessão)
    !request.nextUrl.pathname.startsWith('/convites/sair') &&
    !request.nextUrl.pathname.startsWith('/api/convites/sair') &&
    // Presenças por QR: os convidados marcam sem conta (a página valida o passe do QR)
    !request.nextUrl.pathname.startsWith('/presenca') &&
    // Convite para uma família: a rota manda para o login com o regresso ao perfil
    !request.nextUrl.pathname.startsWith('/familia/') &&
    // App Vana Local: a API valida a assinatura do PC (sem sessão), a página de
    // ativação manda para o login com o regresso ao código, e clubes.json é público.
    !request.nextUrl.pathname.startsWith('/api/app-local/') &&
    !request.nextUrl.pathname.startsWith('/app-local/') &&
    // App da retrospetiva: troca o código do link pela conta (a rota valida o código)
    !request.nextUrl.pathname.startsWith('/api/retro-app/') &&
    // Descarregar a app: não precisa de conta
    request.nextUrl.pathname !== '/vana-local' &&
    // Consentimento do OAuth Server (hub nacional): a página manda para o login com o regresso.
    !request.nextUrl.pathname.startsWith('/oauth/') &&
    !request.nextUrl.pathname.startsWith('/api/hub/') &&
    !request.nextUrl.pathname.includes('/present') &&
    request.nextUrl.pathname !== '/jogos'
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // 2. Onboarding Protection
  if (user) {
    const isOnboarding = request.nextUrl.pathname.startsWith('/onboarding')
  const isResetPassword = request.nextUrl.pathname.startsWith('/login/reset-password')

  // If no birth_date and not on onboarding or reset-password, redirect to onboarding
  if ((!profile || !profile.birth_date) && !isOnboarding && !isResetPassword && !request.nextUrl.pathname.startsWith('/embed')) {
       const url = request.nextUrl.clone()
       url.pathname = '/onboarding'
       return withSessionCookies(NextResponse.redirect(url))
    }

    // If birth_date exists and on onboarding, redirect to dashboard
    if (profile?.birth_date && isOnboarding) {
        const url = request.nextUrl.clone()
        url.pathname = '/'
        return withSessionCookies(NextResponse.redirect(url))
    }
  }

  return supabaseResponse
}
