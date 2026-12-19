import { NextRequest, NextResponse } from 'next/server'
import { handleUnlinkFromApp } from '@/lib/app-local/accounts'

// App Vana Local: pedido assinado — "Desligar a conta" na app desliga-a também aqui.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await handleUnlinkFromApp(body)
  if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
