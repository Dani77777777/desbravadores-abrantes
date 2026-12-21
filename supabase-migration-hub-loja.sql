-- ============================================
-- MIGRAÇÃO: LOJA PARTILHADA NO HUB NACIONAL («nível 2»)
-- ============================================
-- Decisão de 2026-12-21: cada clube escolhe que artigos mostra no hub; um membro de
-- OUTRO clube reserva-os a partir do hub e a direção deste clube aceita ou recusa.
-- O pagamento e a entrega fazem-se em mão, entre os clubes (ex.: num encontro).
-- O hub NUNCA recebe nem processa dinheiro.
--
-- Como funciona aqui no clube:
--   • hub_settings.loja_ativa      — a coordenação liga/desliga a loja no hub (desligada por omissão).
--   • store_products.hub_visible   — «Partilhar no Hub Nacional», escolhido em cada artigo (Loja →
--                                    Produtos). Só artigos PÚBLICOS: sem nível mínimo e sem restrição
--                                    de classe (quem reserva no hub é tratado como convidado). Físicos
--                                    e digitais. Um artigo que deixa de ser público sai do hub sozinho.
--   • loja_nacional(token)         — o catálogo que o hub lê (com o token do hub).
--   • hub_reservar(token, ...)     — a reserva entra como compra de CONVIDADO
--                                    (store_purchases.buyer_name, sem Gold) com hub_estado = 'por_aceitar'.
--                                    O stock fica guardado logo, como numa compra normal. Digitais:
--                                    1 de cada vez; a chave é atribuída quando a direção marca como pago.
--   • hub_loja_decidir(id, aceitar, motivo) — a coordenação aceita (passa a encomenda normal,
--                                    por pagar) ou recusa (o stock volta).
--   • hub_cancelar_reserva(token, id) — quem reservou cancela no hub enquanto não pagou.
--   • hub_reservas_estado(token, ids) — o hub lê o estado das suas reservas.
--   • hub_reserva_chave(token, id)  — a chave de um digital pago, que o hub mostra a quem reservou
--                                    (o hub não a guarda: pede-a sempre que a pessoa abre as reservas).
--
-- Depois de aceite é uma encomenda como as outras: Pago, Entregue e o Cofre funcionam igual.
-- Diferenças: não caduca por falta de pagamento (paga-se no encontro) e não conta para o
-- limite de encomendas de convidados do site (tem o seu: hub_settings.loja_max_abertas).
--
-- Correr DEPOIS de supabase-migration-hub-nacional.sql e de supabase-migration-store-gifts.sql.
-- Se voltares a correr a store-gifts, corre esta outra vez (process_purchase é recriada aqui).
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

-- 1. COLUNAS -------------------------------------------------------------------------
ALTER TABLE public.hub_settings ADD COLUMN IF NOT EXISTS loja_ativa boolean NOT NULL DEFAULT false;
-- Máximo de reservas do hub por pagar ao mesmo tempo (contra reservas falsas que esgotam a loja).
ALTER TABLE public.hub_settings ADD COLUMN IF NOT EXISTS loja_max_abertas integer NOT NULL DEFAULT 20;
DO $$ BEGIN
  ALTER TABLE public.hub_settings ADD CONSTRAINT hub_settings_loja_max_abertas_check CHECK (loja_max_abertas BETWEEN 1 AND 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.store_products ADD COLUMN IF NOT EXISTS hub_visible boolean NOT NULL DEFAULT false;
-- store_products tem permissões por coluna (cost_price escondido): a coluna nova tem de ser dada.
GRANT SELECT (hub_visible) ON public.store_products TO anon, authenticated;

-- Só artigos públicos vão para o hub: com nível mínimo ou só para algumas classes, sai sozinho.
CREATE OR REPLACE FUNCTION public.store_product_hub_publico()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.hub_visible AND NOT (COALESCE(NEW.min_level, 0) = 0 AND (NEW.restrictions IS NULL OR NEW.restrictions = '[]'::jsonb)) THEN
    NEW.hub_visible := false;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS store_products_hub_publico ON public.store_products;
CREATE TRIGGER store_products_hub_publico BEFORE INSERT OR UPDATE ON public.store_products
  FOR EACH ROW EXECUTE FUNCTION public.store_product_hub_publico();
UPDATE public.store_products SET hub_visible = false
 WHERE hub_visible AND NOT (COALESCE(min_level, 0) = 0 AND (restrictions IS NULL OR restrictions = '[]'::jsonb));

ALTER TABLE public.store_purchases
  ADD COLUMN IF NOT EXISTS hub_reserva_id uuid,                 -- id da reserva no hub (evita duplicados)
  ADD COLUMN IF NOT EXISTS hub_clube text,                      -- clube de quem reservou
  ADD COLUMN IF NOT EXISTS hub_estado text,                     -- por_aceitar | aceite | recusada
  ADD COLUMN IF NOT EXISTS hub_nota text,                       -- nota de quem reservou (ex.: "levanto no Campori")
  ADD COLUMN IF NOT EXISTS hub_motivo text,                     -- motivo da recusa (vai para o hub)
  ADD COLUMN IF NOT EXISTS hub_decidido_em timestamptz,
  ADD COLUMN IF NOT EXISTS hub_decidido_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS store_purchases_hub_reserva_id_key ON public.store_purchases (hub_reserva_id) WHERE hub_reserva_id IS NOT NULL;
DO $$ BEGIN
  ALTER TABLE public.store_purchases ADD CONSTRAINT store_purchases_hub_estado_check
    CHECK (hub_estado IN ('por_aceitar', 'aceite', 'recusada'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. GUARDA: uma reserva por aceitar não se paga nem se entrega ------------------------
CREATE OR REPLACE FUNCTION public.store_purchase_hub_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.hub_estado = 'por_aceitar' AND NEW.hub_estado = 'por_aceitar'
     AND (NEW.paid_at IS NOT NULL OR NEW.status = 'delivered') THEN
    RAISE EXCEPTION 'Esta reserva veio do Hub Nacional: aceita-a ou recusa-a primeiro.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS store_purchases_hub_guard ON public.store_purchases;
CREATE TRIGGER store_purchases_hub_guard BEFORE UPDATE ON public.store_purchases
  FOR EACH ROW EXECUTE FUNCTION public.store_purchase_hub_guard();

-- 3. TOKEN DO HUB (o mesmo do ranking_nacional) ----------------------------------------
CREATE OR REPLACE FUNCTION public.hub_token_valido(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_token IS NULL OR p_token = '' THEN RETURN false; END IF;
  SELECT id INTO v_id FROM public.hub_tokens
   WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') AND revoked_at IS NULL;
  IF v_id IS NULL THEN RETURN false; END IF;
  UPDATE public.hub_tokens SET last_used_at = now() WHERE id = v_id;
  RETURN true;
END;
$$;

-- 4. CATÁLOGO PARA O HUB -----------------------------------------------------------------
-- Só artigos ativos, partilhados, públicos, com preço e disponíveis (físicos com stock ou por
-- encomenda ainda aberta; digitais com chaves por usar). O custo nunca sai daqui: só se diz se
-- há desconto por quantidade. As chaves nunca saem daqui: só quantas há.
CREATE OR REPLACE FUNCTION public.loja_nacional(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_artigos jsonb;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  IF NOT COALESCE((SELECT loja_ativa FROM public.hub_settings WHERE id), false) THEN
    RETURN jsonb_build_object('versao_api', 1, 'loja_ativa', false, 'artigos', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'nome', p.name,
           'descricao', left(COALESCE(p.description, ''), 500),
           'preco_eur', p.price_eur,
           'imagem', NULLIF(p.image_url, ''),
           'tipo', CASE WHEN p.type = 'digital' THEN 'digital' ELSE 'fisico' END,
           'stock', CASE WHEN p.type = 'digital' THEN (SELECT count(*) FROM public.digital_keys k WHERE k.product_id = p.id AND k.is_used = false)
                         WHEN COALESCE(p.is_preorder, false) THEN NULL ELSE p.stock END,
           'por_encomenda', COALESCE(p.is_preorder, false),
           'prazo', p.preorder_deadline,
           'desconto_quantidade', p.cost_price IS NOT NULL AND p.type = 'physical'
         ) ORDER BY p.name), '[]'::jsonb)
    INTO v_artigos
    FROM public.store_products p
   WHERE p.is_active AND p.hub_visible AND p.price_eur > 0
     AND COALESCE(p.min_level, 0) = 0 AND (p.restrictions IS NULL OR p.restrictions = '[]'::jsonb)
     AND CASE WHEN p.type = 'digital'
              THEN EXISTS (SELECT 1 FROM public.digital_keys k WHERE k.product_id = p.id AND k.is_used = false)
              WHEN COALESCE(p.is_preorder, false)
              THEN p.ordered_at IS NULL AND (p.preorder_deadline IS NULL OR p.preorder_deadline > now())
              ELSE p.stock > 0 END;

  RETURN jsonb_build_object('versao_api', 1, 'loja_ativa', true, 'artigos', v_artigos);
END;
$$;

-- 5. RESERVAR (chamado pelo hub) ----------------------------------------------------------
-- Entra como compra de convidado: sem Gold, com o desconto por quantidade de sempre.
-- Erros de negócio voltam em { ok: false, erro }; token inválido é exceção (28000).
CREATE OR REPLACE FUNCTION public.hub_reservar(
  p_token text,
  p_reserva_id uuid,
  p_produto_id uuid,
  p_quantidade integer,
  p_nome text,
  p_clube text,
  p_nota text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_product record;
  v_existing record;
  v_qty integer := COALESCE(p_quantidade, 1);
  v_nome text := left(NULLIF(btrim(COALESCE(p_nome, '')), ''), 60);
  v_clube text := left(NULLIF(btrim(COALESCE(p_clube, '')), ''), 80);
  v_nota text := left(NULLIF(btrim(COALESCE(p_nota, '')), ''), 300);
  v_total numeric;
  v_cost_total numeric;
  v_volume_pct numeric := 0;
  v_volume_eur numeric := 0;
  v_due numeric;
  v_abertas integer;
  v_max integer;
  v_ref text;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  IF p_reserva_id IS NULL OR p_produto_id IS NULL THEN
    RAISE EXCEPTION 'Reserva inválida.';
  END IF;

  -- O hub pode repetir o pedido (rede lenta): a mesma reserva não se cria duas vezes.
  SELECT amount_due_eur, payment_ref INTO v_existing FROM public.store_purchases WHERE hub_reserva_id = p_reserva_id;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'repetida', true, 'total_eur', v_existing.amount_due_eur, 'referencia', v_existing.payment_ref);
  END IF;

  IF NOT COALESCE((SELECT loja_ativa FROM public.hub_settings WHERE id), false) THEN
    RAISE EXCEPTION 'Este clube fechou a loja no hub.';
  END IF;
  IF v_nome IS NULL OR v_clube IS NULL THEN
    RAISE EXCEPTION 'Falta o nome ou o clube de quem reserva.';
  END IF;
  IF v_qty < 1 OR v_qty > 10 THEN
    RAISE EXCEPTION 'Quantidade inválida (1 a 10 unidades por reserva).';
  END IF;

  SELECT id, name, type, price_eur, stock, is_preorder, preorder_deadline, ordered_at, cost_price
    INTO v_product
    FROM public.store_products
   WHERE id = p_produto_id AND is_active AND hub_visible AND price_eur > 0
     AND COALESCE(min_level, 0) = 0 AND (restrictions IS NULL OR restrictions = '[]'::jsonb)
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este artigo já não está na loja do hub.';
  END IF;
  -- Digital: uma chave por reserva.
  IF v_product.type = 'digital' AND v_qty <> 1 THEN
    RAISE EXCEPTION 'Artigos digitais reservam-se um de cada vez.';
  END IF;

  -- Limite de reservas do hub por pagar (o lock evita que duas passem ao mesmo tempo).
  PERFORM pg_advisory_xact_lock(hashtext('store_unpaid:hub'));
  SELECT COALESCE((SELECT loja_max_abertas FROM public.hub_settings WHERE id), 20) INTO v_max;
  SELECT count(*) INTO v_abertas FROM public.store_purchases
   WHERE hub_reserva_id IS NOT NULL AND status = 'pending' AND paid_at IS NULL;
  IF v_abertas >= v_max THEN
    RAISE EXCEPTION 'O clube tem muitas reservas do hub por tratar. Tenta mais tarde.';
  END IF;

  -- Preço: igual ao de um convidado (sem Gold), com o desconto por quantidade nunca abaixo do custo.
  v_total := round(v_product.price_eur * v_qty, 2);
  IF v_product.cost_price IS NOT NULL AND v_product.type = 'physical' THEN
    v_cost_total := round(v_product.cost_price * v_qty, 2);
    v_volume_pct := public.store_volume_discount_percent(v_qty);
    v_volume_eur := LEAST(round(v_total * v_volume_pct / 100.0, 2), GREATEST(0, v_total - v_cost_total));
    IF v_volume_eur <= 0 THEN
      v_volume_eur := 0;
      v_volume_pct := 0;
    END IF;
  END IF;
  v_due := round(v_total - v_volume_eur, 2);

  -- Disponibilidade (o stock fica guardado logo; volta se a reserva for recusada ou cancelada).
  IF v_product.type = 'digital' THEN
    -- Como no site: a chave só é atribuída quando a direção marca como pago.
    IF NOT EXISTS (SELECT 1 FROM public.digital_keys WHERE product_id = p_produto_id AND is_used = false) THEN
      RAISE EXCEPTION 'Já não há chaves deste artigo.';
    END IF;
  ELSIF COALESCE(v_product.is_preorder, false) THEN
    IF v_product.ordered_at IS NOT NULL THEN
      RAISE EXCEPTION 'Este artigo já foi encomendado ao fornecedor. Já não se pode reservar.';
    END IF;
    IF v_product.preorder_deadline IS NOT NULL AND now() > v_product.preorder_deadline THEN
      RAISE EXCEPTION 'As reservas deste artigo já fecharam.';
    END IF;
  ELSE
    IF v_product.stock < v_qty THEN
      IF v_product.stock <= 0 THEN RAISE EXCEPTION 'Artigo esgotado.'; END IF;
      RAISE EXCEPTION 'Só restam % unidades deste artigo.', v_product.stock;
    END IF;
    UPDATE public.store_products SET stock = stock - v_qty WHERE id = p_produto_id;
  END IF;

  INSERT INTO public.store_purchases (
    user_id, buyer_name, product_id, status,
    price_eur, discount_eur, amount_due_eur, gold_spent,
    quantity, volume_discount_percent, volume_discount_eur,
    hub_reserva_id, hub_clube, hub_estado, hub_nota
  ) VALUES (
    NULL, v_nome, p_produto_id, 'pending',
    v_product.price_eur, 0, v_due, 0,
    v_qty, v_volume_pct, v_volume_eur,
    p_reserva_id, v_clube, 'por_aceitar', v_nota
  )
  RETURNING payment_ref INTO v_ref;

  RETURN jsonb_build_object('ok', true, 'total_eur', v_due, 'desconto_quantidade_eur', v_volume_eur, 'referencia', v_ref);

EXCEPTION
  WHEN OTHERS THEN
    IF SQLSTATE = '28000' THEN RAISE; END IF;
    RETURN jsonb_build_object('ok', false, 'erro', SQLERRM);
END;
$$;

-- 6. CANCELAR (chamado pelo hub, a pedido de quem reservou) ------------------------------
-- Só enquanto não há dinheiro: depois de pago, fala-se com o clube que vende.
CREATE OR REPLACE FUNCTION public.hub_cancelar_reserva(p_token text, p_reserva_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v record;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;

  SELECT sp.id, sp.status, sp.paid_at, sp.quantity, sp.product_id, p.type, p.is_preorder
    INTO v
    FROM public.store_purchases sp
    JOIN public.store_products p ON p.id = sp.product_id
   WHERE sp.hub_reserva_id = p_reserva_id
   FOR UPDATE OF sp;

  -- Já não existe ou já foi recusada/cancelada: para o hub está cancelada.
  IF NOT FOUND OR v.status = 'refunded' THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF v.status = 'delivered' OR v.paid_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Esta reserva já foi paga. Fala com o clube que vende para a cancelar.');
  END IF;

  IF v.type = 'physical' AND NOT COALESCE(v.is_preorder, false) THEN
    UPDATE public.store_products SET stock = stock + COALESCE(v.quantity, 1) WHERE id = v.product_id;
  END IF;
  DELETE FROM public.store_purchases WHERE id = v.id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 7. ESTADO DAS RESERVAS (chamado pelo hub) -----------------------------------------------
-- Uma reserva que não aparece na resposta foi cancelada (ou apagada pela coordenação).
CREATE OR REPLACE FUNCTION public.hub_reservas_estado(p_token text, p_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_out jsonb;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', sp.hub_reserva_id,
           'estado', CASE
             WHEN sp.status = 'refunded' AND sp.hub_estado = 'recusada' THEN 'recusada'
             WHEN sp.status = 'refunded' THEN 'cancelada'
             WHEN sp.status = 'delivered' THEN 'entregue'
             WHEN sp.hub_estado = 'por_aceitar' THEN 'por_aceitar'
             WHEN sp.paid_at IS NOT NULL THEN 'paga'
             ELSE 'aceite' END,
           'motivo', sp.hub_motivo,
           'total_eur', sp.amount_due_eur,
           'referencia', sp.payment_ref
         )), '[]'::jsonb)
    INTO v_out
    FROM public.store_purchases sp
   WHERE sp.hub_reserva_id = ANY(COALESCE(p_ids[1:200], '{}'));
  RETURN v_out;
END;
$$;

-- Chave de um artigo digital, só depois de paga (o hub mostra-a a quem reservou).
CREATE OR REPLACE FUNCTION public.hub_reserva_chave(p_token text, p_reserva_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_chave text;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT sp.digital_key_delivered INTO v_chave
    FROM public.store_purchases sp
   WHERE sp.hub_reserva_id = p_reserva_id AND sp.paid_at IS NOT NULL AND sp.status <> 'refunded';
  RETURN v_chave;
END;
$$;

-- 8. GESTÃO (só coordenação REAL, como a Loja) ---------------------------------------------
CREATE OR REPLACE FUNCTION public.hub_loja_decidir(p_purchase_id uuid, p_aceitar boolean, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v record;
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode aceitar reservas do hub.' USING ERRCODE = '42501';
  END IF;
  SELECT sp.id, sp.hub_estado, sp.quantity, sp.product_id, p.type, p.is_preorder
    INTO v
    FROM public.store_purchases sp
    JOIN public.store_products p ON p.id = sp.product_id
   WHERE sp.id = p_purchase_id
   FOR UPDATE OF sp;
  IF NOT FOUND OR v.hub_estado IS DISTINCT FROM 'por_aceitar' THEN
    RAISE EXCEPTION 'Esta reserva já foi tratada.';
  END IF;

  IF COALESCE(p_aceitar, false) THEN
    UPDATE public.store_purchases
       SET hub_estado = 'aceite', hub_decidido_em = now(), hub_decidido_por = auth.uid()
     WHERE id = p_purchase_id;
  ELSE
    IF v.type = 'physical' AND NOT COALESCE(v.is_preorder, false) THEN
      UPDATE public.store_products SET stock = stock + COALESCE(v.quantity, 1) WHERE id = v.product_id;
    END IF;
    UPDATE public.store_purchases
       SET status = 'refunded', hub_estado = 'recusada',
           hub_motivo = left(NULLIF(btrim(COALESCE(p_motivo, '')), ''), 300),
           hub_decidido_em = now(), hub_decidido_por = auth.uid()
     WHERE id = p_purchase_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.hub_definir_loja(p_ativa boolean, p_max_abertas integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode mudar a loja no hub.' USING ERRCODE = '42501';
  END IF;
  IF p_max_abertas IS NOT NULL AND (p_max_abertas < 1 OR p_max_abertas > 200) THEN
    RAISE EXCEPTION 'O máximo de reservas por pagar tem de estar entre 1 e 200.';
  END IF;
  UPDATE public.hub_settings
     SET loja_ativa = COALESCE(p_ativa, false),
         loja_max_abertas = COALESCE(p_max_abertas, loja_max_abertas),
         updated_at = now()
   WHERE id;
END;
$$;

-- Estado da loja para a aba Hub Nacional.
CREATE OR REPLACE FUNCTION public.hub_loja_estado()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação vê a loja do hub.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'loja_ativa', (SELECT loja_ativa FROM public.hub_settings WHERE id),
    'loja_max_abertas', (SELECT loja_max_abertas FROM public.hub_settings WHERE id),
    'por_aceitar', (SELECT count(*) FROM public.store_purchases WHERE hub_estado = 'por_aceitar' AND status = 'pending'),
    'artigos', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', p.id, 'nome', p.name, 'tipo', p.type, 'ativo', p.is_active, 'preco_eur', p.price_eur
             ) ORDER BY p.is_active DESC, p.name), '[]'::jsonb)
        FROM public.store_products p
       WHERE p.hub_visible
    )
  );
END;
$$;

-- 9. COMPRA NORMAL E CADUCIDADE: as reservas do hub ficam à parte -------------------------
-- Iguais às de supabase-migration-store-gifts.sql / store-security-fix.sql, com uma linha
-- a mais em cada: as reservas do hub não contam para o limite de convidados do site e
-- não caducam (pagam-se no encontro entre os clubes).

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
      WHERE user_id IS NULL AND status = 'pending' AND paid_at IS NULL
        AND hub_reserva_id IS NULL;   -- as reservas do hub têm o seu limite (hub_settings.loja_max_abertas)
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

CREATE OR REPLACE FUNCTION public.expire_unpaid_store_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_days integer;
  v_count integer := 0;
  r record;
BEGIN
  SELECT COALESCE((SELECT unpaid_expiry_days FROM public.store_settings WHERE id = true), 14)
    INTO v_days;

  FOR r IN
    SELECT sp.id, sp.user_id, sp.product_id, sp.quantity, sp.gold_spent, p.name
    FROM public.store_purchases sp
    JOIN public.store_products p ON p.id = sp.product_id
    WHERE sp.status = 'pending'
      AND sp.paid_at IS NULL
      AND p.type = 'physical'
      AND NOT COALESCE(p.is_preorder, false)
      AND sp.hub_reserva_id IS NULL   -- reservas do hub: pagam-se no encontro, não caducam
      AND sp.created_at < now() - make_interval(days => v_days)
    FOR UPDATE OF sp SKIP LOCKED
  LOOP
    IF r.gold_spent > 0 AND r.user_id IS NOT NULL THEN
      INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
      VALUES (r.user_id, r.user_id, 0, r.gold_spent, 'Encomenda caducada (não foi paga): ' || COALESCE(r.name, 'artigo'));
    END IF;

    UPDATE public.store_products SET stock = stock + COALESCE(r.quantity, 1)
    WHERE id = r.product_id;

    DELETE FROM public.store_purchases WHERE id = r.id;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- 10. PERMISSÕES ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.store_purchase_hub_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_token_valido(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.loja_nacional(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_reservar(text, uuid, uuid, integer, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_cancelar_reserva(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_reservas_estado(text, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_loja_decidir(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hub_definir_loja(boolean, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_product_hub_publico() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_reserva_chave(text, uuid) FROM PUBLIC;
DROP FUNCTION IF EXISTS public.hub_loja_artigo(uuid, boolean);  -- versão de rascunho: agora escolhe-se no artigo
REVOKE ALL ON FUNCTION public.hub_loja_estado() FROM PUBLIC, anon;
-- O hub chama estas com a chave publishable do clube; é o token que as protege.
GRANT EXECUTE ON FUNCTION public.loja_nacional(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_reservar(text, uuid, uuid, integer, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_cancelar_reserva(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_reservas_estado(text, uuid[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_loja_decidir(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_definir_loja(boolean, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_reserva_chave(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_loja_estado() TO authenticated;
REVOKE ALL ON FUNCTION public.expire_unpaid_store_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_unpaid_store_orders() TO service_role;
