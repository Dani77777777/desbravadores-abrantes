// Gera a chave Ed25519 que o site usa para assinar o pacote oficial da app Vana Local.
//
//   node scripts/generate-app-local-key.mjs
//
// Copia o valor de APP_LOCAL_SIGNING_KEY para o .env.local e para a Vercel
// (Settings → Environment Variables). Nunca o ponhas no Git.
// ATENÇÃO: trocar a chave depois de haver PCs ativados obriga a ativá-los outra vez
// (a app exige sempre a mesma chave pública do clube).
import { generateKeyPairSync } from 'node:crypto'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64')

console.log(`APP_LOCAL_SIGNING_KEY=${priv}`)
console.log('')
console.log(`Chave pública (aparece em /api/app-local/info): ${pub}`)
