import { NextRequest, NextResponse } from 'next/server'
import { handleResultsRequest } from '@/lib/app-local/results'

// App Vana Local (fase 3): um jogo oficial feito sem internet, assinado pelo PC.
// O servidor recalcula tudo, recria a sessão e dá os pontos — uma só vez por lote.
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await handleResultsRequest(body)
  if ('error' in res) return NextResponse.json({ erro: res.error, estado: res.estado }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
