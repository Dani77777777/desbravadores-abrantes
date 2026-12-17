-- ============================================
-- LOJA: COMPRAR PARA OFERECER
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-cofre-inscricoes.sql (e antes do deploy).
-- Idempotente: corre-se inteira no SQL Editor e pode voltar a correr-se.
-- Decisões de 2026-12-17.
--
-- Na Loja, uma compra pode ser "para oferecer": quem compra paga como sempre e a
-- coordenação escolhe o desbravador que recebe.
--
--  1. Atribuir e entregar são passos separados (store_gift_assign e
--     store_gift_deliver), mas dá para fazer os dois de uma vez
--     (store_gift_assign com p_deliver). É por unidade: 5 pins podem ir para 5
--     desbravadores.
--  2. Só se atribui depois de paga. A encomenda passa a "entregue" quando todas
--     as unidades estiverem entregues.
--  3. Privacidade: quem recebeu fica em store_gift_recipients, que só a
--     coordenação real lê. Quem ofereceu só vê QUANTAS já foram entregues
--     (store_purchases.gift_delivered). Quem recebe só vê a oferta depois de
--     entregue, e o nome de quem ofereceu só se essa pessoa quis
--     (gift_show_name).
--  4. No Cofre é uma venda normal (há um artigo que sai), marcada "para
--     oferecer" na descrição. O nome de quem recebe nunca vai para o Cofre.
--  5. Só artigos físicos: a chave de um digital aparece a quem compra.
--  6. Uma oferta com unidades entregues não se reembolsa nem se cancela: anula-se
--     primeiro a entrega (o artigo voltou).
-- ============================================

BEGIN;

-- ============================================================================
-- 1. COMPRAS PARA OFERECER
-- ============================================================================
ALTER TABLE public.store_purchases
  ADD COLUMN IF NOT EXISTS is_gift boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gift_show_name boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gift_delivered integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'store_purchases_gift_check') THEN
    ALTER TABLE public.store_purchases ADD CONSTRAINT store_purchases_gift_check
      CHECK (gift_delivered >= 0 AND gift_delivered <= quantity AND (is_gift OR gift_delivered = 0));
  END IF;
END $$;

-- ============================================================================
-- 2. QUEM RECEBE: uma linha por unidade
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.store_gift_recipients (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id   uuid NOT NULL REFERENCES public.store_purchases(id) ON DELETE CASCADE,
  recipient_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,   -- NULL: a conta foi apagada
  assigned_at   timestamptz NOT NULL DEFAULT now(),
  assigned_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  delivered_at  timestamptz,
  delivered_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS store_gift_recipients_purchase_idx ON public.store_gift_recipients(purchase_id);
CREATE INDEX IF NOT EXISTS store_gift_recipients_recipient_idx ON public.store_gift_recipients(recipient_id);

ALTER TABLE public.store_gift_recipients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Ofertas: coordenação real lê" ON public.store_gift_recipients;
CREATE POLICY "Ofertas: coordenação real lê" ON public.store_gift_recipients
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
REVOKE ALL ON public.store_gift_recipients FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.store_gift_recipients TO authenticated;
GRANT ALL ON public.store_gift_recipients TO service_role;

-- ============================================================================
-- 3. GUARDA DO ESTADO
--    Apanha também mark_purchase_paid (com entrega), mark_purchase_delivered e
--    refund_purchase, que não precisam de saber das ofertas.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.store_purchase_gift_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT NEW.is_gift OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'delivered' AND NEW.gift_delivered < NEW.quantity THEN
    RAISE EXCEPTION 'Esta compra é para oferecer: escolhe primeiro quem recebe.';
  END IF;

  IF NEW.status = 'refunded' THEN
    IF NEW.gift_delivered > 0 THEN
      RAISE EXCEPTION 'Esta oferta já foi entregue. Anula primeiro a entrega para a reembolsar.';
    END IF;
    -- Reembolsada ou cancelada: já ninguém recebe.
    DELETE FROM public.store_gift_recipients WHERE purchase_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS store_purchases_gift_guard ON public.store_purchases;
CREATE TRIGGER store_purchases_gift_guard
  BEFORE UPDATE ON public.store_purchases
  FOR EACH ROW EXECUTE FUNCTION public.store_purchase_gift_guard();

-- ============================================================================
-- 4. ATRIBUIR, ENTREGAR E DESFAZER (coordenação real)
-- ============================================================================

-- Acerta o contador e o estado da encomenda com as unidades entregues.
CREATE OR REPLACE FUNCTION public.store_gift_refresh(p_purchase_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_delivered integer;
BEGIN
  SELECT count(*) INTO v_delivered
  FROM public.store_gift_recipients
  WHERE purchase_id = p_purchase_id AND delivered_at IS NOT NULL;

  UPDATE public.store_purchases
  SET gift_delivered = v_delivered,
      status = CASE WHEN v_delivered >= quantity THEN 'delivered'::public.purchase_status
                    ELSE 'pending'::public.purchase_status END,
      delivered_at = CASE WHEN v_delivered >= quantity THEN COALESCE(delivered_at, now()) END,
      updated_at = now()
  WHERE id = p_purchase_id;
END;
$$;

-- Um elemento de p_recipient_ids por unidade (o mesmo desbravador pode repetir-se).
-- p_deliver: atribui e entrega logo.
CREATE OR REPLACE FUNCTION public.store_gift_assign(
  p_purchase_id uuid,
  p_recipient_ids uuid[],
  p_deliver boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_new integer := COALESCE(cardinality(p_recipient_ids), 0);
  v_left integer;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Só a coordenação escolhe quem recebe as ofertas.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF NOT v_purchase.is_gift THEN
    RAISE EXCEPTION 'Esta compra não é para oferecer.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra foi reembolsada.';
  END IF;
  IF v_purchase.paid_at IS NULL THEN
    RAISE EXCEPTION 'Confirma primeiro o pagamento.';
  END IF;

  IF v_new = 0 THEN
    RAISE EXCEPTION 'Escolhe quem recebe.';
  END IF;
  SELECT v_purchase.quantity - count(*) INTO v_left
  FROM public.store_gift_recipients WHERE purchase_id = p_purchase_id;
  IF v_new > v_left THEN
    RAISE EXCEPTION 'Só faltam atribuir % unidades desta oferta.', v_left;
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(p_recipient_ids) AS r(id)
    LEFT JOIN public.profiles p ON p.id = r.id
    WHERE p.id IS NULL OR p.role::text IS DISTINCT FROM 'desbravador'
  ) THEN
    RAISE EXCEPTION 'As ofertas são para desbravadores do clube.';
  END IF;
  IF v_purchase.user_id = ANY (p_recipient_ids) THEN
    RAISE EXCEPTION 'Quem ofereceu não pode receber a própria oferta.';
  END IF;

  INSERT INTO public.store_gift_recipients (purchase_id, recipient_id, assigned_by, delivered_at, delivered_by)
  SELECT p_purchase_id, r.id, auth.uid(),
         CASE WHEN p_deliver THEN now() END,
         CASE WHEN p_deliver THEN auth.uid() END
  FROM unnest(p_recipient_ids) AS r(id);

  IF p_deliver THEN
    PERFORM public.store_gift_refresh(p_purchase_id);
  END IF;
END;
$$;

-- Entregar unidades já atribuídas (uma ou várias da mesma encomenda).
CREATE OR REPLACE FUNCTION public.store_gift_deliver(p_purchase_id uuid, p_gift_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_count integer;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão para confirmar entregas.';
  END IF;
  PERFORM 1 FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;

  UPDATE public.store_gift_recipients
  SET delivered_at = now(), delivered_by = auth.uid()
  WHERE purchase_id = p_purchase_id
    AND id = ANY (COALESCE(p_gift_ids, '{}'))
    AND delivered_at IS NULL
    AND recipient_id IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'Esta oferta já foi entregue ou já não está atribuída.';
  END IF;

  PERFORM public.store_gift_refresh(p_purchase_id);
END;
$$;

-- Tirar a atribuição de uma unidade ainda por entregar (para escolher outra pessoa).
CREATE OR REPLACE FUNCTION public.store_gift_unassign(p_purchase_id uuid, p_gift_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Só a coordenação escolhe quem recebe as ofertas.';
  END IF;
  PERFORM 1 FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;

  DELETE FROM public.store_gift_recipients
  WHERE id = p_gift_id AND purchase_id = p_purchase_id AND delivered_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Esta unidade já foi entregue ou já não está atribuída.';
  END IF;
END;
$$;

-- Engano na entrega: volta a "atribuída, por entregar".
CREATE OR REPLACE FUNCTION public.store_gift_undo_delivery(p_purchase_id uuid, p_gift_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão para anular entregas.';
  END IF;
  PERFORM 1 FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;

  UPDATE public.store_gift_recipients
  SET delivered_at = NULL, delivered_by = NULL
  WHERE id = p_gift_id AND purchase_id = p_purchase_id AND delivered_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Esta unidade não está entregue.';
  END IF;

  PERFORM public.store_gift_refresh(p_purchase_id);
END;
$$;

-- ============================================================================
-- 5. QUEM RECEBEU: as suas ofertas, só depois de entregues
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_my_received_gifts()
RETURNS TABLE(id uuid, product_name text, image_url text, delivered_at timestamptz, giver_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT g.id, COALESCE(p.name, 'Artigo'), p.image_url, g.delivered_at,
         CASE WHEN sp.gift_show_name THEN COALESCE(pr.full_name, sp.buyer_name) END
  FROM public.store_gift_recipients g
  JOIN public.store_purchases sp ON sp.id = g.purchase_id
  LEFT JOIN public.store_products p ON p.id = sp.product_id
  LEFT JOIN public.profiles pr ON pr.id = sp.user_id
  WHERE g.recipient_id = auth.uid()
    AND g.delivered_at IS NOT NULL
  ORDER BY g.delivered_at DESC;
$$;

-- ============================================================================
-- 6. COMPRA: igual, com p_is_gift e p_gift_show_name
--    Assinatura nova: apaga-se a antiga primeiro (senão o PostgREST fica com
--    duas funções). O site antigo continua a funcionar: os novos têm valor por
--    omissão.
-- ============================================================================
DROP FUNCTION IF EXISTS public.process_purchase(uuid, numeric, text, integer);
CREATE OR REPLACE FUNCTION public.process_purchase(
  p_product_id uuid,
  p_discount_eur numeric DEFAULT 0,
  p_buyer_name text DEFAULT NULL,
  p_quantity integer DEFAULT 1,
  p_is_gift boolean DEFAULT false,         -- para oferecer: a direção escolhe quem recebe
  p_gift_show_name boolean DEFAULT false   -- quem recebe pode saber quem ofereceu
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
  v_gift boolean := COALESCE(p_is_gift, false);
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
  -- Um artigo digital mostra a chave a quem compra: não dá para oferecer assim.
  IF v_gift AND v_product.type = 'digital' THEN
    RAISE EXCEPTION 'Os artigos digitais não se podem comprar para oferecer.';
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
    paid_at, delivered_at, quantity, volume_discount_percent, volume_discount_eur,
    is_gift, gift_show_name
  )
  VALUES (
    v_user_id, v_buyer_name, p_product_id, v_status, v_key_value,
    v_product.price_eur, v_discount, v_amount_due, v_gold_cost, v_rate,
    CASE WHEN v_paid THEN now() END,
    CASE WHEN v_status = 'delivered' THEN now() END,
    v_qty, v_volume_pct, v_volume_eur,
    v_gift, v_gift AND COALESCE(p_gift_show_name, false)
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
    'gift', v_gift,
    'digital_key', CASE WHEN v_paid THEN v_key_value END,
    'message', CASE
      WHEN v_gift AND NOT v_paid
        THEN 'Obrigado! Paga ' || v_due_text || ' em dinheiro a um coordenador do clube. Depois a direção escolhe quem recebe.'
      WHEN v_gift
        THEN 'Obrigado! Está pago com Gold. A direção escolhe quem recebe.'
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

-- Cancelar a própria encomenda: igual, mas não com unidades já entregues.
CREATE OR REPLACE FUNCTION public.cancel_my_purchase(p_purchase_id uuid, p_cancel_token uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_product record;
BEGIN
  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;

  -- Não encontrada ou sem permissão: a mesma mensagem (não revela se existe).
  IF NOT FOUND OR NOT COALESCE(
    (v_purchase.user_id IS NOT NULL AND v_purchase.user_id = auth.uid())
    OR (p_cancel_token IS NOT NULL AND v_purchase.cancel_token = p_cancel_token),
    false
  ) THEN
    RAISE EXCEPTION 'Encomenda não encontrada.';
  END IF;

  IF v_purchase.status <> 'pending' THEN
    RAISE EXCEPTION 'Esta encomenda já foi entregue ou cancelada. Fala com a coordenação.';
  END IF;
  IF v_purchase.gift_delivered > 0 THEN
    RAISE EXCEPTION 'Esta oferta já foi entregue. Fala com a coordenação.';
  END IF;
  -- Com dinheiro já entregue, o cancelamento passa pela coordenação (tem de devolver em mãos).
  IF v_purchase.paid_at IS NOT NULL AND COALESCE(v_purchase.amount_due_eur, 0) > 0 THEN
    RAISE EXCEPTION 'Esta encomenda já foi paga. Fala com a coordenação para a cancelar.';
  END IF;

  SELECT name, type, is_preorder INTO v_product
  FROM public.store_products WHERE id = v_purchase.product_id;

  -- 1. Devolver o Gold do desconto
  IF v_purchase.gold_spent > 0 AND v_purchase.user_id IS NOT NULL THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (v_purchase.user_id, v_purchase.user_id, 0, v_purchase.gold_spent,
            'Encomenda cancelada: ' || COALESCE(v_product.name, 'artigo'));
  END IF;

  -- 2. Repor o stock (físico com stock; por encomenda não tem)
  IF v_product.type = 'physical' AND NOT COALESCE(v_product.is_preorder, false) THEN
    UPDATE public.store_products SET stock = stock + COALESCE(v_purchase.quantity, 1)
    WHERE id = v_purchase.product_id;
  END IF;

  -- 3. Digital por pagar com chave (encomendas de antes desta correção): a chave volta.
  IF v_purchase.paid_at IS NULL AND v_purchase.digital_key_delivered IS NOT NULL THEN
    UPDATE public.digital_keys SET is_used = false
    WHERE product_id = v_purchase.product_id AND key_value = v_purchase.digital_key_delivered;
  END IF;

  -- 4. Um engano não fica no histórico
  DELETE FROM public.store_purchases WHERE id = p_purchase_id;

  RETURN jsonb_build_object('success', true, 'gold_returned', COALESCE(v_purchase.gold_spent, 0));

EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

-- "Os teus pedidos" de um convidado: diz também se é para oferecer.
CREATE OR REPLACE FUNCTION public.get_guest_purchases(p_tokens uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sp.id,
    'cancel_token', sp.cancel_token,
    'status', sp.status,
    'paid_at', sp.paid_at,
    'created_at', sp.created_at,
    'quantity', sp.quantity,
    'amount_due_eur', sp.amount_due_eur,
    'buyer_name', sp.buyer_name,
    'payment_ref', sp.payment_ref,
    'product_name', p.name,
    'product_type', p.type,
    'is_preorder', p.is_preorder,
    'is_gift', sp.is_gift,
    'gift_delivered', sp.gift_delivered
  ) ORDER BY sp.created_at DESC), '[]'::jsonb)
  FROM public.store_purchases sp
  LEFT JOIN public.store_products p ON p.id = sp.product_id
  WHERE sp.user_id IS NULL
    AND sp.cancel_token = ANY(COALESCE(p_tokens[1:20], '{}'));
$$;

-- ============================================================================
-- 7. COFRE: "para oferecer" na descrição da venda e ofertas no relatório
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cofre_purchase_label(p_purchase_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT sp.payment_ref || ' · ' || COALESCE(p.name, 'Artigo')
         || CASE WHEN COALESCE(sp.quantity, 1) > 1 THEN ' ×' || sp.quantity ELSE '' END
         || ' · ' || COALESCE(pr.full_name, sp.buyer_name, 'Comprador')
         || CASE WHEN sp.is_gift THEN ' · para oferecer' ELSE '' END
  FROM public.store_purchases sp
  LEFT JOIN public.store_products p ON p.id = sp.product_id
  LEFT JOIN public.profiles pr ON pr.id = sp.user_id
  WHERE sp.id = p_purchase_id;
$$;

DROP FUNCTION IF EXISTS public.cofre_store_summary(date, date);
CREATE OR REPLACE FUNCTION public.cofre_store_summary(p_from date, p_to date)
RETURNS TABLE(
  product_id uuid,
  product_name text,
  units bigint,
  list_eur numeric,
  gold_discount_eur numeric,
  volume_discount_eur numeric,
  received_eur numeric,
  cost_eur numeric,
  margin_eur numeric,
  gift_units bigint,
  gift_eur numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    COALESCE(p.name, 'Artigo apagado'),
    sum(COALESCE(sp.quantity, 1))::bigint,
    sum(round(sp.price_eur * COALESCE(sp.quantity, 1), 2)),
    sum(COALESCE(sp.discount_eur, 0)),
    sum(COALESCE(sp.volume_discount_eur, 0)),
    sum(COALESCE(sp.amount_due_eur, 0)),
    CASE WHEN p.cost_price IS NULL THEN NULL
         ELSE sum(round(p.cost_price * COALESCE(sp.quantity, 1), 2)) END,
    CASE WHEN p.cost_price IS NULL THEN NULL
         ELSE sum(COALESCE(sp.amount_due_eur, 0)) - sum(round(p.cost_price * COALESCE(sp.quantity, 1), 2)) END,
    COALESCE(sum(COALESCE(sp.quantity, 1)) FILTER (WHERE sp.is_gift), 0)::bigint,
    COALESCE(sum(COALESCE(sp.amount_due_eur, 0)) FILTER (WHERE sp.is_gift), 0)
  FROM public.store_purchases sp
  LEFT JOIN public.store_products p ON p.id = sp.product_id
  WHERE sp.status <> 'refunded'
    AND sp.paid_at IS NOT NULL
    AND (sp.paid_at AT TIME ZONE 'Europe/Lisbon')::date BETWEEN p_from AND p_to
  GROUP BY p.id, p.name, p.cost_price
  ORDER BY sum(COALESCE(sp.amount_due_eur, 0)) DESC, COALESCE(p.name, '');
END;
$$;

-- ============================================================================
-- 8. PERMISSÕES DAS FUNÇÕES
-- ============================================================================
REVOKE ALL ON FUNCTION public.store_purchase_gift_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_gift_refresh(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cofre_purchase_label(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_purchase_gift_guard() TO service_role;
GRANT EXECUTE ON FUNCTION public.store_gift_refresh(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cofre_purchase_label(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.store_gift_assign(uuid, uuid[], boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_gift_deliver(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_gift_unassign(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_gift_undo_delivery(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_received_gifts() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_store_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.store_gift_assign(uuid, uuid[], boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_gift_deliver(uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_gift_unassign(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_gift_undo_delivery(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_received_gifts() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_store_summary(date, date) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.process_purchase(uuid, numeric, text, integer, boolean, boolean) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_my_purchase(uuid, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_guest_purchases(uuid[]) TO anon, authenticated, service_role;

COMMIT;

-- O PostgREST relê o schema (funções e colunas novas).
NOTIFY pgrst, 'reload schema';
