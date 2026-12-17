# Cofre: o registo do dinheiro do clube

**Especificação de construção para o Claude Code.**
Nova ferramenta da coordenação em `/admin/ferramentas/cofre`, ligada à Loja.

> **Como usar este documento:** lê-o todo antes de escrever código.
> - A secção 1 é o princípio. Se uma decisão de implementação o contrariar, o princípio ganha.
> - A secção 2 lista o que já existe e os problemas encontrados no código atual.
> - As secções 3 a 7 são a arquitetura: conceitos, base de dados, RPCs, integração com a Loja e ecrãs.
> - A secção 8 é o plano faseado. **A Fase 0 é uma correção de segurança e entra sozinha, já.**
> - A secção 9 lista armadilhas reais deste repositório. A secção 10 tem as decisões em aberto.

> **Estado (2026-11-04): Fases 0, 1 e 2 feitas, com estas diferenças da spec:**
> - O Cofre é uma **aba do `/admin`** (`/admin?tab=cofre`, só coordenação real), não uma ferramenta em
>   `/admin/ferramentas/cofre`. Relatório em `/admin/cofre/relatorio`, Excel em `/admin/cofre/exportar`.
> - **Sem entregas ao tesoureiro** (`entrega_tesouraria`, confirmação de quatro olhos, "em trânsito") e
>   **sem pagamento direto à conta da igreja** (Fase 3): a direção ainda está a avaliar. Por isso também
>   não há limites de aviso (`cofre_warn_*`). O tipo `entrega_tesouraria` e as colunas `treasurer_name`,
>   `confirmed_by`, `confirmed_at` e `to_church_account` não foram criados; `holder_id` é obrigatório.
> - A Fase 0 já tinha entrado em `supabase-migration-store-security-fix.sql`.
> - Encomendas pagas **antes** do Cofre: em vez de só a contagem inicial, cada uma tem o botão
>   "Quem recebeu?" (`set_purchase_receiver`), que pergunta se o dinheiro ainda está com essa pessoa
>   (sim → venda no "em mão"; não → fica só o registo).
> - Novo `correct_purchase_payment`: corrige quem recebeu / como foi pago (estorna a venda e cria a certa).
> - `purchase_id` é `ON DELETE SET NULL` (não `RESTRICT`), para apagar um membro não falhar; o trigger de
>   imutabilidade só deixa cair essa ligação. Um artigo com vendas pagas deixou de se poder apagar.
> - A transparência para os pais (§10.3) fica para depois.

---

## 0. TL;DR

| | |
|---|---|
| **Nome** | Cofre |
| **O que é** | Registo de controlo do dinheiro que passa pelo clube (vendas da loja, reembolsos, despesas, entregas à tesouraria) |
| **O que NÃO é** | Não é a contabilidade nem a conta do clube. A conta oficial é a da igreja, gerida pelo tesoureiro |
| **Quem vê e usa** | Só coordenadores **reais** (`get_my_real_role() = 'coordenador'`). Ajudantes e dirigentes não |
| **Rota** | `/admin/ferramentas/cofre` |
| **Prefixo BD** | `cofre_` (tabela `club_cash_movements`) |
| **Migração** | `supabase-migration-cofre.sql` (idempotente, corre-se inteira no SQL Editor) |
| **Branch** | `feature/Cofre` (a partir de `master`) |
| **Referências de padrões** | Auditoria de pontos (`supabase-migration-points-security-audit.sql`: histórico só de inserções, correções registadas, tab só para coordenação real), Loja (`OrderManagement.tsx`, `process_purchase`, `mark_purchase_paid`, `refund_purchase`), Ferramentas (`ToolsPanel.tsx`) |

**A ideia:** cada euro que entra ou sai fica registado com **quem o tem na mão**. A pergunta
principal que o Cofre responde é: *"Quem tem neste momento dinheiro do clube que ainda não foi
entregue ao tesoureiro?"*. O dinheiro sai da mão de alguém quando a entrega à tesouraria é
**confirmada por outra pessoa**.

---

## 1. O princípio

1. **O Cofre não é uma caixa paralela.** O dinheiro do clube vive na conta da igreja (tesoureiro).
   O Cofre só mostra o caminho do dinheiro até lá. O "saldo" que interessa no Cofre é o
   **dinheiro em mão**, que deve tender para zero.
2. **Nada se apaga e nada se edita.** Um erro corrige-se com um **estorno** (um movimento novo que
   anula o anterior, com motivo). Igual à auditoria de pontos.
3. **Quatro olhos.** Uma entrega à tesouraria só fecha quando a confirma alguém que **não** a criou
   e que **não** era quem tinha o dinheiro.
4. **Só coordenação real.** Mexer em dinheiro nunca passa por `get_my_role()` (que inclui
   ajudantes). Usa sempre `get_my_real_role()`.
5. **O dinheiro em euros nunca passa por `number` com casas decimais no TypeScript.** Ver §9.

---

## 2. Contexto do repositório (o que existe hoje)

### 2.1 Loja
- `store_products`: tem `price_eur`, `cost_price` (permite calcular a margem), `max_discount_percent`, `is_preorder`.
- `store_purchases`: tem `price_eur`, `discount_eur` (desconto pago com Gold), `volume_discount_eur`,
  `amount_due_eur` (o que se paga em dinheiro), `paid_at`, `delivered_at`, `status`
  (`pending | delivered | refunded`), `buyer_name` (convidados), `cancel_token`.
- O pagamento é só **em dinheiro**, "junto da direção do clube" (`PurchaseDialog.tsx`).
- RPCs: `process_purchase`, `mark_purchase_paid(p_purchase_id, p_deliver)`,
  `mark_purchase_delivered`, `refund_purchase`, `delete_purchase_record`, `cancel_my_purchase`,
  `get_guest_purchases`.
- `mark_purchase_paid` é chamado em **dois sítios**: `OrderManagement.tsx` e `OverviewPanel.tsx`.

### 2.2 Problemas encontrados (o Cofre resolve-os)
| # | Problema | Onde |
|---|---|---|
| P1 | **Falha de segurança: anónimos conseguem chamar RPCs de coordenação.** `IF public.get_my_role() <> 'coordenador' THEN RAISE` com um visitante anónimo dá `NULL <> 'coordenador'` → `NULL` → o `IF` não dispara e a função corre. As funções têm `GRANT ... TO anon`. Um convidado que comprou sem conta sabe o id da sua encomenda (fica no browser) e pode marcá-la como paga com a anon key. Num produto digital, isso revela a chave sem pagar. | `mark_purchase_paid`, `mark_purchase_delivered`, `refund_purchase`, `delete_purchase_record`, `finalize_survey` (`<>`) e `list_club_members_for_assignment` (`NOT IN`, mesmo problema) |
| P2 | Ajudantes com `helper_role = 'coordenador'` conseguem confirmar pagamentos, reembolsar e apagar compras (usa `get_my_role()`). | as mesmas RPCs da Loja |
| P3 | `mark_purchase_paid` só guarda `paid_at`. Não fica **quem recebeu**, **como** (numerário/MB Way/transferência), nem uma referência. | `store_purchases`, `mark_purchase_paid` |
| P4 | No reembolso de uma compra paga, o site diz "o dinheiro tens de o devolver em mãos", mas não regista quem devolveu. | `refund_purchase`, `OrderManagement.tsx` |
| P5 | `delete_purchase_record` apaga compras reembolsadas **mesmo que tenham sido pagas**. Apaga o rasto do dinheiro. | `delete_purchase_record` |
| P6 | Não existe registo de **entrega do dinheiro ao tesoureiro**. | (não existe) |
| P7 | O desconto com Gold é dinheiro que o clube não recebe. `price_eur` e `amount_due_eur` não batem, e isso tem de aparecer como desconto nos relatórios, senão parece que falta dinheiro. | relatórios |

---

## 3. Conceitos

| Conceito | Significado |
|---|---|
| **Movimento** | Uma linha em `club_cash_movements`. Imutável. |
| **Fluxo normal** | **Quem compra paga a um coordenador** (em numerário ou por MB Way/transferência para a conta pessoal dele) e **o coordenador passa o dinheiro ao tesoureiro**, que o põe na conta da igreja. |
| **Detentor** (`holder_id`) | O coordenador que tem o dinheiro do clube, seja em numerário ou na sua conta pessoal. Só quando o dinheiro cai **diretamente na conta da igreja** (`to_church_account = true`, Fase 3) é que `holder_id` é `NULL` e o movimento não conta para o "em mão". |
| **Em mão** | Por detentor, seja qual for o método: entradas − reembolsos − despesas − entregas **confirmadas** (estornos incluídos com sinal contrário). O ecrã separa "em numerário" de "na minha conta", para cada um saber o que tem de entregar em dinheiro e o que tem de transferir. |
| **Limites** | O clube combina entregar ao tesoureiro pelo menos uma vez por mês, ou logo que alguém passe de um valor (ex.: 50 €). Os limites ficam em `store_settings` (`cofre_warn_days`, `cofre_warn_eur`, `cofre_alert_days`, `cofre_alert_eur`), para a direção os poder mudar. |
| **Em trânsito** | Entregas registadas mas ainda não confirmadas. Continuam a contar como "em mão" até serem confirmadas, e aparecem em destaque. |
| **Entrega à tesouraria** | O detentor passa o dinheiro ao tesoureiro (ou deposita-o na conta da igreja). Fecha com a confirmação de outra pessoa. |
| **Estorno** | Movimento que anula outro (`reverses_id`), com motivo obrigatório. Cada movimento só pode ser estornado uma vez. Um estorno não se estorna. |

### 3.1 Tipos de movimento (`cash_movement_kind`)
| Tipo | Efeito no "em mão" do detentor | Criado por |
|---|---|---|
| `venda` | **+** (se tem detentor) | automático em `mark_purchase_paid` |
| `reembolso` | **−** (se tem detentor) | automático em `refund_purchase` de compra paga |
| `entrada_outra` | **+** (se tem detentor) | manual: quotas, donativo para acampamento, rifa… |
| `despesa` | **−** (se tem detentor) | manual: material comprado com o dinheiro do clube que o coordenador tem (com comprovativo) |
| `entrega_tesouraria` | **−** quando confirmada | manual |
| `estorno` | o contrário do movimento que anula | manual |
| `abertura` | **+** | manual, uma vez por pessoa: contagem inicial do dinheiro que cada um já tem quando o Cofre arranca (ver §8, Fase 1) |

---

## 4. Base de dados (`supabase-migration-cofre.sql`)

### 4.1 Tipos
```sql
DO $$ BEGIN
  CREATE TYPE public.payment_method AS ENUM ('numerario', 'mbway', 'transferencia');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.cash_movement_kind AS ENUM
    ('venda', 'reembolso', 'entrada_outra', 'despesa', 'entrega_tesouraria', 'estorno', 'abertura');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
```

### 4.2 `store_purchases`: colunas novas
```sql
CREATE SEQUENCE IF NOT EXISTS public.store_payment_ref_seq;

ALTER TABLE public.store_purchases
  ADD COLUMN IF NOT EXISTS payment_method public.payment_method,
  ADD COLUMN IF NOT EXISTS received_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS payment_ref text;
```
- `payment_ref`: formato `DA-0001`, gerado num trigger `BEFORE INSERT`
  (`'DA-' || lpad(nextval('store_payment_ref_seq')::text, 4, '0')`). Fazer backfill das compras
  existentes por ordem de `created_at` e depois aplicar `UNIQUE` e `NOT NULL`.
- A referência mostra-se ao comprador ("Referência: DA-0427") e é a que ele escreve na descrição do
  MB Way ou da transferência (Fase 3).

### 4.3 `club_cash_movements`
```sql
CREATE TABLE IF NOT EXISTS public.club_cash_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  occurred_on   date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Lisbon')::date,
  kind          public.cash_movement_kind NOT NULL,
  amount_eur    numeric(10,2) NOT NULL CHECK (amount_eur > 0),
  method        public.payment_method,              -- NULL só em 'estorno' (herda do original)
  to_church_account boolean NOT NULL DEFAULT false, -- true = caiu direto na conta da igreja (Fase 3)
  holder_id     uuid REFERENCES public.profiles(id), -- coordenador que tem o dinheiro (em mão ou na conta pessoal)
  purchase_id   uuid REFERENCES public.store_purchases(id) ON DELETE RESTRICT,
  description   text NOT NULL CHECK (length(btrim(description)) > 0),
  receipt_path  text,                                -- Storage, bucket privado (Fase 2)
  treasurer_name text,                               -- em 'entrega_tesouraria': a quem foi entregue
  created_by    uuid NOT NULL REFERENCES public.profiles(id),
  confirmed_by  uuid REFERENCES public.profiles(id), -- só em 'entrega_tesouraria'
  confirmed_at  timestamptz,
  reverses_id   uuid UNIQUE REFERENCES public.club_cash_movements(id),

  CONSTRAINT cofre_estorno_check CHECK ((kind = 'estorno') = (reverses_id IS NOT NULL)),
  -- Ou tem detentor, ou foi direto para a conta da igreja: nunca as duas coisas, nunca nenhuma.
  CONSTRAINT cofre_holder_check CHECK (
    kind = 'estorno' OR (to_church_account = (holder_id IS NULL))
  ),
  CONSTRAINT cofre_church_not_cash_check CHECK (
    NOT (to_church_account AND method = 'numerario')
  ),
  CONSTRAINT cofre_confirm_only_handover CHECK (
    confirmed_by IS NULL OR kind = 'entrega_tesouraria'
  ),
  CONSTRAINT cofre_four_eyes CHECK (
    confirmed_by IS NULL OR (confirmed_by <> created_by AND confirmed_by IS DISTINCT FROM holder_id)
  )
);
CREATE INDEX IF NOT EXISTS club_cash_movements_holder_idx  ON public.club_cash_movements(holder_id);
CREATE INDEX IF NOT EXISTS club_cash_movements_purchase_idx ON public.club_cash_movements(purchase_id);
CREATE INDEX IF NOT EXISTS club_cash_movements_occurred_idx ON public.club_cash_movements(occurred_on);
```

### 4.4 Imutabilidade (trigger)
- `BEFORE DELETE` → `RAISE EXCEPTION 'Os movimentos do Cofre não se apagam. Faz um estorno.'`
- `BEFORE UPDATE` → só é permitido passar `confirmed_by`/`confirmed_at` de `NULL` para um valor,
  numa `entrega_tesouraria`. Qualquer outra alteração dá erro.
- O trigger aplica-se mesmo a funções `SECURITY DEFINER`. É essa a ideia.

### 4.5 RLS
```sql
ALTER TABLE public.club_cash_movements ENABLE ROW LEVEL SECURITY;
-- Só leitura, só coordenação real. Escrita SÓ por RPC.
CREATE POLICY "Cofre: coordenação real lê" ON public.club_cash_movements
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
REVOKE INSERT, UPDATE, DELETE ON public.club_cash_movements FROM anon, authenticated;
```

### 4.6 Vista `cofre_em_mao`
Uma linha por detentor: `holder_id`, `full_name`, `em_mao_eur`, `em_transito_eur`,
`ultimo_movimento`. Os sinais seguem a §3.1. A vista é `security_invoker = true`, para herdar a
RLS da tabela.

---

## 5. RPCs

**Regra para todas:** `SECURITY DEFINER`, `SET search_path = public`, e a primeira linha é
```sql
IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
  RAISE EXCEPTION 'Sem permissão.';
END IF;
```
(`IS DISTINCT FROM`, nunca `<>`: ver P1). `REVOKE EXECUTE ... FROM anon` em todas.

| RPC | O que faz |
|---|---|
| `cofre_register(p_kind, p_amount, p_method, p_holder_id, p_description, p_occurred_on, p_receipt_path)` | Só para `entrada_outra`, `despesa` e `abertura`. `abertura` só uma vez por detentor (erro se já houver). Numa `despesa` em numerário, valida que o detentor tem saldo suficiente. |
| `cofre_request_handover(p_amount, p_method, p_treasurer_name, p_note, p_receipt_path)` | Cria `entrega_tesouraria` com `holder_id = auth.uid()`. Valida `p_amount <= em_mao`. `p_method`: `numerario` (entregou em mão ao tesoureiro ou depositou) ou `transferencia` (transferiu da conta pessoal para a conta da igreja). |
| `cofre_confirm_handover(p_movement_id)` | Preenche `confirmed_by`/`confirmed_at`. Falha se quem chama criou o movimento ou era o detentor (o CHECK também o garante). |
| `cofre_reverse(p_movement_id, p_reason)` | Cria `estorno` com o mesmo valor, método e detentor, e `description = 'Estorno: ' || p_reason`. Não deixa estornar movimentos `venda` nem `reembolso` ligados a compras (esses corrigem-se pela Loja, ver §6.3) nem estornos. |
| `cofre_overview()` | `jsonb` com o "em mão" por pessoa, o total em trânsito, as entregas por confirmar (com `can_confirm` calculado para quem chama) e os totais do mês. |
| `cofre_report(p_from date, p_to date)` | Linhas para o relatório (§7.3): movimentos do período e um resumo da loja por produto (unidades, faturado, descontos Gold, descontos de volume, recebido, custo e margem). |

---

## 6. Integração com a Loja

### 6.1 `mark_purchase_paid`: assinatura nova
```sql
DROP FUNCTION IF EXISTS public.mark_purchase_paid(uuid, boolean);
CREATE FUNCTION public.mark_purchase_paid(
  p_purchase_id uuid,
  p_deliver boolean DEFAULT false,
  p_method public.payment_method DEFAULT 'numerario',
  p_received_by uuid DEFAULT NULL,      -- NULL = quem está a confirmar
  p_to_church_account boolean DEFAULT false  -- só existe na UI a partir da Fase 3
) ...
```
- Permissão: `get_my_real_role()`, com `IS DISTINCT FROM`.
- Atualiza `paid_at`, `payment_method`, `received_by` (= `COALESCE(p_received_by, auth.uid())`) e
  mantém a lógica atual de entrega e digital.
- Se `amount_due_eur > 0`, insere um movimento `venda`: `amount_eur = amount_due_eur`,
  `method = p_method`, `holder_id` = quem recebeu (também quando recebeu por MB Way ou
  transferência na conta pessoal). Só com `p_to_church_account = true` fica `holder_id = NULL`,
  `purchase_id`, e `description` = `'DA-0427 · <produto> ×<qtd> · <comprador>'`.
- É idempotente: se a compra já tinha `paid_at`, não cria um segundo movimento.
- `p_received_by` tem de ser um coordenador real (valida). Se não for, dá erro.

### 6.2 `refund_purchase`: assinatura nova
```sql
DROP FUNCTION IF EXISTS public.refund_purchase(uuid);
CREATE FUNCTION public.refund_purchase(
  p_purchase_id uuid,
  p_method public.payment_method DEFAULT 'numerario',
  p_from_church_account boolean DEFAULT false
) ...
```
- Mantém o que já faz (devolver Gold e stock, marcar `refunded`).
- Se a compra estava paga e `amount_due_eur > 0`, insere `reembolso` com
  `holder_id = auth.uid()` (quem devolveu, em mão ou da sua conta). Só quando a devolução foi feita
  pela tesouraria (`p_from_church_account = true`) é que fica `holder_id = NULL`.
- Num reembolso feito por um coordenador, valida que ele tem saldo suficiente no Cofre. Se não tiver, o
  erro deve dizer: "Não tens esse dinheiro em mão no Cofre. Pede a quem recebeu para fazer o
  reembolso."

### 6.3 `delete_purchase_record`
- Passa a recusar compras com `paid_at IS NOT NULL`: "Esta compra teve dinheiro envolvido e fica no
  histórico." Só se apagam pedidos cancelados que nunca foram pagos.
- O `ON DELETE RESTRICT` do `purchase_id` é a segunda barreira.

### 6.4 `mark_purchase_delivered`
- Só corrige a permissão (P1/P2). Não mexe em dinheiro.

### 6.5 UI da Loja
- **`OrderManagement.tsx`:** os botões "Pago" e "Pago + Entregue" abrem um diálogo pequeno com
  *Como foi pago?* (Numerário / MB Way / Transferência, por omissão Numerário) e *Quem recebeu?*
  (por omissão "Eu", com lista de coordenadores reais; a opção "Conta da igreja" só aparece na
  Fase 3). O cartão da encomenda mostra a `payment_ref` e, depois de pago, "Recebido por X ·
  MB Way".
- **Reembolsar:** o diálogo pergunta o método e explica que o valor sai do teu "em mão".
- **`OverviewPanel.tsx`:** usa o mesmo diálogo (ou chama com os valores por omissão). Não pode ficar
  a chamar a assinatura antiga (ver §9).
- **`PurchaseDialog.tsx` / `MyOrders.tsx` / encomendas de convidados:** mostrar "Referência:
  DA-0427" no resultado e na lista de encomendas.
- O botão "Apagar registo" só aparece em compras canceladas que nunca foram pagas.

---

## 7. Ecrãs do Cofre

### 7.1 Acesso
- Rota `app/admin/ferramentas/cofre/page.tsx` (Server Component). Se
  `get_my_real_role() !== 'coordenador'`, redireciona para `/admin?tab=tools`.
- `ToolsPanel.tsx` recebe `isRealCoordenador` e só mostra o cartão do Cofre nesse caso. Ícone
  `Vault` (lucide), cor `from-emerald-600 to-teal-700`, sem `projectorHref` (nunca vai ao projetor).
  Descrição: *"Quem tem dinheiro do clube na mão, entregas à tesouraria e relatório da loja."*

### 7.2 Layout (mobile-first, usado sobretudo ao telemóvel no fim das reuniões)
1. **Cabeçalho com 3 números:** Em mão (total), Em trânsito, Entregue à tesouraria neste mês.
2. **"Quem tem dinheiro do clube"**: um cartão por pessoa com saldo diferente de zero, com o
   valor (dividido em "em numerário" e "na minha conta") e há quanto tempo tem o dinheiro. O cartão
   fica laranja ou vermelho conforme os **limites** (§3). O meu cartão tem o botão **"Entreguei ao
   tesoureiro"**, que abre o diálogo: valor (por omissão tudo o que tenho), a quem entreguei,
   em mão / depósito / transferência e, na Fase 2, foto do talão ou do comprovativo.
3. **"Por confirmar"**: entregas pendentes. O botão **"Confirmo"** só aparece a quem pode
   confirmar. Texto de ajuda: *"Confirma só se viste o dinheiro ser entregue ou o talão do
   depósito."*
4. **Movimentos**: lista cronológica, com filtros por período (este mês / mês passado /
   personalizado) e por tipo. Cada linha tem tipo, valor com sinal, detentor, descrição e quem
   registou. As linhas estornadas aparecem riscadas, com o estorno por baixo. Ação "Estornar"
   com motivo obrigatório.
5. **Botões flutuantes:** "+ Despesa", "+ Outra entrada", "Relatório", "Exportar Excel".

### 7.3 Relatório (Fase 2)
- Período à escolha. Pensado para enviar ao tesoureiro e mostrar à comissão.
- Secção **Loja**: por produto, unidades, valor de tabela, descontos Gold, descontos de volume,
  recebido, custo (`cost_price × unidades`, "—" se não houver custo) e margem. Uma linha de
  totais. Explicar numa nota que o desconto Gold é pago pelo clube (P7).
- Secção **Movimentos** do período, com os totais por tipo.
- Secção **Situação**: em mão por pessoa e em trânsito.
- **Exportar para Excel (`.xlsx`)**: é assim que os registos chegam ao tesoureiro, que não tem
  conta na plataforma. Usar `exceljs` (dependência nova) numa rota de servidor
  `app/admin/ferramentas/cofre/exportar/route.ts`, que valida o coordenador real e devolve o ficheiro
  `Cofre-Desbravadores-Abrantes-AAAA-MM.xlsx`. Folhas:
  1. **Resumo**: período, totais por tipo, em mão por pessoa, em trânsito, data e quem exportou.
  2. **Loja**: a tabela por produto descrita acima, com linha de totais.
  3. **Movimentos**: uma linha por movimento (data, tipo, valor com sinal, método, detentor,
     referência da compra, descrição, quem registou, quem confirmou). Os estornos ficam visíveis.
  Valores como números com formato `#,##0.00 €` (não texto), cabeçalho fixo, filtros automáticos
  e colunas com largura ajustada.
- Ter também uma vista para imprimir (`@media print`), para levar à reunião da comissão.

---

## 8. Plano faseado

### Fase 0: segurança (entra sozinha e já, antes do resto)
Ficheiro próprio: `supabase-migration-security-null-role-fix.sql`.
- Nas 6 funções de P1, trocar `get_my_role() <> 'coordenador'` por
  `get_my_real_role() IS DISTINCT FROM 'coordenador'` nas da Loja (também resolve P2), e por
  `IS DISTINCT FROM` / `COALESCE(..., '') NOT IN (...)` nas outras, mantendo o papel que já usam.
- `REVOKE EXECUTE ... FROM anon` nas RPCs de coordenação da Loja.
- Procurar no resto do schema o mesmo padrão (`<>` ou `NOT IN` com `get_my_role()` /
  `get_my_real_role()` dentro de `IF ... RAISE`) e corrigir.
- Teste: com a anon key, `rpc('mark_purchase_paid', …)` tem de falhar com "Sem permissão".

### Fase 1: o Cofre a funcionar
- Migração §4 (tipos, colunas, sequência + backfill, tabela, trigger, RLS, vista).
- RPCs §5 sem comprovativos e sem relatório.
- §6 completo (Loja integrada).
- Ecrã §7.2, pontos 1 a 5, sem o botão "Relatório".
- **Arranque:** compras pagas antes do Cofre **não** geram movimentos. No primeiro dia, cada
  coordenador conta o dinheiro do clube que tem consigo e regista uma `abertura`.

### Fase 2: comprovativos e relatório
- Bucket privado `cofre-comprovativos` (só coordenação real lê e escreve), com foto em despesas e
  entregas.
- `cofre_report` e §7.3 (exportação Excel `.xlsx` e impressão).

### Fase 3 (opcional): pagamento direto para a conta da igreja (**só se o tesoureiro quiser**)
O fluxo normal continua a ser pagar a um coordenador. Esta fase só acrescenta a opção de o
comprador pagar diretamente à igreja.
- `store_settings`: `payment_iban text`, `payment_mbway text`, `payment_instructions text`, todos
  `NULL` por omissão. Enquanto estiverem `NULL`, a loja continua "em dinheiro" como hoje.
- Se estiverem preenchidos, o resultado da compra mostra: *"Paga por MB Way para <número> ou por
  transferência para <IBAN>, com a referência **DA-0427** na descrição."*
- O coordenador marca "Pago (MB Way)" quando o tesoureiro confirma que o pagamento entrou.

### Fase 4 (opcional): pausa ao sábado
- A loja não aceita encomendas do pôr do sol de sexta ao pôr do sol de sábado (Abrantes). Mostra
  "A loja reabre ao fim do sábado". A hora do pôr do sol é calculada no servidor, sem dependências
  externas.

---

## 9. Armadilhas deste repositório

1. **Overloads no PostgREST.** `CREATE OR REPLACE` com parâmetros novos **não substitui**: cria
   uma segunda função, e o `supabase.rpc('mark_purchase_paid', {…})` passa a dar erro de
   ambiguidade. Faz sempre `DROP FUNCTION IF EXISTS` com a assinatura antiga primeiro, e volta a
   dar os `GRANT`.
2. **`get_my_role()` inclui ajudantes.** Para dinheiro usa sempre `get_my_real_role()`. A página
   `/admin` já distingue `isCoordenador` de `isRealCoordenador`: usa o segundo.
3. **`NULL` em comparações** (P1). `IS DISTINCT FROM`, sempre.
4. **Euros no TypeScript.** O Supabase devolve `numeric` como `string` ou `number` conforme a
   configuração. Converte para **cêntimos inteiros** logo à entrada (`Math.round(Number(x) * 100)`)
   e formata com o `formatEur` que já existe. Nunca somes floats.
5. **Fuso horário.** Os relatórios e os "este mês" usam `Europe/Lisbon`, não UTC
   (`occurred_on` já é uma data local).
6. **`supabase-schema-completo.sql`** é o SQL único usado para montar outro clube (ver README e
   `NOVO-CLUBE.md`). Atualiza-o no fim de cada fase, e a secção da Loja no README.
7. **`revalidatePath`** em `/admin`, `/admin/ferramentas/cofre` e `/shop` depois de marcar
   pago ou reembolsar.
8. **Convidados** (compras sem conta, `buyer_name`): a `payment_ref` também aparece em
   `get_guest_purchases`.

---

## 10. Decisões em aberto (perguntar ao Daniel / direção antes de fechar)

1. **Ajudantes com papel de coordenador** devem poder marcar compras como pagas? Esta spec diz
   **não**. Mexer em dinheiro fica só para coordenadores reais.
2. ~~O tesoureiro vai ter conta na plataforma?~~ **Decidido: não.** O Cofre é uma ferramenta do
   clube. O tesoureiro recebe os registos em Excel (§7.3). As entregas são confirmadas por outro
   coordenador, de preferência com a foto do talão ou do recibo do tesoureiro (Fase 2).
3. **Transparência para os pais:** mostrar no site um resumo do que a loja rendeu e para onde foi o
   lucro (ex.: "Acampamento de primavera")? Seria uma Fase 5.
4. ~~Para onde se paga?~~ **Decidido:** paga-se aos coordenadores (numerário ou MB Way/
   transferência para a conta pessoal), e eles passam o dinheiro ao tesoureiro. O pagamento direto
   à igreja (Fase 3) fica como opção futura.
5. **Limites de entrega:** quais são os valores? A spec sugere aviso aos 14 dias ou 50 € e alerta aos
   30 dias ou 100 €.

---

## 11. Pré-vendas com custo e passagens (2026-12-05)

Migração `supabase-migration-store-preorder-costs.sql` (correr depois da do Cofre).

### 11.1 Dinheiro para o fornecedor
- `store_products.preorder_owner_id`: o **responsável** de uma pré-venda (coordenador que encomenda ao
  fornecedor). Só em artigos por encomenda com `cost_price`; o trigger `store_products_preorder_guard`
  verifica-o e bloqueia o custo, o responsável e o "por encomenda" depois da primeira reserva paga.
- `club_cash_movements.pool`: `'clube'` (omissão) ou `'fornecedor'` (com `product_id`). Quando uma
  reserva de uma pré-venda com responsável é paga, `cofre_record_sale` cria duas vendas:
  `min(custo × quantidade, pago)` no pool do fornecedor e o resto (margem) no do clube.
- `cofre_em_mao.em_mao_eur` (e numerário/conta) contam **só o clube**; `para_fornecedor_eur` à parte.
  `cofre_balance(holder, método, pool, artigo)` idem.
- Correção (`correct_purchase_payment`) estorna e volta a criar cada parte; reembolso antes de
  encomendado devolve cada parte do pool certo de quem devolve.

### 11.2 "Encomendado ao fornecedor"
- `store_preorder_mark_ordered(artigo, pago, método)`: só depois do prazo e sem reservas por pagar.
  Com responsável e dinheiro reservado R e pago P: `pagamento_fornecedor` de R no responsável (pool
  fornecedor); se P < R, `sobra_fornecedor` de R − P (dinheiro do clube, com o responsável); se P > R,
  a diferença fica com o responsável e não entra no Cofre. Guarda `ordered_at`, `ordered_by`,
  `supplier_paid_eur`.
- Depois: `process_purchase` recusa reservas novas e `refund_purchase` tira tudo do clube.
- `store_preorder_undo_ordered(artigo, motivo)`: estorna o pagamento e a sobra e limpa o encomendado.
- Sem responsável (pré-vendas antigas): só marca `ordered_at`, sem movimentos.

### 11.3 Passagens
- `cofre_transfers` (só leitura para a coordenação real; escrita pelas funções).
- `cofre_transfer_create`: entre duas pessoas fica `pendente`; a própria pessoa (numerário ↔ conta)
  fica logo `confirmada`. Não deixa passar mais do que a pessoa tem menos o que já está a passar.
- `cofre_transfer_confirm`: só quem passa ou quem recebe, e nunca quem a registou (quatro olhos).
  Verifica outra vez o dinheiro e cria `passagem_saida` + `passagem_entrada` (com `transfer_id`).
- `cofre_transfer_cancel`: quem registou ou uma das pessoas, enquanto está pendente.
- As passagens não se estornam (faz-se a passagem ao contrário) e não contam como entradas nem
  saídas nos totais do clube.

## 12. Mandatos e assinaturas do relatório (2026-12-10)

O site só guarda o papel (`desbravador` / `dirigente` / `coordenador`) e não sabe quando alguém o
deixou de ter. Para o relatório levar as assinaturas da coordenação **dessa altura**:

- `club_mandates` (`supabase-migration-cofre-mandatos.sql`): `person_name`, `title`, `starts_on`,
  `ends_on` (vazio = em funções) e `profile_id`. Imprime-se sempre o nome guardado. Só a
  coordenação real lê e escreve, diretamente na tabela (RLS).
- Funções: lista fixa (`MANDATE_TITLES` em `lib/cofre-mandates.ts`: Diretor, Vice-Diretor,
  Secretário, Tesoureiro) + "Outro" com texto livre. A ordem da lista é a ordem das
  assinaturas.
- Membros → Gerir → **Cargo** → "Função na coordenação" (`app/admin/components/MemberMandates.tsx`):
  só para membros coordenadores (não dirigentes) e só a coordenação real vê. Adicionar, editar
  (data de fim) e apagar (só enganos). Quem já não é coordenador mas tem funções antigas continua a
  vê-las ali, sem poder adicionar novas. Ao tirar o cargo de coordenador, as funções em curso
  terminam nesse dia. As funções atuais aparecem como selo ao lado do nome na lista de membros.
- Relatório: uma linha de assinatura por cada mandato em funções em algum dia do período, com
  "até …" / "desde …" quando a pessoa não esteve o período todo. Sem mandatos (ou sem a
  migração), quatro linhas em branco. O Excel não leva assinaturas.

### 12.1 Mudanças de cargo marcadas

- `club_role_changes` (`supabase-migration-mudancas-cargo.sql`): pessoa, dia, cargo novo, classe de
  liderança (só dirigente) e função nova (só coordenador; vazio = manter as atuais). Uma pendente
  por pessoa. Só a coordenação real lê; escreve-se só pelas funções.
- `club_role_change_create`: se o dia já chegou faz-se logo; senão fica `pendente`. Recusa mudanças
  que não mudam nada. `club_role_change_cancel`: pendentes ou que falharam.
- `club_process_role_changes()` (service role): faz as do dia, promoções a coordenador primeiro;
  uma que falhe fica `falhou` com o motivo. pg_cron `club-role-changes` de hora a hora; sem
  pg_cron, `processRoleChanges()` ao abrir o /admin e o relatório do Cofre.
- Ao fazer: muda o cargo; quem deixa de ser coordenador, ou fica com função nova, tem as funções em
  curso terminadas na véspera; a função nova começa nesse dia. Nunca deixa o clube sem coordenador
  (verificação própria, porque o trigger só verifica com sessão).
- UI: Membros → Gerir → Cargo → "Mudança marcada" (`ScheduledRoleChange.tsx`), a partir de amanhã
  (para hoje usa-se "Guardar cargo"). Selo "Muda a dd/mm" na lista.

## 13. Quotas, dar a mais e juros (2026-12-10)

Migração `supabase-migration-cofre-quotas.sql` (correr **antes** do deploy, depois da `-mudancas-cargo`).
Tipos de movimento novos: `quota`, `donativo` e `juros` (todos entram no "em mão"; só no dinheiro do clube).

### 13.1 Quotas
- Aba **Quotas** do `/admin` (só coordenação real), com o número de "Já paguei" por confirmar.
- **Interruptor** (`quota_settings.enabled`) e **plano** (`quota_plans`): mensal ou anual, valor, dia do prazo
  (1–28) e, nas mensais, meses sem quota. No máximo um plano aberto. Mudar o valor ou a periodicidade fecha o
  plano no fim do **último período já aberto** (incluindo os pagos adiantado) e cria um plano novo a seguir:
  os períodos que já existem nunca mudam de valor. Enquanto o plano não abriu nenhum período muda-se como está.
  Desligar fecha o plano aberto (ou apaga-o, se ainda não abriu nada); as quotas que existem ficam.
- **Períodos** (`quota_periods`): um mês, ou 12 meses a contar do mês em que o plano começou (ex.: setembro a
  agosto). Abrem-se por `quota_sync()` (pg_cron `quotas-sync`, de hora a hora; sem pg_cron, ao abrir o Painel
  ou a aba). Cada período novo cria uma quota (`quota_charges`) para cada **desbravador e dirigente** (sem
  contas de teste, `is_hidden_from_ranking`, nem isentos) que já estava no clube nesse período
  (`profiles.created_at`). No período em curso, quem entra (ou deixa de estar isento) recebe a quota.
- **Pagamentos** (`quota_payments`): um pagamento cobre várias quotas e várias pessoas. O membro (ou um adulto
  da família pelas crianças, `quota_can_act_for`) diz **"Já paguei"** no Painel (`quota_declare_payment`), com
  o método e o coordenador a quem pagou, e pode pagar **adiantado** (até 12 meses ou 1 ano; o período abre-se
  logo, só com a quota de quem paga). Fica `a_confirmar` até um coordenador **confirmar**
  (`quota_confirm_payment`, pode corrigir quem recebeu, o método e o que deu a mais) ou **recusar** com motivo
  (o membro vê-o 30 dias). Quem disse pode **desfazer** enquanto não é confirmado. A coordenação também
  **regista logo como pago** (`quota_record_payment`). Só ao confirmar entra no Cofre: movimento `quota`
  (+ `donativo` com o extra), com `quota_payment_id`. Um engano **anula-se** nas Quotas
  (`quota_reverse_payment`: estornos no Cofre e as quotas voltam a "por pagar"); o `cofre_reverse` recusa-o.
- **Perdões** (não mexem no Cofre, desfazem-se): perdoar quotas a uma pessoa (`quota_forgive`), perdoar um
  período a todos (`quota_forgive_period`: as já pagas ficam pagas; quem entra depois não recebe a quota) e
  **isentar** (`quota_exemptions`, `quota_set_exempt`: sem quotas novas e, por omissão, as por pagar perdoadas).
  No Painel, uma quota perdoada simplesmente não aparece.
- Os membros não leem `quota_charges` nem `quota_payments`: o Painel usa `quota_my_overview()`
  (a pessoa e as crianças da sua família).

### 13.2 Dar a mais
- `mark_purchase_paid(..., p_extra_eur)`: o diálogo "Pago" tem o campo **Recebido**; acima do valor pergunta se o
  extra fica para o clube (donativo) ou se se deu o troco. Numa encomenda **já paga**: botão "Deu a mais"
  (`store_purchase_add_extra`, por omissão com quem recebeu a encomenda e o mesmo método).
- O extra é um movimento `donativo` ligado à encomenda (`purchase_id`), à parte da venda: o resumo da loja e as
  margens não mudam. Nas pré-vendas vai todo para o clube. Fica em `store_purchases.extra_eur` (o comprador vê-o
  no histórico). "Corrigir" leva também o donativo; estornar o donativo tira o extra da encomenda; um reembolso
  **não** devolve o extra (se for preciso, estorna-se o donativo no Cofre).

### 13.3 Juros e mudar tipo
- "Entrada" no Cofre escolhe **Outra entrada**, **Donativo** ou **Juros**. Juros só na conta (MB Way /
  transferência), nunca em numerário (também uma `CHECK` na tabela).
- **Mudar tipo** (`cofre_reclassify`) numa outra entrada, donativo ou juros: estorno + movimento novo com o mesmo
  valor, pessoa, método, dia e comprovativo. Um donativo pode ficar ligado a uma encomenda paga (ex.: a
  "Extra da Kelly" registada à mão passa a donativo da encomenda DA-0008).

### 13.4 Contribuições por evento
Migração `supabase-migration-cofre-contribuicoes.sql` (depois da `-cofre-quotas`). Tipo de movimento novo: `contribuicao`.
**São uma coisa à parte das quotas**: separador próprio ("Contribuições") na aba Quotas, interruptor próprio
(ligam-se sem quotas), isenções próprias, cartão e aviso próprios no Painel, e um pagamento nunca junta quotas e
contribuições (`quota_collect_charges` recusa).
- **Interruptor** (`quota_settings.event_fees_enabled`) e **valor por omissão** (`event_fee_default_eur`, ex.: 1 €),
  gravados com `quota_save_event_settings` (diálogo "Definições das contribuições").
- **Isentos das contribuições** (`event_fee_exemptions`, `quota_set_event_exempt`), independentes dos isentos das
  quotas. Isentar perdoa as por pagar; tirar a isenção volta a acertar os eventos em que a pessoa esteve presente. Desligado: o formulário
  dos eventos não mostra a contribuição, não nascem contribuições novas e o Painel não as mostra (as que existem ficam).
- Cada evento pode **pedir contribuição** (`events.fee_eur`, NULL = não). Ao criar, vem ligado com o valor por omissão.
- **Quem deve:** quem ficou **presente ou atrasado** e é desbravador ou dirigente (sem contas de teste nem isentos
  das contribuições). Quem faltou não deve. A contribuição é uma `quota_charges` com `event_id` (em vez de `period_id`).
  Nasce/sai sozinha com as presenças (trigger `quota_event_attendance_changed`) e segue o valor do evento
  (`quota_event_fee_changed`) enquanto não estiver paga. O que está pago ou à espera de confirmação nunca muda.
- Pagamentos como nas quotas, mas à parte: "Já paguei" no cartão "Contribuições" do Painel, confirmar, registar
  ("Pagaram na reunião", vários de uma vez), anular e perdoar.
- Um evento com contribuições pagas ou à espera de confirmação **não se apaga** (`quota_event_keep_paid`).

### 13.5 Eventos pagos (inscrições)
Migração `supabase-migration-cofre-inscricoes.sql` (depois da `-cofre-contribuicoes`). Tipo de movimento novo: `inscricao`.
- No formulário do evento, **Dinheiro**: Gratuito, Contribuição (só com as contribuições ligadas) ou **Pago (inscrição)**,
  com o preço por pessoa (`events.price_eur`). Um evento não tem as duas coisas, e um evento pago pede confirmação de
  presença (`events_money_mode_check`). Não há interruptor geral: cada evento decide.
- **Quem deve:** quem diz **«Vou»** (qualquer cargo, sem contas de teste). `quota_charges` ganha `kind`
  (`quota` / `contribuicao` / `inscricao`). Nasce/sai com as respostas (trigger `quota_event_rsvp_changed`) e segue o
  preço enquanto não está paga. Mudar para «Não vou» antes de pagar tira a inscrição; depois de pagar, fica.
- Paga-se de uma vez, como as quotas, mas à parte (um pagamento nunca junta tipos): cartão **Inscrições** no Painel
  (conta logo, mesmo antes do evento), separador **Inscrições** na aba Quotas com "Pagaram", perdoar, **Reembolsar**
  (`quota_refund_charge`: movimento `reembolso` no "em mão" de quem devolve; um pagamento com reembolsos já não se
  anula) e **Registar visita** (`quota_register_guest`: `guest_name`, já paga; anular uma visita deixa-a perdoada).
- **Presenças:** `event_unpaid_registrations` mostra "Não pagou a inscrição" / "Inscrição a confirmar" (só avisa).
- Um evento com contribuições pagas não passa a pago, nem o contrário (`quota_event_mode_guard`).

### 13.6 Compras para oferecer
Migração `supabase-migration-store-gifts.sql`. Não há tipo de movimento novo: é uma `venda` (há um artigo que sai), com
a mesma divisão custo/margem nas pré-vendas e "· para oferecer" na descrição (`cofre_purchase_label`).
- O nome de quem recebe **nunca** vai para o Cofre: está em `store_gift_recipients` (só coordenação real).
- `cofre_store_summary` devolve `gift_units` e `gift_eur`, já incluídos nas unidades e no recebido do artigo.
- Com unidades entregues não se reembolsa: anula-se primeiro a entrega.
