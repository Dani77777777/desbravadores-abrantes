import { NextRequest, NextResponse } from 'next/server'
import { getSiteUrl } from '@/utils/site-url'
import { requestLinkCode } from '@/lib/app-local/accounts'

// App Vana Local: o PC pede um código curto para o membro ligar a conta dele
// em /app-local/ligar (válido 10 minutos).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await requestLinkCode(body, await getSiteUrl())
  if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
