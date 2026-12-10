-- ============================================
-- CONTRIBUIÇÕES POR EVENTO (ex.: 1 € por reunião)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-cofre-quotas.sql (e antes do deploy).
-- Idempotente: corre-se inteira no SQL Editor e pode voltar a correr-se.
-- Decisões de 2026-12-10.
--
--  1. Interruptor geral (quota_settings.event_fees_enabled), à parte das
--     quotas, e o valor por omissão (event_fee_default_eur, ex.: 1 €).
--     Desligado: o formulário dos eventos não mostra a contribuição, não
--     nascem contribuições novas e o Painel não as mostra.
--  2. Cada evento pode pedir uma contribuição (events.fee_eur; NULL = não).
--  3. Quem DEVE: quem esteve PRESENTE (presente ou atrasado) e é desbravador
--     ou dirigente (sem contas de teste nem isentos de contribuições). Quem
--     faltou não deve. Guarda-se em quota_charges com event_id em vez de
--     period_id (reaproveita o "Já paguei", a confirmação e os perdões), mas
--     é uma coisa à parte das quotas: liga-se sem quotas, tem as suas
--     isenções e paga-se sempre em separado (um pagamento nunca junta quotas
--     e contribuições). Nasce/sai sozinha quando se marcam as presenças
--     (trigger) e segue o valor do evento enquanto não estiver paga.
--  4. Isenções das contribuições (event_fee_exemptions), independentes das
--     isenções das quotas (quota_exemptions).
--  5. No Cofre entra como movimento 'contribuicao' (as quotas continuam
--     'quota').
--  6. Um evento com contribuições pagas (ou à espera de confirmação) não se
--     apaga.
-- ============================================

BEGIN;
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'contribuicao';
COMMIT;

BEGIN;

-- ============================================================================
-- 1. DEFINIÇÕES, EVENTOS E QUOTAS POR EVENTO
-- ============================================================================
ALTER TABLE public.quota_settings
  ADD COLUMN IF NOT EXISTS event_fees_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS event_fee_default_eur numeric(10,2) NOT NULL DEFAULT 1;
-- Uma primeira versão desta migração tinha "isentos de quotas também não pagam
-- contribuições"; as isenções passaram a ser à parte (event_fee_exemptions).
ALTER TABLE public.quota_settings DROP COLUMN IF EXISTS event_fee_exempt_follow;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quota_settings_event_fee_check') THEN
    ALTER TABLE public.quota_settings ADD CONSTRAINT quota_settings_event_fee_check
      CHECK (event_fee_default_eur > 0 AND event_fee_default_eur <= 1000);
  END IF;
END $$;

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS fee_eur numeric(10,2);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_fee_check') THEN
    ALTER TABLE public.events ADD CONSTRAINT events_fee_check
      CHECK (fee_eur IS NULL OR (fee_eur > 0 AND fee_eur <= 1000));
  END IF;
END $$;

ALTER TABLE public.quota_charges ALTER COLUMN period_id DROP NOT NULL;
ALTER TABLE public.quota_charges
  ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES public.events(id) ON DELETE CASCADE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quota_charges_source_check') THEN
    ALTER TABLE public.quota_charges ADD CONSTRAINT quota_charges_source_check
      CHECK ((period_id IS NULL) <> (event_id IS NULL));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS quota_charges_one_per_event
  ON public.quota_charges (event_id, user_id) WHERE event_id IS NOT NULL;

-- Isentos das contribuições (à parte dos isentos das quotas).
CREATE TABLE IF NOT EXISTS public.event_fee_exemptions (
  user_id     uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason      text CHECK (reason IS NULL OR length(reason) <= 300),
  created_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.event_fee_exemptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Contribuições: coordenação real lê os isentos" ON public.event_fee_exemptions;
CREATE POLICY "Contribuições: coordenação real lê os isentos" ON public.event_fee_exemptions
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
REVOKE ALL ON public.event_fee_exemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.event_fee_exemptions TO authenticated;
GRANT ALL ON public.event_fee_exemptions TO service_role;

-- Cofre: 'contribuicao' entra no "em mão", sempre ligada a um pagamento.
ALTER TABLE public.club_cash_movements DROP CONSTRAINT IF EXISTS cofre_quota_kind_check;
ALTER TABLE public.club_cash_movements ADD CONSTRAINT cofre_quota_kind_check
  CHECK (
    (kind NOT IN ('quota', 'contribuicao') OR quota_payment_id IS NOT NULL)
    AND (quota_payment_id IS NULL OR kind IN ('quota', 'contribuicao', 'donativo', 'estorno'))
    AND (kind NOT IN ('quota', 'contribuicao', 'donativo', 'juros') OR pool = 'clube')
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
-- 2. CONTRIBUIÇÕES A PARTIR DAS PRESENÇAS
-- ============================================================================

-- Deve contribuições: desbravador ou dirigente, sem conta de teste e sem
-- isenção das contribuições.
CREATE OR REPLACE FUNCTION public.quota_is_event_payer(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles pr
    WHERE pr.id = p_user_id
      AND pr.role IN ('desbravador', 'dirigente')
      AND NOT public.is_hidden_from_ranking(pr.full_name)
      AND NOT EXISTS (SELECT 1 FROM public.event_fee_exemptions e WHERE e.user_id = pr.id)
  );
$$;

-- Acerta as contribuições de um evento com as presenças e o valor:
--   presentes que devem → têm contribuição (no valor do evento enquanto não pagas);
--   quem deixou de estar presente, ou evento sem valor → as não pagas saem.
-- O que está pago ou à espera de confirmação nunca sai nem muda.
-- Com as contribuições desligadas não faz nada.
CREATE OR REPLACE FUNCTION public.quota_sync_event_charges(p_event_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_fee numeric;
BEGIN
  IF NOT COALESCE((SELECT event_fees_enabled FROM public.quota_settings WHERE id), false) THEN
    RETURN;
  END IF;
  SELECT fee_eur INTO v_fee FROM public.events WHERE id = p_event_id;

  DELETE FROM public.quota_charges c
  WHERE c.event_id = p_event_id
    AND c.payment_id IS NULL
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
  WHERE event_id = p_event_id AND payment_id IS NULL AND amount_eur IS DISTINCT FROM v_fee;

  INSERT INTO public.quota_charges (event_id, user_id, amount_eur)
  SELECT p_event_id, a.user_id, v_fee
  FROM public.event_attendance a
  WHERE a.event_id = p_event_id
    AND a.status IN ('presente', 'atrasado')
    AND public.quota_is_event_payer(a.user_id)
  ON CONFLICT (event_id, user_id) WHERE event_id IS NOT NULL DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.quota_event_attendance_changed()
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
DROP TRIGGER IF EXISTS quota_event_attendance_changed ON public.event_attendance;
CREATE TRIGGER quota_event_attendance_changed
  AFTER INSERT OR DELETE OR UPDATE OF status, user_id, event_id ON public.event_attendance
  FOR EACH ROW EXECUTE FUNCTION public.quota_event_attendance_changed();

CREATE OR REPLACE FUNCTION public.quota_event_fee_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.fee_eur IS DISTINCT FROM OLD.fee_eur THEN
    PERFORM public.quota_sync_event_charges(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS quota_event_fee_changed ON public.events;
CREATE TRIGGER quota_event_fee_changed
  AFTER INSERT OR UPDATE OF fee_eur ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.quota_event_fee_changed();

-- Um evento com contribuições pagas ou à espera de confirmação não se apaga
-- (as não pagas vão com ele).
CREATE OR REPLACE FUNCTION public.quota_event_keep_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quota_charges WHERE event_id = OLD.id AND payment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Este evento tem contribuições pagas: não se pode apagar.';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS quota_event_keep_paid ON public.events;
CREATE TRIGGER quota_event_keep_paid
  BEFORE DELETE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.quota_event_keep_paid();

-- Ligar/desligar as contribuições e o valor por omissão. Ao ligar, acerta os
-- eventos que já têm valor.
DROP FUNCTION IF EXISTS public.quota_save_event_settings(boolean, numeric, boolean);
CREATE OR REPLACE FUNCTION public.quota_save_event_settings(
  p_enabled boolean,
  p_default_eur numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_default numeric := round(p_default_eur, 2);
  v_event uuid;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_default IS NULL OR v_default <= 0 OR v_default > 1000 THEN
    RAISE EXCEPTION 'Valor por omissão inválido.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  UPDATE public.quota_settings
  SET event_fees_enabled = COALESCE(p_enabled, false),
      event_fee_default_eur = v_default,
      updated_at = now(), updated_by = auth.uid()
  WHERE id;

  IF COALESCE(p_enabled, false) THEN
    FOR v_event IN SELECT id FROM public.events WHERE fee_eur IS NOT NULL LOOP
      PERFORM public.quota_sync_event_charges(v_event);
    END LOOP;
  END IF;
END;
$$;

-- ============================================================================
-- 3. PAGAMENTOS (quotas e contribuições sempre em separado)
-- ============================================================================

-- Igual à das quotas, mas aceita contribuições (sem período). Um pagamento é
-- só de quotas ou só de contribuições.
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
        INSERT INTO public.quota_charges (period_id, user_id, amount_eur)
        SELECT v_period, v_user, amount_eur FROM public.quota_periods WHERE id = v_period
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

  IF EXISTS (SELECT 1 FROM public.quota_charges WHERE id = ANY (v_ids) AND period_id IS NOT NULL)
     AND EXISTS (SELECT 1 FROM public.quota_charges WHERE id = ANY (v_ids) AND event_id IS NOT NULL) THEN
    RAISE EXCEPTION 'As quotas e as contribuições pagam-se em separado.';
  END IF;

  SELECT count(*) INTO v_bad
  FROM public.quota_charges c LEFT JOIN public.quota_periods p ON p.id = c.period_id
  WHERE c.id = ANY (v_ids) AND (c.payment_id IS NOT NULL OR c.forgiven_at IS NOT NULL OR p.forgiven_at IS NOT NULL);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Alguma destas quotas já está paga, à espera de confirmação ou perdoada.';
  END IF;

  IF NOT p_as_coordinator THEN
    SELECT count(*) INTO v_bad FROM public.quota_charges c
    WHERE c.id = ANY (v_ids) AND NOT public.quota_can_act_for(c.user_id);
    IF v_bad > 0 THEN
      RAISE EXCEPTION 'Não podes pagar as quotas desta pessoa.';
    END IF;
  END IF;

  RETURN v_ids;
END;
$$;

-- "Quotas · Ana Silva (dez 2026)", "Contribuições · Ana Silva (Reunião 14/12)"
-- ou "Quotas e contribuições · …".
CREATE OR REPLACE FUNCTION public.quota_payment_label(p_payment_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH items AS (
    SELECT c.user_id, COALESCE(pr.full_name, 'Membro') AS who, c.period_id IS NOT NULL AS is_quota,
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
    FROM items GROUP BY user_id, who
  )
  SELECT CASE
           WHEN bool_and(is_quota) THEN 'Quotas'
           WHEN NOT bool_or(is_quota) THEN 'Contribuições'
           ELSE 'Quotas e contribuições'
         END
         || ' · ' || COALESCE((SELECT string_agg(line, ' · ' ORDER BY line) FROM per_person), '—')
  FROM items;
$$;

-- Entrada no Cofre: quotas como 'quota', contribuições como 'contribuicao',
-- o que deu a mais como 'donativo'.
CREATE OR REPLACE FUNCTION public.quota_record_movements(p_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pay public.quota_payments;
  v_label text;
  v_quota numeric;
  v_event numeric;
BEGIN
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id;
  v_label := public.quota_payment_label(p_payment_id);
  SELECT COALESCE(sum(amount_eur) FILTER (WHERE period_id IS NOT NULL), 0),
         COALESCE(sum(amount_eur) FILTER (WHERE event_id IS NOT NULL), 0)
  INTO v_quota, v_event
  FROM public.quota_charges WHERE id = ANY (v_pay.charge_ids);

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_pay.received_by::text));
  IF v_quota > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
    VALUES ('quota', v_quota, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on, left(v_label, 300), auth.uid());
  END IF;
  IF v_event > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
    VALUES ('contribuicao', v_event, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on, left(v_label, 300), auth.uid());
  END IF;
  IF v_pay.extra_eur > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
    VALUES ('donativo', v_pay.extra_eur, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on,
            left('Dado a mais com as ' || lower(left(v_label, 1)) || substr(v_label, 2), 300), auth.uid());
  END IF;
END;
$$;

-- Anular: estorna também as contribuições.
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

  FOR v_mov IN
    SELECT m.* FROM public.club_cash_movements m
    WHERE m.quota_payment_id = p_payment_id AND m.kind IN ('quota', 'contribuicao', 'donativo')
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
  UPDATE public.quota_charges SET payment_id = NULL WHERE payment_id = p_payment_id;
  -- Quem entretanto deixou de estar presente perde a contribuição que voltou a "por pagar".
  PERFORM public.quota_sync_event_charges(event_id)
  FROM (SELECT DISTINCT event_id FROM public.quota_charges WHERE id = ANY (v_pay.charge_ids) AND event_id IS NOT NULL) ev;
END;
$$;

-- "Já paguei": também com só as contribuições ligadas.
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
  IF NOT COALESCE((SELECT enabled OR event_fees_enabled FROM public.quota_settings WHERE id), false) THEN
    RAISE EXCEPTION 'As quotas não estão ligadas.';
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

  -- Só o que está ligado se pode dizer que se pagou.
  IF EXISTS (
    SELECT 1 FROM public.quota_charges c, public.quota_settings s
    WHERE c.id = ANY (v_ids) AND s.id
      AND ((c.period_id IS NOT NULL AND NOT s.enabled) OR (c.event_id IS NOT NULL AND NOT s.event_fees_enabled))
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

-- Isentar das QUOTAS (só mexe nas quotas; as contribuições têm a sua isenção).
CREATE OR REPLACE FUNCTION public.quota_set_exempt(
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
    INSERT INTO public.quota_exemptions (user_id, reason, created_by)
    VALUES (p_user_id, v_reason, auth.uid())
    ON CONFLICT (user_id) DO UPDATE SET reason = EXCLUDED.reason;
    IF COALESCE(p_forgive_open, true) THEN
      UPDATE public.quota_charges
      SET forgiven_at = now(), forgiven_by = auth.uid(),
          forgiven_reason = COALESCE(v_reason, 'Isento de quotas'), forgiven_with_period = false
      WHERE user_id = p_user_id AND payment_id IS NULL AND forgiven_at IS NULL AND period_id IS NOT NULL;
    END IF;
  ELSE
    DELETE FROM public.quota_exemptions WHERE user_id = p_user_id;
    PERFORM public.quota_sync();
  END IF;
END;
$$;

-- Isentar das CONTRIBUIÇÕES (deixa de as dever; por omissão as por pagar ficam
-- perdoadas). Tirar a isenção volta a acertar os eventos em que esteve presente.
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
      WHERE user_id = p_user_id AND payment_id IS NULL AND forgiven_at IS NULL AND event_id IS NOT NULL;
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
-- 4. PAINEL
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
  IF auth.uid() IS NULL OR NOT (v_quotas OR v_events) THEN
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
                 'kind', CASE WHEN c.period_id IS NOT NULL THEN 'quota' ELSE 'evento' END,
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
          AND c.forgiven_at IS NULL
          AND ((c.period_id IS NOT NULL AND v_quotas AND p.forgiven_at IS NULL AND (p.starts_on <= v_today OR c.payment_id IS NOT NULL))
            OR (c.event_id IS NOT NULL AND v_events))
      ), '[]'::jsonb),
      -- O último "Já paguei" recusado (30 dias), à parte para quotas e contribuições.
      'rejected', (
        SELECT jsonb_build_object('reason', qp.resolved_reason, 'at', qp.resolved_at)
        FROM public.quota_payments qp
        WHERE qp.status = 'recusado' AND qp.resolved_at > now() - interval '30 days'
          AND EXISTS (SELECT 1 FROM public.quota_charges c WHERE c.id = ANY (qp.charge_ids) AND c.user_id = pr.id AND c.payment_id IS NULL AND c.period_id IS NOT NULL)
        ORDER BY qp.resolved_at DESC LIMIT 1
      ),
      'rejected_events', (
        SELECT jsonb_build_object('reason', qp.resolved_reason, 'at', qp.resolved_at)
        FROM public.quota_payments qp
        WHERE qp.status = 'recusado' AND qp.resolved_at > now() - interval '30 days'
          AND EXISTS (SELECT 1 FROM public.quota_charges c WHERE c.id = ANY (qp.charge_ids) AND c.user_id = pr.id AND c.payment_id IS NULL AND c.event_id IS NOT NULL)
        ORDER BY qp.resolved_at DESC LIMIT 1
      )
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

-- ============================================================================
-- 5. PERMISSÕES
-- ============================================================================
REVOKE ALL ON FUNCTION public.quota_is_event_payer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_is_event_payer(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_sync_event_charges(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_sync_event_charges(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_attendance_changed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_attendance_changed() TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_fee_changed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_fee_changed() TO service_role;
REVOKE ALL ON FUNCTION public.quota_event_keep_paid() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_event_keep_paid() TO service_role;
REVOKE ALL ON FUNCTION public.quota_collect_charges(uuid[], jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_collect_charges(uuid[], jsonb, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.quota_payment_label(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_payment_label(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_record_movements(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_record_movements(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.quota_save_event_settings(boolean, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_set_event_exempt(uuid, boolean, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_reverse_payment(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_declare_payment(uuid[], public.payment_method, uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_set_exempt(uuid, boolean, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_my_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quota_save_event_settings(boolean, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_set_event_exempt(uuid, boolean, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_reverse_payment(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_declare_payment(uuid[], public.payment_method, uuid, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_set_exempt(uuid, boolean, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_my_overview() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) TO authenticated, service_role;

COMMIT;
