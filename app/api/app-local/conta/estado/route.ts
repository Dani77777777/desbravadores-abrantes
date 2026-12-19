import { NextRequest, NextResponse } from 'next/server'
import { getLinkState } from '@/lib/app-local/accounts'

// App Vana Local: a app pergunta de 3 em 3 segundos se o membro já confirmou.
// O id da ligação sozinho não serve de nada: os pedidos seguintes vão assinados.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const state = await getLinkState(req.nextUrl.searchParams.get('codigo'))
  return NextResponse.json(state, { headers: { 'Cache-Control': 'no-store' } })
}
