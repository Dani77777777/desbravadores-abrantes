import { NextResponse } from 'next/server'
import { openEntryCode } from '@/lib/retrospetiva-app/entry-code'

/** A app «Retrospetiva em Vídeo» troca aqui o código do link (não tem sessão: quem manda é o código). */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const account = openEntryCode(body?.codigo)
  const headers = { 'Cache-Control': 'no-store' }
  if (!account) return NextResponse.json({ error: 'Código inválido ou fora do prazo.' }, { status: 410, headers })
  return NextResponse.json(account, { headers })
}
