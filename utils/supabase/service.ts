// NÃO MUDAR: este cliente usa a service role, que ignora TODAS as permissões da base de dados.
//   • Só se importa em código de servidor (server actions, route handlers, lib/*-server.ts).
//     Nunca num ficheiro com 'use client' nem num componente do browser.
//   • Quem o usa tem de confirmar primeiro quem está a pedir e se pode.
//   • A chave nunca pode ter um nome começado por NEXT_PUBLIC_.
import { createClient } from '@supabase/supabase-js'

export function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}
