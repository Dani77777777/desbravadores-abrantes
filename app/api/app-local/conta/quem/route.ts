import { NextRequest, NextResponse } from 'next/server'
import { handleWhoAmI } from '@/lib/app-local/accounts'

// App Vana Local: pedido assinado — a ligação ainda vale? E qual é o nome a mostrar?
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await handleWhoAmI(body)
  if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
