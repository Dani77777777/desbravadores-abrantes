import { NextResponse } from 'next/server'
import { CLUBE } from '@/clube.config'

// Informação pública para o Hub Nacional pôr o clube no mapa «Encontra um clube».
// Só o que já está na página de Contactos (sem o grupo de WhatsApp dos membros).
//
// NÃO MUDAR os nomes dos campos nem o endereço da rota: é o que o hub lê em todos os clubes.
export const dynamic = 'force-static'

export function GET() {
  return NextResponse.json({
    versao: 1,
    morada: CLUBE.contactos.morada,
    email: CLUBE.contactos.email,
    instagram: CLUBE.contactos.instagram,
    contactos_path: '/contacts',
  })
}
