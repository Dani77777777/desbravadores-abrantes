import { NextResponse } from 'next/server'
import { CLUB_INFO } from '@/lib/club-info'

// Informação pública para o Hub Nacional pôr o clube no mapa «Encontra um clube».
// Só o que já está na página de Contactos (sem o grupo de WhatsApp dos membros).
export const dynamic = 'force-static'

export function GET() {
  return NextResponse.json({
    versao: 1,
    morada: CLUB_INFO.address,
    email: CLUB_INFO.email,
    instagram: CLUB_INFO.instagram,
    contactos_path: '/contacts',
  })
}
