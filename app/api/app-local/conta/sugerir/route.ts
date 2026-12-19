import { NextRequest, NextResponse } from 'next/server'
import { handleSuggestFromApp } from '@/lib/app-local/accounts'

// App Vana Local: pedido assinado — "Enviar ao clube" manda uma VanaQuest para as sugestões,
// em nome da conta ligada ao PC (só coordenação, dirigentes e desbravadores investidos).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await handleSuggestFromApp(body)
  if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
