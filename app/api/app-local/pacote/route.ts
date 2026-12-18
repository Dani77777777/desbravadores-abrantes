import { NextRequest, NextResponse } from 'next/server'
import { getSiteUrl } from '@/utils/site-url'
import { handlePackageRequest } from '@/lib/app-local/server'
import { AppLocalConfigError } from '@/lib/app-local/signing'

// App Vana Local: pedido assinado pelo PC → pacote oficial assinado pelo site
// (membros, quests, definições dos jogos, época). Renova a ativação por 30 dias.
export const dynamic = 'force-dynamic'
// As miniaturas das fotos podem demorar uns segundos com muitos membros.
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  try {
    const res = await handlePackageRequest(body, await getSiteUrl())
    if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
    return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof AppLocalConfigError) {
      console.error('Vana Local:', e.message)
      return NextResponse.json({ erro: 'O modo Oficial ainda não está configurado neste site.' }, { status: 503 })
    }
    throw e
  }
}
