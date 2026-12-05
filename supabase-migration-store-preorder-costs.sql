-- ============================================
-- PRÉ-VENDAS COM CUSTO + PASSAGENS DE DINHEIRO NO COFRE
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-cofre.sql. Idempotente: corre-se inteira
-- no SQL Editor e pode voltar a correr-se. Decisões de 2026-12-05.
--
--  1. Pré-vendas com custo: num artigo por encomenda pode-se definir o custo por
--     unidade (cost_price) e o RESPONSÁVEL (preorder_owner_id: o coordenador
--     que encomenda ao fornecedor). Quando uma reserva é paga, o Cofre divide-a:
--     custo × quantidade fica como dinheiro PARA O FORNECEDOR (pool
--     'fornecedor', nunca é do clube) e o resto é venda do clube.
--     O custo e o responsável ficam bloqueados depois da primeira reserva paga.
--  2. "Encomendado ao fornecedor" (store_preorder_mark_ordered): só depois do
--     prazo e sem reservas por pagar. Regista quanto se pagou ao fornecedor.
--     Custo real mais alto → a diferença fica com o responsável (fora do
--     Cofre); mais baixo → a diferença passa a ser dinheiro do clube.
--     Depois disso não há reservas novas e um reembolso sai todo do clube.
--     Nas pré-vendas sem responsável (as antigas) só arruma o artigo.
--  3. Passagens (cofre_transfers): passar dinheiro a outro coordenador ou de
--     numerário para a conta (e o contrário). Entre duas pessoas só conta
--     quando a OUTRA pessoa confirma; a mudança de numerário/conta da própria
--     pessoa conta logo.
--  4. cofre_em_mao: "em mão" passa a ser só o dinheiro do clube; o dinheiro
--     para o fornecedor aparece à parte (para_fornecedor_eur).
-- ============================================

-- Tipos de movimento novos. Em bloco próprio: um valor novo de um enum só se
-- pode usar depois de o bloco que o cria ter terminado.
BEGIN;
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'passagem_saida';
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'passagem_entrada';
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'pagamento_fornecedor';
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'sobra_fornecedor';
COMMIT;

BEGIN;

-- ============================================================================
-- 1. ARTIGOS: responsável e "encomendado"
-- ============================================================================
ALTER TABLE public.store_products
  ADD COLUMN IF NOT EXISTS preorder_owner_id uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS ordered_at timestamptz,
  ADD COLUMN IF NOT EXISTS ordered_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS supplier_paid_eur numeric(10,2);

-- A loja (e o anon) precisa de saber se já foi encomendado. O responsável e o
-- valor pago ao fornecedor só se leem por get_store_product_costs (coordenação
-- real), como o cost_price. INSERT/UPDATE continuam como estavam.
GRANT SELECT (ordered_at) ON public.store_products TO anon, authenticated;

-- ============================================================================
-- 2. COFRE: de quem é o dinheiro (clube ou fornecedor de uma pré-venda)
-- ============================================================================
ALTER TABLE public.club_cash_movements
  ADD COLUMN IF NOT EXISTS pool text NOT NULL DEFAULT 'clube',
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.store_products(id),
  ADD COLUMN IF NOT EXISTS transfer_id uuid;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cofre_pool_check') THEN
    ALTER TABLE public.club_cash_movements ADD CONSTRAINT cofre_pool_check
      CHECK (pool IN ('clube', 'fornecedor') AND (pool = 'clube' OR product_id IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cofre_supplier_kind_check') THEN
    ALTER TABLE public.club_cash_movements ADD CONSTRAINT cofre_supplier_kind_check
      CHECK (
        (kind <> 'pagamento_fornecedor' OR pool = 'fornecedor')
        AND (kind <> 'sobra_fornecedor' OR (pool = 'clube' AND product_id IS NOT NULL))
        AND ((kind IN ('passagem_saida', 'passagem_entrada')) = (transfer_id IS NOT NULL))
      );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS club_cash_movements_product_idx ON public.club_cash_movements(product_id);

-- ============================================================================
-- 3. PASSAGENS ENTRE COORDENADORES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cofre_transfers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid NOT NULL REFERENCES public.profiles(id),
  from_holder  uuid NOT NULL REFERENCES public.profiles(id),
  from_method  public.payment_method NOT NULL,
  to_holder    uuid NOT NULL REFERENCES public.profiles(id),
  to_method    public.payment_method NOT NULL,
  amount_eur   numeric(10,2) NOT NULL CHECK (amount_eur > 0),
  pool         text NOT NULL DEFAULT 'clube',
  product_id   uuid REFERENCES public.store_products(id),
  note         text CHECK (note IS NULL OR length(note) <= 300),
  status       text NOT NULL DEFAULT 'pendente',
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES public.profiles(id),

  CONSTRAINT cofre_transfers_pool_check CHECK (pool IN ('clube', 'fornecedor') AND (pool = 'clube' OR product_id IS NOT NULL)),
  CONSTRAINT cofre_transfers_status_check CHECK (status IN ('pendente', 'confirmada', 'cancelada')),
  CONSTRAINT cofre_transfers_change_check CHECK (from_holder <> to_holder OR from_method <> to_method)
);
CREATE INDEX IF NOT EXISTS cofre_transfers_status_idx ON public.cofre_transfers(status);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'club_cash_movements_transfer_id_fkey') THEN
    ALTER TABLE public.club_cash_movements ADD CONSTRAINT club_cash_movements_transfer_id_fkey
      FOREIGN KEY (transfer_id) REFERENCES public.cofre_transfers(id);
  END IF;
END $$;

ALTER TABLE public.cofre_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Cofre: coordenação real lê passagens" ON public.cofre_transfers;
CREATE POLICY "Cofre: coordenação real lê passagens" ON public.cofre_transfers
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
REVOKE ALL ON public.cofre_transfers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cofre_transfers TO authenticated;
GRANT ALL ON public.cofre_transfers TO service_role;

-- ============================================================================
-- 4. SINAIS, SALDOS E "EM MÃO"
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cofre_sign(
  p_kind public.cash_movement_kind,
  p_reversed_kind public.cash_movement_kind DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE WHEN p_kind = 'estorno' THEN -1 ELSE 1 END
       * CASE CASE WHEN p_kind = 'estorno' THEN p_reversed_kind ELSE p_kind END
           WHEN 'venda' THEN 1
           WHEN 'entrada_outra' THEN 1
           WHEN 'abertura' THEN 1
           WHEN 'passagem_entrada' THEN 1
           WHEN 'sobra_fornecedor' THEN 1
           WHEN 'reembolso' THEN -1
           WHEN 'despesa' THEN -1
           WHEN 'passagem_saida' THEN -1
           WHEN 'pagamento_fornecedor' THEN -1
           ELSE 0
         END;
$$;

-- Saldo de um coordenador. p_method: NULL = tudo, 'numerario' = só numerário.
-- p_pool: 'clube' (o dinheiro do clube) ou 'fornecedor' (de p_product_id).
DROP FUNCTION IF EXISTS public.cofre_balance(uuid, public.payment_method);
CREATE OR REPLACE FUNCTION public.cofre_balance(
  p_holder_id uuid,
  p_method public.payment_method DEFAULT NULL,
  p_pool text DEFAULT 'clube',
  p_product_id uuid DEFAULT NULL
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(sum(public.cofre_sign(m.kind, o.kind) * m.amount_eur), 0)
  FROM public.club_cash_movements m
  LEFT JOIN public.club_cash_movements o ON o.id = m.reverses_id
  WHERE m.holder_id = p_holder_id
    AND (p_method IS NULL OR m.method = p_method)
    AND m.pool = COALESCE(p_pool, 'clube')
    AND (COALESCE(p_pool, 'clube') = 'clube' OR m.product_id = p_product_id);
$$;
REVOKE ALL ON FUNCTION public.cofre_balance(uuid, public.payment_method, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cofre_balance(uuid, public.payment_method, text, uuid) TO service_role;

-- "Em mão" = só dinheiro do clube. O dinheiro para o fornecedor das pré-vendas
-- aparece à parte: não é do clube.
DROP VIEW IF EXISTS public.cofre_em_mao;
CREATE VIEW public.cofre_em_mao WITH (security_invoker = true) AS
SELECT
  m.holder_id,
  p.full_name,
  p.avatar_url,
  COALESCE(sum(s.signed_eur) FILTER (WHERE m.pool = 'clube'), 0)::numeric(10,2) AS em_mao_eur,
  COALESCE(sum(s.signed_eur) FILTER (WHERE m.pool = 'clube' AND m.method = 'numerario'), 0)::numeric(10,2) AS em_numerario_eur,
  COALESCE(sum(s.signed_eur) FILTER (WHERE m.pool = 'clube' AND m.method IS DISTINCT FROM 'numerario'), 0)::numeric(10,2) AS na_conta_eur,
  COALESCE(sum(s.signed_eur) FILTER (WHERE m.pool = 'fornecedor'), 0)::numeric(10,2) AS para_fornecedor_eur,
  max(m.created_at) AS ultimo_movimento
FROM public.club_cash_movements m
LEFT JOIN public.club_cash_movements o ON o.id = m.reverses_id
CROSS JOIN LATERAL (SELECT public.cofre_sign(m.kind, o.kind) * m.amount_eur AS signed_eur) s
LEFT JOIN public.profiles p ON p.id = m.holder_id
GROUP BY m.holder_id, p.full_name, p.avatar_url;

REVOKE ALL ON public.cofre_em_mao FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cofre_em_mao TO authenticated;
GRANT ALL ON public.cofre_em_mao TO service_role;

-- ============================================================================
-- 5. VENDA NO COFRE (dividida nas pré-vendas com responsável)
-- ============================================================================
-- Uso interno: quem chama já verificou a permissão e que há dinheiro a registar.
CREATE OR REPLACE FUNCTION public.cofre_record_sale(
  p_purchase_id uuid,
  p_holder_id uuid,
  p_method public.payment_method,
  p_occurred_on date DEFAULT NULL,
  p_suffix text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_product record;
  v_amount numeric;
  v_supplier numeric := 0;
  v_on date := COALESCE(p_occurred_on, (now() AT TIME ZONE 'Europe/Lisbon')::date);
  v_label text := public.cofre_purchase_label(p_purchase_id);
BEGIN
  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id;
  SELECT id, is_preorder, preorder_owner_id, cost_price INTO v_product
  FROM public.store_products WHERE id = v_purchase.product_id;

  v_amount := COALESCE(v_purchase.amount_due_eur, 0);
  IF v_amount <= 0 THEN
    RETURN;
  END IF;

  IF COALESCE(v_product.is_preorder, false) AND v_product.preorder_owner_id IS NOT NULL AND v_product.cost_price IS NOT NULL THEN
    v_supplier := LEAST(round(v_product.cost_price * COALESCE(v_purchase.quantity, 1), 2), v_amount);
  END IF;

  IF v_supplier > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by, pool, product_id)
    VALUES ('venda', v_supplier, p_method, p_holder_id, p_purchase_id, v_on,
            v_label || ' · custo para o fornecedor' || COALESCE(p_suffix, ''), auth.uid(), 'fornecedor', v_product.id);
  END IF;

  IF v_amount - v_supplier > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by)
    VALUES ('venda', v_amount - v_supplier, p_method, p_holder_id, p_purchase_id, v_on,
            v_label || CASE WHEN v_supplier > 0 THEN ' · margem do clube' ELSE '' END || COALESCE(p_suffix, ''), auth.uid());
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.cofre_record_sale(uuid, uuid, public.payment_method, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cofre_record_sale(uuid, uuid, public.payment_method, date, text) TO service_role;

-- ============================================================================
-- 6. LOJA
-- ============================================================================

-- 6.1 Compra: igual à do Cofre, mas uma pré-venda já encomendada não aceita
--     reservas novas (mesmo que o prazo mude ou não exista).
CREATE OR REPLACE FUNCTION public.process_purchase(
  p_product_id uuid,
  p_discount_eur numeric DEFAULT 0,
  p_buyer_name text DEFAULT NULL,
  p_quantity integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product record;
  v_user_gold integer := 0;
  v_user_xp integer := 0;
  v_rate integer;
  v_discount numeric := COALESCE(round(p_discount_eur, 2), 0);
  v_max_discount numeric;
  v_gold_cost integer := 0;
  v_amount_due numeric;
  v_paid boolean;
  v_key_id uuid;
  v_key_value text;
  v_status public.purchase_status;
  v_purchase_id uuid;
  v_cancel_token uuid;
  v_payment_ref text;
  v_buyer_name text := NULLIF(trim(COALESCE(p_buyer_name, '')), '');
  v_qty integer := COALESCE(p_quantity, 1);
  v_total numeric;
  v_cost_total numeric;
  v_volume_pct numeric := 0;
  v_volume_eur numeric := 0;
  v_after_volume numeric;
  v_unpaid integer;
  v_guest_limit integer;
  v_due_text text;
BEGIN
  -- 1. Produto
  SELECT id, name, price_eur, max_discount_percent, type, stock, min_level,
         is_preorder, preorder_deadline, cost_price, ordered_at
  INTO v_product
  FROM public.store_products
  WHERE id = p_product_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto não encontrado ou inativo.';
  END IF;

  -- Quantidade: 1 a 10 unidades por encomenda; digitais sempre 1 (uma chave por compra).
  IF v_qty < 1 OR v_qty > 10 THEN
    RAISE EXCEPTION 'Quantidade inválida (1 a 10 unidades por encomenda).';
  END IF;
  IF v_product.type = 'digital' AND v_qty <> 1 THEN
    RAISE EXCEPTION 'Artigos digitais compram-se um de cada vez.';
  END IF;
  v_total := round(v_product.price_eur * v_qty, 2);

  -- Desconto por quantidade: só físicos com custo definido, e nunca abaixo do custo.
  IF v_product.cost_price IS NOT NULL THEN
    v_cost_total := round(v_product.cost_price * v_qty, 2);
    IF v_product.type <> 'digital' THEN
      v_volume_pct := public.store_volume_discount_percent(v_qty);
      v_volume_eur := LEAST(round(v_total * v_volume_pct / 100.0, 2), GREATEST(0, v_total - v_cost_total));
      IF v_volume_eur <= 0 THEN
        v_volume_eur := 0;
        v_volume_pct := 0;
      END IF;
    END IF;
  END IF;
  v_after_volume := v_total - v_volume_eur;

  -- 2. Comprador
  IF v_user_id IS NULL THEN
    -- Convidado: precisa de nome, não tem Gold, e artigos com nível mínimo
    -- (mesmo Nível 1) são exclusivos de membros registados.
    IF v_buyer_name IS NULL THEN
      RAISE EXCEPTION 'Indica o teu nome para comprar sem conta.';
    END IF;
    IF v_discount > 0 THEN
      RAISE EXCEPTION 'Apenas membros registados podem usar Gold como desconto.';
    END IF;
    IF COALESCE(v_product.min_level, 0) > 0 THEN
      RAISE EXCEPTION 'Este artigo é exclusivo para membros de Nível %+. Regista-te e participa!', v_product.min_level;
    END IF;
  ELSE
    SELECT current_gold, total_xp INTO v_user_gold, v_user_xp
    FROM public.profiles WHERE id = v_user_id;

    -- Membros começam no Nível 1 (floor(XP/1000)+1); min_level 1 = "só membros".
    IF COALESCE(v_product.min_level, 0) > 0 AND (floor(v_user_xp / 1000) + 1) < v_product.min_level THEN
      RAISE EXCEPTION 'Nível insuficiente. Precisas de Nível %!', v_product.min_level;
    END IF;

    -- 3. Desconto em Gold (taxa dinâmica do momento)
    IF v_discount < 0 THEN
      RAISE EXCEPTION 'Desconto inválido.';
    END IF;

    -- Teto: % máxima sobre o preço base, e só o que sobra acima do custo.
    v_max_discount := round(v_total * v_product.max_discount_percent / 100.0, 2);
    IF v_cost_total IS NOT NULL THEN
      v_max_discount := LEAST(v_max_discount, GREATEST(0, v_after_volume - v_cost_total));
    END IF;
    IF v_discount > v_max_discount THEN
      RAISE EXCEPTION 'O desconto máximo deste artigo é % €.', v_max_discount;
    END IF;

    IF v_discount > 0 THEN
      v_rate := (public.get_gold_rate_info()->>'gold_per_euro')::integer;
      v_gold_cost := CEIL(v_discount * v_rate)::integer;

      IF v_user_gold < v_gold_cost THEN
        RAISE EXCEPTION 'Gold insuficiente. Este desconto custa % 🪙 e tens % 🪙.', v_gold_cost, v_user_gold;
      END IF;
    END IF;
  END IF;

  v_amount_due := round(v_after_volume - v_discount, 2);
  v_paid := v_amount_due <= 0;

  -- 4. Limite de encomendas por pagar (contra encomendas falsas que esgotam a loja).
  --    O lock evita que dois pedidos ao mesmo tempo passem os dois a contagem.
  IF NOT v_paid THEN
    IF v_user_id IS NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('store_unpaid:guests'));
      SELECT COALESCE((SELECT max_guest_unpaid_orders FROM public.store_settings WHERE id = true), 10)
        INTO v_guest_limit;
      SELECT count(*) INTO v_unpaid
      FROM public.store_purchases
      WHERE user_id IS NULL AND status = 'pending' AND paid_at IS NULL;
      IF v_unpaid >= v_guest_limit THEN
        RAISE EXCEPTION 'Há muitas encomendas por pagar. Fala com a coordenação.';
      END IF;
    ELSE
      PERFORM pg_advisory_xact_lock(hashtext('store_unpaid:' || v_user_id::text));
      SELECT count(*) INTO v_unpaid
      FROM public.store_purchases
      WHERE user_id = v_user_id AND status = 'pending' AND paid_at IS NULL;
      IF v_unpaid >= 3 THEN
        RAISE EXCEPTION 'Já tens 3 encomendas por pagar. Paga ou cancela uma antes de fazeres outra.';
      END IF;
    END IF;
  END IF;

  -- 5. Disponibilidade
  IF v_product.is_preorder THEN
    -- Por encomenda: sem stock, só conta o prazo (e se já foi encomendado).
    IF v_product.ordered_at IS NOT NULL THEN
      RAISE EXCEPTION 'Este artigo já foi encomendado ao fornecedor. Já não se pode reservar.';
    END IF;
    IF v_product.preorder_deadline IS NOT NULL AND now() > v_product.preorder_deadline THEN
      RAISE EXCEPTION 'As reservas deste artigo já fecharam.';
    END IF;

  ELSIF v_product.type = 'physical' THEN
    UPDATE public.store_products SET stock = stock - v_qty
    WHERE id = p_product_id AND stock >= v_qty;
    IF NOT FOUND THEN
      IF v_product.stock <= 0 THEN
        RAISE EXCEPTION 'Produto esgotado.';
      END IF;
      RAISE EXCEPTION 'Só restam % unidades deste artigo.', v_product.stock;
    END IF;

  ELSIF v_product.type = 'digital' THEN
    IF v_paid THEN
      -- Paga já (toda com Gold): a chave é entregue agora.
      SELECT id, key_value INTO v_key_id, v_key_value
      FROM public.digital_keys
      WHERE product_id = p_product_id AND is_used = false
      LIMIT 1
      FOR UPDATE SKIP LOCKED;

      IF v_key_id IS NULL THEN
        RAISE EXCEPTION 'Não existem chaves digitais disponíveis para este produto.';
      END IF;

      UPDATE public.digital_keys SET is_used = true WHERE id = v_key_id;
    ELSE
      -- Por pagar: não se reserva chave nenhuma (seria legível antes de pagar).
      -- A chave é atribuída em mark_purchase_paid, quando o pagamento é confirmado.
      IF NOT EXISTS (
        SELECT 1 FROM public.digital_keys
        WHERE product_id = p_product_id AND is_used = false
      ) THEN
        RAISE EXCEPTION 'Não existem chaves digitais disponíveis para este produto.';
      END IF;
    END IF;
  END IF;

  -- 6. Débito do Gold do desconto
  IF v_gold_cost > 0 THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (v_user_id, v_user_id, 0, -v_gold_cost, 'Desconto na Loja: ' || v_product.name);
  END IF;

  -- 7. Registo da compra
  -- Digital já pago fica entregue de imediato; tudo o resto aguarda pagamento/entrega.
  v_status := CASE WHEN v_paid AND v_product.type = 'digital'
                   THEN 'delivered'::public.purchase_status
                   ELSE 'pending'::public.purchase_status END;

  INSERT INTO public.store_purchases (
    user_id, buyer_name, product_id, status, digital_key_delivered,
    price_eur, discount_eur, amount_due_eur, gold_spent, gold_rate,
    paid_at, delivered_at, quantity, volume_discount_percent, volume_discount_eur
  )
  VALUES (
    v_user_id, v_buyer_name, p_product_id, v_status, v_key_value,
    v_product.price_eur, v_discount, v_amount_due, v_gold_cost, v_rate,
    CASE WHEN v_paid THEN now() END,
    CASE WHEN v_status = 'delivered' THEN now() END,
    v_qty, v_volume_pct, v_volume_eur
  )
  RETURNING id, cancel_token, payment_ref INTO v_purchase_id, v_cancel_token, v_payment_ref;

  v_due_text := to_char(v_amount_due, 'FM999990.00') || ' €';

  RETURN jsonb_build_object(
    'success', true,
    'purchase_id', v_purchase_id,
    'payment_ref', v_payment_ref,
    -- Só o convidado precisa do token (o membro cancela pela conta).
    'cancel_token', CASE WHEN v_user_id IS NULL THEN v_cancel_token END,
    'amount_due_eur', v_amount_due,
    'discount_eur', v_discount,
    'volume_discount_percent', v_volume_pct,
    'volume_discount_eur', v_volume_eur,
    'gold_spent', v_gold_cost,
    'paid', v_paid,
    'quantity', v_qty,
    'preorder', v_product.is_preorder,
    'digital_key', CASE WHEN v_paid THEN v_key_value END,
    'message', CASE
      WHEN v_product.is_preorder AND NOT v_paid
        THEN 'Reserva registada! Paga ' || v_due_text || ' em dinheiro a um coordenador do clube. Levantas o artigo quando chegar.'
      WHEN v_product.is_preorder
        THEN 'Reserva paga com Gold! Levantas o artigo quando chegar.'
      WHEN NOT v_paid AND v_product.type = 'digital'
        THEN 'Pedido registado! Paga ' || v_due_text || ' em dinheiro a um coordenador do clube para receberes a chave.'
      WHEN NOT v_paid
        THEN 'Pedido registado! Paga ' || v_due_text || ' em dinheiro a um coordenador do clube para levantares o artigo.'
      WHEN v_product.type = 'digital'
        THEN 'Compra concluída!'
      ELSE 'Pago com Gold! Levanta o artigo com um coordenador do clube.'
    END
  );

EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

-- 6.2 Confirmar pagamento: igual à do Cofre, mas a venda passa por
--     cofre_record_sale (dividida nas pré-vendas com responsável).
CREATE OR REPLACE FUNCTION public.mark_purchase_paid(
  p_purchase_id uuid,
  p_deliver boolean DEFAULT false,
  p_method public.payment_method DEFAULT 'numerario',
  p_received_by uuid DEFAULT NULL      -- NULL = quem está a confirmar
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_type public.product_type;
  v_key_id uuid;
  v_key_value text;
  v_receiver uuid := COALESCE(p_received_by, auth.uid());
  v_method public.payment_method := COALESCE(p_method, 'numerario');
  v_first_payment boolean;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão para confirmar pagamentos.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra foi reembolsada.';
  END IF;

  v_first_payment := v_purchase.paid_at IS NULL;
  IF v_first_payment AND COALESCE(v_purchase.amount_due_eur, 0) > 0 THEN
    PERFORM public.cofre_assert_holder(v_receiver);
  END IF;

  SELECT type INTO v_type FROM public.store_products WHERE id = v_purchase.product_id;

  -- Digital: a chave só sai do stock quando o pagamento é confirmado.
  IF v_type = 'digital' AND v_purchase.digital_key_delivered IS NULL THEN
    SELECT id, key_value INTO v_key_id, v_key_value
    FROM public.digital_keys
    WHERE product_id = v_purchase.product_id AND is_used = false
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF v_key_id IS NULL THEN
      RAISE EXCEPTION 'Já não há chaves digitais para este artigo. Junta chaves ao produto antes de confirmar o pagamento.';
    END IF;

    UPDATE public.digital_keys SET is_used = true WHERE id = v_key_id;
  END IF;

  UPDATE public.store_purchases
  SET paid_at = COALESCE(paid_at, now()),
      payment_method = CASE WHEN v_first_payment AND COALESCE(amount_due_eur, 0) > 0 THEN v_method ELSE payment_method END,
      received_by = CASE WHEN v_first_payment AND COALESCE(amount_due_eur, 0) > 0 THEN v_receiver ELSE received_by END,
      digital_key_delivered = COALESCE(digital_key_delivered, v_key_value),
      -- digital pago = entregue (a chave fica disponível); físico só se p_deliver
      status = CASE WHEN p_deliver OR v_type = 'digital' THEN 'delivered'::public.purchase_status ELSE status END,
      delivered_at = CASE WHEN p_deliver OR v_type = 'digital' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
      updated_at = now()
  WHERE id = p_purchase_id;

  -- Idempotente: só o primeiro pagamento entra no Cofre.
  IF v_first_payment AND COALESCE(v_purchase.amount_due_eur, 0) > 0 THEN
    PERFORM public.cofre_record_sale(p_purchase_id, v_receiver, v_method);
  END IF;
END;
$$;

-- 6.3 Encomendas pagas antes do Cofre: igual, com cofre_record_sale.
CREATE OR REPLACE FUNCTION public.set_purchase_receiver(
  p_purchase_id uuid,
  p_received_by uuid,
  p_method public.payment_method DEFAULT 'numerario',
  p_still_held boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_method public.payment_method := COALESCE(p_method, 'numerario');
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra foi reembolsada.';
  END IF;
  IF v_purchase.paid_at IS NULL THEN
    RAISE EXCEPTION 'Esta compra ainda não foi paga. Usa o botão "Pago".';
  END IF;
  IF COALESCE(v_purchase.amount_due_eur, 0) <= 0 THEN
    RAISE EXCEPTION 'Esta compra foi paga com Gold: não houve dinheiro.';
  END IF;
  IF v_purchase.received_by IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.club_cash_movements WHERE purchase_id = p_purchase_id AND kind = 'venda') THEN
    RAISE EXCEPTION 'Já está registado quem recebeu esta compra. Usa "Corrigir".';
  END IF;

  PERFORM public.cofre_assert_holder(p_received_by);

  UPDATE public.store_purchases
  SET payment_method = v_method, received_by = p_received_by, updated_at = now()
  WHERE id = p_purchase_id;

  IF COALESCE(p_still_held, true) THEN
    PERFORM public.cofre_record_sale(p_purchase_id, p_received_by, v_method,
                                     (v_purchase.paid_at AT TIME ZONE 'Europe/Lisbon')::date,
                                     ' (pago antes do Cofre)');
  END IF;
END;
$$;

-- 6.4 Corrigir quem recebeu / como foi pago: estorna cada parte ativa da venda
--     (clube e fornecedor) e regista-a outra vez com a pessoa e o método certos.
CREATE OR REPLACE FUNCTION public.correct_purchase_payment(
  p_purchase_id uuid,
  p_received_by uuid,
  p_method public.payment_method,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_sale record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_found boolean := false;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Diz porque estás a corrigir.';
  END IF;
  IF p_method IS NULL THEN
    RAISE EXCEPTION 'Diz como foi pago.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra foi reembolsada.';
  END IF;
  IF v_purchase.paid_at IS NULL OR COALESCE(v_purchase.amount_due_eur, 0) <= 0 THEN
    RAISE EXCEPTION 'Esta compra não teve pagamento em dinheiro.';
  END IF;

  PERFORM public.cofre_assert_holder(p_received_by);

  IF EXISTS (
    SELECT 1 FROM public.club_cash_movements m
    WHERE m.purchase_id = p_purchase_id AND m.kind = 'venda'
      AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.club_cash_movements m
      WHERE m.purchase_id = p_purchase_id AND m.kind = 'venda'
        AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
        AND (m.holder_id <> p_received_by OR m.method <> p_method)
    ) THEN
      RAISE EXCEPTION 'Não há nada para corrigir.';
    END IF;

    FOR v_sale IN
      SELECT m.* FROM public.club_cash_movements m
      WHERE m.purchase_id = p_purchase_id AND m.kind = 'venda'
        AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
      ORDER BY m.created_at
    LOOP
      v_found := true;
      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by, reverses_id, pool, product_id)
      VALUES ('estorno', v_sale.amount_eur, v_sale.method, v_sale.holder_id, p_purchase_id, v_sale.occurred_on,
              'Estorno: ' || v_reason, auth.uid(), v_sale.id, v_sale.pool, v_sale.product_id);

      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by, pool, product_id)
      VALUES ('venda', v_sale.amount_eur, p_method, p_received_by, p_purchase_id, v_sale.occurred_on,
              public.cofre_purchase_label(p_purchase_id)
                || CASE WHEN v_sale.pool = 'fornecedor' THEN ' · custo para o fornecedor' ELSE '' END
                || ' (corrigido: ' || v_reason || ')',
              auth.uid(), v_sale.pool, v_sale.product_id);
    END LOOP;
  ELSIF v_purchase.received_by IS NULL THEN
    RAISE EXCEPTION 'Ainda não está registado quem recebeu. Usa "Quem recebeu?".';
  END IF;

  UPDATE public.store_purchases
  SET payment_method = p_method, received_by = p_received_by, updated_at = now()
  WHERE id = p_purchase_id;
END;
$$;

-- 6.5 Reembolso. Pré-venda com responsável AINDA NÃO encomendada: o custo sai
--     do dinheiro para o fornecedor de quem devolve e a margem do seu dinheiro
--     do clube. Já encomendada (o custo foi gasto no fornecedor) ou artigo
--     normal: sai tudo do dinheiro do clube de quem devolve.
CREATE OR REPLACE FUNCTION public.refund_purchase(
  p_purchase_id uuid,
  p_method public.payment_method DEFAULT 'numerario'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_product record;
  v_method public.payment_method := COALESCE(p_method, 'numerario');
  v_balance numeric;
  v_supplier numeric := 0;
  v_club numeric;
  v_label text;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Apenas coordenadores podem realizar reembolsos.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra já foi reembolsada.';
  END IF;

  SELECT id, name, type, is_preorder, ordered_at INTO v_product
  FROM public.store_products WHERE id = v_purchase.product_id;

  -- 0. Dinheiro devolvido: sai do "em mão" de quem devolve.
  IF v_purchase.paid_at IS NOT NULL AND COALESCE(v_purchase.amount_due_eur, 0) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext('cofre:' || auth.uid()::text));
    v_label := public.cofre_purchase_label(p_purchase_id);

    IF v_product.ordered_at IS NULL THEN
      SELECT COALESCE(sum(m.amount_eur), 0) INTO v_supplier
      FROM public.club_cash_movements m
      WHERE m.purchase_id = p_purchase_id AND m.kind = 'venda' AND m.pool = 'fornecedor'
        AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id);
      v_supplier := LEAST(v_supplier, v_purchase.amount_due_eur);
    END IF;
    v_club := v_purchase.amount_due_eur - v_supplier;

    IF v_supplier > 0 THEN
      v_balance := public.cofre_balance(auth.uid(), NULL, 'fornecedor', v_product.id);
      IF v_balance < v_supplier THEN
        RAISE EXCEPTION 'Não tens esse dinheiro do fornecedor em mão no Cofre (tens % €). Pede a quem recebeu para fazer o reembolso.',
          to_char(v_balance, 'FM999990.00');
      END IF;
    END IF;
    IF v_club > 0 THEN
      v_balance := public.cofre_balance(auth.uid());
      IF v_balance < v_club THEN
        RAISE EXCEPTION 'Não tens esse dinheiro em mão no Cofre (tens % €). Pede a quem recebeu para fazer o reembolso.',
          to_char(v_balance, 'FM999990.00');
      END IF;
    END IF;

    IF v_supplier > 0 THEN
      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, description, created_by, pool, product_id)
      VALUES ('reembolso', v_supplier, v_method, auth.uid(), p_purchase_id,
              v_label || ' · custo para o fornecedor', auth.uid(), 'fornecedor', v_product.id);
    END IF;
    IF v_club > 0 THEN
      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, description, created_by)
      VALUES ('reembolso', v_club, v_method, auth.uid(), p_purchase_id,
              v_label || CASE WHEN v_supplier > 0 THEN ' · margem do clube'
                              WHEN v_product.ordered_at IS NOT NULL THEN ' · já encomendado: sai do clube'
                              ELSE '' END,
              auth.uid());
    END IF;
  END IF;

  -- 1. Devolver o Gold gasto no desconto (só membros registados)
  IF v_purchase.gold_spent > 0 AND v_purchase.user_id IS NOT NULL THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (v_purchase.user_id, auth.uid(), 0, v_purchase.gold_spent, 'Reembolso de compra: ' || v_product.name);
  END IF;

  -- 2. Marcar como reembolsada
  UPDATE public.store_purchases
  SET status = 'refunded', updated_at = now()
  WHERE id = p_purchase_id;

  -- 3. Devolver stock (todas as unidades) se for físico com stock (não por encomenda)
  IF v_product.type = 'physical' AND NOT COALESCE(v_product.is_preorder, false) THEN
    UPDATE public.store_products SET stock = stock + COALESCE(v_purchase.quantity, 1) WHERE id = v_purchase.product_id;
  END IF;

  -- Nota: não "des-usamos" chaves digitais porque podem já ter sido vistas.
END;
$$;

-- 6.6 Custo da gestão: devolve também o responsável e o que se pagou ao
--     fornecedor (colunas escondidas do browser, como o cost_price).
DROP FUNCTION IF EXISTS public.get_store_product_costs();
CREATE OR REPLACE FUNCTION public.get_store_product_costs()
RETURNS TABLE(product_id uuid, cost_price numeric, preorder_owner_id uuid, supplier_paid_eur numeric, ordered_by uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  RETURN QUERY SELECT p.id, p.cost_price, p.preorder_owner_id, p.supplier_paid_eur, p.ordered_by
  FROM public.store_products p;
END;
$$;

-- 6.7 Regras dos artigos (a gestão grava os artigos diretamente na tabela):
--     - o responsável tem de ser um coordenador e só existe em pré-vendas com custo;
--     - o custo, o responsável e o "por encomenda" não mudam depois da primeira
--       reserva paga de uma pré-venda com responsável;
--     - "encomendado" e o valor pago ao fornecedor só pelas funções abaixo.
CREATE OR REPLACE FUNCTION public.store_products_preorder_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_rpc boolean := COALESCE(current_setting('app.store_preorder_rpc', true), '') = 'on';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_rpc AND (NEW.ordered_at IS NOT NULL OR NEW.ordered_by IS NOT NULL OR NEW.supplier_paid_eur IS NOT NULL) THEN
      RAISE EXCEPTION 'Um artigo novo não pode vir já encomendado.';
    END IF;
  ELSE
    IF NOT v_rpc AND (
         NEW.ordered_at IS DISTINCT FROM OLD.ordered_at
      OR NEW.ordered_by IS DISTINCT FROM OLD.ordered_by
      OR NEW.supplier_paid_eur IS DISTINCT FROM OLD.supplier_paid_eur
    ) THEN
      RAISE EXCEPTION 'Usa o botão "Encomendado" nas Encomendas.';
    END IF;

    IF (NEW.cost_price IS DISTINCT FROM OLD.cost_price
        OR NEW.preorder_owner_id IS DISTINCT FROM OLD.preorder_owner_id
        OR NEW.is_preorder IS DISTINCT FROM OLD.is_preorder)
       AND (OLD.preorder_owner_id IS NOT NULL OR NEW.preorder_owner_id IS NOT NULL)
       AND EXISTS (
         SELECT 1 FROM public.store_purchases
         WHERE product_id = OLD.id AND paid_at IS NOT NULL AND status <> 'refunded'
           AND COALESCE(amount_due_eur, 0) > 0
       ) THEN
      RAISE EXCEPTION 'Já há reservas pagas: o custo e o responsável deste artigo já não se podem mudar.';
    END IF;
  END IF;

  IF NEW.preorder_owner_id IS NOT NULL THEN
    IF NOT COALESCE(NEW.is_preorder, false) THEN
      RAISE EXCEPTION 'Só os artigos por encomenda têm responsável.';
    END IF;
    IF NEW.cost_price IS NULL OR NEW.cost_price <= 0 THEN
      RAISE EXCEPTION 'Define o custo por unidade para o dinheiro do fornecedor ficar à parte.';
    END IF;
    IF NEW.cost_price > NEW.price_eur THEN
      RAISE EXCEPTION 'O custo por unidade não pode ser maior que o preço.';
    END IF;
    IF TG_OP = 'INSERT' OR NEW.preorder_owner_id IS DISTINCT FROM OLD.preorder_owner_id THEN
      PERFORM public.cofre_assert_holder(NEW.preorder_owner_id);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.store_products_preorder_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_products_preorder_guard() TO service_role;

DROP TRIGGER IF EXISTS store_products_preorder_guard ON public.store_products;
CREATE TRIGGER store_products_preorder_guard
  BEFORE INSERT OR UPDATE ON public.store_products
  FOR EACH ROW EXECUTE FUNCTION public.store_products_preorder_guard();

-- 6.8 "Encomendado ao fornecedor".
--     p_paid_eur: quanto se pagou mesmo ao fornecedor (obrigatório quando há
--     dinheiro para o fornecedor). O dinheiro reservado sai todo do "para o
--     fornecedor" do responsável (quem ainda o tem passa-lho no Cofre).
--     Pagou-se menos → a sobra passa a ser dinheiro do clube, com o responsável.
--     Pagou-se mais → a diferença é do responsável e não entra no Cofre.
CREATE OR REPLACE FUNCTION public.store_preorder_mark_ordered(
  p_product_id uuid,
  p_paid_eur numeric DEFAULT NULL,
  p_method public.payment_method DEFAULT 'numerario'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_product record;
  v_unpaid integer;
  v_reserved numeric := 0;
  v_paid numeric := round(p_paid_eur, 2);
  v_method public.payment_method := COALESCE(p_method, 'numerario');
  v_desc text;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  SELECT * INTO v_product FROM public.store_products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Artigo não encontrado.';
  END IF;
  IF NOT COALESCE(v_product.is_preorder, false) THEN
    RAISE EXCEPTION 'Este artigo não é por encomenda.';
  END IF;
  IF v_product.ordered_at IS NOT NULL THEN
    RAISE EXCEPTION 'Este artigo já está marcado como encomendado.';
  END IF;
  IF v_product.preorder_deadline IS NOT NULL AND now() <= v_product.preorder_deadline THEN
    RAISE EXCEPTION 'As reservas ainda estão abertas. Só se encomenda depois do prazo.';
  END IF;

  SELECT count(*) INTO v_unpaid
  FROM public.store_purchases
  WHERE product_id = p_product_id AND status = 'pending' AND paid_at IS NULL;
  IF v_unpaid > 0 THEN
    RAISE EXCEPTION 'Ainda há % por pagar. Só se encomenda com tudo pago (ou cancela as que não vão ser pagas).',
      CASE WHEN v_unpaid = 1 THEN '1 reserva' ELSE v_unpaid || ' reservas' END;
  END IF;

  IF v_product.preorder_owner_id IS NOT NULL THEN
    SELECT COALESCE(sum(public.cofre_sign(m.kind, o.kind) * m.amount_eur), 0) INTO v_reserved
    FROM public.club_cash_movements m
    LEFT JOIN public.club_cash_movements o ON o.id = m.reverses_id
    WHERE m.pool = 'fornecedor' AND m.product_id = p_product_id;

    IF v_reserved > 0 THEN
      IF v_paid IS NULL OR v_paid <= 0 OR v_paid > 100000 THEN
        RAISE EXCEPTION 'Diz quanto se pagou ao fornecedor.';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_product.preorder_owner_id::text));

      v_desc := 'Fornecedor: ' || v_product.name || ' · pago ' || to_char(v_paid, 'FM999990.00') || ' €'
             || CASE
                  WHEN v_paid < v_reserved THEN ' (reservado ' || to_char(v_reserved, 'FM999990.00') || ' €; a sobra fica para o clube)'
                  WHEN v_paid > v_reserved THEN ' (reservado ' || to_char(v_reserved, 'FM999990.00') || ' €; os '
                                                || to_char(v_paid - v_reserved, 'FM999990.00') || ' € a mais ficam a cargo do responsável)'
                  ELSE ''
                END;

      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, description, created_by, pool, product_id)
      VALUES ('pagamento_fornecedor', v_reserved, v_method, v_product.preorder_owner_id, v_desc, auth.uid(), 'fornecedor', p_product_id);

      IF v_paid < v_reserved THEN
        INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, description, created_by, pool, product_id)
        VALUES ('sobra_fornecedor', v_reserved - v_paid, v_method, v_product.preorder_owner_id,
                'Sobra do fornecedor: ' || v_product.name || ' (custou menos do que o reservado)', auth.uid(), 'clube', p_product_id);
      END IF;
    ELSE
      v_paid := NULL;
    END IF;
  ELSE
    v_paid := NULL;
  END IF;

  PERFORM set_config('app.store_preorder_rpc', 'on', true);
  UPDATE public.store_products
  SET ordered_at = now(), ordered_by = auth.uid(), supplier_paid_eur = v_paid, updated_at = now()
  WHERE id = p_product_id;
  PERFORM set_config('app.store_preorder_rpc', 'off', true);

  RETURN jsonb_build_object(
    'reserved_eur', v_reserved,
    'paid_eur', v_paid,
    'to_club_eur', CASE WHEN v_paid IS NOT NULL AND v_paid < v_reserved THEN v_reserved - v_paid ELSE 0 END,
    'owner_extra_eur', CASE WHEN v_paid IS NOT NULL AND v_paid > v_reserved THEN v_paid - v_reserved ELSE 0 END
  );
END;
$$;

-- 6.9 Anular "Encomendado" (engano): estorna o pagamento ao fornecedor e a
--     sobra, e o artigo volta a "a pedir" (as reservas continuam fechadas
--     enquanto o prazo estiver passado).
CREATE OR REPLACE FUNCTION public.store_preorder_undo_ordered(p_product_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_product record;
  v_mov record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Diz porque estás a anular.';
  END IF;
  IF length(v_reason) > 300 THEN
    RAISE EXCEPTION 'O motivo é demasiado longo (máximo 300 caracteres).';
  END IF;

  SELECT * INTO v_product FROM public.store_products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Artigo não encontrado.';
  END IF;
  IF v_product.ordered_at IS NULL THEN
    RAISE EXCEPTION 'Este artigo não está marcado como encomendado.';
  END IF;

  FOR v_mov IN
    SELECT m.* FROM public.club_cash_movements m
    WHERE m.product_id = p_product_id AND m.kind IN ('pagamento_fornecedor', 'sobra_fornecedor')
      AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
  LOOP
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, occurred_on, description, created_by, reverses_id, pool, product_id)
    VALUES ('estorno', v_mov.amount_eur, v_mov.method, v_mov.holder_id, (now() AT TIME ZONE 'Europe/Lisbon')::date,
            'Estorno: ' || v_reason, auth.uid(), v_mov.id, v_mov.pool, v_mov.product_id);
  END LOOP;

  PERFORM set_config('app.store_preorder_rpc', 'on', true);
  UPDATE public.store_products
  SET ordered_at = NULL, ordered_by = NULL, supplier_paid_eur = NULL, updated_at = now()
  WHERE id = p_product_id;
  PERFORM set_config('app.store_preorder_rpc', 'off', true);
END;
$$;

-- ============================================================================
-- 7. ESTORNO MANUAL: copia de quem é o dinheiro; as passagens e os pagamentos
--    ao fornecedor não se estornam aqui (passagem ao contrário / "Anular").
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cofre_reverse(p_movement_id uuid, p_reason text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_mov record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_id uuid;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Diz porque estás a estornar.';
  END IF;
  IF length(v_reason) > 300 THEN
    RAISE EXCEPTION 'O motivo é demasiado longo (máximo 300 caracteres).';
  END IF;

  SELECT * INTO v_mov FROM public.club_cash_movements WHERE id = p_movement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimento não encontrado.';
  END IF;
  IF v_mov.kind = 'estorno' THEN
    RAISE EXCEPTION 'Um estorno não se estorna.';
  END IF;
  IF v_mov.kind IN ('venda', 'reembolso') THEN
    RAISE EXCEPTION 'As vendas e os reembolsos da loja corrigem-se na Loja.';
  END IF;
  IF v_mov.kind IN ('passagem_saida', 'passagem_entrada') THEN
    RAISE EXCEPTION 'Uma passagem não se estorna: faz uma passagem ao contrário.';
  END IF;
  IF v_mov.kind IN ('pagamento_fornecedor', 'sobra_fornecedor') THEN
    RAISE EXCEPTION 'O pagamento ao fornecedor corrige-se na Loja (Anular "Encomendado").';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_mov.holder_id::text));
  IF EXISTS (SELECT 1 FROM public.club_cash_movements WHERE reverses_id = p_movement_id) THEN
    RAISE EXCEPTION 'Este movimento já foi estornado.';
  END IF;

  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, occurred_on, description, created_by, reverses_id, pool, product_id)
  VALUES ('estorno', v_mov.amount_eur, v_mov.method, v_mov.holder_id,
          (now() AT TIME ZONE 'Europe/Lisbon')::date, 'Estorno: ' || v_reason, auth.uid(), p_movement_id,
          v_mov.pool, v_mov.product_id)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- ============================================================================
-- 8. PASSAGENS
-- ============================================================================

-- Quanto de um dinheiro (clube ou fornecedor de um artigo) um coordenador pode
-- passar: o que tem menos o que já está a passar (passagens por confirmar).
CREATE OR REPLACE FUNCTION public.cofre_transfer_available(
  p_holder_id uuid,
  p_method public.payment_method,
  p_pool text,
  p_product_id uuid,
  p_except uuid DEFAULT NULL
)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    public.cofre_balance(p_holder_id, CASE WHEN p_method = 'numerario' THEN 'numerario'::public.payment_method END, p_pool, p_product_id)
    - COALESCE((
        SELECT sum(t.amount_eur) FROM public.cofre_transfers t
        WHERE t.status = 'pendente' AND t.from_holder = p_holder_id AND t.pool = p_pool
          AND t.product_id IS NOT DISTINCT FROM p_product_id
          AND (p_method IS DISTINCT FROM 'numerario' OR t.from_method = 'numerario')
          AND t.id IS DISTINCT FROM p_except
      ), 0);
$$;
REVOKE ALL ON FUNCTION public.cofre_transfer_available(uuid, public.payment_method, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cofre_transfer_available(uuid, public.payment_method, text, uuid, uuid) TO service_role;

-- Uso interno: verifica o dinheiro e cria os dois movimentos de uma passagem.
CREATE OR REPLACE FUNCTION public.cofre_apply_transfer(p_transfer_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  t record;
  v_available numeric;
  v_desc text;
  v_product_name text;
BEGIN
  SELECT * INTO t FROM public.cofre_transfers WHERE id = p_transfer_id;

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || t.from_holder::text));
  v_available := public.cofre_transfer_available(t.from_holder, t.from_method, t.pool, t.product_id, t.id);
  IF v_available < t.amount_eur THEN
    RAISE EXCEPTION '% só tem % € %.',
      COALESCE((SELECT full_name FROM public.profiles WHERE id = t.from_holder), 'Esse coordenador'),
      to_char(GREATEST(v_available, 0), 'FM999990.00'),
      CASE WHEN t.pool = 'fornecedor' THEN 'deste artigo para o fornecedor'
           WHEN t.from_method = 'numerario' THEN 'do clube em numerário'
           ELSE 'do clube' END;
  END IF;

  IF t.pool = 'fornecedor' THEN
    SELECT name INTO v_product_name FROM public.store_products WHERE id = t.product_id;
  END IF;

  v_desc := 'Passagem: '
         || COALESCE((SELECT full_name FROM public.profiles WHERE id = t.from_holder), 'Coordenador')
         || CASE WHEN t.from_holder = t.to_holder THEN ''
                 ELSE ' → ' || COALESCE((SELECT full_name FROM public.profiles WHERE id = t.to_holder), 'Coordenador') END
         || CASE WHEN t.from_method <> t.to_method
                 THEN ' (' || CASE t.from_method WHEN 'numerario' THEN 'numerário' WHEN 'mbway' THEN 'MB Way' ELSE 'transferência' END
                   || ' → ' || CASE t.to_method WHEN 'numerario' THEN 'numerário' WHEN 'mbway' THEN 'MB Way' ELSE 'transferência' END || ')'
                 ELSE '' END
         || CASE WHEN v_product_name IS NOT NULL THEN ' · fornecedor: ' || v_product_name ELSE '' END
         || CASE WHEN t.note IS NOT NULL THEN ' · ' || t.note ELSE '' END;

  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, description, created_by, pool, product_id, transfer_id)
  VALUES ('passagem_saida', t.amount_eur, t.from_method, t.from_holder, v_desc, auth.uid(), t.pool, t.product_id, t.id);
  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, description, created_by, pool, product_id, transfer_id)
  VALUES ('passagem_entrada', t.amount_eur, t.to_method, t.to_holder, v_desc, auth.uid(), t.pool, t.product_id, t.id);

  UPDATE public.cofre_transfers
  SET status = 'confirmada', resolved_at = now(), resolved_by = auth.uid()
  WHERE id = p_transfer_id;
END;
$$;
REVOKE ALL ON FUNCTION public.cofre_apply_transfer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cofre_apply_transfer(uuid) TO service_role;

-- Registar uma passagem. Entre duas pessoas fica por confirmar pela outra
-- pessoa; numerário ↔ conta da própria pessoa conta logo.
CREATE OR REPLACE FUNCTION public.cofre_transfer_create(
  p_to_holder uuid,
  p_amount numeric,
  p_from_method public.payment_method,
  p_to_method public.payment_method,
  p_from_holder uuid DEFAULT NULL,     -- NULL = quem regista
  p_pool text DEFAULT 'clube',
  p_product_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_from uuid := COALESCE(p_from_holder, auth.uid());
  v_amount numeric := round(p_amount, 2);
  v_pool text := COALESCE(p_pool, 'clube');
  v_product uuid := CASE WHEN COALESCE(p_pool, 'clube') = 'fornecedor' THEN p_product_id END;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_available numeric;
  v_id uuid;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 100000 THEN
    RAISE EXCEPTION 'Valor inválido.';
  END IF;
  IF p_from_method IS NULL OR p_to_method IS NULL THEN
    RAISE EXCEPTION 'Diz de onde sai e para onde vai (numerário ou conta).';
  END IF;
  IF v_pool NOT IN ('clube', 'fornecedor') THEN
    RAISE EXCEPTION 'Dinheiro inválido.';
  END IF;
  IF v_pool = 'fornecedor' AND (v_product IS NULL OR NOT EXISTS (SELECT 1 FROM public.store_products WHERE id = v_product)) THEN
    RAISE EXCEPTION 'Escolhe o artigo do dinheiro para o fornecedor.';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 300 THEN
    RAISE EXCEPTION 'A nota é demasiado longa (máximo 300 caracteres).';
  END IF;
  IF v_from = p_to_holder AND p_from_method = p_to_method THEN
    RAISE EXCEPTION 'Escolhe outra pessoa ou outro sítio (numerário ou conta).';
  END IF;

  PERFORM public.cofre_assert_holder(v_from);
  PERFORM public.cofre_assert_holder(p_to_holder);

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_from::text));
  v_available := public.cofre_transfer_available(v_from, p_from_method, v_pool, v_product);
  IF v_available < v_amount THEN
    RAISE EXCEPTION 'Só há % € % para passar.',
      to_char(GREATEST(v_available, 0), 'FM999990.00'),
      CASE WHEN v_pool = 'fornecedor' THEN 'deste artigo'
           WHEN p_from_method = 'numerario' THEN 'em numerário'
           ELSE 'do clube' END;
  END IF;

  INSERT INTO public.cofre_transfers (created_by, from_holder, from_method, to_holder, to_method, amount_eur, pool, product_id, note)
  VALUES (auth.uid(), v_from, p_from_method, p_to_holder, p_to_method, v_amount, v_pool, v_product, v_note)
  RETURNING id INTO v_id;

  IF v_from = p_to_holder THEN
    PERFORM public.cofre_apply_transfer(v_id);
    RETURN jsonb_build_object('id', v_id, 'status', 'confirmada');
  END IF;

  RETURN jsonb_build_object('id', v_id, 'status', 'pendente');
END;
$$;

-- Confirmar: só a outra pessoa da passagem (quem não a registou).
CREATE OR REPLACE FUNCTION public.cofre_transfer_confirm(p_transfer_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  t record;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  SELECT * INTO t FROM public.cofre_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Passagem não encontrada.';
  END IF;
  IF t.status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION 'Esta passagem já não está por confirmar.';
  END IF;
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM t.from_holder AND auth.uid() IS DISTINCT FROM t.to_holder THEN
    RAISE EXCEPTION 'Só quem passa ou quem recebe o dinheiro pode confirmar.';
  END IF;
  IF auth.uid() = t.created_by THEN
    RAISE EXCEPTION 'Quem registou a passagem não a pode confirmar: tem de ser a outra pessoa.';
  END IF;

  PERFORM public.cofre_apply_transfer(p_transfer_id);
END;
$$;

-- Cancelar uma passagem por confirmar: quem a registou ou uma das pessoas.
CREATE OR REPLACE FUNCTION public.cofre_transfer_cancel(p_transfer_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  t record;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  SELECT * INTO t FROM public.cofre_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Passagem não encontrada.';
  END IF;
  IF t.status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION 'Esta passagem já não está por confirmar.';
  END IF;
  IF auth.uid() IS NULL OR (auth.uid() IS DISTINCT FROM t.from_holder
                            AND auth.uid() IS DISTINCT FROM t.to_holder
                            AND auth.uid() IS DISTINCT FROM t.created_by) THEN
    RAISE EXCEPTION 'Só quem registou ou as pessoas da passagem a podem cancelar.';
  END IF;

  UPDATE public.cofre_transfers
  SET status = 'cancelada', resolved_at = now(), resolved_by = auth.uid()
  WHERE id = p_transfer_id;
END;
$$;

-- ============================================================================
-- 9. PERMISSÕES DAS FUNÇÕES
-- ============================================================================
REVOKE ALL ON FUNCTION public.get_store_product_costs() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_preorder_mark_ordered(uuid, numeric, public.payment_method) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_preorder_undo_ordered(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_transfer_create(uuid, numeric, public.payment_method, public.payment_method, uuid, text, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_transfer_confirm(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_transfer_cancel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_store_product_costs() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_preorder_mark_ordered(uuid, numeric, public.payment_method) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_preorder_undo_ordered(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_transfer_create(uuid, numeric, public.payment_method, public.payment_method, uuid, text, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_transfer_confirm(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_transfer_cancel(uuid) TO authenticated, service_role;

-- As funções redefinidas mantêm as permissões (CREATE OR REPLACE), mas ficam
-- aqui por segurança.
REVOKE ALL ON FUNCTION public.mark_purchase_paid(uuid, boolean, public.payment_method, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_purchase_receiver(uuid, uuid, public.payment_method, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.correct_purchase_payment(uuid, uuid, public.payment_method, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.refund_purchase(uuid, public.payment_method) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_reverse(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_purchase_paid(uuid, boolean, public.payment_method, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_purchase_receiver(uuid, uuid, public.payment_method, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.correct_purchase_payment(uuid, uuid, public.payment_method, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.refund_purchase(uuid, public.payment_method) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_reverse(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_purchase(uuid, numeric, text, integer) TO anon, authenticated, service_role;

COMMIT;

-- O PostgREST relê o schema (funções e colunas novas).
NOTIFY pgrst, 'reload schema';
