# Vana Local — o que o site faz pela app

A app **Vana Local** (repositório `vana-local`, Electron) transforma um PC no anfitrião
dos jogos ao vivo na rede local, sem internet. Esta página descreve a parte do **site**
(a "Parte A" da especificação). A app em si está documentada no repositório dela.

> ## Estado
> **Fase 2 (modo Oficial)**, **Fase 3 (pontos offline, VanaQuest)**, **Fase 4 (VanaCamp)** e o
> **VanaEspada** e o **VanaWords** da fase 5: feitos. O VanaSketch ficou adiado.
> **Fase 6:** sugestões de VanaQuests dos membros e quests do clube partilhadas com a comunidade.

## Descarregar a app
`/vana-local` (público, com entrada no Centro de Jogos) mostra a última versão publicada nas GitHub Releases de
`Dani77777777/vana-local`: num PC com Windows o instalador, num Android o APK, e num iPhone, iPad ou Mac o aviso de que
não há app. O dispositivo vê-se pelo user-agent, no servidor; se não se perceber qual é, mostra os dois ficheiros.
Não há nada a mudar no site quando sai uma versão: aparece em 5 minutos. Código: `lib/app-local/download.ts`.
O Hub Nacional tem a mesma página (`lib/vana-local.ts` no repositório dele).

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

## Pontos dos jogos sem internet (fase 3)
- `POST /api/app-local/resultados` com `{ dados, assinatura }`, em que `dados` =
  `{ tipo: 'resultados', dispositivoId, appVersion, lote }` assinado pela chave do PC.
  Sem verificação de hora (o lote pode ter dias); repetir não faz mal.
- Respostas: `{ estado: 'aplicado' }`, `{ estado: 'ja-aplicado' }` (a app limpa a fila),
  422 `{ estado: 'rejeitado', erro }`, 401/403 (PC desconhecido, revogado ou expirado), 426 (app antiga).
- O lote traz quem jogou (membro `user_id` ou convidado `guest_name` + destinatário/recusa) e
  as respostas (opção, tempo). **O site recalcula tudo** (`utils/app-local-vana-quest.ts`, com
  as regras do jogo ao vivo e o teto por sessão); os totais da app não contam.
- Validações: membros do clube, sem repetidos, respostas só a perguntas da quest e uma por
  pergunta, data não futura. Se falhar, fica em **Lotes rejeitados** com o motivo.
- `app_local_apply_vana_quest()` faz tudo numa transação: lote, sessão (`source = 'local'`,
  hora do jogo), participantes, respostas, `points_log` e "por atribuir".
- **Data e época:** o `points_log` fica com a hora do jogo; se a época dessa data já fechou
  (antes de `ranking_season_start()`), fica com a hora atual e a descrição diz
  "jogado a dd/mm/aaaa". Nunca se mexe numa época fechada.
- Prémios: `utils/vana-quest-awards.ts`, a mesma função que o botão "Atribuir XP e Gold" do site usa.
- **Por atribuir:** convidados que não decidiram; a Gestão sugere o membro de nome mais
  parecido e permite **Atribuir a…** ou **Descartar** (`app_local_assign_unassigned()`).

### VanaCamp (fase 4)
- Só membros (como no site): o lote traz os jogadores com o papel, as ações de cada noite e
  os votos. Sessões de teste e bots são rejeitados (não dão XP/Gold).
- **O site volta a jogar o jogo** (`utils/app-local-vana-camp.ts`): noite a noite
  (`resolveNight`) e voto a voto (`tallyVotes` com o desempate do Diretor), com as regras do
  jogo ao vivo — papéis válidos, só age quem está em jogo e tem o papel certo, profecias com o
  resultado verdadeiro, o Conselheiro não protege a mesma pessoa duas noites, eleição do
  Diretor a bater com os votos. Tem de chegar ao **mesmo vencedor**, no mesmo dia e com as
  mesmas pessoas em jogo; senão o lote é rejeitado.
- Os eventos (morte, salvamento, contagem, vitória) são refeitos pelo site, não os da app.
- Prémios: `utils/vana-camp-awards.ts`, a mesma função do botão "Atribuir XP e Gold".
- `app_local_apply_vana_camp()` grava tudo numa transação: lote, sessão (`source = 'local'`,
  código `local-<id>`, prémios dados), jogadores, noites, votos, eventos e `points_log`.

### VanaEspada (fase 5)
- O pacote leva os versículos **ativos com excerto** (`conteudo['vana-espada']`).
- O lote traz as rondas (versículo + tempo) e cada palpite com o tempo, nunca pontos nem a
  referência certa. O site recalcula (`utils/app-local-vana-espada.ts`) com o `scoreLocate` do
  jogo ao vivo e os versículos da BD; valida membros, convidados e destinatários (como o
  VanaQuest), rondas 0..n-1 com tempo de 20 s a 2 min, um palpite por jogador e ronda, e
  palpites que existem na Bíblia. Versículo apagado no site → lote rejeitado.
- Prémios: `utils/vana-espada-awards.ts`, a mesma função do botão "Atribuir XP e Gold" (teto
  individual). Convidados sem decisão → "Por atribuir".
- `app_local_apply_vana_espada()` grava tudo numa transação: lote, sessão (`source = 'local'`,
  PIN `local`, prémios dados), rondas, jogadores, palpites, `points_log` e por atribuir.

### VanaWords (fase 5)
- O pacote leva o **banco de palavras** (`conteudo['vana-words']`, de `vanawords_word_bank`). Com menos
  de 25 palavras a app usa a lista que vem com o jogo, como o site.
- Só membros (como no site, onde é preciso login); sem bots no modo Oficial.
- O lote traz as equipas (com os Arautos), a grelha (palavra, cor, posição) e cada turno (dica, número
  e as posições confirmadas, por ordem). O site **volta a jogar o jogo** (`utils/app-local-vana-words.ts`)
  com as regras do `submitHint`, `confirmWord` e `passTurn`: grelha 5/5/1 preta/14 neutras, equipas a
  alternar a começar na A, dica de uma palavra que não está no quadro (número de 1 a 5), no máximo N+1
  palavras, o fim de cada turno (neutra, adversária, limite, preta ou passar) e o vencedor. Se não bater
  certo, o lote é rejeitado com o motivo.
- Prémios: `utils/vana-words-awards.ts`, a mesma função do botão "Atribuir XP e Gold" (vitória 100 XP +
  50 Gold, derrota 40 XP + 20 Gold).
- `app_local_apply_vana_words()` grava tudo numa transação: lote, sessão (`source = 'local'`, código
  `local-<id>`, prémios dados), jogadores, grelha, turnos e `points_log`. A app não manda a hora de cada
  palavra: o site reparte-as entre o início e o fim do jogo.

## Contas ligadas a um PC
Qualquer membro pode ligar a conta à app num PC (Comunidade ou Oficial), para a app saber quem é.
Não dá acesso ao modo Oficial nem a pontos.
1. A app gera um par de chaves Ed25519 só para isto e chama `POST /api/app-local/conta/pedir`
   (`{ chavePublica, nomeDispositivo, appVersion }` → `{ codigo, expiraEm, urlLigacao }`).
2. O membro abre `/app-local/ligar?codigo=`, inicia sessão e carrega em **Ligar a minha conta**.
   Só **coordenadores, dirigentes e desbravadores investidos** (sem contas fantasma); os outros
   veem a frase de `appLocalLinkRefusal()`.
3. A app pergunta `GET /api/app-local/conta/estado?codigo=` até `{ estado: 'approved', ligacaoId }`.
4. Depois, pedidos assinados com `dispositivoId = ligacaoId`: `POST /api/app-local/conta/quem`
   (tipo `conta` → `{ nome, cargo }`; 403 se foi desligada ou a conta perdeu a investidura) e
   `POST /api/app-local/conta/desligar` (tipo `conta-desligar`).
5. No **perfil** aparecem os PCs ligados (com **Desligar**) e, para a coordenação, os PCs que ativou
   no modo Oficial (com **Revogar**).

## Fase 6: sugestões de VanaQuests e quests do clube
- **Sugerir:** coordenação, dirigentes e desbravadores investidos (`suggestionRefusal()`), em
  `/jogos/vana-quest/sugerir` (escrever ou carregar o `.vana` da app) ou na app com **Enviar ao clube**
  (`POST /api/app-local/conta/sugerir`, assinado, tipo `sugestao`, `{ quest }`). No máximo 5 por rever por membro.
- **Rever:** Gestão → VanaQuest → **Sugestões dos membros** (coordenação e dirigentes, cargo real). Aprovar corre
  `approve_vana_quest_suggestion()`: quest do clube + XP escolhido (0–500, proposto 50) + aviso ao autor, uma só vez.
  Recusar guarda a nota e avisa o autor.
- **Partilhar:** na lista de quests da Gestão, **Partilhar** marca `shared_with_community`. A app pede
  `POST /api/app-local/conta/quests-do-clube` (assinado, tipo `quests-clube`) e mostra-as em **Do clube**, só com a
  conta ligada a este clube. Na app são jogos da Comunidade: nunca XP nem Gold.

## Ficheiros
- `supabase-migration-app-local.sql` — `app_local_devices`, `app_local_activation_codes`
- `supabase-migration-app-local-resultados.sql` — lotes, por atribuir, `source` nas sessões, funções SQL
- `supabase-migration-app-local-vana-camp.sql` — `app_local_apply_vana_camp()`
- `supabase-migration-app-local-vana-espada.sql` — `app_local_apply_vana_espada()`
- `supabase-migration-app-local-vana-words.sql` — `app_local_apply_vana_words()`
- `supabase-migration-app-local-contas.sql` — `app_local_account_links`, `app_local_link_codes`
- `supabase-migration-vana-quest-sugestoes.sql` — `vana_quest_suggestions`, partilha em `vana_quests`, `approve_vana_quest_suggestion()`
- `utils/vana-quest-suggestions.ts` (com testes) · `lib/vana-quest-suggestions-server.ts` · `lib/actions/vana-quest-suggestions.ts` ·
  `app/jogos/vana-quest/sugerir/page.tsx` · `components/vana-quest/{SuggestQuestForm,MySuggestions,SuggestionsReview}.tsx`
- `lib/app-local/accounts.ts` · `lib/actions/app-local-account.ts` · `app/app-local/ligar/page.tsx` ·
  `components/app-local/LinkAccountForm.tsx` · `app/profile/AppLocalPcs.tsx`
- `utils/app-local-vana-quest.ts`, `utils/vana-quest-awards.ts` (com testes) · `lib/app-local/results.ts`
- `utils/app-local-vana-camp.ts`, `utils/vana-camp-awards.ts` (com testes)
- `utils/app-local-vana-espada.ts`, `utils/vana-espada-awards.ts` (com testes)
- `utils/app-local-vana-words.ts`, `utils/vana-words-awards.ts` (com testes)
- `utils/app-local.ts` (regras puras, com testes) · `types/app-local.ts`
- `lib/app-local/` — `signing.ts`, `server.ts`, `thumbnails.ts`, `club.ts` (com testes)
- `app/api/app-local/*` · `app/app-local/ativar/page.tsx` · `components/app-local/ActivateDeviceForm.tsx`
- `lib/actions/app-local.ts` · `app/admin/components/VanaLocalPanel.tsx` (Gestão → Vana Local)
- `scripts/generate-app-local-key.mjs` · `public/app-local/clubes.json`

## Para pôr a funcionar
1. Correr `supabase-migration-app-local.sql`, depois `supabase-migration-app-local-resultados.sql` e depois
   `supabase-migration-app-local-vana-camp.sql`, `supabase-migration-app-local-vana-espada.sql` e
   `supabase-migration-app-local-vana-words.sql`, `supabase-migration-app-local-contas.sql` e
   `supabase-migration-vana-quest-sugestoes.sql` (depois da das contas) no SQL Editor do Supabase.
2. `node scripts/generate-app-local-key.mjs` e pôr `APP_LOCAL_SIGNING_KEY` no `.env.local` e na Vercel.
   **Não trocar a chave depois**: os PCs ativados exigem sempre a mesma.
3. Deploy.
