import { NextRequest, NextResponse } from 'next/server'
import { handleClubQuests } from '@/lib/app-local/accounts'

// App Vana Local: pedido assinado — as VanaQuests partilhadas com a comunidade, só para
// quem tem a conta deste clube ligada ao PC. Na app são jogos da Comunidade (sem pontos).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await handleClubQuests(body)
  if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
