-- ============================================
-- EVENTOS PAGOS (INSCRIÇÕES)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-cofre-contribuicoes.sql (e antes do
-- deploy). Idempotente: corre-se inteira no SQL Editor e pode voltar a
-- correr-se. Decisões de 2026-12-10.
--
-- Um evento é gratuito, pede uma CONTRIBUIÇÃO (paga-se depois, por quem esteve
-- presente) ou é PAGO: tem um preço de inscrição (events.price_eur) que se
-- paga antes, para poder ir. Inscrições são uma coisa à parte das quotas e das
-- contribuições: o seu separador, o seu cartão no Painel e o seu movimento no
-- Cofre ('inscricao'). Um pagamento nunca junta as três coisas.
--
--  1. Um evento pago pede confirmação de presença: quem diz «Vou» fica a dever
--     a inscrição (qualquer cargo, sem contas de teste). Quem muda para «Não
--     vou» antes de pagar deixa de a dever; depois de pagar, o dinheiro fica
--     (a coordenação pode reembolsar).
--  2. Paga-se tudo de uma vez: "Já paguei" no Painel e um coordenador
--     confirma, ou a coordenação regista logo (vários de uma vez).
--  3. As presenças avisam quem disse «Vou» e não pagou (não bloqueiam).
--  4. Visitas sem conta: a coordenação regista a inscrição à mão
--     (quota_register_guest), já paga.
--  5. Reembolso de uma inscrição paga (quota_refund_charge): sai do "em mão"
--     de quem devolve, como um 'reembolso' no Cofre.
--  6. Preço único; perdoa-se caso a caso.
-- ============================================

BEGIN;
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'inscricao';
COMMIT;

BEGIN;

-- ============================================================================
-- 1. EVENTOS E QUOTAS
-- ============================================================================
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS price_eur numeric(10,2);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_price_check') THEN
    ALTER TABLE public.events ADD CONSTRAINT events_price_check
      CHECK (price_eur IS NULL OR (price_eur > 0 AND price_eur <= 5000));
  END IF;
  -- Ou contribuição, ou inscrição; e um evento pago pede confirmação de presença.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_money_mode_check') THEN
    ALTER TABLE public.events ADD CONSTRAINT events_money_mode_check
      CHECK (NOT (fee_eur IS NOT NULL AND price_eur IS NOT NULL) AND (price_eur IS NULL OR rsvp_enabled));
  END IF;
END $$;

-- O que é cada quota: 'quota' (período), 'contribuicao' ou 'inscricao' (evento).
ALTER TABLE public.quota_charges ADD COLUMN IF NOT EXISTS kind text;
UPDATE public.quota_charges
SET kind = CASE WHEN period_id IS NOT NULL THEN 'quota' ELSE 'contribuicao' END
WHERE kind IS NULL;
ALTER TABLE public.quota_charges ALTER COLUMN kind SET NOT NULL;

-- Visitas sem conta numa inscrição: só o nome.
ALTER TABLE public.quota_charges ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.quota_charges
  ADD COLUMN IF NOT EXISTS guest_name text,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS refunded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refund_reason text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quota_charges_kind_check') THEN
    ALTER TABLE public.quota_charges ADD CONSTRAINT quota_charges_kind_check
      CHECK (kind IN ('quota', 'contribuicao', 'inscricao') AND (kind = 'quota') = (period_id IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quota_charges_guest_check') THEN
    ALTER TABLE public.quota_charges ADD CONSTRAINT quota_charges_guest_check
      CHECK ((user_id IS NOT NULL) <> (guest_name IS NOT NULL)
             AND (guest_name IS NULL OR (kind = 'inscricao' AND length(btrim(guest_name)) BETWEEN 1 AND 80)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quota_charges_refund_check') THEN
    ALTER TABLE public.quota_charges ADD CONSTRAINT quota_charges_refund_check
      CHECK ((refunded_at IS NULL OR (payment_id IS NOT NULL AND kind = 'inscricao'))
             AND (refund_reason IS NULL OR length(refund_reason) <= 300));
  END IF;
END $$;

-- Quem insere sem dizer o tipo (quotas e contribuições) fica com o certo.
CREATE OR REPLACE FUNCTION public.quota_charges_default_kind()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.kind IS NULL THEN
    NEW.kind := CASE WHEN NEW.period_id IS NOT NULL THEN 'quota' ELSE 'contribuicao' END;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS quota_charges_default_kind ON public.quota_charges;
CREATE TRIGGER quota_charges_default_kind
  BEFORE INSERT ON public.quota_charges
  FOR EACH ROW EXECUTE FUNCTION public.quota_charges_default_kind();

-- Cofre: 'inscricao' sempre ligada a um pagamento; o reembolso de uma inscrição
-- também fica ligado a ele.
ALTER TABLE public.club_cash_movements DROP CONSTRAINT IF EXISTS cofre_quota_kind_check;
ALTER TABLE public.club_cash_movements ADD CONSTRAINT cofre_quota_kind_check
  CHECK (
    (kind NOT IN ('quota', 'contribuicao', 'inscricao') OR quota_payment_id IS NOT NULL)
    AND (quota_payment_id IS NULL OR kind IN ('quota', 'contribuicao', 'inscricao', 'donativo', 'estorno', 'reembolso'))
    AND (kind NOT IN ('quota', 'contribuicao', 'inscricao', 'donativo', 'juros') OR pool = 'clube')
    AND (kind IS DISTINCT FROM 'juros' OR method IS DISTINCT FROM 'numerario')
  );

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
           WHEN 'quota' THEN 1
           WHEN 'contribuicao' THEN 1
           WHEN 'inscricao' THEN 1
           WHEN 'donativo' THEN 1
           WHEN 'juros' THEN 1
           WHEN 'reembolso' THEN -1
           WHEN 'despesa' THEN -1
           WHEN 'passagem_saida' THEN -1
           WHEN 'pagamento_fornecedor' THEN -1
           ELSE 0
         END;
$$;

-- ============================================================================
-- 2. CONTRIBUIÇÕES E INSCRIÇÕES A PARTIR DAS PRESENÇAS E DO «VOU»
-- ============================================================================

-- Acerta as quotas de um evento:
--   contribuição → presentes/atrasados que devem (só com as contribuições ligadas);
--   inscrição    → quem disse «Vou» (qualquer cargo, sem contas de teste).
-- O que está pago ou à espera de confirmação nunca sai nem muda; as visitas
-- (sem conta) também não.
CREATE OR REPLACE FUNCTION public.quota_sync_event_charges(p_event_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_fees_on boolean := COALESCE((SELECT event_fees_enabled FROM public.quota_settings WHERE id), false);
  v_fee numeric;
  v_price numeric;
BEGIN
  SELECT fee_eur, price_eur INTO v_fee, v_price FROM public.events WHERE id = p_event_id;

  -- Inscrições (sempre).
  DELETE FROM public.quota_charges c
  WHERE c.event_id = p_event_id AND c.kind = 'inscricao' AND c.payment_id IS NULL AND c.user_id IS NOT NULL
    AND (
      v_price IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = p_event_id AND r.user_id = c.user_id AND r.going)
    );
  IF v_price IS NOT NULL THEN
    UPDATE public.quota_charges
    SET amount_eur = v_price
    WHERE event_id = p_event_id AND kind = 'inscricao' AND payment_id IS NULL AND user_id IS NOT NULL
      AND amount_eur IS DISTINCT FROM v_price;
    INSERT INTO public.quota_charges (event_id, user_id, amount_eur, kind)
    SELECT p_event_id, r.user_id, v_price, 'inscricao'
    FROM public.event_rsvps r
    JOIN public.profiles pr ON pr.id = r.user_id
    WHERE r.event_id = p_event_id AND r.going AND NOT public.is_hidden_from_ranking(pr.full_name)
    ON CONFLICT (event_id, user_id) WHERE event_id IS NOT NULL DO NOTHING;
  END IF;

  -- Contribuições (só com as contribuições ligadas; desligadas, não se mexe).
  IF NOT v_fees_on THEN
    RETURN;
  END IF;
  DELETE FROM public.quota_charges c
  WHERE c.event_id = p_event_id AND c.kind = 'contribuicao' AND c.payment_id IS NULL
    AND (
      v_fee IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.event_attendance a
        WHERE a.event_id = p_event_id AND a.user_id = c.user_id AND a.status IN ('presente', 'atrasado')
      )
    );
  IF v_fee IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.quota_charges
  SET amount_eur = v_fee
  WHERE event_id = p_event_id AND kind = 'contribuicao' AND payment_id IS NULL AND amount_eur IS DISTINCT FROM v_fee;
  INSERT INTO public.quota_charges (event_id, user_id, amount_eur, kind)
  SELECT p_event_id, a.user_id, v_fee, 'contribuicao'
  FROM public.event_attendance a
  WHERE a.event_id = p_event_id
    AND a.status IN ('presente', 'atrasado')
    AND public.quota_is_event_payer(a.user_id)
  ON CONFLICT (event_id, user_id) WHERE event_id IS NOT NULL DO NOTHING;
END;
$$;

-- «Vou» / «Não vou» → inscrições.
CREATE OR REPLACE FUNCTION public.quota_event_rsvp_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.quota_sync_event_charges(COALESCE(NEW.event_id, OLD.event_id));
  IF TG_OP = 'UPDATE' AND NEW.event_id IS DISTINCT FROM OLD.event_id THEN
    PERFORM public.quota_sync_event_charges(OLD.event_id);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS quota_event_rsvp_changed ON public.event_rsvps;
CREATE TRIGGER quota_event_rsvp_changed
  AFTER INSERT OR DELETE OR UPDATE OF going, user_id, event_id ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.quota_event_rsvp_changed();

-- Valor ou preço do evento mudou → acerta.
CREATE OR REPLACE FUNCTION public.quota_event_fee_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.fee_eur IS DISTINCT FROM OLD.fee_eur OR NEW.price_eur IS DISTINCT FROM OLD.price_eur THEN
    PERFORM public.quota_sync_event_charges(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS quota_event_fee_changed ON public.events;
CREATE TRIGGER quota_event_fee_changed
  AFTER INSERT OR UPDATE OF fee_eur, price_eur ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.quota_event_fee_changed();

-- Um evento com contribuições pagas não passa a pago, nem o contrário.
CREATE OR REPLACE FUNCTION public.quota_event_mode_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.price_eur IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.quota_charges WHERE event_id = NEW.id AND kind = 'contribuicao' AND payment_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Este evento já tem contribuições pagas: não pode passar a evento pago.';
  END IF;
  IF NEW.fee_eur IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.quota_charges WHERE event_id = NEW.id AND kind = 'inscricao' AND payment_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Este evento já tem inscrições pagas: não pode passar a pedir contribuição.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS quota_event_mode_guard ON public.events;
CREATE TRIGGER quota_event_mode_guard
  BEFORE UPDATE OF fee_eur, price_eur ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.quota_event_mode_guard();

-- A mensagem de apagar um evento passa a falar também das inscrições.
CREATE OR REPLACE FUNCTION public.quota_event_keep_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quota_charges WHERE event_id = OLD.id AND payment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Este evento tem contribuições ou inscrições pagas: não se pode apagar.';
  END IF;
  RETURN OLD;
END;
$$;

-- ============================================================================
-- 3. PAGAMENTOS (quotas, contribuições e inscrições sempre em separado)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.quota_collect_charges(p_charge_ids uuid[], p_advance jsonb, p_as_coordinator boolean)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ids uuid[] := COALESCE(p_charge_ids, '{}');
  v_key text;
  v_user uuid;
  v_n integer;
  v_taken integer;
  v_open uuid;
  v_future record;
  v_period uuid;
  v_charge public.quota_charges;
  v_bad integer;
BEGIN
  IF p_advance IS NOT NULL AND jsonb_typeof(p_advance) = 'object' THEN
    SELECT id INTO v_open FROM public.quota_plans WHERE ends_on IS NULL;
    FOR v_key IN SELECT jsonb_object_keys(p_advance) LOOP
      v_user := v_key::uuid;
      v_n := COALESCE((p_advance ->> v_key)::int, 0);
      CONTINUE WHEN v_n <= 0;
      IF v_n > 12 THEN
        RAISE EXCEPTION 'Só se pode pagar adiantado até 12 períodos.';
      END IF;
      IF v_open IS NULL OR NOT COALESCE((SELECT enabled FROM public.quota_settings WHERE id), false) THEN
        RAISE EXCEPTION 'As quotas não estão ligadas: não há períodos para pagar adiantado.';
      END IF;
      IF NOT p_as_coordinator AND NOT public.quota_can_act_for(v_user) THEN
        RAISE EXCEPTION 'Não podes pagar as quotas desta pessoa.';
      END IF;
      IF NOT public.quota_is_payer(v_user) THEN
        RAISE EXCEPTION 'Esta pessoa não paga quotas.';
      END IF;

      v_taken := 0;
      FOR v_future IN SELECT * FROM public.quota_future_starts() LOOP
        EXIT WHEN v_taken >= v_n;
        v_period := public.quota_open_period(v_open, v_future.starts_on);
        IF (SELECT forgiven_at FROM public.quota_periods WHERE id = v_period) IS NOT NULL THEN
          CONTINUE;
        END IF;
        INSERT INTO public.quota_charges (period_id, user_id, amount_eur, kind)
        SELECT v_period, v_user, amount_eur, 'quota' FROM public.quota_periods WHERE id = v_period
        ON CONFLICT (period_id, user_id) DO NOTHING;
        SELECT * INTO v_charge FROM public.quota_charges WHERE period_id = v_period AND user_id = v_user;
        IF v_charge.payment_id IS NULL AND v_charge.forgiven_at IS NULL THEN
          IF NOT v_charge.id = ANY (v_ids) THEN
            v_ids := v_ids || v_charge.id;
          END IF;
          v_taken := v_taken + 1;
        END IF;
      END LOOP;
      IF v_taken < v_n THEN
        RAISE EXCEPTION 'Só há % período(s) para pagar adiantado.', v_taken;
      END IF;
    END LOOP;
  END IF;

  IF COALESCE(array_length(v_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Escolhe pelo menos uma quota.';
  END IF;
  IF (SELECT count(*) FROM public.quota_charges WHERE id = ANY (v_ids)) <> COALESCE(array_length(v_ids, 1), 0) THEN
    RAISE EXCEPTION 'Quota não encontrada.';
  END IF;

  PERFORM 1 FROM public.quota_charges WHERE id = ANY (v_ids) FOR UPDATE;

  IF (SELECT count(DISTINCT kind) FROM public.quota_charges WHERE id = ANY (v_ids)) > 1 THEN
    RAISE EXCEPTION 'As quotas, as contribuições e as inscrições pagam-se em separado.';
  END IF;

  SELECT count(*) INTO v_bad
  FROM public.quota_charges c LEFT JOIN public.quota_periods p ON p.id = c.period_id
  WHERE c.id = ANY (v_ids) AND (c.payment_id IS NOT NULL OR c.forgiven_at IS NOT NULL OR p.forgiven_at IS NOT NULL);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Alguma destas quotas já está paga, à espera de confirmação ou perdoada.';
  END IF;

  IF NOT p_as_coordinator THEN
    SELECT count(*) INTO v_bad FROM public.quota_charges c
    WHERE c.id = ANY (v_ids) AND (c.user_id IS NULL OR NOT public.quota_can_act_for(c.user_id));
    IF v_bad > 0 THEN
      RAISE EXCEPTION 'Não podes pagar as quotas desta pessoa.';
    END IF;
  END IF;

  RETURN v_ids;
END;
$$;

-- "Quotas · …", "Contribuições · Ana (Reunião 14/12)" ou "Inscrições · Ana (Acampamento 20/12)".
CREATE OR REPLACE FUNCTION public.quota_payment_label(p_payment_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH items AS (
    SELECT COALESCE(c.user_id::text, 'visita:' || c.guest_name) AS who_key,
           COALESCE(pr.full_name, c.guest_name || ' (visita)', 'Membro') AS who,
           c.kind,
           COALESCE(p.starts_on, (e.start_at AT TIME ZONE 'Europe/Lisbon')::date) AS sort_on,
           CASE WHEN p.id IS NOT NULL THEN public.quota_period_label(p.starts_on, p.ends_on, p.periodicity)
                ELSE COALESCE(e.title, 'Evento') || ' ' || to_char((e.start_at AT TIME ZONE 'Europe/Lisbon')::date, 'DD/MM') END AS what
    FROM public.quota_payments qp
    CROSS JOIN LATERAL unnest(qp.charge_ids) AS cid
    JOIN public.quota_charges c ON c.id = cid
    LEFT JOIN public.quota_periods p ON p.id = c.period_id
    LEFT JOIN public.events e ON e.id = c.event_id
    LEFT JOIN public.profiles pr ON pr.id = c.user_id
    WHERE qp.id = p_payment_id
  ),
  per_person AS (
    SELECT who || ' (' || string_agg(what, ', ' ORDER BY sort_on) || ')' AS line
    FROM items GROUP BY who_key, who
  )
  SELECT CASE min(kind)
           WHEN 'quota' THEN 'Quotas'
           WHEN 'contribuicao' THEN 'Contribuições'
           ELSE 'Inscrições'
         END
         || ' · ' || COALESCE((SELECT string_agg(line, ' · ' ORDER BY line) FROM per_person), '—')
  FROM items;
$$;

-- Entrada no Cofre: 'quota', 'contribuicao' ou 'inscricao' + o extra como 'donativo'.
CREATE OR REPLACE FUNCTION public.quota_record_movements(p_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pay public.quota_payments;
  v_label text;
  v_kind text;
  v_amount numeric;
BEGIN
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id;
  v_label := public.quota_payment_label(p_payment_id);
  SELECT min(kind), COALESCE(sum(amount_eur), 0) INTO v_kind, v_amount
  FROM public.quota_charges WHERE id = ANY (v_pay.charge_ids);

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_pay.received_by::text));
  IF v_amount > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
    VALUES (v_kind::public.cash_movement_kind, v_amount, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on, left(v_label, 300), auth.uid());
  END IF;
  IF v_pay.extra_eur > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
    VALUES ('donativo', v_pay.extra_eur, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on,
            left('Dado a mais com as ' || lower(left(v_label, 1)) || substr(v_label, 2), 300), auth.uid());
  END IF;
END;
$$;

-- Anular um pagamento: também inscrições (mas não se já houver reembolsos).
CREATE OR REPLACE FUNCTION public.quota_reverse_payment(p_payment_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_pay public.quota_payments;
  v_mov record;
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
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pagamento não encontrado.';
  END IF;
  IF v_pay.status IS DISTINCT FROM 'confirmado' THEN
    RAISE EXCEPTION 'Só um pagamento confirmado se anula.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.quota_charges WHERE id = ANY (v_pay.charge_ids) AND refunded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Este pagamento já teve reembolsos: não se anula.';
  END IF;

  FOR v_mov IN
    SELECT m.* FROM public.club_cash_movements m
    WHERE m.quota_payment_id = p_payment_id AND m.kind IN ('quota', 'contribuicao', 'inscricao', 'donativo')
      AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_mov.holder_id::text));
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by, reverses_id)
    VALUES ('estorno', v_mov.amount_eur, v_mov.method, v_mov.holder_id, p_payment_id,
            (now() AT TIME ZONE 'Europe/Lisbon')::date, left('Estorno: ' || v_reason, 300), auth.uid(), v_mov.id);
  END LOOP;

  UPDATE public.quota_payments
  SET status = 'anulado', resolved_at = now(), resolved_by = auth.uid(), resolved_reason = v_reason
  WHERE id = p_payment_id;
  -- As visitas não ficam a dever: a inscrição delas fica perdoada (e no histórico).
  UPDATE public.quota_charges
  SET payment_id = NULL, forgiven_at = now(), forgiven_by = auth.uid(), forgiven_reason = 'Pagamento anulado'
  WHERE payment_id = p_payment_id AND user_id IS NULL;
  UPDATE public.quota_charges SET payment_id = NULL WHERE payment_id = p_payment_id;
  PERFORM public.quota_sync_event_charges(event_id)
  FROM (SELECT DISTINCT event_id FROM public.quota_charges WHERE id = ANY (v_pay.charge_ids) AND event_id IS NOT NULL) ev;
END;
$$;

-- "Já paguei": cada coisa só se estiver ligada (as inscrições estão sempre).
CREATE OR REPLACE FUNCTION public.quota_declare_payment(
  p_charge_ids uuid[],
  p_method public.payment_method,
  p_paid_to uuid,
  p_advance jsonb DEFAULT '{}'::jsonb,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ids uuid[];
  v_id uuid;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Entra na tua conta.';
  END IF;
  IF p_method IS NULL THEN
    RAISE EXCEPTION 'Diz como pagaste.';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 300 THEN
    RAISE EXCEPTION 'A nota é demasiado longa (máximo 300 caracteres).';
  END IF;
  PERFORM public.cofre_assert_holder(p_paid_to);

  PERFORM public.quota_sync();
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  v_ids := public.quota_collect_charges(p_charge_ids, p_advance, false);

  IF EXISTS (
    SELECT 1 FROM public.quota_charges c, public.quota_settings s
    WHERE c.id = ANY (v_ids) AND s.id
      AND ((c.kind = 'quota' AND NOT s.enabled) OR (c.kind = 'contribuicao' AND NOT s.event_fees_enabled))
  ) THEN
    RAISE EXCEPTION 'Estas quotas não estão ligadas.';
  END IF;

  INSERT INTO public.quota_payments (declared_by, status, method, received_by, amount_eur, charge_ids, note)
  SELECT auth.uid(), 'a_confirmar', p_method, p_paid_to, sum(amount_eur), v_ids, v_note
  FROM public.quota_charges WHERE id = ANY (v_ids)
  RETURNING id INTO v_id;

  UPDATE public.quota_charges SET payment_id = v_id WHERE id = ANY (v_ids);
  RETURN v_id;
END;
$$;

-- Isentar das contribuições: só as contribuições (nunca as inscrições).
CREATE OR REPLACE FUNCTION public.quota_set_event_exempt(
  p_user_id uuid,
  p_exempt boolean,
  p_reason text DEFAULT NULL,
  p_forgive_open boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_event uuid;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_reason IS NOT NULL AND length(v_reason) > 300 THEN
    RAISE EXCEPTION 'O motivo é demasiado longo (máximo 300 caracteres).';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'Membro não encontrado.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  IF COALESCE(p_exempt, false) THEN
    INSERT INTO public.event_fee_exemptions (user_id, reason, created_by)
    VALUES (p_user_id, v_reason, auth.uid())
    ON CONFLICT (user_id) DO UPDATE SET reason = EXCLUDED.reason;
    IF COALESCE(p_forgive_open, true) THEN
      UPDATE public.quota_charges
      SET forgiven_at = now(), forgiven_by = auth.uid(),
          forgiven_reason = COALESCE(v_reason, 'Isento de contribuições'), forgiven_with_period = false
      WHERE user_id = p_user_id AND payment_id IS NULL AND forgiven_at IS NULL AND kind = 'contribuicao';
    END IF;
  ELSE
    DELETE FROM public.event_fee_exemptions WHERE user_id = p_user_id;
    FOR v_event IN
      SELECT DISTINCT a.event_id FROM public.event_attendance a
      JOIN public.events e ON e.id = a.event_id AND e.fee_eur IS NOT NULL
      WHERE a.user_id = p_user_id
    LOOP
      PERFORM public.quota_sync_event_charges(v_event);
    END LOOP;
  END IF;
END;
$$;

-- ============================================================================
-- 4. VISITAS E REEMBOLSOS
-- ============================================================================

-- Inscrição de uma visita (sem conta), já paga.
CREATE OR REPLACE FUNCTION public.quota_register_guest(
  p_event_id uuid,
  p_name text,
  p_method public.payment_method,
  p_received_by uuid,
  p_extra_eur numeric DEFAULT 0,
  p_paid_on date DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_name text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_price numeric;
  v_extra numeric := round(COALESCE(p_extra_eur, 0), 2);
  v_on date := COALESCE(p_paid_on, (now() AT TIME ZONE 'Europe/Lisbon')::date);
  v_charge uuid;
  v_pay uuid;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_name IS NULL OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'Escreve o nome da visita (máximo 80 caracteres).';
  END IF;
  IF p_method IS NULL THEN
    RAISE EXCEPTION 'Diz como foi pago.';
  END IF;
  IF v_extra < 0 OR v_extra > 1000 THEN
    RAISE EXCEPTION 'Valor dado a mais inválido.';
  END IF;
  IF v_on > (now() AT TIME ZONE 'Europe/Lisbon')::date THEN
    RAISE EXCEPTION 'A data não pode ser no futuro.';
  END IF;
  SELECT price_eur INTO v_price FROM public.events WHERE id = p_event_id;
  IF v_price IS NULL THEN
    RAISE EXCEPTION 'Este evento não é pago.';
  END IF;
  PERFORM public.cofre_assert_holder(p_received_by);
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  INSERT INTO public.quota_charges (event_id, guest_name, amount_eur, kind)
  VALUES (p_event_id, v_name, v_price, 'inscricao')
  RETURNING id INTO v_charge;

  INSERT INTO public.quota_payments (declared_by, status, method, received_by, amount_eur, extra_eur, paid_on, charge_ids, resolved_at, resolved_by)
  VALUES (auth.uid(), 'confirmado', p_method, p_received_by, v_price, v_extra, v_on, ARRAY[v_charge], now(), auth.uid())
  RETURNING id INTO v_pay;

  UPDATE public.quota_charges SET payment_id = v_pay WHERE id = v_charge;
  PERFORM public.quota_record_movements(v_pay);
  RETURN v_pay;
END;
$$;

-- Reembolsar uma inscrição paga: sai do "em mão" de quem devolve.
CREATE OR REPLACE FUNCTION public.quota_refund_charge(
  p_charge_id uuid,
  p_method public.payment_method,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_charge public.quota_charges;
  v_pay public.quota_payments;
  v_balance numeric;
  v_label text;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF p_method IS NULL THEN
    RAISE EXCEPTION 'Diz como devolveste.';
  END IF;
  IF v_reason IS NOT NULL AND length(v_reason) > 300 THEN
    RAISE EXCEPTION 'O motivo é demasiado longo (máximo 300 caracteres).';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  SELECT * INTO v_charge FROM public.quota_charges WHERE id = p_charge_id FOR UPDATE;
  IF NOT FOUND OR v_charge.kind IS DISTINCT FROM 'inscricao' THEN
    RAISE EXCEPTION 'Inscrição não encontrada.';
  END IF;
  IF v_charge.refunded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta inscrição já foi reembolsada.';
  END IF;
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = v_charge.payment_id;
  IF v_pay.id IS NULL OR v_pay.status IS DISTINCT FROM 'confirmado' THEN
    RAISE EXCEPTION 'Só se reembolsa uma inscrição paga.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || auth.uid()::text));
  v_balance := public.cofre_balance(auth.uid());
  IF v_balance < v_charge.amount_eur THEN
    RAISE EXCEPTION 'Não tens esse dinheiro em mão no Cofre (tens % €). Pede a quem recebeu para fazer o reembolso.',
      to_char(v_balance, 'FM999990.00');
  END IF;
  IF p_method = 'numerario' THEN
    v_balance := public.cofre_balance(auth.uid(), 'numerario');
    IF v_balance < v_charge.amount_eur THEN
      RAISE EXCEPTION 'Não tens esse dinheiro em numerário no Cofre (tens % €).', to_char(v_balance, 'FM999990.00');
    END IF;
  END IF;

  SELECT 'Reembolso da inscrição · ' || COALESCE(e.title, 'Evento') || ' ' || to_char((e.start_at AT TIME ZONE 'Europe/Lisbon')::date, 'DD/MM')
         || ' · ' || COALESCE(pr.full_name, v_charge.guest_name || ' (visita)', 'Membro')
         || COALESCE(' (' || v_reason || ')', '')
  INTO v_label
  FROM public.events e LEFT JOIN public.profiles pr ON pr.id = v_charge.user_id
  WHERE e.id = v_charge.event_id;

  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, description, created_by)
  VALUES ('reembolso', v_charge.amount_eur, p_method, auth.uid(), v_pay.id, left(COALESCE(v_label, 'Reembolso da inscrição'), 300), auth.uid());

  UPDATE public.quota_charges
  SET refunded_at = now(), refunded_by = auth.uid(), refund_reason = v_reason
  WHERE id = p_charge_id;
END;
$$;

-- Presenças: quem disse «Vou» num evento pago e ainda não pagou (aviso, não
-- bloqueia). Para quem marca as presenças (coordenação e dirigentes).
CREATE OR REPLACE FUNCTION public.event_unpaid_registrations(p_event_id uuid)
RETURNS TABLE (user_id uuid, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.user_id,
         CASE WHEN qp.status = 'a_confirmar' THEN 'a_confirmar' ELSE 'por_pagar' END
  FROM public.quota_charges c
  LEFT JOIN public.quota_payments qp ON qp.id = c.payment_id
  WHERE c.event_id = p_event_id AND c.kind = 'inscricao' AND c.user_id IS NOT NULL
    AND c.forgiven_at IS NULL
    AND (c.payment_id IS NULL OR qp.status = 'a_confirmar')
    AND public.get_my_role() IN ('coordenador', 'dirigente');
$$;

-- ============================================================================
-- 5. PAINEL (inscrições sempre; quotas e contribuições se estiverem ligadas)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.quota_my_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
  v_quotas boolean := COALESCE((SELECT enabled FROM public.quota_settings WHERE id), false);
  v_events boolean := COALESCE((SELECT event_fees_enabled FROM public.quota_settings WHERE id), false);
  v_people jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('enabled', false);
  END IF;

  SELECT COALESCE(jsonb_agg(person ORDER BY (person ->> 'is_me')::boolean DESC, person ->> 'full_name'), '[]'::jsonb)
  INTO v_people
  FROM (
    SELECT jsonb_build_object(
      'user_id', pr.id,
      'full_name', pr.full_name,
      'is_me', pr.id = auth.uid(),
      'payer', (v_quotas AND public.quota_is_payer(pr.id)),
      'event_exempt', EXISTS (SELECT 1 FROM public.event_fee_exemptions x WHERE x.user_id = pr.id),
      'charges', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', c.id,
                 'kind', CASE c.kind WHEN 'quota' THEN 'quota' WHEN 'contribuicao' THEN 'evento' ELSE 'inscricao' END,
                 'starts_on', COALESCE(p.starts_on, (e.start_at AT TIME ZONE 'Europe/Lisbon')::date),
                 'ends_on', COALESCE(p.ends_on, (e.start_at AT TIME ZONE 'Europe/Lisbon')::date),
                 'due_on', COALESCE(p.due_on, (e.start_at AT TIME ZONE 'Europe/Lisbon')::date),
                 'periodicity', p.periodicity,
                 'event_title', e.title,
                 'amount_eur', c.amount_eur,
                 'status', CASE WHEN qp.status = 'confirmado' THEN 'pago'
                                WHEN qp.status = 'a_confirmar' THEN 'a_confirmar'
                                ELSE 'por_pagar' END,
                 'payment_id', c.payment_id,
                 'paid_to', qp.received_by,
                 'method', qp.method,
                 'declared_by_me', COALESCE(qp.declared_by = auth.uid(), false)
               ) ORDER BY COALESCE(p.starts_on, (e.start_at AT TIME ZONE 'Europe/Lisbon')::date))
        FROM public.quota_charges c
        LEFT JOIN public.quota_periods p ON p.id = c.period_id
        LEFT JOIN public.events e ON e.id = c.event_id
        LEFT JOIN public.quota_payments qp ON qp.id = c.payment_id
        WHERE c.user_id = pr.id
          AND c.forgiven_at IS NULL AND c.refunded_at IS NULL
          AND ((c.kind = 'quota' AND v_quotas AND p.forgiven_at IS NULL AND (p.starts_on <= v_today OR c.payment_id IS NOT NULL))
            OR (c.kind = 'contribuicao' AND v_events)
            OR c.kind = 'inscricao')
      ), '[]'::jsonb),
      -- O último "Já paguei" recusado (30 dias), à parte para cada coisa.
      'rejected', public.quota_last_rejected(pr.id, 'quota'),
      'rejected_events', public.quota_last_rejected(pr.id, 'contribuicao'),
      'rejected_inscriptions', public.quota_last_rejected(pr.id, 'inscricao')
    ) AS person
    FROM public.profiles pr
    WHERE public.quota_can_act_for(pr.id)
  ) t;

  RETURN jsonb_build_object(
    'enabled', true,
    'quotas_enabled', v_quotas,
    'events_enabled', v_events,
    'today', v_today,
    'plan', CASE WHEN v_quotas THEN (SELECT jsonb_build_object('periodicity', periodicity, 'amount_eur', amount_eur, 'due_day', due_day,
                                       'skip_months', skip_months, 'starts_on', starts_on)
             FROM public.quota_plans WHERE ends_on IS NULL) END,
    'future', CASE WHEN v_quotas THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('starts_on', f.starts_on, 'ends_on', f.ends_on,
                                                            'amount_eur', f.amount_eur, 'periodicity', f.periodicity) ORDER BY f.starts_on)
                        FROM public.quota_future_starts() f), '[]'::jsonb) ELSE '[]'::jsonb END,
    'people', v_people,
    'coordinators', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name) ORDER BY full_name)
                              FROM public.profiles WHERE role = 'coordenador'), '[]'::jsonb)
  );
END;
$$;

-- O último "Já paguei" recusado (30 dias) de uma pessoa, para um tipo.
CREATE OR REPLACE FUNCTION public.quota_last_rejected(p_user_id uuid, p_kind text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object('reason', qp.resolved_reason, 'at', qp.resolved_at)
  FROM public.quota_payments qp
  WHERE qp.status = 'recusado' AND qp.resolved_at > now() - interval '30 days'
    AND EXISTS (SELECT 1 FROM public.quota_charges c
                WHERE c.id = ANY (qp.charge_ids) AND c.user_id = p_user_id AND c.payment_id IS NULL AND c.kind = p_kind)
  ORDER BY qp.resolved_at DESC LIMIT 1;
$$;

-- ============================================================================
-- 6. PERMISSÕES
-- ============================================================================
REVOKE ALL ON FUNCTION public.quota_charges_default_kind() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_charges_default_kind() TO service_role;
REVOKE ALL ON FUNCTION public.quota_sync_event_charges(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_sync_event_charges(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_rsvp_changed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_rsvp_changed() TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_fee_changed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_fee_changed() TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_mode_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_mode_guard() TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_keep_paid() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_keep_paid() TO service_role;
REVOKE ALL ON FUNCTION public.quota_collect_charges(uuid[], jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_collect_charges(uuid[], jsonb, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.quota_payment_label(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_payment_label(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_record_movements(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_record_movements(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_last_rejected(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_last_rejected(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.quota_reverse_payment(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_declare_payment(uuid[], public.payment_method, uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_set_event_exempt(uuid, boolean, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_register_guest(uuid, text, public.payment_method, uuid, numeric, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_refund_charge(uuid, public.payment_method, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.event_unpaid_registrations(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_my_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quota_reverse_payment(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_declare_payment(uuid[], public.payment_method, uuid, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_set_event_exempt(uuid, boolean, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_register_guest(uuid, text, public.payment_method, uuid, numeric, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_refund_charge(uuid, public.payment_method, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.event_unpaid_registrations(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_my_overview() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) TO authenticated, service_role;

COMMIT;
