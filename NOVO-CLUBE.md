# Montar o site para outro clube

Guia para quem vai criar (ou manter) uma cópia desta plataforma para outro clube de Desbravadores. O código serve para qualquer clube: o que é próprio de cada um está quase todo em **[`clube.config.ts`](clube.config.ts)**.

> [!IMPORTANT]
> Cada clube tem **o seu** projeto Supabase, **o seu** projeto Vercel e **as suas** chaves. Nunca se reutilizam o `.env.local`, as chaves VAPID, a service role nem os dados de Abrantes.

**Avisos no código.** Procurar no editor (Ctrl+Shift+F):

| Aviso | Quer dizer |
| :--- | :--- |
| `CLUBE NOVO:` | muda-se ao montar o site para outro clube |
| `NÃO MUDAR` | parece simples de mudar, mas parte alguma coisa; o comentário diz o quê |

**Passos:**
1. [Copiar o repositório](#1-copiar-o-repositório)
2. [Mudar o que é do clube](#2-mudar-o-que-é-do-clube)
3. [Criar a base de dados](#3-criar-a-base-de-dados)
4. [Configurar o Supabase](#4-configurar-o-supabase)
5. [Publicar na Vercel](#5-publicar-na-vercel)
6. [Primeiros passos no site](#6-primeiros-passos-no-site)
7. [Ligar ao Hub Nacional](#7-ligar-ao-hub-nacional)
8. [Verificação final](#8-verificação-final)

Para o dia a dia, depois de montado: [o que não se deve mudar sem cuidado](#9-o-que-não-se-deve-mudar-sem-cuidado) e [receber novidades de Abrantes](#10-receber-novidades-de-abrantes).

---

## 1. Copiar o repositório

- Precisa de **Node.js 20+** e do **[Bun](https://bun.sh)** (os testes correm com `bun test`).
- Criar um repositório novo (ex.: `desbravadores-angra`) a partir deste. Pode ser uma cópia com o histórico ou só com o estado atual.
- **Não copiar:** `.env.local`, `.vercel/`, `.next/`, `node_modules/`, `graphify-out/` (já estão no `.gitignore`).
- Na raiz há ficheiros só de Abrantes que podem ser apagados na cópia: `Musica-Reel-Anilha-24s.mp3`, `Aventura, Amizade e Fé.mp3`, `VanaWords-handoff.zip`.
- O submódulo `vendor/pt-br` só é preciso para voltar a gerar a lista de palavras do VANTUR (`npm run words`).

```bash
npm install
```

---

## 2. Mudar o que é do clube

### 2.1 `clube.config.ts`
Abrir [`clube.config.ts`](clube.config.ts) e preencher tudo o que diz `CLUBE NOVO`. Cada campo tem a explicação ao lado:

- terra (e a preposição: «de Abrantes», «do Porto»), de onde saem todos os nomes do clube;
- endereço do site e código da Google Search Console;
- contactos (página de Contactos e mapa do Hub Nacional);
- centro do mapa e **fuso horário** (ver 2.3);
- domínio dos perfis de criança: decide-se **antes** de criar o primeiro e depois já não se muda;
- imagens;
- texto «O nosso clube» da página principal.

O site inteiro lê daqui: páginas, barra de navegação, login, emails dos convites, projetores, imagens de partilha, relatório e Excel do Cofre.

### 2.2 Ficheiros que se mudam à mão
Estes não conseguem ler o `clube.config.ts`:

| Ficheiro | O que mudar |
| :--- | :--- |
| `supabase-schema-completo.sql` | fuso e nome no hub (ver 2.3), **antes de o correr** |
| `public/manifest.json` | `name`, `short_name` e `description` da app instalável |
| `public/sw.js` | título por omissão das notificações (`const title`) |
| `public/app-local/clubes.json` | `id`, `nome` e `site`, iguais aos do `clube.config.ts`. A app Vana Local traz a lista do site de **Abrantes**: pedir para acrescentarem lá o clube novo |
| `supabase/templates/email-change.html` e `magic-link.html` | nome do clube, 3 sítios em cada |
| `package.json` (`name`), `README.md` | nome do projeto (não afeta o site) |

Para saber o que falta:
```bash
bun test clube.config.test.ts
```
O teste compara estes ficheiros com o `clube.config.ts` e diz qual ficou por mudar. Só não verifica o `package.json` e o `README.md`.

### 2.3 Base de dados: fuso horário e nome no hub
O «dia do clube» (prémios diários, jogos a solo, rankings semanais, Cofre) é calculado no site **e** na base de dados, e os dois têm de usar o mesmo fuso. Continente e Madeira: `Europe/Lisbon`, não é preciso mudar nada. **Açores: `Atlantic/Azores`** (uma hora a menos). Se ficar como está, os jogos diários mudam de dia às 23:00 de Angra.

1. Em `clube.config.ts`: `fuso: 'Atlantic/Azores'`.
2. No SQL, **antes de o correr** (Git Bash):
   ```bash
   sed -i 's#Europe/Lisbon#Atlantic/Azores#g' supabase-schema-completo.sql
   ```
3. No mesmo ficheiro, procurar `club_name text NOT NULL DEFAULT` e trocar `'Desbravadores de Abrantes'` pelo nome do clube. Depois de montado, muda-se em Gestão → Hub Nacional.

> [!WARNING]
> As migrações (`supabase-migration-*.sql`) que se corram **depois** também trazem `Europe/Lisbon`: nos Açores troca-se o fuso em cada ficheiro antes de o correr.

Só nos Açores:
- **29 testes passam a falhar** e isso não é avaria: estão escritos com horas de Lisboa. São os de `components/festividades`, `components/natal`, `utils/game-analytics`, `utils/hub-vanaduelo`, `utils/ja-link`, `utils/ranking-seasons`, `utils/vana-arca` e `utils/vana-coro/schedule`. O repositório de Angra já os tem acertados.
- `lisbonLocalToDate` (`utils/vana-arca.ts`) só trata bem as horas que não existem ou se repetem, na mudança da hora, com o fuso de Lisboa. Usar a versão do repositório de Angra.

### 2.4 Imagens
Substituir em `public/images/` mantendo **os mesmos nomes de ficheiro**:

| Ficheiro | Onde aparece |
| :--- | :--- |
| `Logo Desbravadores.png` | logo do site, projetores, QR impressos e imagens de partilha (só se o clube usar outro logo) |
| `desbravadores todos 2.jpg` | foto do grupo na página principal e no login |
| `perfil.jpg` | ícone do separador e da app instalada, logo do clube nos jogos oficiais da app Vana Local. **Não apagar** |
| `desbravadores.png` | ícone das notificações push (`public/sw.js`). **Não apagar** |
| `vanatrilha-anuncio.png` | imagem que aparece ao partilhar o link de «Como jogar o VanaTrilha». Tem o endereço de Abrantes desenhado: refazer, ou tirar a imagem em `app/jogos/vana-trilha/como-jogar/page.tsx` |

Trocar também o `app/favicon.ico`. Podem ser apagados, porque o código não os usa: `desbravadores todos.jpeg`, `vanatrilha-anuncio-stories.png` e `public/icon.png`. Os logos dos jogos servem para qualquer clube.

### 2.5 Conteúdos regionais
- **VanaSentinela** é sobre as pregações do Evangelista Jefferson Araújo nas igrejas do distrito de Santarém. O mais simples é **escondê-lo** em Gestão → Jogos. Para o usar, criar packs próprios (um `.json` em `utils/vana-sentinela/packs/`, registado em `packs.ts`, com a etiqueta em `utils/game-analytics.ts`) e mudar a descrição em `app/jogos/vana-sentinela/page.tsx`.
- **Agenda JA** (`utils/ja-agenda.ts`) lê a agenda nacional da Juventude Adventista. Serve para qualquer clube da UPASD; nos Açores, confirmar que os eventos aparecem no dia certo.
- **Notificações push:** definir o segredo `VAPID_EMAIL` (ponto 4.5). Sem ele, `supabase/functions/send-push/index.ts` usa um email de Abrantes.

### 2.6 O que NÃO é preciso mudar
- Secções (Rebentos, Tições, Exploradores, Companheiros, Embaixadores, Líderes), papéis, pontos e regras: são os da UPASD e estão na base de dados.
- Os jogos, os bancos de perguntas, versículos, packs do VanaSketch e a Pergunta da Semana.
- As funções com `lisbon` no nome (`lisbonDateString`…): usam o fuso do `clube.config.ts`, seja qual for.
- Os testes que falam em «abrantes» no VanaSentinela e em `utils/game-analytics.test.ts`: é o nome do pack.

Para confirmar que não ficou nada para trás:
```bash
grep -rniE "abrantes" clube.config.ts app components lib utils public supabase/functions supabase/templates --include=*.ts --include=*.tsx --include=*.json --include=*.js --include=*.html
```
É normal sobrarem os do VanaSentinela, um comentário em `app/contacts/page.tsx` e o email de reserva do `send-push`.

---

## 3. Criar a base de dados

1. Criar um projeto novo no [Supabase](https://supabase.com/dashboard) (região da UE, ex.: Frankfurt ou Londres).
2. Confirmar que o SQL já tem o fuso e o nome do clube novo ([ponto 2.3](#23-base-de-dados-fuso-horário-e-nome-no-hub)): `bun test clube.config.test.ts`.
3. SQL Editor → colar `supabase-schema-completo.sql` → **Run**. Cria tudo numa só transação: tabelas, funções, RLS, permissões, os buckets `imagens` e `cofre-comprovativos`, Realtime, o trigger que cria o perfil no registo e os dados iniciais dos jogos. Não traz nenhum dado de Abrantes (membros, eventos, pontos, produtos).

> [!WARNING]
> Se depois disso entrar uma migração nova neste repositório (`supabase-migration-*.sql`), corre-se também no projeto do clube novo. Ver a ordem das migrações no `README.md`. Nos Açores, trocar primeiro `Europe/Lisbon` por `Atlantic/Azores` em cada ficheiro.

---

## 4. Configurar o Supabase

1. **Authentication → URL Configuration:** Site URL = o endereço do site novo; Redirect URLs = `<site>/auth/callback`.
2. **Authentication → Providers → Email:** manter a confirmação de email ligada. Não ligar Google nem outros logins sociais (o site não os usa).
3. **Authentication → Email Templates** (mudar só o ficheiro não muda os emails): colar `supabase/templates/magic-link.html` ("Magic Link") e `email-change.html` ("Change Email Address"), já com o nome do clube novo.
4. **Authentication → SMTP (recomendado):** usar o Gmail do clube novo, para os emails não saírem do remetente genérico do Supabase (que tem limite baixo).
5. **Notificações push:**
   ```bash
   npx web-push generate-vapid-keys
   ```
   ```bash
   supabase functions deploy send-push --project-ref <ref-do-projeto-novo>
   ```
   ```bash
   supabase secrets set --project-ref <ref-do-projeto-novo> VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_EMAIL=...
   ```
   Depois, **Database → Webhooks → Create:** tabela `public.announcements`, evento `INSERT`, tipo Supabase Edge Functions, função `send-push`.

---

## 5. Publicar na Vercel

1. Importar o repositório novo num projeto Vercel novo.
2. Variáveis de ambiente (Production e Preview). O modelo comentado está em `.env.example`; no computador copia-se para `.env.local`:

| Variável | Valor |
| :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto Supabase novo |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key do projeto novo |
| `SUPABASE_SERVICE_ROLE_KEY` | service role do projeto novo |
| `NEXT_PUBLIC_SITE_URL` | endereço do site novo, o mesmo de `SITE_URL` em `clube.config.ts` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | a chave VAPID pública **nova** do ponto 4.5 (a privada fica só nos segredos do Supabase; o site não a usa) |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Gmail do clube novo (palavra-passe de aplicação, com verificação em 2 passos) |
| `VANACORO_AI_API_KEY` | opcional, chave do Groq (ou outra API compatível com OpenAI) para o VanaCoro |
| `PERGUNTAS_IP_SALT` | opcional, texto aleatório |
| `APP_LOCAL_SIGNING_KEY` | opcional, só para a app Vana Local: uma chave **nova** gerada com `node scripts/generate-app-local-key.mjs` |

3. Se houver domínio próprio, ligá-lo na Vercel e atualizar `clube.config.ts` (`SITE_URL`), `public/app-local/clubes.json`, `NEXT_PUBLIC_SITE_URL` e as URLs do Supabase (ponto 4.1).

---

## 6. Primeiros passos no site

1. Criar a conta do responsável no site e fazer o onboarding.
2. No SQL Editor, promovê-la a coordenador (comando da secção 5.2 no fim de `supabase-schema-completo.sql`):
   ```sql
   BEGIN;
   SELECT set_config('app.allow_role_change', 'on', true);
   UPDATE public.profiles SET role = 'coordenador'
    WHERE id = (SELECT id FROM auth.users WHERE email = '<email-da-conta>');
   COMMIT;
   ```
3. No painel `/admin`:
   - **Membros:** nomear dirigentes (com a secção) e ajudantes, à medida que os membros se registam.
   - **Jogos:** escolher que jogos ficam ativos (desativar o VanaSentinela se não houver packs próprios). O VanaArca nasce escondido e só para a liderança: ao abri-lo a todos, correr uma vez o `UPDATE … launched_at = now()` do fim de `supabase-setup-vana-arca.sql` para a primeira semana do ranking não contar as partidas de teste.
   - **Loja:** criar os produtos e rever a taxa do Gold.
   - **Cofre:** cada coordenador regista a contagem inicial do dinheiro do clube que já tem.
   - **Eventos:** criar os primeiros eventos.
   - Pergunta da Semana (`/admin/vana-coro`): gerar um link de convite novo e agendar a fila de perguntas.

---

## 7. Ligar ao Hub Nacional

Opcional, e pode fazer-se mais tarde. O [Hub Nacional](docs/hub-nacional-ligar-clube.md) junta o ranking, a loja partilhada e os jogos dos vários núcleos.

- O SQL do hub (ranking, loja, pontos dos jogos nacionais e do VanaDuelo, prémios nacionais e mudanças de clube) já vem no `supabase-schema-completo.sql`: num projeto novo **não** se corre mais nada.
- O resto (chaves assimétricas, OAuth Server, token do hub) está passo a passo em [`docs/hub-nacional-ligar-clube.md`](docs/hub-nacional-ligar-clube.md), a partir do ponto 2 do Supabase.
- Confirmar em Gestão → **Hub Nacional** que o *Nome do clube no hub* é o do clube novo (ponto 2.3).
- A secção do Desbravadores Portugal na página principal, o link no rodapé e a posição nacional no ranking aparecem sozinhos quando o hub sincronizar pela primeira vez (até 1 hora). Sem ligação ao hub não aparecem, e não é preciso apagar nada.
- Na primeira época, o clube só pode receber membros de outros clubes se não tiver pontos lançados com datas de anos anteriores. Se tiver, a Gestão avisa e as entradas esperam pelo fecho da época.

---

## 8. Verificação final

- [ ] `bun test clube.config.test.ts` passa sem falhas e o `grep` do ponto 2.6 só encontra o que é normal.
- [ ] Registo com um email novo: chega o email de confirmação, o link volta ao site e o onboarding cria o perfil na classe certa.
- [ ] O primeiro coordenador vê todas as abas do `/admin`.
- [ ] Um comunicado de teste chega como notificação push a um telemóvel subscrito, com ícone.
- [ ] O separador do browser e a app instalada mostram o ícone do clube.
- [ ] Um evento com local mostra o mapa no sítio certo.
- [ ] Gestão → Hub Nacional mostra o nome do clube novo e nenhum aviso de migração em falta.
- [ ] Um jogo diário (ex.: VanaCódigo) paga o prémio e bloqueia até à meia-noite local.

```bash
npx tsc --noEmit
```

```bash
bun test
```

```bash
npm run build
```

O `npm run lint` já dá centenas de avisos e erros antigos, que não impedem a publicação: interessa é não acrescentar novos.

---

## 9. O que não se deve mudar sem cuidado

Cada um destes sítios tem um comentário `NÃO MUDAR` com a explicação.

| O quê | Onde | O que parte |
| :--- | :--- | :--- |
| Contas repetidas no código e no SQL (prémios, quotas, descontos, Cofre, ranking) | procurar por «sem mudar o SQL» | o site mostra um valor e a base de dados grava outro |
| Permissões (`POLICY`, `GRANT`, `REVOKE`) | ficheiros `supabase-*.sql` | expõe dados de menores. São elas que protegem, não o que o site mostra ou esconde |
| Cliente com a service role | `utils/supabase/service.ts` | ignora todas as permissões; nunca no browser |
| Lista de páginas públicas | `utils/supabase/middleware.ts` | convidados, projetores e QR codes ficam presos no login |
| `id` e `href` dos jogos | `utils/games.ts` | perde-se a ligação às definições, às estatísticas e aos links partilhados |
| Chaves das secções (`rebentos`, `ticoes`…) | `utils/permissions.ts` e base de dados | são valores fixos da base de dados |
| Motor do VanaArca | `utils/vana-arca.ts` | o servidor volta a jogar a partida e recusa as honestas |
| Listas do VanaCódigo | `utils/vana-codigo/word-bank.ts` | muda o desafio de hoje a meio do dia |
| `utils/vantur-word-list.ts` | gerado por `npm run words` | o que se escrever à mão perde-se |
| Formato das respostas de `/api/hub/*` e `/api/app-local/*` | `app/api/` | o hub e as apps já instaladas deixam de perceber o site |
| Domínio dos perfis de criança, `id` do clube | `clube.config.ts` | perfis antigos e PCs ativados deixam de ser reconhecidos |
| Chaves VAPID, `APP_LOCAL_SIGNING_KEY`, service role | Vercel e Supabase | notificações, PCs ativados e links dos emails antigos deixam de funcionar |
| Bloqueio da tradução automática | `app/layout.tsx` | os ecrãs dos jogos dão erro a meio |

Regras ao trabalhar no código:
- **Base de dados:** nunca correr o `supabase-schema-completo.sql` numa base com dados. Cada mudança é um ficheiro `supabase-migration-*.sql`, corrido à mão e depois junto ao ficheiro completo (regras no `README.md`).
- **Migração primeiro, site depois:** quando uma mudança traz os dois, corre-se o SQL antes de publicar o código.
- **Texto ou dado do clube novo:** vai para o `clube.config.ts`, nunca escrito numa página.
- **Datas:** `timeZone: CLUBE.fuso`, nunca um fuso escrito à mão (o teste recusa).

---

## 10. Receber novidades de Abrantes

As cópias são repositórios separados: nada passa sozinho de um clube para o outro.

1. Trazer o código novo **sem** substituir os ficheiros do clube: `clube.config.ts`, os do ponto 2.2 e as imagens.
2. Correr as migrações novas pela ordem do `README.md` (nos Açores, trocar o fuso em cada uma).
3. `bun test clube.config.test.ts` para confirmar que nenhum ficheiro voltou a ser o de Abrantes.
4. Publicar.
