import crypto from 'node:crypto'

// Código para a app «Retrospetiva em Vídeo» abrir já com a conta de quem carregou no botão.
//
//   1. O site gera um token de sessão do Supabase (serve uma vez só) e cifra-o neste código.
//   2. O código vai no link que abre a app. Sozinho não serve de nada: só este servidor o decifra.
//   3. A app troca-o aqui (/api/retro-app/entrar), mostra a conta e só então usa o token.
//
// NÃO MUDAR: o token nunca vai à vista no link, porque o link fica visível a outros programas
// do computador. O prazo curto é este ficheiro que o garante (o do Supabase é de cerca de 1 hora).

/** Dá para confirmar a pergunta do browser e esperar que a app arranque num PC lento. */
export const ENTRY_CODE_MS = 2 * 60_000

export type EntryAccount = { userId: string; name: string; email: string; tokenHash: string }

function key() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error('Falta a SUPABASE_SERVICE_ROLE_KEY')
  return Buffer.from(crypto.hkdfSync('sha256', secret, '', 'retrospetiva-app:entrar', 32))
}

export function sealEntryCode(account: EntryAccount, now = Date.now()): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(JSON.stringify({ ...account, exp: now + ENTRY_CODE_MS }), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

/** A conta do código; null se foi mexido, se não é deste site ou se já passou o prazo. */
export function openEntryCode(code: unknown, now = Date.now()): EntryAccount | null {
  if (typeof code !== 'string' || !/^[\w-]{40,2000}$/.test(code)) return null
  const raw = Buffer.from(code, 'base64url')
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 })
    decipher.setAuthTag(raw.subarray(12, 28))
    const { exp, ...account } = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'))
    return typeof exp === 'number' && exp > now ? account : null
  } catch {
    return null
  }
}
