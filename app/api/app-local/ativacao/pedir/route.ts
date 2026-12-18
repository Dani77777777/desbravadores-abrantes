import { NextRequest, NextResponse } from 'next/server'
import { getSiteUrl } from '@/utils/site-url'
import { requestActivationCode } from '@/lib/app-local/server'

// App Vana Local: o PC manda a sua chave pública e o nome, e recebe o código curto
// que um coordenador confirma em /app-local/ativar (válido 10 minutos).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const res = await requestActivationCode(body, await getSiteUrl())
  if ('error' in res) return NextResponse.json({ erro: res.error }, { status: res.status })
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
