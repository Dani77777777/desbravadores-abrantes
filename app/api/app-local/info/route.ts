import { NextResponse } from 'next/server'
import { APP_LOCAL_API_VERSION, APP_LOCAL_MIN_APP_VERSION } from '@/utils/app-local'
import { CLUBE } from '@/clube.config'
import { AppLocalConfigError, sitePublicKey } from '@/lib/app-local/signing'
import type { AppLocalInfo } from '@/types/app-local'

// App Vana Local: quem é este clube e com que chave assina o pacote oficial.
// Público (a app pergunta antes de ativar, e "Outro clube" valida o endereço aqui).
// NÃO MUDAR os nomes dos campos: é o que as apps já instaladas leem.
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const info: AppLocalInfo = {
      app: 'vana-local',
      apiVersion: APP_LOCAL_API_VERSION,
      versaoMinimaApp: APP_LOCAL_MIN_APP_VERSION,
      clube: { id: CLUBE.id, nome: CLUBE.nome },
      chavePublica: sitePublicKey(),
    }
    return NextResponse.json(info, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof AppLocalConfigError) {
      console.error('Vana Local:', e.message)
      return NextResponse.json({ erro: 'O modo Oficial ainda não está configurado neste site.' }, { status: 503 })
    }
    throw e
  }
}
