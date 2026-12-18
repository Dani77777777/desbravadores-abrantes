# Vana Local — o que o site faz pela app

A app **Vana Local** (repositório `vana-local`, Electron) transforma um PC no anfitrião
dos jogos ao vivo na rede local, sem internet. Esta página descreve a parte do **site**
(a "Parte A" da especificação). A app em si está documentada no repositório dela.

> ## Estado
> **Fase 2 (modo Oficial, sem pontos):** feita na branch `feature/VanaLocal`.
> **Fase 3 (pontos offline):** por fazer — lotes de resultados assinados, recálculo no
> servidor, "Por atribuir" e "Lotes rejeitados". **Fase 5:** versículos, packs e banco de
> palavras no pacote. **Fase 6:** revisão do conteúdo da comunidade.

## Regras
- A app **nunca** pede nem guarda a palavra-passe da conta do coordenador.
- O pacote só traz o que os jogos precisam: nada de emails, contactos, saldos, loja,
  famílias, histórico, ranking ou admin.
- Só a **coordenação real** ativa, vê e revoga PCs (como o Cofre).
- O servidor **não confia** em totais enviados pela app (fase 3: recalcula tudo).

## Ativação (como o login das smart TVs)
1. A app gera um par de chaves Ed25519 e chama `POST /api/app-local/ativacao/pedir`
   com `{ chavePublica, nomeDispositivo, appVersion }`. Recebe `{ codigo, expiraEm, urlAtivacao }`
   (código `QX7-M4P`, 6 símbolos sem I/O/0/1, válido 10 minutos).
2. Abre no browser `/app-local/ativar?codigo=QX7-M4P`. O coordenador inicia sessão,
   confere o código e o nome do PC e carrega em **Ativar este PC**.
3. A app pergunta de 3 em 3 s `GET /api/app-local/ativacao/estado?codigo=` até receber
   `{ estado: 'approved', dispositivoId }`.

## Pedidos assinados e pacote
- Formato de um pedido da app: `{ dados: "<json>", assinatura: "<base64>" }`, em que `dados`
  tem `tipo`, `dispositivoId`, `emitidoEm` (± 5 minutos da hora do servidor) e `appVersion`.
  A assinatura é da chave privada do PC sobre o texto de `dados`, tal como vai.
- `POST /api/app-local/pacote` devolve `{ dados, assinatura }`: o pacote em JSON canónico
  (chaves ordenadas) assinado com `APP_LOCAL_SIGNING_KEY`. A app verifica a assinatura com
  a chave pública de `GET /api/app-local/info`, guardada na ativação.
- Cada descarga renova a ativação por **30 dias** (também se já tinha expirado). Revogado
  = 403. App abaixo de `APP_LOCAL_MIN_APP_VERSION` = 426.
- Formatos em `types/app-local.ts`. Mudar um formato obriga a subir `APP_LOCAL_API_VERSION`.

| Campo | De onde vem |
|---|---|
| `membros` | `profiles` desbravador/dirigente/coordenador, sem contas de teste nem só com email (`isPackMember`); foto em miniatura 96×96 webp |
| `conteudo['vana-quest']` | `vana_quests` com perguntas (as quests sem perguntas não vão) |
| `jogosAtivos`, `definicoes` | `game_settings` dos 5 jogos da app (sem o VanaCoro) |
| `epoca` | `ranking_season_settings` |
| `ativacao` | o PC, quem o ativou e a nova data de expiração |

## Ficheiros
- `supabase-migration-app-local.sql` — `app_local_devices`, `app_local_activation_codes`
- `utils/app-local.ts` (regras puras, com testes) · `types/app-local.ts`
- `lib/app-local/` — `signing.ts`, `server.ts`, `thumbnails.ts`, `club.ts` (com testes)
- `app/api/app-local/*` · `app/app-local/ativar/page.tsx` · `components/app-local/ActivateDeviceForm.tsx`
- `lib/actions/app-local.ts` · `app/admin/components/VanaLocalPanel.tsx` (Gestão → Vana Local)
- `scripts/generate-app-local-key.mjs` · `public/app-local/clubes.json`

## Para pôr a funcionar
1. Correr `supabase-migration-app-local.sql` no SQL Editor do Supabase.
2. `node scripts/generate-app-local-key.mjs` e pôr `APP_LOCAL_SIGNING_KEY` no `.env.local` e na Vercel.
   **Não trocar a chave depois**: os PCs ativados exigem sempre a mesma.
3. Deploy.
