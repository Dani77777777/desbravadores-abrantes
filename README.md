# 🏕️ Clube de Desbravadores de Abrantes

Plataforma *mobile-first* de gamificação e gestão do **Clube de Desbravadores de Abrantes** (UPASD Portugal). Os membros ganham **XP** e **Gold** por participarem nas atividades; a liderança gere membros, famílias, eventos, presenças, loja e comunicados, tem ferramentas para o projetor do clube e uma coleção de **10 jogos** feitos de raiz.

**Aventura • Amizade • Fé**

> [!TIP]
> **Vais mexer no código?** O nome, os contactos, o endereço, o fuso e as imagens do clube estão em [`clube.config.ts`](clube.config.ts). No código, `NÃO MUDAR` marca o que parte alguma coisa e `CLUBE NOVO:` o que se muda noutro clube. Ver [o que não se deve mudar sem cuidado](NOVO-CLUBE.md#9-o-que-não-se-deve-mudar-sem-cuidado).

---

## Índice

1. [Visão geral](#-visão-geral)
2. [Funcionalidades para os membros](#-funcionalidades-para-os-membros)
3. [Funcionalidades para a liderança](#️-funcionalidades-para-a-liderança)
4. [Jogos](#-jogos)
5. [Pontos: XP e Gold](#-pontos-xp-e-gold)
6. [Papéis, secções e permissões](#-papéis-secções-e-permissões)
7. [Stack](#️-stack)
8. [Instalação](#-instalação)
9. [Base de dados](#️-base-de-dados)
10. [Estrutura do código e rotas](#-estrutura-do-código-e-rotas)
11. [Convenções](#-convenções)

---

## 🌟 Visão geral

| | |
| :--- | :--- |
| **Quem usa** | Desbravadores, as suas famílias, dirigentes e coordenação do clube; visitantes e convidados em partes públicas (loja, alguns jogos, inquéritos embutidos, presenças por QR). |
| **O que faz** | Progressão com XP/Gold e ranking, eventos com confirmação de presença, presenças por QR, comunicados com push, tarefas, inquéritos, loja com desconto em Gold, ferramentas de projetor (sorteio, equipas, cronómetro, tendas e boleias, ecrã do clube) e jogos ao vivo e diários. |
| **Como está feito** | Next.js 16 (App Router, React 19) + Supabase (Auth, Postgres com RLS, Realtime, Storage, Edge Functions), alojado no plano gratuito da Vercel e do Supabase. |
| **Segurança** | Todas as permissões vivem na base de dados (RLS + RPCs `SECURITY DEFINER`); todos os pontos passam por um registo único auditável (`points_log`); os segredos dos jogos nunca vão para o realtime. |

---

## 🎒 Funcionalidades para os membros

### Conta, perfil e família
- **Registo e entrada** com email e palavra-passe (não há login com Google). O registo passa sempre pela verificação de email; `/login/reset-password` recupera a palavra-passe.
- **Onboarding** (`/onboarding`): nome, foto, data de nascimento (define a classe inicial) e sexo (obrigatório e fixo; só a coordenação o corrige).
- **Perfil** (`/profile`): dados pessoais, avatar, histórico de compras da loja, progresso no VanaTrilha, transferências de Gold e **apagar a conta** com um código enviado por email. Quem sai pode **deixar o XP e o Gold a outro membro** (fica no histórico como "Herança de …"); a coordenação tem a mesma opção ao apagar um membro.
- **Transferir Gold** a outro membro, para incentivar a cooperação (RPC `transfer_gold`, fica no histórico).
- **Histórico de pontos** (`/points-history`): todos os movimentos de XP e Gold do membro.
- **A minha família**: uma pessoa é **Adulto** ou **Criança**.
  - Os adultos criam a família, criam perfis de criança (sem email) e convidam outras contas por código/link (`/familia/CÓDIGO`, 48 h, uma utilização).
  - **Todos os adultos da família entram nas contas de todas as crianças** (troca de sessão real na Navbar, com "Voltar para…" por cookie assinado durante 12 h). As crianças não entram nas contas dos adultos.
  - Adulto/Criança segue a idade (18+), mas só a coordenação o muda à mão. A coordenação vê e corrige todas as famílias em Membros → Famílias do clube.
- **Conta de pai/mãe** (`lib/parent-account.ts`, tabela `parent_account_requests`): para quando uma criança se registou com o email de um adulto, que por isso não consegue criar conta.
  - A coordenação real faz o pedido em Membros → Gerir → Conta e escolhe se o adulto fica isento de quotas. No Painel da criança aparece um cartão.
  - O adulto preenche os dados, escolhe a palavra-passe e confirma um código enviado para esse email. O email passa para a conta nova dele; a criança mantém a conta (XP, Gold, histórico, palavra-passe) e fica na família dele, sem email ou com um próprio.
  - Se um passo falhar, tudo volta ao que estava e o pedido continua ativo.

### Painel do membro (`/`)
- Nível, XP, Gold e medalha de investidura.
- **Calendário de eventos** do clube + **Agenda JA** (eventos nacionais da Juventude Adventista, lidos do site público e filtrados pela secção pessoal; a inscrição é sempre feita pelo próprio no site da JA).
- Aviso "**N eventos à espera da tua resposta**".
- Comunicados (com estado lido), tarefas, inquéritos abertos e a **Pergunta da Semana**.
- **A minha tenda / o meu carro** quando a liderança publica um plano de Tendas e boleias, com o mapa do ponto de encontro.
- Introdução de **códigos** de pontos.
- Para visitantes sem conta, a mesma rota mostra a landing page com os próximos eventos e os jogos públicos.

### Eventos
- Detalhe de cada evento com local num **mapa** (Leaflet + OpenStreetMap, botões Google Maps / Waze / "Como chegar") ou **evento online** (o link só aparece a membros; o `anon` nem tem permissão de leitura da coluna `online_url`).
- **Confirmação de presença (RSVP)**: "Vou / Não vou" nos eventos que a pedem, com prazo opcional. A resposta não é presença: a liderança valida depois.
- **Convites por email** para membros por investir, com link direto para o evento (`/?evento=<id>`) e "deixar de receber" de um clique (HMAC).
- **Presenças por QR** (`/presenca/[evento]`): o projetor mostra um QR que muda a cada 30 s; quem o lê fica marcado no rascunho das presenças (até 10 min depois do início = presente, depois = atrasado). Um adulto marca-se a si e às crianças da família ("Quem está aqui?"). Visitas escrevem só o nome e são apagadas quando as presenças são finalizadas (fica só o número, por RGPD).

### Comunicados, tarefas, sugestões e inquéritos
- **Comunicados** para todos, uma secção, um papel ou membros específicos; os destinatários ficam gravados no envio e cada um tem estado lido.
- **Notificações push** (Web Push + Service Worker, também em iOS com a app instalada como PWA) sempre que há um comunicado.
- **Tarefas** com recompensa em XP/Gold: o membro conclui, a liderança aprova.
- **Caixa de sugestões** (`/suggestions`): ideias e críticas à liderança, que pode premiar uma boa sugestão.
- **Inquéritos** de escolha múltipla com recompensa por opção, resultados ao vivo opcionais, voto definitivo ou alterável até ao prazo, e resultados visíveis até 3 dias depois. Têm um **embed público** (`/embed/inquerito/[id]`, com `?qr=1`) para o Canva ou o projetor.
- **Pergunta da Semana** (`/perguntas`): uma pergunta aberta por semana, até 3 respostas por pessoa, para membros (com 5 XP) e convidados por link de convite do clube (`/perguntas/[token]`). As respostas alimentam um jogo ao vivo.

### QR codes de pontos
- Códigos criados pela liderança e impressos em A4/A5. Três tipos: **resgate automático**, **manual** e **pergunta** (só dá pontos com a resposta certa).
- Cada membro usa cada código uma vez; limite global opcional. Entrada pela câmara (`/codes/[code]`) ou escrevendo o código no Painel. Os pontos são dados só pelo servidor.

### Leaderboard e loja
- **Ranking** público (`/leaderboard`) por **XP da época** (`profiles.season_xp`); os ajudantes continuam no ranking. Contas com "teste" no nome ou que ainda só têm o email ficam de fora (`is_hidden_from_ranking`), mas aparecem nos Membros do admin. Top Global = XP da época + Gold da época; Ranking Gold = Gold da época (`season_gold`: todo o Gold que entrou e saiu na época — ganhos, loja, transferências, heranças — por isso pode ficar negativo). O saldo de Gold para a loja não muda.
- **Épocas anuais:** a 1 de janeiro às 00:00 (Lisboa) a época fecha sozinha (pg_cron a cada 5 min; sem pg_cron, abrir o Ranking ou a Gestão faz o mesmo). A classificação final (XP da época, Gold da época e Global) e os destaques ficam em `ranking_seasons` / `ranking_season_history` e o XP e o Gold da época voltam a 0. **O XP total (níveis, loja) e o saldo de Gold nunca mudam** e nada é escrito no `points_log`. O separador **Histórico** do Ranking mostra o pódio e a lista de cada época fechada.
- Gestão → **Épocas** (coordenação real): data do próximo reset, pré-visualização e fecho manual com "RESETAR". Gestão → **Retrospetiva**: imagens PNG da época (1080×1350 e 1080×1920, em carrossel, com opção de esconder as fotos).
- **Loja** (`/shop`, pública):
  - preços fixos em euros e o **Gold dá desconto** a uma taxa dinâmica (quanto mais Gold em circulação, mais caro fica o desconto), até um máximo por artigo;
  - membros compram com desconto; **convidados sem conta** compram sem desconto;
  - artigos físicos e **chaves digitais** (a chave só é atribuída quando a compra fica paga), artigos **por encomenda** com prazo, 1 a 10 unidades com desconto de quantidade;
  - **pré-vendas com custo:** um artigo por encomenda pode ter o custo por unidade e um **responsável** (o coordenador que encomenda ao fornecedor). Em cada reserva paga, o custo fica no Cofre como dinheiro **para o fornecedor** e só a margem é do clube. O custo e o responsável ficam bloqueados depois da primeira reserva paga;
  - **"Encomendado"** (Encomendas): só depois do prazo e com tudo pago. Regista quanto se pagou ao fornecedor (se custou menos, a sobra vai para o clube; se custou mais, a diferença fica com o responsável). Depois disso não há reservas novas, um reembolso sai todo do clube e o cartão passa a "a entregar" até à última entrega. Nas pré-vendas sem responsável só arruma o cartão;
  - pagamento **a um coordenador do clube** (numerário, MB Way ou transferência para a conta dele), confirmado pela coordenação (só coordenadores reais; os ajudantes não mexem na loja), e cancelamento pelo próprio enquanto não houver pagamento;
  - **comprar para oferecer:** quem compra (com ou sem conta) paga e a coordenação escolhe o desbravador que recebe (só artigos físicos; quem ofereceu vê quando foi entregue, mas não a quem);
  - cada encomenda tem uma **referência** (`DA-0427`) que o comprador vê no fim da compra e nos seus pedidos, e diz ao coordenador (ou escreve na descrição do MB Way);
  - ao confirmar o pagamento fica registado **como foi pago e quem recebeu**, e o dinheiro entra no [Cofre](#cofre-dinheiro-do-clube); os reembolsos saem do "em mão" de quem devolve;
  - um artigo que já teve vendas pagas não se apaga (desativa-se);
  - no máximo **3 encomendas por pagar por membro** e um teto global para convidados (`store_settings.max_guest_unpaid_orders`, 10 por omissão);
  - encomendas físicas por pagar (não as reservas) **caducam** ao fim de `store_settings.unpaid_expiry_days` dias (14 por omissão): o stock e o Gold voltam e o registo é apagado. Corre pelo `pg_cron`, se existir, e sempre que a loja ou o `/admin` abrem;
  - compras que chegaram a ser pagas ficam sempre no histórico (não se apagam);
  - o **preço de custo** não chega ao browser: a página da loja calcula os preços por quantidade no servidor (`lib/store-maintenance.ts`) e a gestão lê o custo por `get_store_product_costs()`.

---

## 🛡️ Funcionalidades para a liderança

### Painel de gestão (`/admin`)

| Aba | Quem | O que faz |
| :--- | :--- | :--- |
| Visão Geral | coordenação | métricas de participação, aniversários, distribuição de membros |
| Membros | todos | lista, cargos, ajudantes, classes e sugestões de classe por idade, investiduras, famílias do clube, convites por email, apagar membro |
| Tarefas | todos | criar tarefas e aprovar conclusões |
| Eventos | todos | criar, editar, duplicar, reagendar, cancelar (com aviso), imagem de partilha, presenças, RSVP, reverter pontos de um evento |
| Comunicados | todos | enviar e ver quem leu |
| Sugestões | todos | ler, resolver e premiar |
| Questões / QR | coordenação | criar, editar e imprimir QR codes |
| Inquéritos | coordenação | criar, abrir, fechar e finalizar votações |
| Jogos | todos (dirigentes só leem) | disponibilidade de cada jogo, analítica dos jogos a solo, multiplicador de pontos |
| Ferramentas | todos | ferramentas do projetor (ver abaixo) |
| Loja | coordenador real | produtos, encomendas, entregas, taxa do Gold, caducidade das encomendas |
| Cofre | coordenador real | quem tem dinheiro do clube, despesas, entradas (outra, donativo, juros), mudar tipo, estornos, relatório e Excel |
| Quotas | coordenador real | separadores **Quotas** (mensais ou anuais), **Contribuições** (por evento) e **Inscrições** (eventos pagos): confirmar "Já paguei", registar pagamentos, perdoar e isentar |
| Auditoria | coordenador real | auditoria de pontos, corrigir ou apagar movimentos e reset de fim de época |
| Hub Nacional | coordenador real | nome do clube no hub, token, fotos, loja partilhada e **pontos recebidos de jogos nacionais** (evento, percentagem, quem recebeu e quem ficou de fora), do **VanaDuelo** (resumo por dia) e **prémios nacionais** (motivo, XP e quem recebeu); **mudanças de clube** (quem quer sair e quem quer entrar). Ver [docs/hub-nacional-ligar-clube.md](docs/hub-nacional-ligar-clube.md) |
| Vana Local | coordenador real | PCs com a app Vana Local ativada (versão, último contacto, expiração, **Revogar**); pontos de convidados **por atribuir** (com sugestão de membro); **lotes rejeitados** e o motivo |

Cada jogo tem também uma página de gestão (`/admin/<jogo>`) para bancos de perguntas, versículos, palavras, packs e relatórios por sessão.

### Cofre: dinheiro do clube
Registo de controlo do dinheiro que passa pelo clube (especificação em `docs/Cofre.md`). **Não é a contabilidade**: a conta do clube é a da igreja. Responde a "quem tem neste momento dinheiro do clube?". Só para coordenadores reais (a aba, a RLS de `club_cash_movements` e as funções `cofre_*`).
- **Movimentos imutáveis** (`club_cash_movements`): venda da loja, quotas, donativo, juros, reembolso, outra entrada, despesa, contagem inicial, estorno, passagem, pagamento ao fornecedor e sobra do fornecedor. Nada se apaga nem se edita (um trigger impede-o, mesmo às funções); os enganos corrigem-se com um **estorno** com motivo.
- **Em mão** por coordenador (vista `cofre_em_mao`), dividido em numerário e "na conta" (MB Way / transferência para a conta pessoal). As despesas e os reembolsos não podem passar do que a pessoa tem. Conta só o dinheiro do clube: o dinheiro **para o fornecedor** das pré-vendas (`club_cash_movements.pool = 'fornecedor'`) aparece à parte, por artigo e por pessoa.
- **Passagens** (`cofre_transfers`): passar dinheiro a outro coordenador ou de numerário para a conta (e o contrário). Entre duas pessoas só conta quando a **outra pessoa confirma**; a mudança da própria pessoa conta logo. Também servem para juntar no responsável o dinheiro de uma pré-venda.
- **Loja ligada:** "Pago" pergunta como foi pago e quem recebeu (`mark_purchase_paid`); "Corrigir" estorna a venda errada e regista a certa (`correct_purchase_payment`); as encomendas pagas **antes do Cofre** têm o botão "Quem recebeu?" (`set_purchase_receiver`), que pergunta se o dinheiro ainda está com essa pessoa.
- **Compras para oferecer** (`supabase-migration-store-gifts.sql`): na Loja, "Para oferecer" em vez de "Para mim" (só artigos físicos). Depois de paga, a coordenação **atribui** cada unidade a um desbravador e **entrega**, em separado ou logo os dois (`store_gift_assign`, `store_gift_deliver`; desfaz-se com `store_gift_unassign` e `store_gift_undo_delivery`). Quem recebe fica em `store_gift_recipients`, que só a coordenação real lê: quem ofereceu vê só quantas já foram entregues, e quem recebeu só sabe de quem foi se essa pessoa quis. No Cofre é uma **venda** com "para oferecer" na descrição (sem o nome de quem recebe), e o relatório e o Excel dizem quantas unidades foram ofertas. Com unidades entregues não se reembolsa sem anular antes a entrega.
- **Dar a mais:** ao confirmar o pagamento de uma encomenda (ou de quotas), "Recebido" acima do valor regista o extra como **donativo**, à parte da venda (as margens não mudam). Numa encomenda já paga há o botão "Deu a mais" (`store_purchase_add_extra`). O extra fica em `store_purchases.extra_eur` e o comprador vê-o no histórico.
- **Juros** (só na conta, nunca em numerário) e **donativos** soltos registam-se em "Entrada". **Mudar tipo** (`cofre_reclassify`) passa uma outra entrada, um donativo ou juros a outro destes tipos (estorno + movimento novo) e pode ligar um donativo à encomenda de onde veio.
- **Arranque:** cada coordenador regista uma vez a **contagem inicial** do dinheiro do clube que já tem.
- **Comprovativos** (fotos ou PDF, até 5 MB) no bucket privado `cofre-comprovativos`.
- **Relatório** (`/admin/cofre/relatorio`, para imprimir) e **Excel** (`/admin/cofre/exportar`, com as folhas Resumo, Loja e Movimentos) por período: vendas por artigo com descontos Gold, recebido, custo e margem.
- **Coordenação** (`club_mandates`, em Membros → Gerir → Cargo, só para coordenadores): mandatos com pessoa, função (Diretor, Vice-Diretor, Secretário, Tesoureiro ou outra), desde e até. O relatório termina com as **assinaturas** de quem estava em funções no período; sem mandatos, imprime linhas em branco.
- **Mudanças de cargo marcadas** (`club_role_changes`, em Membros → Gerir → Cargo): o cargo novo (com a classe ou a função) muda sozinho no dia marcado; quem deixa de ser coordenador fica com as funções terminadas na véspera. Faz-se por `club_process_role_changes()` (pg_cron de hora a hora; sem pg_cron, ao abrir a Gestão ou o relatório do Cofre). O clube nunca fica sem coordenador.
- **Quotas** (aba própria, `quota_*`): mensais ou anuais, com valor, dia do prazo e meses sem quota (`quota_plans`; mudar só conta depois dos períodos já abertos). Cada período (`quota_periods`) abre sozinho por `quota_sync()` (pg_cron de hora a hora; sem pg_cron, ao abrir o Painel ou a aba) e cria uma quota (`quota_charges`) para cada desbravador e dirigente (sem contas de teste nem isentos) que já estava no clube. No Painel, o membro (e um adulto pelas crianças da família) vê o que falta e diz **"Já paguei"** (`quota_declare_payment`, também adiantado); um coordenador **confirma** ou recusa, ou regista logo como pago. Só ao confirmar entra no Cofre (movimento `quota`). Perdoar quotas, perdoar um período a todos e isentar não mexem no Cofre e desfazem-se.
- **Contribuições por evento** (`supabase-migration-cofre-contribuicoes.sql`): coisa à parte das quotas, no separador **Contribuições** da mesma aba, com o seu interruptor (liga-se sem quotas) e o valor por omissão (ex.: 1 €). Cada evento pode "Pedir contribuição" (`events.fee_eur`); quem fica **presente ou atrasado** (desbravador ou dirigente, sem contas de teste) deve-a. Nasce sozinha das presenças (trigger em `event_attendance`) como uma `quota_charges` com `event_id` (reaproveita o "Já paguei", a confirmação e os perdões), mas paga-se sempre **em separado** das quotas, tem **isenções próprias** (`event_fee_exemptions`), um **cartão próprio** no Painel e entra no Cofre como `contribuicao`. Cada evento tem "Pagaram na reunião". Um evento com contribuições pagas não se apaga.
- **Eventos pagos / inscrições** (`supabase-migration-cofre-inscricoes.sql`): no formulário do evento, "Dinheiro" é Gratuito, Contribuição ou **Pago (inscrição)** (`events.price_eur`, pede confirmação de presença). Quem diz **«Vou»** fica a dever a inscrição (`quota_charges.kind = 'inscricao'`, por trigger em `event_rsvps`); desistir antes de pagar tira-a, depois de pagar o dinheiro fica e há **Reembolsar** (`quota_refund_charge`, sai do "em mão" de quem devolve). Paga-se como as quotas, mas à parte (cartão "Inscrições" no Painel, separador próprio, movimento `inscricao`). As visitas sem conta registam-se já pagas (`quota_register_guest`). As presenças avisam quem não pagou (`event_unpaid_registrations`), sem bloquear.
- **Ainda não:** entregas ao tesoureiro da igreja e pagamento direto à conta da igreja (a direção está a avaliar).

### Ajudantes
Um desbravador pode receber **acesso de gestão** de dirigente de uma secção ou de coordenação **sem deixar de ser membro** (continua no ranking e a ganhar pontos). Faz tudo menos gerir cargos. As RLS usam sempre o cargo efetivo.

### Classes e investiduras
A classe é calculada pela idade só na criação do perfil. Depois só a coordenação a muda (à mão ou aceitando as **sugestões por idade**), escolhendo se reinicia a investidura e se avisa o membro; cada mudança fica no histórico. Os dirigentes marcam a investidura dos membros da sua classe.

A classe **Líderes** (`lideres`, migração `-classe-lider`) não depende da idade: só a coordenação a dá e, enquanto a pessoa a tiver, não há passagem de lenço por idade (fica fora das sugestões). É o lenço pessoal, não um cargo: não dá acesso à Gestão.

### Auditoria e reset de pontos
- Vista com todos os movimentos, a origem deduzida e sinais de alerta (auto-atribuições, totais que não batem com o histórico), com correção de totais.
- **Corrigir ou apagar um movimento** (ex.: um prémio com o Gold errado) sem ir ao SQL Editor: `audit_edit_movement` e `audit_delete_movement`, com motivo opcional. Os movimentos da Loja, as Transferências e o Reset de época não se mexem aqui, e a correção não pode deixar o membro com XP ou Gold negativo. Fica registado em "Alterações e correções" quem alterou, o antes e o depois (`points_audit_events`).
- O **reset de época** passou para Gestão → Épocas (ver "Leaderboard e loja"). O reset antigo (`reset_all_points`, que punha a 0 o XP total e o Gold) foi desligado; o arquivo dele (`points_seasons`) continua visível em leitura.

### Ferramentas do projetor
Todas abrem uma **janela de projetor** controlada pelo PC (sem base de dados, por `BroadcastChannel`) ou são controladas **pelo telemóvel** (estado em realtime).

| Ferramenta | O que faz |
| :--- | :--- |
| **Ecrã do Clube** | projetor fixo que mostra o logo, o **ranking animado** ("ontem" → "hoje", quem subiu e desceu), o cronómetro, o sorteio, as equipas ou as **presenças por QR** |
| **Sorteador** | sorteio de pessoas com animação de *slot*, a partir das presenças de um evento (com visitas), atalhos "Tirar dirigentes" / "Tirar ajudantes", não repetir; **sorteio com prémio** (XP e Gold ou outro) entre quem respondeu à Pergunta da Semana |
| **Formador de equipas** | equipas equilibradas (idades, secções, rapazes/raparigas, dirigentes, pares a não juntar), nomes de animais e revelação no projetor; **modo Famílias** com as famílias reais juntas, nomes bíblicos e sorteio de quem joga |
| **Cronómetro** | contagem decrescente, cronómetro, chegadas de equipas com ranking e sequência de rondas |
| **Tendas e boleias** | distribui as pessoas de um evento por tendas e carros, com pontos de encontro no mapa e horas por paragem, e publica para cada membro ver no Painel |

---

## 🎮 Jogos

`/jogos` é o hub. Os jogos aparecem em dois grupos, **Ao vivo** e **A solo**, no Centro de Jogos e na landing, cada um com um cabeçalho (como se joga e o que é preciso). O grupo sai de `singlePlayer` no registo `GAMES` (`groupGamesByMode` em `utils/games.ts`), por isso um jogo novo entra sozinho no grupo certo. Cada jogo pode ser **ativado/desativado**, limitado por cargo ou **escondido** (para surpresas) na aba Jogos. Os jogos a solo têm **analítica** (quem joga, vitórias, assiduidade; no VanaArca, partidas e média de pontos) e campanhas de **pontos multiplicados** (até ×10).

Se um ecrã de jogo falhar, aparece um **ecrã de recuperação** (`GameErrorScreen`, com `app/global-error.tsx` como última rede) em vez de uma página em branco, e o erro fica em `client_error_logs` (enviado por `POST /api/client-error`; só a coordenação real o lê, no Table Editor do Supabase).

### App Vana Local (jogos ao vivo sem internet)
A app [vana-local](https://github.com/Dani77777777/vana-local) (Windows) transforma um PC no anfitrião dos jogos ao vivo na rede local, sem internet. No modo **Oficial**, um coordenador ativa o PC uma vez: a app mostra um código curto, o coordenador confirma-o em `/app-local/ativar` e a app descarrega o **pacote oficial assinado** (membros com miniaturas, quests do VanaQuest, versículos do VanaEspada, banco de palavras do VanaWords, definições dos jogos e época) por `POST /api/app-local/pacote`. Os jogos oficiais feitos sem net chegam por `POST /api/app-local/resultados`: o site recalcula tudo a partir das respostas (no VanaCamp volta a jogar o jogo noite a noite e voto a voto; no VanaWords, turno a turno), recria a sessão (`source = 'local'`) e dá os pontos com a data do jogo, uma só vez por lote. Os pedidos da app vão assinados pela chave do PC; a ativação dura 30 dias sem net e renova-se a cada descarga. A app nunca recebe a palavra-passe da conta. Ver `docs/VanaLocal.md`.

### Ao vivo (projetor + telemóveis)
Todos têm controlo do anfitrião, ecrã de projetor e ecrã de jogador; entra-se por PIN ou código/QR. Os pontos são atribuídos no fim pelo anfitrião; os convidados escolhem um desbravador para receber os seus pontos.

| Jogo | Em que consiste |
| :--- | :--- |
| **VanaQuest** | quiz em tempo real estilo Kahoot: rapidez, sequências de acertos, multiplicador por pergunta, sala de espera com reações, pódio cinematográfico; temas por quiz (normal, Natal) com cores, efeitos e música próprios; prémios até 150 Gold + 300 XP por sessão (se o 1.º passar o teto, os outros descem na mesma proporção) |
| **VanaEspada** | "Onde está?": aparece um excerto da Bíblia (ACF) e cada um adivinha livro → capítulo → versículo; pontuação por proximidade; cada 10 pontos valem 1 Gold (XP a dobrar), até 150 Gold + 300 XP por jogador |
| **VanaWords** | estilo Codenames: grelha 5×5, equipas Leão e Águia, um Arauto por equipa, sessões de teste com bots; 100 XP + 50 Gold para quem ganha e 40 XP + 20 Gold de participação para quem perde |
| **VanaSketch** | estilo Pictionary: desenho no telemóvel em tempo real no projetor, packs de palavras, música e efeitos, imagem do melhor desenho; **chamada à frente** (o próximo desenhador é sorteado com uma roleta no projetor e só vê as palavras quando o anfitrião as revela) |
| **VanaCamp: Infiltrados** | estilo Lobisomem (tom IASD: ninguém morre, "vai para casa"), 5 a 25 jogadores, fases com temporizador, Diretor, só para membros |
| **VanaCoro** | estilo Family Feud com as respostas da Pergunta da Semana (agrupadas por IA e revistas pelo anfitrião): duelo, 3 falhas, roubo, ronda ×2; as equipas podem ser as famílias sorteadas no Formador |

### A solo (desafio diário)
Pagam uma vez por modo (ou pack) por dia, com o multiplicador ativo. XP e Gold iguais: VANTUR e VanaCódigo 5 / 10 / 20 conforme o modo; VanaSentinela 5 / 10 / 15 (com 11 e 14 certas); VanaTrilha 10 pela etapa, +5 pela Jornada Perfeita e +10 Gold do Milagre.

| Jogo | Em que consiste |
| :--- | :--- |
| **VANTUR** | palavras bíblicas de 5 letras estilo Wordle, modos Solo / Mix (2 grelhas) / Plex (4 grelhas) |
| **VanaCódigo** | decifrar a mensagem do dia: Morse, semáforo, César, Atbash ou A1Z26 conforme o dia da semana; modos Recruta / Explorador / Mestre |
| **VanaTrilha: A Rota da Promessa** | tabuleiro bíblico pelo Êxodo: 7 estações, 8 casas, 3 vidas, casas especiais, insígnia "Peregrino da Promessa" |
| **VanaSentinela** | "Verdade ou Distorção?": *swipe* de citações por pack, combo e rapidez, ranking com membros e convidados (público) |

### A solo (várias vezes por dia)
| Jogo | Em que consiste |
| :--- | :--- |
| **VanaArca: Carrega a Arca** | arcade de equilíbrio em canvas: largar os pares de animais nos 3 andares da arca sem a deixar virar (14°). Só as 3 primeiras partidas do dia dão prémio (5 / 10 / 15 conforme os pares, com o multiplicador); cada partida começada gasta uma vaga. Top 3 semanal (100 / 60 / 40) e Disputa de Famílias (50 a cada membro que jogou da família com melhor média), pagos sozinhos no dia e hora do admin (domingo às 21:00). O servidor repete cada partida a partir da semente e dos toques (`utils/vana-arca.ts`, motor determinista). Ver `docs/VanaArca.md` |

---

## 💰 Pontos: XP e Gold

### Quanto dar por cada coisa

Referência igual para todos os clubes: **uma reunião normal vale 50 XP + 10 Gold** e o resto compara-se com ela. O site não obriga a estes valores. Os limites, os casos para dar mais ou menos, os descontos e os exemplos estão em [docs/Tabela-de-pontos.md](docs/Tabela-de-pontos.md).

| O quê | XP normal | XP (menos a mais) | Gold |
| :--- | ---: | :---: | ---: |
| Encontro online | 30 | 20–40 | 5 |
| **Reunião normal** | **50** | 40–60 | **10** |
| Atividade de meio dia | 75 | 60–90 | 15 |
| Atividade de dia inteiro | 100 | 80–120 | 20 |
| Acampamento, por dia (máximo 400 XP + 80 Gold) | 100 | 80–120 | 20 |
| Serviço à comunidade, meio dia / dia inteiro | 100 / 150 | 80–120 / 120–180 | 20 / 30 |
| Bíblia e material / uniforme completo | 5 / 10 | 5 / 5–10 | 0 |
| Ajudar a montar ou a arrumar | 15 | 10–25 | 5 |
| Apresentar algo ao grupo | 25 | 15–40 | 5 |
| Trazer uma visita pela primeira vez | 25 | 20–30 | 5 |
| Tarefa simples / média / grande | 10 / 25 / 75 | 5–15 / 20–40 / 50–100 | 0 / 5 / 15 |
| Decorar um versículo / uma passagem comprida | 10 / 25 | 5–15 / 20–40 | 0 / 5 |
| Concluir uma insígnia ou especialidade | 50 | 40–75 | 10 |
| Ser investido na sua classe | 150 | 100–200 | 30 |
| QR code simples / com pergunta | 10 / 15 | 5–15 / 10–20 | 0 |
| Caça ao tesouro (soma dos códigos) | 50 | 30–60 | 10 |
| Responder a um inquérito | 5 | 0–10 | 0 |
| Sugestão que o clube vai usar | 25 | 15–50 | 5 |
| VanaQuest sugerida e aprovada | 50 | 30–100 | 0 |
| Prémio do sorteio da Pergunta da Semana | 50 | 25–100 | 10 |
| Concurso: 1.º / 2.º / 3.º lugar | 30 / 20 / 10 | 20–50 / 15–30 / 5–20 | 10 / 5 / 0 |

- **Extras numa reunião:** no máximo 50 XP + 10 Gold por pessoa, além da presença.
- **Atraso:** −25 %. **Falta:** 0 %, sem penalização. As penalizações à mão nunca tiram Gold.
- **Sugestão ao escrever o motivo:** em Membros → Gerir → Pontos, o site lê o motivo do prémio e sugere o XP e o Gold da tabela (menos, normal e mais). Não usa IA nem serviços de fora e nunca preenche sozinho. As regras e as palavras estão em `utils/points-guide.ts`; o teste ao lado confirma que os valores são iguais aos do documento.
- **Jogos:** já pagam sozinhos. Só um jogo ao vivo com pontos por reunião, e campanhas até ×2.

### Como funciona no site

- **XP** mede a progressão: nível = `floor(XP / 1000) + 1`.
- **Gold** é a moeda: dá desconto na loja e pode ser transferido.
- **Regra de ouro:** todos os pontos entram como uma linha em `points_log`. Os totais do perfil são recalculados por trigger e o trigger `protect_point_totals` rejeita qualquer outro valor.
- Origens: presenças em eventos, QR codes, tarefas, sugestões, inquéritos, Pergunta da Semana, jogos e atribuição manual (dirigentes só à sua classe).
- As descrições dos movimentos identificam a origem na Auditoria e na analítica: não se mudam sem atualizar essas contagens.
- **Tetos dos jogos ao vivo:** VanaQuest e VanaEspada pagam no máximo 150 Gold + 300 XP por jogador por sessão. No VanaQuest o teto é da sessão (o 1.º recebe o máximo e os outros são reduzidos na mesma proporção); no VanaEspada é individual (quem fez menos recebe exatamente o que fez).
- **Jogos nacionais:** os pontos chegam do Hub Nacional por `hub_receber_pontos()`, já com a percentagem escolhida pelo líder do clube, sem autor ("Hub Nacional" na Auditoria) e sem multiplicador de campanha. Cada jogo só entra uma vez (`hub_lotes_pontos`).
- **Prémios nacionais:** XP dado por mérito num encontro com vários clubes. O hub decide o valor (50, 100 ou 150 XP) e entrega-o por `hub_receber_premio()`, sem Gold, sem percentagem do líder e sem multiplicador de campanha. Cada prémio só entra uma vez (`hub_premios_recebidos`). No histórico fica «Prémio nacional — evento: motivo» e na Auditoria tem a origem «Prémios nacionais».
- **VanaDuelo** (só existe na app Vana Local): chega pela mesma função, sempre a 100% e com os mesmos valores para todos os clubes. O hub decide quem ganha, com o `investido` que o `ranking_nacional()` lhe envia. No histórico fica «VanaDuelo (1.º lugar)».
- **Mudança de clube** (`hub_transferencias`): o membro pede no hub e a coordenação dos dois clubes aceita, cada uma no seu site. Na saída, uma linha negativa leva o XP da época e o Gold; na entrada, duas linhas lançam o XP da época convertido pelos coeficientes (`round(XP × antigo ÷ novo)`) e, na época anterior, o que faltar para o nível não descer. O Gold passa 1 para 1. As linhas começam por «Transferência de clube:» e não se corrigem na Auditoria. A conta que saiu fica com o cargo `antigo`: não recebe pontos (um trigger ignora-os), não aparece nos rankings nem nas listas e só vê `/mudou-de-clube`. Listas novas de pessoas passam por `activeMembers()` (`utils/club-transfer.ts`). Uma família muda num só pedido (`grupo`): cada clube decide uma vez, saem e entram todos ou nenhum, e cada pessoa leva o seu XP, nível e Gold. No clube novo, o adulto tem de ligar as contas de todos.
- **Prémios semanais do VanaArca** (top 3 e Disputa de Famílias): pagos pelo sistema (`awarded_by_user_id` vazio, "Sistema" na Auditoria), sem multiplicador de campanha; a tabela `vanaarca_weekly_payouts` garante que cada semana só se paga uma vez.
- **Sorteio da Pergunta da Semana:** o prémio é definido pelo anfitrião; quem já ganhou um sorteio fica de fora dos seguintes, a não ser que todos os que responderam já tenham ganho.
- **Taxa do Gold da loja** (`get_gold_rate_info`): o "Gold em circulação" soma só o Gold de desbravadores e dirigentes (cargo real), visíveis no ranking e com pelo menos um movimento no `points_log` nos últimos 90 dias. A referência ajusta-se em `store_settings.reference_total_gold` (Gestão → Loja).

---

## 🔒 Papéis, secções e permissões

| Papel | Visibilidade e ações |
| :--- | :--- |
| **Desbravador** | os seus dados, o ranking público e os jogos |
| **Dirigente** | gere a sua `leadership_section`: membros, presenças, tarefas, sugestões, investiduras |
| **Coordenador** | acesso total ao clube |
| **Ajudante** | desbravador com acesso de dirigente ou coordenador, sem sair do ranking |

| Secção | Cor | Idade aprox. |
| :--- | :--- | :--- |
| Rebentos | 🟢 Esmeralda | 3–5 |
| Tições | 🔴 Bordeaux | 6–10 |
| Exploradores | 🟡 Amarelo | 11–15 |
| Companheiros | 🔵 Azul | 16–23 |
| Embaixadores | ⚪ Cinza/Dourado | liderança / +23 |
| Líderes | 🟣 Violeta | sem idade: só a coordenação a dá |

**Como é garantido**
- As RLS usam funções `SECURITY DEFINER` que devolvem o valor efetivo: `get_my_role()`, `get_my_section()`, `get_my_leadership_section()` e `get_my_real_role()` (cargo real, para a gestão de cargos).
- **Verificações à prova de NULL:** sem sessão, `get_my_role()` e `get_my_real_role()` devolvem `NULL`, e `NULL <> 'coordenador'` não dispara o `RAISE`. Nunca usar `<>`, `NOT IN` nem `IF NOT (...)` numa verificação de permissão: usar `IS DISTINCT FROM`, `COALESCE(..., '') NOT IN (...)` ou `NOT COALESCE(..., false)`. As funções de gestão também não têm `EXECUTE` para o `anon`.
- Dinheiro (loja: pagamentos, reembolsos, preços, chaves digitais) usa sempre `get_my_real_role()`: os ajudantes nunca lhe tocam.
- Salvaguardas por trigger: `protect_role_columns` (só o coordenador real muda cargos), `protect_point_totals` e `protect_gender_column`.
- O cliente `createServiceClient()` (ignora a RLS) só é usado em server actions e route handlers, depois das verificações de permissão.
- Segredos dos jogos (respostas, papéis, palavras) não têm política de SELECT nem estão no realtime: leem-se por RPCs que filtram pelo estado da sessão.

---

## 🛠️ Stack

| Camada | Tecnologia |
| :--- | :--- |
| Frontend | Next.js 16.1 (App Router), React 19.2, TypeScript |
| Estilo | Tailwind CSS v4, shadcn/ui (Radix), Lucide |
| Formulários | React Hook Form + Zod 4 |
| Backend | Supabase: Auth, PostgreSQL com RLS, Realtime, Storage, Edge Functions |
| Mapas | Leaflet + OpenStreetMap / Nominatim (sem chave) |
| Push | Web Push API (`web-push`) + Edge Function `send-push` |
| Email | Gmail do clube por SMTP (`nodemailer`) |
| IA (VanaCoro) | qualquer API compatível com OpenAI (por omissão o Groq) |
| Outros | `@dnd-kit`, `canvas-confetti`, `html-to-image`, `qrcode.react`, `sonner` |
| Testes | `bun test` (regras puras em `utils/` e `lib/`) |
| Alojamento | Vercel |

---

## 🚀 Instalação

### 1. Requisitos
- Node.js 20+ e [Bun](https://bun.sh) (os testes correm com `bun test`)
- Um projeto Supabase
- Opcional: conta Gmail do clube com palavra-passe de aplicação (convites por email) e chave de uma API de IA (VanaCoro)

### 2. Código
```bash
git clone https://github.com/Dani77777777/desbravadores-abrantes.git
cd desbravadores-abrantes
npm install
```

### 3. Variáveis de ambiente (`.env.local` e Vercel)
Copiar [`.env.example`](.env.example) para `.env.local` e preencher.

| Variável | Obrigatória | Para quê |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | URL do projeto Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ | chave pública |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | server actions que ignoram a RLS (só no servidor) |
| `NEXT_PUBLIC_SITE_URL` | ✅ | URL público do site (QR codes, links dos emails) |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | push | chave pública VAPID das notificações |
| `VAPID_PRIVATE_KEY` | push | chave privada VAPID. Só nos segredos da Edge Function `send-push` (ver [Base de dados](#️-base-de-dados)); o site não a lê |
| `NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET` | — | bucket das imagens (por omissão `imagens`) |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | convites | envio dos convites por email (~500 destinatários/dia) |
| `VANACORO_AI_API_KEY` | VanaCoro | agrupar respostas com IA |
| `VANACORO_AI_BASE_URL`, `VANACORO_AI_MODEL` | — | por omissão `https://api.groq.com/openai/v1` e `openai/gpt-oss-120b` |
| `PERGUNTAS_IP_SALT` | — | sal do hash de IP da Pergunta da Semana (por omissão usa a service role) |
| `APP_LOCAL_SIGNING_KEY` | Vana Local | chave Ed25519 que assina o pacote oficial da app Vana Local (`node scripts/generate-app-local-key.mjs`). Sem ela, `/api/app-local/*` responde 503. Trocá-la obriga a ativar outra vez os PCs |

Gerar as chaves VAPID:
```bash
npx web-push generate-vapid-keys
```

### 4. Base de dados
Ver [Base de dados](#️-base-de-dados): num projeto novo basta correr **um ficheiro**.

### 5. Correr
```bash
npm run dev
```

```bash
bun test
```

```bash
npm run lint
```

---

## 🗄️ Base de dados

### Projeto novo: um só ficheiro
[`supabase-schema-completo.sql`](supabase-schema-completo.sql) cria **toda** a base de dados de uma vez, numa só transação:

- 7 enums, 133 tabelas, 5 vistas, 291 funções/RPCs, 44 triggers, 96 índices e 207 políticas RLS (mais 9 no storage);
- as permissões exatas (incluindo as permissões por coluna do `anon` e as RPCs só para o `service_role`);
- o trigger que cria o perfil quando alguém se regista (`on_auth_user_created`);
- os buckets `imagens` (público: avatares e produtos da loja) e `cofre-comprovativos` (privado: comprovativos do Cofre), com as suas políticas;
- as 25 tabelas publicadas no Realtime (com `REPLICA IDENTITY FULL` onde é preciso);
- os dados iniciais: definições dos jogos e da loja, perguntas do VanaTrilha, versículos do VanaEspada, packs do VanaSketch e o banco inicial da Pergunta da Semana;
- se a extensão `pg_cron` estiver ligada, o job `vanaarca-weekly-payout` (de 5 em 5 minutos) que paga o top semanal e a Disputa de Famílias do VanaArca. Sem `pg_cron`, o pagamento corre quando alguém abre `/jogos/vana-arca` ou `/admin/vana-arca`.

Corre-se no **SQL Editor** do Supabase (colar tudo → Run) ou com `psql`:
```bash
psql "<connection string do projeto>" -f supabase-schema-completo.sql
```

> [!IMPORTANT]
> É para um projeto **vazio**. Na base de produção continuam a usar-se as migrações individuais (abaixo).

> [!TIP]
> Para montar o site para **outro clube** (ex.: Angra do Heroísmo), seguir o [NOVO-CLUBE.md](NOVO-CLUBE.md): o que mudar no código, o fuso horário dos Açores e a configuração do Supabase e da Vercel.

Depois de correr o SQL:
1. **Auth → URL Configuration:** Site URL = `NEXT_PUBLIC_SITE_URL` e Redirect URL `<site>/auth/callback`. Manter a confirmação de email ligada.
2. **Auth → Email Templates:** copiar os modelos de `supabase/templates/` (`magic-link.html` envia o código de confirmação para apagar a conta; `email-change.html`).
3. **Notificações push:** fazer deploy da Edge Function e definir os segredos dela:
   ```bash
   supabase functions deploy send-push
   ```
   ```bash
   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_EMAIL=...
   ```
   e criar o webhook em **Database → Webhooks**: tabela `public.announcements`, evento `INSERT`, Edge Function `send-push` (há um modelo em SQL no fim do ficheiro).
4. **Primeiro coordenador:** criar a conta no site, fazer o onboarding e correr o comando da secção 5.2 do ficheiro (põe `role = 'coordenador'`). A partir daí os cargos geram-se no painel.

### Migrações individuais (base existente)
Não há ferramenta de migrações: cada `supabase-*.sql` na raiz é corrido à mão no SQL Editor, uma vez e por esta ordem. O `supabase-schema-completo.sql` é o resultado de as aplicar todas por esta ordem (os `supabase-teste-*.sql` são dados de teste do VanaCoro e os testes dos pontos, dos prémios, das perguntas e das mudanças de clube do hub; não entram):

> [!WARNING]
> **Não repetir uma migração antiga numa base em uso.** Repetida logo a seguir não faz mal, mas depois de outra ter mudado as mesmas funções, repõe a versão antiga ou dá erro. A `-store-v2-euros` marca ainda como pagas as encomendas por pagar.
>
> Para saber o que falta correr, usar o [`supabase-verificar.sql`](supabase-verificar.sql) no SQL Editor: só lê, e diz se cada ficheiro em falta se pode correr e o que correr a seguir.

<details>
<summary>Ordem das migrações</summary>

1. `supabase-setup.sql`
2. `supabase-push-setup.sql`
3. `supabase-setup-store.sql`
4. `supabase/migrations/20260225_qr_system.sql`
5. `supabase/migrations/20240301_qr_limit_trigger.sql`
6. `supabase-setup-vantur.sql`
7. `supabase-setup-vana-quest.sql` → `-vana-quest-v2` → `-v3` → `-v4` → `-v5`
8. `supabase-setup-vana-camp.sql` → `-vana-camp-v2-test-mode`
9. `supabase-setup-surveys.sql`
10. `supabase-setup-vana-words.sql` → `-vana-words-word-bank` → `-vana-words-realtime-delete`
11. `supabase-setup-surveys-embed.sql`
12. `-vana-quest-explanation` → `-vana-quest-rewards-decision`
13. `-event-revert` → `-helpers` → `-event-optional-end` → `-store-product-images`
14. `-vana-words-reveal-on-finish` → `-vana-words-swap-request` → `-vana-words-arauto-choice` → `-vana-words-public-present`
15. `-store-v2-euros` → `-levels-revert`
16. `supabase-setup-vana-codigo.sql`
17. `supabase-setup-vana-sketch.sql` → `-vana-sketch-bots`
18. `supabase-setup-vana-trilha.sql` → `supabase-seed-vana-trilha-questions.sql`
19. `-classes-and-announcements` → `-points-security-audit` → `-role-safeguards` → `-points-reset`
20. `-game-settings` → `-game-settings-vana-camp` → `-vana-sketch` → `-vana-codigo` → `-vana-espada`
21. `supabase-setup-vana-espada.sql` → `supabase-seed-vana-espada.sql` → `-vana-espada-acf-fix`
22. `-game-points-multiplier`
23. `supabase-setup-tools-raffle.sql` → `-audit-helper-label` → `-event-rsvp`
24. `supabase-setup-tools-timer-trips.sql` → `supabase-setup-tools-teams.sql` → `supabase-setup-tools-club-screen.sql` → `-leaderboard-dirigentes`
25. `-store-preorders` → `-store-quantity` → `-store-self-cancel` → `-store-volume-discount`
26. `supabase-setup-game-analytics.sql` → `-event-location-map`
27. `supabase-setup-vana-sentinela.sql` → `-vana-sentinela-convidados-premios` → `-game-analytics-vana-sentinela`
28. `-event-online` → `-event-rsvp-leader-response`
29. `supabase/migrations/20261017_family_accounts.sql` → `20261017_family_accounts_multiple_profiles.sql`
30. `-event-invites` → `-vana-sketch-fixes` → `-vana-sketch-packs`
31. `supabase-setup-vana-coro.sql` → `supabase-seed-vana-coro-perguntas.sql` → `-vana-coro-grupos` → `-audit-vanasketch` → `-vana-coro-jogo` → `-vana-coro-duelo` → `-vana-coro-familias`
32. `supabase-setup-event-checkin.sql` → `-club-families` → `-audit-pergunta-semana`
33. `-store-security-fix`
34. `-cofre`
35. `-ranking-hide-tests`
36. `-club-families-delete-fix`
37. `-question-raffle-prizes`
38. `-vana-camp-security-fix`
39. `-client-errors`
40. `-vana-sketch-calling`
41. `-audit-edit-movements`
42. `-points-rebalance`
43. `-vana-quest-themes`
44. `supabase-setup-vana-arca.sql` → `-game-analytics-vana-arca`
45. `-unconfirmed-accounts`
46. `-ranking-seasons` (para desfazer: `-ranking-seasons-revert`, que apaga o histórico das épocas)
47. `-ranking-seasons-gold` (para desfazer: `-ranking-seasons-gold-revert`, antes do revert do 46)
48. `-store-preorder-costs`
49. `-cofre-mandatos`
50. `-mudancas-cargo`
51. `-cofre-quotas`
52. `-cofre-contribuicoes`
53. `-cofre-inscricoes`
54. `-game-point-campaigns`
55. `-event-ja-link`
56. `-modo-infinito` → `supabase-vantur-mais-palavras.sql`
57. `-store-gifts`
58. `-app-local`
59. `-app-local-resultados`
60. `-app-local-vana-camp`
61. `-app-local-vana-espada`
62. `-app-local-vana-words`
63. `-app-local-contas`
64. `-vana-quest-sugestoes`
65. `-classe-lider`
66. `-hub-nacional`
67. `-hub-loja` (se voltares a correr a 57, corre esta outra vez)
68. `-hub-jogos-nacionais` (precisa da 66 e da 46/47; testes em `supabase-teste-hub-jogos-nacionais.sql`)
69. `-hub-perguntas` (precisa da 66 e da 31; testes em `supabase-teste-hub-perguntas.sql`)
70. `-hub-vanaduelo` (precisa da 66 e da 46/47, e traz a 68; se voltares a correr a 46, a 66 ou a 68, corre esta outra vez; testes em `supabase-teste-hub-vanaduelo.sql`)
71. `-hub-transferencias` (precisa da 70, das épocas do ranking e das mudanças de cargo; se voltares a correr a 66, a 70 ou a `-classes-and-announcements`, corre esta outra vez; testes em `supabase-teste-hub-transferencias.sql`)
72. `-hub-transferencias-familia` (precisa da 71; sempre que voltares a correr a 66, a 68, a 70 ou a 71, corre a 71 e esta a seguir; testes em `supabase-teste-hub-transferencias-familia.sql`)
73. `-hub-premios` (precisa da 66 e da 46/47; não mexe nas outras do hub; se voltares a correr a `-points-security-audit`, a `-audit-helper-label`, a `-audit-vanasketch` ou a `-audit-pergunta-semana`, corre esta outra vez; testes em `supabase-teste-hub-premios.sql`)
74. `-conta-pai-mae` (precisa da `-club-families` e da `-cofre-quotas`)

(`-x` = `supabase-migration-x.sql`.)
</details>

Regras ao escrever uma migração nova:
- idempotente enquanto for a mais recente a mexer naqueles objetos (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`), e sem `UPDATE` que estrague dados novos se for repetida; `DROP FUNCTION` antes de mudar o tipo de retorno;
- quando um setup já foi corrido, a migração tem só a diferença;
- verificações de permissão à prova de `NULL` (ver "Como é garantido");
- só se publicam no Realtime tabelas **sem segredos**; os listeners de DELETE filtrados precisam de `REPLICA IDENTITY FULL`;
- depois, voltar a gerar o `supabase-schema-completo.sql` e o `supabase-verificar.sql` para eles continuarem a ter tudo.

---

## 📂 Estrutura do código e rotas

```text
clube.config.ts dados do clube: nome, contactos, endereço, fuso, mapa, imagens (o teste ao lado confirma os ficheiros que não o leem)
app/            rotas (páginas, server actions e route handlers)
  admin/        painel de gestão, ferramentas e gestão de cada jogo
  jogos/        um diretório por jogo (control / present / play / as)
  api/          family-accounts, push/subscribe, perguntas, convites/sair, client-error, pontuação do VanaSentinela
components/     UI por domínio (events/, shop/, vana-quest/, game-lobby/, game-podium/, ui/ …)
lib/actions/    server actions (I/O com o Supabase)
utils/          regras puras e testáveis (pontuação, equipas, sorteio, check-in …)
types/          tipos de cada jogo
supabase/       Edge Function send-push, modelos de email e migrações antigas
docs/           tabela de pontos e especificações (Cofre, VanaArca, VanaCoro, VanaEspada, VanaTrilha)
NOVO-CLUBE.md   guia para criar o site de outro clube e o que não se deve mudar sem cuidado
supabase-*.sql  setup e migrações; supabase-schema-completo.sql = tudo junto
```

Padrão dos módulos mais recentes: `types/` → `utils/` (regras puras com testes) → `lib/actions/` (I/O) → `components/`.

**Rotas principais**
- Membros: `/`, `/onboarding`, `/login`, `/profile`, `/points-history`, `/leaderboard`, `/shop`, `/suggestions`, `/contacts`, `/codes/[code]`, `/perguntas`, `/presenca/[eventId]`, `/familia/[code]`
- Gestão: `/admin?tab=…`, `/admin/ferramentas/{ecra,sorteio,equipas,cronometro,tendas}` (+ `/projetor`), `/admin/cofre/{relatorio,exportar}`, `/admin/<jogo>`
- Jogos: `/jogos`, `/jogos/<jogo>/…`, `/j/[code]` (link curto dos QR para VanaWords, VanaSketch e VanaCoro)
- Públicas: `/shop`, `/embed/inquerito/[id]`, `/perguntas/[token]`, `/convites/sair`, VanaEspada, VanaSentinela e os ecrãs de projetor

---

## 📏 Convenções

- **A semana começa ao domingo** e acaba ao sábado. Em SQL nunca se usa `date_trunc('week')`.
- O "dia" do clube é o de **Lisboa**; o servidor corre em UTC. No código usa-se sempre `CLUBE.fuso` (`clube.config.ts`), nunca o fuso escrito à mão; no SQL está `Europe/Lisbon`, e os dois têm de ser iguais.
- Nome, contactos e outros dados do clube vêm do `clube.config.ts`, nunca escritos numa página.
- Interface em **português de Portugal**, com tom adventista (IASD). Nos jogos nunca se diz "apostar".
- Só o plano gratuito da Vercel e do Supabase: sem workers pagos, e os telemóveis enviam por `httpSend` em vez de subscreverem canais com muito tráfego.
- A **tradução automática do browser está bloqueada** (`translate="no"` e `notranslate` em `app/layout.tsx`): mexia no DOM e rebentava os ecrãs dos jogos.
- Nunca chamar server actions dentro de um *error boundary*: os ecrãs de erro registam por `POST /api/client-error`.
- Nunca automatizar inscrições no site da Juventude Adventista.
- Nos filtros por secção usa-se sempre a secção pessoal, também para coordenadores.

---

Desenvolvido para o **Clube de Desbravadores de Abrantes**. Para suporte ou ideias, falar com a equipa de tecnologia do clube ou usar a Caixa de Sugestões da plataforma.
