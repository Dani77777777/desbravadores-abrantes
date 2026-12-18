import { NextRequest, NextResponse } from 'next/server'
import { getActivationState } from '@/lib/app-local/server'

// App Vana Local: a app pergunta de 3 em 3 segundos se o código já foi confirmado.
// O id do dispositivo sozinho não serve de nada: os pedidos seguintes vão assinados
// com a chave privada do PC.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const state = await getActivationState(req.nextUrl.searchParams.get('codigo'))
  return NextResponse.json(state, { headers: { 'Cache-Control': 'no-store' } })
}
