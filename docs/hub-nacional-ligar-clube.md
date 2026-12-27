# Ligar um clube ao Hub Nacional (passos manuais no clube)

O hub recebe o XP da época (a ordem fica igual à do Ranking XP), as contagens dos jogos, o nome curto, a classe, se já é investido (depois da migração do VanaDuelo) e, se a coordenação ligar «Enviar fotos ao hub», a foto de perfil. Nunca recebe email.
Nunca guarda Gold: só o passa ao clube novo quando um membro muda de clube e os dois clubes aceitam.
Cada clube mantém os seus dados no seu Supabase.

## Clube que já está ligado ao hub: receber os pontos dos jogos nacionais

Só há uma coisa a fazer, sem mexer no código do site:

1. **SQL Editor** → corre `supabase-migration-hub-jogos-nacionais.sql` (idempotente). Não precisa da loja do hub nem da
   app Vana Local. Nos Açores, troca antes `Europe/Lisbon` por `Atlantic/Azores` no ficheiro.
2. Opcional: corre `supabase-teste-hub-jogos-nacionais.sql`. Faz os testes todos e desfaz tudo no fim.

O token e a ligação ficam os mesmos. Enquanto a migração não correr, nada se perde: o hub guarda os pontos e volta a tentar.
Com o código do site atualizado, os jogos recebidos aparecem em Gestão → Hub Nacional e a Auditoria mostra «Hub Nacional»
como autor; sem ele, os pontos entram na mesma e a Auditoria mostra «Sistema».

## Clube que já está ligado ao hub: receber os pontos do VanaDuelo

O VanaDuelo joga-se na app Vana Local, entre pessoas de vários clubes. Só há uma coisa a fazer, sem mexer no código do site:

1. **SQL Editor** → corre `supabase-migration-hub-vanaduelo.sql` (idempotente). Traz também os pontos dos jogos nacionais:
   quem ainda não correu essa migração não precisa dela. Nos Açores, troca antes `Europe/Lisbon` por `Atlantic/Azores` no ficheiro.
2. Opcional: corre `supabase-teste-hub-vanaduelo.sql`. Faz os testes todos e desfaz tudo no fim.

- O hub passa a saber quem é investido, porque só os investidos e os dirigentes ganham pontos.
- Se voltares a correr as migrações do hub, dos jogos nacionais ou das épocas do ranking, corre esta outra vez a seguir.
- Com o código do site atualizado, Gestão → Hub Nacional mostra um resumo por dia e a Auditoria mostra «Hub Nacional» como
  autor; sem ele, os pontos entram na mesma e a Auditoria mostra «Sistema».

## Clube que já está ligado ao hub: receber os prémios nacionais

Num encontro com vários clubes, o hub pode dar XP a um desbravador ou a um clube que o mereça. Só há uma coisa a fazer:

1. **SQL Editor** → corre `supabase-migration-hub-premios.sql` (idempotente). Não precisa dos jogos nacionais, da loja do hub
   nem da app Vana Local. Nos Açores, troca antes `Europe/Lisbon` por `Atlantic/Azores` no ficheiro.
2. Opcional: corre `supabase-teste-hub-premios.sql`. Faz os testes todos e desfaz tudo no fim.

- Enquanto a migração não correr, nada se perde: o hub guarda os prémios e volta a tentar.
- Se voltares a correr uma das migrações da Auditoria (`-points-security-audit`, `-audit-…`), corre esta outra vez a seguir.
- Com o código do site atualizado, os prémios aparecem em Gestão → Hub Nacional e a Auditoria mostra «Hub Nacional» como
  autor; sem ele, os pontos entram na mesma e a Auditoria mostra «Sistema».

## Clube que já está ligado ao hub: emprestar perguntas ao encontro nacional

1. **SQL Editor** → corre `supabase-migration-hub-perguntas.sql` (idempotente; precisa do VanaCoro). Não tem fuso para trocar.
2. Opcional: corre `supabase-teste-hub-perguntas.sql`. Faz os testes todos e desfaz tudo no fim.
3. Com o código atualizado, em Gestão → VanaCoro cada pergunta pronta passa a ter «Emprestar ao encontro nacional».

## Clube que já está ligado ao hub: mudanças de clube

Um membro pode pedir no hub para mudar de clube e levar o XP e o Gold, sozinho ou com a família. O hub só mostra esta opção
entre clubes que já fizeram estes passos.

1. **SQL Editor** → corre `supabase-migration-hub-transferencias.sql` (idempotente). Precisa de `supabase-migration-hub-vanaduelo.sql`;
   não precisa da loja do hub nem da app Vana Local. Nos Açores, troca antes `Europe/Lisbon` por `Atlantic/Azores` no ficheiro.
2. A seguir, corre `supabase-migration-hub-transferencias-familia.sql` (idempotente): junta os pedidos de uma família num só.
   Não tem fuso para trocar. Sem ela, o clube não aparece no hub para mudanças.
3. Opcional: corre `supabase-teste-hub-transferencias.sql` e `supabase-teste-hub-transferencias-familia.sql`. Fazem os testes
   todos e desfazem tudo no fim.
4. **Só depois** publica o código atualizado do site. Os pedidos aparecem em Gestão → Hub Nacional.

- Se voltares a correr as migrações do hub, do VanaDuelo ou `supabase-migration-classes-and-announcements.sql`, corre estas duas outra vez a seguir, pela mesma ordem.

## 1. Supabase do clube

1. **SQL Editor** → corre `supabase-migration-hub-nacional.sql` (idempotente).
   Para a loja partilhada, corre a seguir `supabase-migration-hub-loja.sql` (precisa da Loja com as
   compras para oferecer). Depois liga «Loja no hub» na Gestão → Hub Nacional e escolhe em cada artigo da Loja
   «Partilhar no Hub Nacional».
   Para receber os pontos dos jogos nacionais e do VanaDuelo, corre `supabase-migration-hub-vanaduelo.sql`; para os prémios
   nacionais, `supabase-migration-hub-premios.sql`.
   Num projeto criado com o `supabase-schema-completo.sql` atual já está tudo: salta para o ponto 2.
2. **Project Settings → JWT Keys** → passa para **chaves assimétricas** (ES256 ou RS256).
   Com a chave HS256 por omissão o OAuth Server não consegue emitir o `id_token`.
3. **Authentication → URL Configuration** → o *Site URL* tem de ser o domínio do site do clube
   (ex.: `https://desbravadoresabrantes.pt`). O caminho de autorização é relativo a ele.
4. **Authentication → OAuth Server** → ativar **OAuth 2.1 server capabilities**.
   - *Authorization Path*: `/oauth/consent`
   - *Allow dynamic OAuth apps*: **desligado**.
5. **Authentication → OAuth Apps → Add a new client**:
   - Nome: `Hub Nacional dos Desbravadores`
   - Redirect URIs: `https://<dominio-do-hub>/api/auth/callback/<slug-do-clube>` (exato, sem wildcards)
   - Client type: **Confidential**; método de autenticação: `client_secret_post`
   - Guarda o **client_id** e o **client_secret** (o secret só aparece uma vez).
6. **Settings → API Keys** → copia a chave **publishable** (é pública; o hub precisa dela para chamar o RPC).

## 2. Site do clube (admin)

1. Gestão → **Hub Nacional** (só coordenação real).
2. Confirma o *Nome do clube no hub*.
3. **Gerar token** e copia-o (só aparece uma vez). Gerar outro revoga o anterior; também se pode revogar.

## 3. No hub

Depois de o super-admin aprovar o pedido de adesão, o guia do clube pede:
`client_id`, `client_secret`, URL do Supabase, chave publishable e o token do hub.

Depois da primeira sincronização (até 1 hora), o site do clube passa a mostrar o Desbravadores Portugal na página principal e no
rodapé, e a posição nacional no Ranking XP. Desaparecem se o token for revogado ou se o hub deixar de o usar durante 3 dias.

## Pontos dos jogos nacionais

- O líder do clube escolhe a percentagem no hub (10% a 150%); se ninguém decidir em 7 dias, entra a 100%.
- O hub entrega os valores finais com `hub_receber_pontos(token, lote)`. O site não pede outra aprovação: **quem tiver o
  token pode dar pontos**. Se houver suspeita de que alguém o viu, revoga-o e gera outro na Gestão → Hub Nacional.
- As campanhas e os multiplicadores do clube não se aplicam. O mesmo jogo nunca entra duas vezes.
- Contam na época em que o jogo foi jogado; se essa época já fechou, contam na atual e a descrição diz a data do jogo.
- Um engano corrige-se na Auditoria do clube: depois de entregues, o hub já não os altera.

## Prémios nacionais

- Quem dá os prémios é só o super-admin do hub, a inscritos num evento: 50, 100 ou 150 XP, nunca Gold. Não há percentagem do
  líder e o valor é igual para todos os clubes.
- Num prémio de clube, cada participante recebe o mesmo valor.
- Entram por `hub_receber_premio(token, premio)`. O mesmo prémio nunca entra duas vezes, as campanhas do clube não se aplicam e
  o site recusa mais de 300 XP por pessoa em cada prémio.
- Um engano corrige-se na Auditoria do clube: depois de entregues, o hub já não os altera.

## Pontos do VanaDuelo

- Quem decide é o hub: quem ganha, os valores (iguais para todos os clubes) e os limites por dia. Não há percentagem do líder.
- Entram pela mesma função dos jogos nacionais, com as mesmas garantias: cada jogo só entra uma vez e conta na época certa.
- Quem muda de classe perde normalmente a investidura, e só volta a ganhar pontos no VanaDuelo depois de ser investido outra vez.

## Mudanças de clube

- Decide a coordenação real de cada clube, no seu próprio site. Ninguém decide o seu pedido. O token do hub sozinho não cria
  pontos: sem o pedido aceite na Gestão, o site recusa.
- **Sair:** encomendas por pagar ou por entregar, Gold negativo e dinheiro do clube em mão têm de ficar resolvidos. Quotas em
  atraso e família só avisam. É obrigatório confirmar que se falou com os pais ou responsáveis.
- **Entrar:** a coordenação vê o XP original e o convertido, o nível, o Gold e quanto ele vale em euros na loja. Se a pessoa
  ligar uma conta com outro nome, a coordenação confirma primeiro que é a mesma.
- **Família:** um adulto pode levar as crianças da sua família no mesmo pedido. É um só cartão e uma só decisão; se uma pessoa
  não puder sair ou entrar, não muda ninguém. No clube novo, o adulto cria primeiro os perfis das crianças em Perfil → Família.
- Com um pedido aberto, a pessoa não transfere nem recebe Gold de outros membros.
- A conta antiga fica arquivada: o histórico não se apaga, mas já não ganha pontos nem aparece nas listas. Está em
  Gestão → Membros → «Mudaram de clube», e reabre se a pessoa voltar.
- Funções do hub: `hub_transferencia_pedir`, `_resumo` e `_sair` no clube antigo; `_propor`, `_ligar` e `_entrar` no novo;
  `hub_transferencias_estado`, `_cancelar` e `_desfazer` nos dois. Todas se podem repetir sem dar pontos duas vezes.
- O hub usa as versões de grupo destas funções, também para quem muda sozinho, e só fala de mudanças com sites na versão 2
  (`hub_transferencias_estado` devolve `versao`).

## Perguntas emprestadas ao encontro nacional

- Por omissão não se empresta nada: a coordenação escolhe uma a uma. As de teste («[Teste] …») nunca saem.
- Só sai o quadro final (pergunta, número de pessoas, respostas do quadro e pontos), nunca as respostas de cada um.
- `hub_perguntas_prontas(token)`, `hub_reservar_perguntas(token, ids, evento, nome)`,
  `hub_libertar_perguntas(token, ids, evento)` e `hub_perguntas_jogadas(token, ids, evento)`. Todas se podem repetir.
- Reservada, uma pergunta não se joga no clube, não se descongela nem se apaga (a base de dados recusa). Se o encontro
  não a usar, o hub liberta-a; se a usar, fica «Jogada» também no clube.

## Scopes e privacidade

- O hub deve pedir só `openid` (o identificador `sub` = id do utilizador). `profile` enviaria nome e foto.
- Cada membro pode sair do ranking nacional em **Perfil → Ranking nacional**.
- Entram desbravadores e dirigentes (cargo real), os mesmos do Ranking XP do site, sem contas de teste.
  Coordenadores só aparecem em `lideres` (id + papel) para poderem pedir acesso de líder.
