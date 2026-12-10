-- ============================================
-- QUOTAS, DONATIVOS (DAR A MAIS) E JUROS NO COFRE
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-store-preorder-costs.sql (e antes do
-- deploy). Idempotente: corre-se inteira no SQL Editor e pode voltar a
-- correr-se. Decisões de 2026-12-10.
--
--  1. QUOTAS. A coordenação liga as quotas e escolhe se são mensais ou anuais,
--     o valor, o dia do prazo e (nas mensais) os meses sem quota. Fica guardado
--     num PLANO (quota_plans). Mudar o valor ou a periodicidade fecha o plano
--     no fim do último período já aberto e cria um plano novo a seguir: os
--     períodos já abertos nunca mudam de valor.
--     Cada período (quota_periods: um mês, ou 12 meses a contar do mês em que
--     o plano começou) abre-se sozinho (quota_sync: pg_cron de hora a hora e,
--     sem pg_cron, ao abrir o Painel ou a Gestão) e cria uma QUOTA
--     (quota_charges) para cada desbravador e dirigente (sem contas de teste,
--     sem isentos) que já estava no clube nesse período.
--  2. PAGAMENTOS (quota_payments). O membro (ou um adulto da família, pelas
--     crianças) diz "Já paguei", com o método e a quem; fica "a confirmar".
--     Um coordenador confirma (ou recusa). Os coordenadores também podem
--     registar logo como pago. Dá para pagar vários meses de uma vez e
--     adiantado (até 12 meses ou 1 ano). Só ao confirmar entra no Cofre, como
--     um movimento 'quota' no "em mão" de quem recebeu.
--  3. PERDÕES. Perdoar quotas a uma pessoa, isentar uma pessoa de vez
--     (quota_exemptions) ou perdoar um período a todos. Não mexe no Cofre.
--     Desfaz-se.
--  4. DAR A MAIS. Ao confirmar o pagamento de uma encomenda ou de quotas,
--     o que a pessoa deu a mais e fica para o clube é um movimento
--     'donativo' à parte (as vendas e margens não mudam). Numa encomenda já
--     paga regista-se depois com store_purchase_add_extra. O extra fica em
--     store_purchases.extra_eur (o comprador vê-o).
--  5. JUROS. Movimento 'juros' (só na conta, nunca em numerário).
--  6. MUDAR TIPO (cofre_reclassify): uma "Outra entrada" (ou um donativo /
--     juros) passa a outro destes tipos, com estorno + movimento novo.
--     Um donativo pode ficar ligado a uma encomenda paga.
-- ============================================

-- Tipos novos. Em bloco próprio: um valor novo de um enum só se pode usar
-- depois de o bloco que o cria ter terminado.
BEGIN;
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'quota';
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'donativo';
ALTER TYPE public.cash_movement_kind ADD VALUE IF NOT EXISTS 'juros';
COMMIT;

BEGIN;

-- ============================================================================
-- 1. TABELAS DAS QUOTAS
-- ============================================================================

-- Interruptor geral. Desligado: nada aparece aos membros e não abrem períodos.
CREATE TABLE IF NOT EXISTS public.quota_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled     boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
INSERT INTO public.quota_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Planos: como eram as quotas a partir de um mês. Nunca se sobrepõem; no
-- máximo um está aberto (ends_on NULL).
CREATE TABLE IF NOT EXISTS public.quota_plans (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  starts_on    date NOT NULL CHECK (extract(day FROM starts_on) = 1),
  ends_on      date CHECK (ends_on IS NULL OR ends_on >= starts_on),
  periodicity  text NOT NULL CHECK (periodicity IN ('mensal', 'anual')),
  amount_eur   numeric(10,2) NOT NULL CHECK (amount_eur > 0 AND amount_eur <= 1000),
  due_day      smallint NOT NULL DEFAULT 8 CHECK (due_day BETWEEN 1 AND 28),
  skip_months  smallint[] NOT NULL DEFAULT '{}',
  created_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_plans_skip_check CHECK (
    skip_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]
    AND (periodicity = 'mensal' OR skip_months = '{}')
    AND COALESCE(array_length(skip_months, 1), 0) < 12
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS quota_plans_one_open ON public.quota_plans ((true)) WHERE ends_on IS NULL;

-- Períodos abertos (um mês, ou 12 meses). O valor fica fixo para sempre.
CREATE TABLE IF NOT EXISTS public.quota_periods (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id          uuid NOT NULL REFERENCES public.quota_plans(id),
  periodicity      text NOT NULL CHECK (periodicity IN ('mensal', 'anual')),
  starts_on        date NOT NULL UNIQUE,
  ends_on          date NOT NULL CHECK (ends_on >= starts_on),
  due_on           date NOT NULL,
  amount_eur       numeric(10,2) NOT NULL CHECK (amount_eur > 0),
  forgiven_at      timestamptz,
  forgiven_by      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  forgiven_reason  text CHECK (forgiven_reason IS NULL OR length(forgiven_reason) <= 300),
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Isentos: não lhes abrem quotas novas (as antigas perdoam-se à parte).
CREATE TABLE IF NOT EXISTS public.quota_exemptions (
  user_id     uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason      text CHECK (reason IS NULL OR length(reason) <= 300),
  created_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Pagamentos de quotas: um pagamento pode cobrir várias quotas e várias
-- pessoas (uma família). charge_ids guarda a lista mesmo depois de recusado.
CREATE TABLE IF NOT EXISTS public.quota_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  declared_by      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status           text NOT NULL DEFAULT 'a_confirmar'
                   CHECK (status IN ('a_confirmar', 'confirmado', 'recusado', 'cancelado', 'anulado')),
  method           public.payment_method NOT NULL,
  received_by      uuid NOT NULL REFERENCES public.profiles(id),
  amount_eur       numeric(10,2) NOT NULL CHECK (amount_eur > 0),
  extra_eur        numeric(10,2) NOT NULL DEFAULT 0 CHECK (extra_eur >= 0),
  paid_on          date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Lisbon')::date,
  charge_ids       uuid[] NOT NULL,
  note             text CHECK (note IS NULL OR length(note) <= 300),
  resolved_at      timestamptz,
  resolved_by      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_reason  text CHECK (resolved_reason IS NULL OR length(resolved_reason) <= 300)
);
CREATE INDEX IF NOT EXISTS quota_payments_status_idx ON public.quota_payments(status);

-- Uma quota de uma pessoa num período.
CREATE TABLE IF NOT EXISTS public.quota_charges (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id             uuid NOT NULL REFERENCES public.quota_periods(id),
  user_id               uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount_eur            numeric(10,2) NOT NULL CHECK (amount_eur > 0),
  payment_id            uuid REFERENCES public.quota_payments(id),
  forgiven_at           timestamptz,
  forgiven_by           uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  forgiven_reason       text CHECK (forgiven_reason IS NULL OR length(forgiven_reason) <= 300),
  forgiven_with_period  boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_charges_one_per_period UNIQUE (period_id, user_id),
  CONSTRAINT quota_charges_paid_or_forgiven CHECK (payment_id IS NULL OR forgiven_at IS NULL)
);
CREATE INDEX IF NOT EXISTS quota_charges_user_idx ON public.quota_charges(user_id);
CREATE INDEX IF NOT EXISTS quota_charges_payment_idx ON public.quota_charges(payment_id);

-- RLS: a coordenação real lê tudo; definições, planos e períodos são de todos
-- os membros (não têm nada pessoal). Os membros veem as SUAS quotas só pela
-- função quota_my_overview(). Escrita só pelas funções.
ALTER TABLE public.quota_settings   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_plans      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_periods    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_exemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_payments   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_charges    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Quotas: membros leem as definições" ON public.quota_settings;
CREATE POLICY "Quotas: membros leem as definições" ON public.quota_settings
  FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Quotas: membros leem os planos" ON public.quota_plans;
CREATE POLICY "Quotas: membros leem os planos" ON public.quota_plans
  FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Quotas: membros leem os períodos" ON public.quota_periods;
CREATE POLICY "Quotas: membros leem os períodos" ON public.quota_periods
  FOR SELECT USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Quotas: coordenação real lê os isentos" ON public.quota_exemptions;
CREATE POLICY "Quotas: coordenação real lê os isentos" ON public.quota_exemptions
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
DROP POLICY IF EXISTS "Quotas: coordenação real lê os pagamentos" ON public.quota_payments;
CREATE POLICY "Quotas: coordenação real lê os pagamentos" ON public.quota_payments
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
DROP POLICY IF EXISTS "Quotas: coordenação real lê as quotas" ON public.quota_charges;
CREATE POLICY "Quotas: coordenação real lê as quotas" ON public.quota_charges
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');

REVOKE ALL ON public.quota_settings, public.quota_plans, public.quota_periods,
              public.quota_exemptions, public.quota_payments, public.quota_charges
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quota_settings, public.quota_plans, public.quota_periods,
                public.quota_exemptions, public.quota_payments, public.quota_charges
  TO authenticated;
GRANT ALL ON public.quota_settings, public.quota_plans, public.quota_periods,
             public.quota_exemptions, public.quota_payments, public.quota_charges
  TO service_role;

-- ============================================================================
-- 2. COFRE: ligações novas e o sinal dos tipos novos
-- ============================================================================
ALTER TABLE public.club_cash_movements
  ADD COLUMN IF NOT EXISTS quota_payment_id uuid REFERENCES public.quota_payments(id);
CREATE INDEX IF NOT EXISTS club_cash_movements_quota_payment_idx ON public.club_cash_movements(quota_payment_id);

-- Um donativo pode ficar ligado à encomenda de onde veio.
ALTER TABLE public.club_cash_movements DROP CONSTRAINT IF EXISTS cofre_purchase_kind_check;
ALTER TABLE public.club_cash_movements ADD CONSTRAINT cofre_purchase_kind_check
  CHECK (purchase_id IS NULL OR kind IN ('venda', 'reembolso', 'estorno', 'donativo'));

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cofre_quota_kind_check') THEN
    ALTER TABLE public.club_cash_movements ADD CONSTRAINT cofre_quota_kind_check
      CHECK (
        (kind IS DISTINCT FROM 'quota' OR quota_payment_id IS NOT NULL)
        AND (quota_payment_id IS NULL OR kind IN ('quota', 'donativo', 'estorno'))
        AND (kind NOT IN ('quota', 'donativo', 'juros') OR pool = 'clube')
        AND (kind IS DISTINCT FROM 'juros' OR method IS DISTINCT FROM 'numerario')
      );
  END IF;
END $$;

-- O que a pessoa deu a mais numa encomenda (fica para o clube como donativo).
ALTER TABLE public.store_purchases
  ADD COLUMN IF NOT EXISTS extra_eur numeric(10,2) NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'store_purchases_extra_check') THEN
    ALTER TABLE public.store_purchases ADD CONSTRAINT store_purchases_extra_check CHECK (extra_eur >= 0);
  END IF;
END $$;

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
-- 3. QUOTAS: períodos e geração
-- ============================================================================

-- "dez 2026", "2027" ou "set 2026–ago 2027".
CREATE OR REPLACE FUNCTION public.quota_period_label(p_starts date, p_ends date, p_periodicity text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_periodicity = 'mensal' THEN
      (ARRAY['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'])[extract(month FROM p_starts)::int]
        || ' ' || extract(year FROM p_starts)::int
    WHEN extract(month FROM p_starts) = 1 THEN extract(year FROM p_starts)::int::text
    ELSE (ARRAY['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'])[extract(month FROM p_starts)::int]
        || ' ' || extract(year FROM p_starts)::int || '–'
        || (ARRAY['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'])[extract(month FROM p_ends)::int]
        || ' ' || extract(year FROM p_ends)::int
  END;
$$;

-- Fim de um período que começa em p_starts.
CREATE OR REPLACE FUNCTION public.quota_period_end(p_starts date, p_periodicity text)
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT (p_starts + CASE WHEN p_periodicity = 'anual' THEN interval '12 months' ELSE interval '1 month' END - interval '1 day')::date;
$$;

-- Inícios dos períodos de um plano até p_until (inclusive), sem os meses sem quota.
CREATE OR REPLACE FUNCTION public.quota_plan_starts(p_plan_id uuid, p_until date)
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT s::date
  FROM public.quota_plans pl
  CROSS JOIN LATERAL generate_series(
    pl.starts_on,
    LEAST(p_until, COALESCE(pl.ends_on, p_until)),
    CASE WHEN pl.periodicity = 'anual' THEN interval '12 months' ELSE interval '1 month' END
  ) s
  WHERE pl.id = p_plan_id
    AND NOT (extract(month FROM s)::smallint = ANY (pl.skip_months))
    -- um período anual nunca passa do fim do plano
    AND (pl.ends_on IS NULL OR public.quota_period_end(s::date, pl.periodicity) <= pl.ends_on)
  ORDER BY 1;
$$;

-- Quem deve quotas: desbravadores e dirigentes, sem contas de teste, sem isentos.
CREATE OR REPLACE FUNCTION public.quota_is_payer(p_user_id uuid)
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
      AND NOT EXISTS (SELECT 1 FROM public.quota_exemptions e WHERE e.user_id = pr.id)
  );
$$;

-- Cria um período (sem quotas). Devolve o id (o que já existir, se existir).
CREATE OR REPLACE FUNCTION public.quota_open_period(p_plan_id uuid, p_starts date)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_plan public.quota_plans;
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.quota_periods WHERE starts_on = p_starts;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  SELECT * INTO v_plan FROM public.quota_plans WHERE id = p_plan_id;
  INSERT INTO public.quota_periods (plan_id, periodicity, starts_on, ends_on, due_on, amount_eur)
  VALUES (v_plan.id, v_plan.periodicity, p_starts,
          public.quota_period_end(p_starts, v_plan.periodicity),
          p_starts + (v_plan.due_day - 1),
          v_plan.amount_eur)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Quotas de um período para quem deve (e já estava no clube nesse período).
CREATE OR REPLACE FUNCTION public.quota_add_charges(p_period_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_period public.quota_periods;
  n integer;
BEGIN
  SELECT * INTO v_period FROM public.quota_periods WHERE id = p_period_id;
  IF NOT FOUND OR v_period.forgiven_at IS NOT NULL THEN
    RETURN 0;
  END IF;
  INSERT INTO public.quota_charges (period_id, user_id, amount_eur)
  SELECT v_period.id, pr.id, v_period.amount_eur
  FROM public.profiles pr
  WHERE pr.role IN ('desbravador', 'dirigente')
    AND NOT public.is_hidden_from_ranking(pr.full_name)
    AND NOT EXISTS (SELECT 1 FROM public.quota_exemptions e WHERE e.user_id = pr.id)
    AND (pr.created_at AT TIME ZONE 'Europe/Lisbon')::date <= v_period.ends_on
  ON CONFLICT (period_id, user_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- Abre os períodos que já começaram e cria as quotas em falta no período em
-- curso (quem entrou no clube ou deixou de estar isento). pg_cron de hora a
-- hora e, sem pg_cron, ao abrir o Painel ou a Gestão. Idempotente.
CREATE OR REPLACE FUNCTION public.quota_sync()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
  v_plan record;
  v_start date;
  v_id uuid;
  v_period public.quota_periods;
  n integer := 0;
BEGIN
  IF NOT COALESCE((SELECT enabled FROM public.quota_settings WHERE id), false) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  FOR v_plan IN SELECT id FROM public.quota_plans WHERE starts_on <= v_today ORDER BY starts_on LOOP
    FOR v_start IN SELECT * FROM public.quota_plan_starts(v_plan.id, v_today) LOOP
      SELECT * INTO v_period FROM public.quota_periods WHERE starts_on = v_start;
      IF NOT FOUND THEN
        v_id := public.quota_open_period(v_plan.id, v_start);
        n := n + public.quota_add_charges(v_id);
      ELSIF v_period.ends_on >= v_today THEN
        n := n + public.quota_add_charges(v_period.id);
      END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END;
$$;

-- Os próximos períodos (ainda por começar) do plano aberto, para pagar
-- adiantado: até 12 nas mensais, 1 nas anuais.
CREATE OR REPLACE FUNCTION public.quota_future_starts()
RETURNS TABLE (starts_on date, ends_on date, amount_eur numeric, periodicity text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH pl AS (SELECT * FROM public.quota_plans WHERE ends_on IS NULL LIMIT 1),
  today AS (SELECT (now() AT TIME ZONE 'Europe/Lisbon')::date AS d)
  SELECT s, public.quota_period_end(s, pl.periodicity),
         COALESCE((SELECT qp.amount_eur FROM public.quota_periods qp WHERE qp.starts_on = s), pl.amount_eur),
         pl.periodicity
  FROM pl, today,
       LATERAL public.quota_plan_starts(pl.id, (today.d + interval '25 months')::date) s
  WHERE s > today.d
  ORDER BY s
  LIMIT (SELECT CASE WHEN periodicity = 'anual' THEN 1 ELSE 12 END FROM pl);
$$;

-- Pode agir pelas quotas desta pessoa: é a própria, ou um adulto da família
-- de uma criança.
CREATE OR REPLACE FUNCTION public.quota_can_act_for(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    p_user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.club_family_members a
      JOIN public.club_family_members c ON c.family_id = a.family_id
      WHERE a.user_id = auth.uid() AND a.kind = 'adult'
        AND c.user_id = p_user_id AND c.kind = 'child'
    )
  );
$$;

-- Junta as quotas de um pagamento: as escolhidas (p_charge_ids) e N períodos
-- adiantados por pessoa (p_advance = {"<user_id>": N}). Verifica que estão
-- por pagar e que quem chama pode pagá-las (coordenação: qualquer pessoa).
CREATE OR REPLACE FUNCTION public.quota_collect_charges(p_charge_ids uuid[], p_advance jsonb, p_as_coordinator boolean)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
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
      IF v_open IS NULL THEN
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

  SELECT count(*) INTO v_bad
  FROM public.quota_charges c JOIN public.quota_periods p ON p.id = c.period_id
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

-- "Quotas · Ana Silva (out 2026, nov 2026) · Rui Silva (nov 2026)"
CREATE OR REPLACE FUNCTION public.quota_payment_label(p_payment_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT 'Quotas · ' || COALESCE(string_agg(who, ' · ' ORDER BY who), '—')
  FROM (
    SELECT COALESCE(pr.full_name, 'Membro') || ' ('
             || string_agg(public.quota_period_label(p.starts_on, p.ends_on, p.periodicity), ', ' ORDER BY p.starts_on)
             || ')' AS who
    FROM public.quota_payments qp
    CROSS JOIN LATERAL unnest(qp.charge_ids) AS cid
    JOIN public.quota_charges c ON c.id = cid
    JOIN public.quota_periods p ON p.id = c.period_id
    LEFT JOIN public.profiles pr ON pr.id = c.user_id
    WHERE qp.id = p_payment_id
    GROUP BY pr.full_name, c.user_id
  ) t;
$$;

-- Entrada no Cofre de um pagamento confirmado (quota + extra como donativo).
CREATE OR REPLACE FUNCTION public.quota_record_movements(p_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pay public.quota_payments;
  v_label text;
BEGIN
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id;
  v_label := public.quota_payment_label(p_payment_id);
  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_pay.received_by::text));
  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
  VALUES ('quota', v_pay.amount_eur, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on, left(v_label, 300), auth.uid());
  IF v_pay.extra_eur > 0 THEN
    INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, quota_payment_id, occurred_on, description, created_by)
    VALUES ('donativo', v_pay.extra_eur, v_pay.method, v_pay.received_by, v_pay.id, v_pay.paid_on,
            left('Dado a mais com as ' || lower(left(v_label, 1)) || substr(v_label, 2), 300), auth.uid());
  END IF;
END;
$$;

-- ============================================================================
-- 4. QUOTAS: o que o membro faz
-- ============================================================================

-- O Painel: as quotas de quem chama e das crianças da sua família.
CREATE OR REPLACE FUNCTION public.quota_my_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
  v_enabled boolean := COALESCE((SELECT enabled FROM public.quota_settings WHERE id), false);
  v_people jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT v_enabled THEN
    RETURN jsonb_build_object('enabled', false);
  END IF;

  SELECT COALESCE(jsonb_agg(person ORDER BY (person ->> 'is_me')::boolean DESC, person ->> 'full_name'), '[]'::jsonb)
  INTO v_people
  FROM (
    SELECT jsonb_build_object(
      'user_id', pr.id,
      'full_name', pr.full_name,
      'is_me', pr.id = auth.uid(),
      'payer', public.quota_is_payer(pr.id),
      'charges', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', c.id,
                 'starts_on', p.starts_on,
                 'ends_on', p.ends_on,
                 'due_on', p.due_on,
                 'periodicity', p.periodicity,
                 'amount_eur', c.amount_eur,
                 'status', CASE WHEN qp.status = 'confirmado' THEN 'pago'
                                WHEN qp.status = 'a_confirmar' THEN 'a_confirmar'
                                ELSE 'por_pagar' END,
                 'payment_id', c.payment_id,
                 'paid_to', qp.received_by,
                 'method', qp.method,
                 'declared_by_me', COALESCE(qp.declared_by = auth.uid(), false)
               ) ORDER BY p.starts_on)
        FROM public.quota_charges c
        JOIN public.quota_periods p ON p.id = c.period_id
        LEFT JOIN public.quota_payments qp ON qp.id = c.payment_id
        WHERE c.user_id = pr.id
          AND c.forgiven_at IS NULL AND p.forgiven_at IS NULL
          AND (p.starts_on <= v_today OR c.payment_id IS NOT NULL)
      ), '[]'::jsonb),
      'rejected', (
        SELECT jsonb_build_object('reason', qp.resolved_reason, 'at', qp.resolved_at)
        FROM public.quota_payments qp
        WHERE qp.status = 'recusado' AND qp.resolved_at > now() - interval '30 days'
          AND EXISTS (SELECT 1 FROM public.quota_charges c WHERE c.id = ANY (qp.charge_ids) AND c.user_id = pr.id AND c.payment_id IS NULL)
        ORDER BY qp.resolved_at DESC LIMIT 1
      )
    ) AS person
    FROM public.profiles pr
    WHERE public.quota_can_act_for(pr.id)
  ) t;

  RETURN jsonb_build_object(
    'enabled', true,
    'today', v_today,
    'plan', (SELECT jsonb_build_object('periodicity', periodicity, 'amount_eur', amount_eur, 'due_day', due_day,
                                       'skip_months', skip_months, 'starts_on', starts_on)
             FROM public.quota_plans WHERE ends_on IS NULL),
    'future', COALESCE((SELECT jsonb_agg(jsonb_build_object('starts_on', f.starts_on, 'ends_on', f.ends_on,
                                                            'amount_eur', f.amount_eur, 'periodicity', f.periodicity) ORDER BY f.starts_on)
                        FROM public.quota_future_starts() f), '[]'::jsonb),
    'people', v_people,
    'coordinators', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name) ORDER BY full_name)
                              FROM public.profiles WHERE role = 'coordenador'), '[]'::jsonb)
  );
END;
$$;

-- "Já paguei": fica à espera de um coordenador confirmar.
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
  IF NOT COALESCE((SELECT enabled FROM public.quota_settings WHERE id), false) THEN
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

  INSERT INTO public.quota_payments (declared_by, status, method, received_by, amount_eur, charge_ids, note)
  SELECT auth.uid(), 'a_confirmar', p_method, p_paid_to, sum(amount_eur), v_ids, v_note
  FROM public.quota_charges WHERE id = ANY (v_ids)
  RETURNING id INTO v_id;

  UPDATE public.quota_charges SET payment_id = v_id WHERE id = ANY (v_ids);
  RETURN v_id;
END;
$$;

-- Desfazer o "Já paguei" enquanto ninguém o confirmou.
CREATE OR REPLACE FUNCTION public.quota_cancel_declaration(p_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pay public.quota_payments;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pagamento não encontrado.';
  END IF;
  IF v_pay.declared_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Só quem disse que pagou o pode desfazer.';
  END IF;
  IF v_pay.status IS DISTINCT FROM 'a_confirmar' THEN
    RAISE EXCEPTION 'Este pagamento já não está à espera de confirmação.';
  END IF;
  UPDATE public.quota_payments SET status = 'cancelado', resolved_at = now(), resolved_by = auth.uid() WHERE id = p_payment_id;
  UPDATE public.quota_charges SET payment_id = NULL WHERE payment_id = p_payment_id;
END;
$$;

-- ============================================================================
-- 5. QUOTAS: o que a coordenação faz
-- ============================================================================

-- Ligar/desligar e mudar o plano. Devolve o dia a partir do qual contam os
-- valores novos (NULL se só mudou o interruptor ou se desligou).
CREATE OR REPLACE FUNCTION public.quota_save_settings(
  p_enabled boolean,
  p_periodicity text,
  p_amount numeric,
  p_due_day integer,
  p_skip_months integer[] DEFAULT '{}',
  p_starts_on date DEFAULT NULL
)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
  v_month date := date_trunc('month', (now() AT TIME ZONE 'Europe/Lisbon'))::date;
  v_open public.quota_plans;
  v_amount numeric := round(p_amount, 2);
  v_skip smallint[];
  v_last_end date;
  v_start date;
  v_has_periods boolean;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  SELECT * INTO v_open FROM public.quota_plans WHERE ends_on IS NULL;

  -- Desligar: o plano aberto fecha no fim do último período já aberto. As quotas
  -- que já existem continuam por pagar (podem perdoar-se).
  IF NOT COALESCE(p_enabled, false) THEN
    IF v_open.id IS NOT NULL THEN
      SELECT max(ends_on) INTO v_last_end FROM public.quota_periods WHERE plan_id = v_open.id;
      IF v_last_end IS NULL THEN
        DELETE FROM public.quota_plans WHERE id = v_open.id;
      ELSE
        UPDATE public.quota_plans SET ends_on = v_last_end WHERE id = v_open.id;
      END IF;
    END IF;
    UPDATE public.quota_settings SET enabled = false, updated_at = now(), updated_by = auth.uid() WHERE id;
    RETURN NULL;
  END IF;

  IF p_periodicity IS NULL OR p_periodicity NOT IN ('mensal', 'anual') THEN
    RAISE EXCEPTION 'Escolhe mensal ou anual.';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 1000 THEN
    RAISE EXCEPTION 'Valor inválido.';
  END IF;
  IF p_due_day IS NULL OR p_due_day < 1 OR p_due_day > 28 THEN
    RAISE EXCEPTION 'O dia do prazo tem de ser entre 1 e 28.';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT m ORDER BY m), '{}') INTO v_skip
  FROM unnest(CASE WHEN p_periodicity = 'mensal' THEN COALESCE(p_skip_months, '{}') ELSE '{}' END) m;
  IF EXISTS (SELECT 1 FROM unnest(v_skip) m WHERE m < 1 OR m > 12) OR COALESCE(array_length(v_skip, 1), 0) >= 12 THEN
    RAISE EXCEPTION 'Meses sem quota inválidos.';
  END IF;
  IF p_starts_on IS NOT NULL AND (extract(day FROM p_starts_on) <> 1 OR p_starts_on < v_month) THEN
    RAISE EXCEPTION 'As quotas começam no dia 1 deste mês ou de um mês seguinte.';
  END IF;

  UPDATE public.quota_settings SET enabled = true, updated_at = now(), updated_by = auth.uid() WHERE id;

  IF v_open.id IS NOT NULL THEN
    v_has_periods := EXISTS (SELECT 1 FROM public.quota_periods WHERE plan_id = v_open.id);
    IF v_open.periodicity = p_periodicity AND v_open.amount_eur = v_amount AND v_open.due_day = p_due_day
       AND v_open.skip_months = v_skip AND (p_starts_on IS NULL OR v_has_periods OR p_starts_on = v_open.starts_on) THEN
      RETURN NULL;
    END IF;
    IF NOT v_has_periods THEN
      -- Ainda não abriu nenhum período: muda-se o plano como está.
      UPDATE public.quota_plans
      SET periodicity = p_periodicity, amount_eur = v_amount, due_day = p_due_day, skip_months = v_skip,
          starts_on = COALESCE(p_starts_on, starts_on)
      WHERE id = v_open.id
      RETURNING starts_on INTO v_start;
      RETURN v_start;
    END IF;
    -- Já abriu períodos: fecha no fim do último e o plano novo começa a seguir.
    SELECT max(ends_on) INTO v_last_end FROM public.quota_periods WHERE plan_id = v_open.id;
    UPDATE public.quota_plans SET ends_on = v_last_end WHERE id = v_open.id;
    v_start := GREATEST(v_last_end + 1, COALESCE(p_starts_on, v_last_end + 1));
  ELSE
    SELECT max(GREATEST(pl.ends_on, (SELECT max(qp.ends_on) FROM public.quota_periods qp WHERE qp.plan_id = pl.id)))
    INTO v_last_end FROM public.quota_plans pl;
    v_start := GREATEST(COALESCE(p_starts_on, v_month), COALESCE(v_last_end + 1, v_month));
  END IF;
  -- Os períodos acabam no fim de um mês, por isso isto já é dia 1; por segurança:
  IF extract(day FROM v_start) <> 1 THEN
    v_start := (date_trunc('month', v_start) + interval '1 month')::date;
  END IF;

  INSERT INTO public.quota_plans (starts_on, periodicity, amount_eur, due_day, skip_months, created_by)
  VALUES (v_start, p_periodicity, v_amount, p_due_day, v_skip, auth.uid());

  PERFORM public.quota_sync();
  RETURN v_start;
END;
$$;

-- Registar logo como pago (sem "Já paguei" do membro).
CREATE OR REPLACE FUNCTION public.quota_record_payment(
  p_charge_ids uuid[],
  p_method public.payment_method,
  p_received_by uuid,
  p_extra_eur numeric DEFAULT 0,
  p_paid_on date DEFAULT NULL,
  p_advance jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ids uuid[];
  v_id uuid;
  v_extra numeric := round(COALESCE(p_extra_eur, 0), 2);
  v_on date := COALESCE(p_paid_on, (now() AT TIME ZONE 'Europe/Lisbon')::date);
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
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
  PERFORM public.cofre_assert_holder(p_received_by);

  PERFORM public.quota_sync();
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  v_ids := public.quota_collect_charges(p_charge_ids, p_advance, true);

  INSERT INTO public.quota_payments (declared_by, status, method, received_by, amount_eur, extra_eur, paid_on, charge_ids, resolved_at, resolved_by)
  SELECT auth.uid(), 'confirmado', p_method, p_received_by, sum(amount_eur), v_extra, v_on, v_ids, now(), auth.uid()
  FROM public.quota_charges WHERE id = ANY (v_ids)
  RETURNING id INTO v_id;

  UPDATE public.quota_charges SET payment_id = v_id WHERE id = ANY (v_ids);
  PERFORM public.quota_record_movements(v_id);
  RETURN v_id;
END;
$$;

-- Confirmar um "Já paguei" (pode corrigir quem recebeu, o método e o extra).
CREATE OR REPLACE FUNCTION public.quota_confirm_payment(
  p_payment_id uuid,
  p_method public.payment_method,
  p_received_by uuid,
  p_extra_eur numeric DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pay public.quota_payments;
  v_extra numeric := round(COALESCE(p_extra_eur, 0), 2);
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF p_method IS NULL THEN
    RAISE EXCEPTION 'Diz como foi pago.';
  END IF;
  IF v_extra < 0 OR v_extra > 1000 THEN
    RAISE EXCEPTION 'Valor dado a mais inválido.';
  END IF;
  PERFORM public.cofre_assert_holder(p_received_by);
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));

  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pagamento não encontrado.';
  END IF;
  IF v_pay.status IS DISTINCT FROM 'a_confirmar' THEN
    RAISE EXCEPTION 'Este pagamento já não está à espera de confirmação.';
  END IF;

  UPDATE public.quota_payments
  SET status = 'confirmado', method = p_method, received_by = p_received_by, extra_eur = v_extra,
      resolved_at = now(), resolved_by = auth.uid()
  WHERE id = p_payment_id;
  PERFORM public.quota_record_movements(p_payment_id);
END;
$$;

-- Recusar um "Já paguei" (as quotas voltam a "por pagar"; o membro vê o motivo).
CREATE OR REPLACE FUNCTION public.quota_reject_payment(p_payment_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_pay public.quota_payments;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Diz porque estás a recusar (o membro vê o motivo).';
  END IF;
  IF length(v_reason) > 300 THEN
    RAISE EXCEPTION 'O motivo é demasiado longo (máximo 300 caracteres).';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  SELECT * INTO v_pay FROM public.quota_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pagamento não encontrado.';
  END IF;
  IF v_pay.status IS DISTINCT FROM 'a_confirmar' THEN
    RAISE EXCEPTION 'Este pagamento já não está à espera de confirmação.';
  END IF;
  UPDATE public.quota_payments
  SET status = 'recusado', resolved_at = now(), resolved_by = auth.uid(), resolved_reason = v_reason
  WHERE id = p_payment_id;
  UPDATE public.quota_charges SET payment_id = NULL WHERE payment_id = p_payment_id;
END;
$$;

-- Anular um pagamento confirmado (engano): estorna os movimentos no Cofre e as
-- quotas voltam a "por pagar".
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
    WHERE m.quota_payment_id = p_payment_id AND m.kind IN ('quota', 'donativo')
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
END;
$$;

-- Perdoar quotas (só as que estão por pagar).
CREATE OR REPLACE FUNCTION public.quota_forgive(p_charge_ids uuid[], p_reason text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  n integer;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_reason IS NOT NULL AND length(v_reason) > 300 THEN
    RAISE EXCEPTION 'O motivo é demasiado longo (máximo 300 caracteres).';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  UPDATE public.quota_charges
  SET forgiven_at = now(), forgiven_by = auth.uid(), forgiven_reason = v_reason, forgiven_with_period = false
  WHERE id = ANY (COALESCE(p_charge_ids, '{}')) AND payment_id IS NULL AND forgiven_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'Nenhuma destas quotas está por pagar.';
  END IF;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.quota_unforgive(p_charge_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  n integer;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  UPDATE public.quota_charges c
  SET forgiven_at = NULL, forgiven_by = NULL, forgiven_reason = NULL, forgiven_with_period = false
  WHERE c.id = ANY (COALESCE(p_charge_ids, '{}')) AND c.forgiven_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.quota_periods p WHERE p.id = c.period_id AND p.forgiven_at IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'Nenhuma destas quotas está perdoada (um mês perdoado a todos desfaz-se no mês).';
  END IF;
  RETURN n;
END;
$$;

-- Perdoar um período a todos (as quotas já pagas ficam pagas).
CREATE OR REPLACE FUNCTION public.quota_forgive_period(p_period_id uuid, p_reason text DEFAULT NULL)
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
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  UPDATE public.quota_periods
  SET forgiven_at = now(), forgiven_by = auth.uid(), forgiven_reason = v_reason
  WHERE id = p_period_id AND forgiven_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Período não encontrado ou já perdoado.';
  END IF;
  UPDATE public.quota_charges
  SET forgiven_at = now(), forgiven_by = auth.uid(), forgiven_reason = v_reason, forgiven_with_period = true
  WHERE period_id = p_period_id AND payment_id IS NULL AND forgiven_at IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.quota_unforgive_period(p_period_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quotas'));
  UPDATE public.quota_periods
  SET forgiven_at = NULL, forgiven_by = NULL, forgiven_reason = NULL
  WHERE id = p_period_id AND forgiven_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este período não está perdoado.';
  END IF;
  UPDATE public.quota_charges
  SET forgiven_at = NULL, forgiven_by = NULL, forgiven_reason = NULL, forgiven_with_period = false
  WHERE period_id = p_period_id AND forgiven_with_period;
  PERFORM public.quota_add_charges(p_period_id);
END;
$$;

-- Isentar uma pessoa (deixa de ter quotas novas) ou tirar a isenção.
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
      WHERE user_id = p_user_id AND payment_id IS NULL AND forgiven_at IS NULL;
    END IF;
  ELSE
    DELETE FROM public.quota_exemptions WHERE user_id = p_user_id;
    PERFORM public.quota_sync();
  END IF;
END;
$$;

-- ============================================================================
-- 6. COFRE: juros, donativos e mudar tipo
-- ============================================================================

-- Movimentos à mão: + juros (só na conta) e donativo.
CREATE OR REPLACE FUNCTION public.cofre_register(
  p_kind public.cash_movement_kind,
  p_amount numeric,
  p_method public.payment_method,
  p_description text,
  p_holder_id uuid DEFAULT NULL,       -- NULL = quem regista
  p_occurred_on date DEFAULT NULL,     -- NULL = hoje
  p_receipt_path text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_holder uuid := COALESCE(p_holder_id, auth.uid());
  v_amount numeric := round(p_amount, 2);
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
  v_on date := COALESCE(p_occurred_on, (now() AT TIME ZONE 'Europe/Lisbon')::date);
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_receipt text := NULLIF(btrim(COALESCE(p_receipt_path, '')), '');
  v_balance numeric;
  v_id uuid;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;

  IF p_kind IS NULL OR p_kind NOT IN ('entrada_outra', 'despesa', 'abertura', 'juros', 'donativo') THEN
    RAISE EXCEPTION 'Tipo de movimento inválido.';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 100000 THEN
    RAISE EXCEPTION 'Valor inválido.';
  END IF;
  IF p_method IS NULL THEN
    RAISE EXCEPTION 'Diz se é em numerário ou na conta.';
  END IF;
  IF p_kind = 'juros' AND p_method = 'numerario' THEN
    RAISE EXCEPTION 'Os juros entram na conta, não em numerário.';
  END IF;
  IF v_desc IS NULL THEN
    RAISE EXCEPTION 'Escreve uma descrição.';
  END IF;
  IF length(v_desc) > 300 THEN
    RAISE EXCEPTION 'A descrição é demasiado longa (máximo 300 caracteres).';
  END IF;
  IF v_on > v_today THEN
    RAISE EXCEPTION 'A data não pode ser no futuro.';
  END IF;
  IF v_receipt IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM storage.objects WHERE bucket_id = 'cofre-comprovativos' AND name = v_receipt
  ) THEN
    RAISE EXCEPTION 'O comprovativo não foi encontrado. Volta a anexá-lo.';
  END IF;

  PERFORM public.cofre_assert_holder(v_holder);
  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_holder::text));

  IF p_kind = 'abertura' AND EXISTS (
    SELECT 1 FROM public.club_cash_movements m
    WHERE m.kind = 'abertura' AND m.holder_id = v_holder
      AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
  ) THEN
    RAISE EXCEPTION 'Este coordenador já tem a contagem inicial registada. Se estiver errada, estorna-a primeiro.';
  END IF;

  IF p_kind = 'despesa' THEN
    v_balance := public.cofre_balance(v_holder);
    IF v_balance < v_amount THEN
      RAISE EXCEPTION 'Esse coordenador só tem % € do clube em mão no Cofre.', to_char(v_balance, 'FM999990.00');
    END IF;
    IF p_method = 'numerario' THEN
      v_balance := public.cofre_balance(v_holder, 'numerario');
      IF v_balance < v_amount THEN
        RAISE EXCEPTION 'Esse coordenador só tem % € do clube em numerário no Cofre.', to_char(v_balance, 'FM999990.00');
      END IF;
    END IF;
  END IF;

  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, occurred_on, description, receipt_path, created_by)
  VALUES (p_kind, v_amount, p_method, v_holder, v_on, v_desc, v_receipt, auth.uid())
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Estorno: + as quotas anulam-se nas Quotas; um donativo de uma encomenda
-- tira o extra à encomenda. O estorno fica ligado à mesma encomenda/pagamento.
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
  IF v_mov.quota_payment_id IS NOT NULL THEN
    RAISE EXCEPTION 'Os pagamentos de quotas anulam-se nas Quotas.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_mov.holder_id::text));
  IF EXISTS (SELECT 1 FROM public.club_cash_movements WHERE reverses_id = p_movement_id) THEN
    RAISE EXCEPTION 'Este movimento já foi estornado.';
  END IF;

  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, occurred_on, description, created_by, reverses_id, pool, product_id, purchase_id)
  VALUES ('estorno', v_mov.amount_eur, v_mov.method, v_mov.holder_id,
          (now() AT TIME ZONE 'Europe/Lisbon')::date, 'Estorno: ' || v_reason, auth.uid(), p_movement_id,
          v_mov.pool, v_mov.product_id, v_mov.purchase_id)
  RETURNING id INTO v_id;

  IF v_mov.kind = 'donativo' AND v_mov.purchase_id IS NOT NULL THEN
    UPDATE public.store_purchases
    SET extra_eur = GREATEST(extra_eur - v_mov.amount_eur, 0), updated_at = now()
    WHERE id = v_mov.purchase_id;
  END IF;

  RETURN v_id;
END;
$$;

-- Mudar o tipo de uma entrada já registada: "Outra entrada", donativo ou
-- juros passam uns aos outros (estorno + movimento novo, com o mesmo valor,
-- pessoa, método, dia e comprovativo). Um donativo pode ficar ligado a uma
-- encomenda paga (o extra passa a aparecer na encomenda).
CREATE OR REPLACE FUNCTION public.cofre_reclassify(
  p_movement_id uuid,
  p_new_kind public.cash_movement_kind,
  p_purchase_id uuid DEFAULT NULL,
  p_description text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_mov record;
  v_purchase record;
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_id uuid;
  v_kind_label text;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF p_new_kind IS NULL OR p_new_kind NOT IN ('entrada_outra', 'donativo', 'juros') THEN
    RAISE EXCEPTION 'Só se muda para outra entrada, donativo ou juros.';
  END IF;
  IF p_purchase_id IS NOT NULL AND p_new_kind IS DISTINCT FROM 'donativo' THEN
    RAISE EXCEPTION 'Só um donativo se liga a uma encomenda.';
  END IF;
  IF v_desc IS NOT NULL AND length(v_desc) > 300 THEN
    RAISE EXCEPTION 'A descrição é demasiado longa (máximo 300 caracteres).';
  END IF;

  SELECT * INTO v_mov FROM public.club_cash_movements WHERE id = p_movement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimento não encontrado.';
  END IF;
  IF v_mov.kind NOT IN ('entrada_outra', 'donativo', 'juros') OR v_mov.quota_payment_id IS NOT NULL THEN
    RAISE EXCEPTION 'Só uma outra entrada, um donativo ou juros mudam de tipo.';
  END IF;
  IF v_mov.kind = p_new_kind AND v_mov.purchase_id IS NOT DISTINCT FROM p_purchase_id THEN
    RAISE EXCEPTION 'Já é deste tipo.';
  END IF;
  IF p_new_kind = 'juros' AND v_mov.method = 'numerario' THEN
    RAISE EXCEPTION 'Os juros entram na conta, não em numerário.';
  END IF;

  IF p_purchase_id IS NOT NULL THEN
    SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Encomenda não encontrada.';
    END IF;
    IF v_purchase.paid_at IS NULL OR v_purchase.status = 'refunded' THEN
      RAISE EXCEPTION 'Só uma encomenda paga (e não reembolsada) recebe um donativo.';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_mov.holder_id::text));
  IF EXISTS (SELECT 1 FROM public.club_cash_movements WHERE reverses_id = p_movement_id) THEN
    RAISE EXCEPTION 'Este movimento já foi estornado.';
  END IF;

  v_kind_label := CASE p_new_kind WHEN 'juros' THEN 'juros' WHEN 'donativo' THEN 'donativo' ELSE 'outra entrada' END;
  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, occurred_on, description, created_by, reverses_id, purchase_id)
  VALUES ('estorno', v_mov.amount_eur, v_mov.method, v_mov.holder_id,
          (now() AT TIME ZONE 'Europe/Lisbon')::date, 'Estorno: passou a ' || v_kind_label, auth.uid(), p_movement_id, v_mov.purchase_id);

  IF v_mov.kind = 'donativo' AND v_mov.purchase_id IS NOT NULL THEN
    UPDATE public.store_purchases
    SET extra_eur = GREATEST(extra_eur - v_mov.amount_eur, 0), updated_at = now()
    WHERE id = v_mov.purchase_id;
  END IF;

  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, receipt_path, created_by)
  VALUES (p_new_kind, v_mov.amount_eur, v_mov.method, v_mov.holder_id, p_purchase_id, v_mov.occurred_on,
          left(COALESCE(v_desc,
                        CASE WHEN p_purchase_id IS NOT NULL THEN public.cofre_purchase_label(p_purchase_id) || ' · dado a mais' END,
                        v_mov.description), 300),
          v_mov.receipt_path, auth.uid())
  RETURNING id INTO v_id;

  IF p_purchase_id IS NOT NULL THEN
    UPDATE public.store_purchases SET extra_eur = extra_eur + v_mov.amount_eur, updated_at = now() WHERE id = p_purchase_id;
  END IF;

  RETURN v_id;
END;
$$;

-- ============================================================================
-- 7. LOJA: dar a mais
-- ============================================================================

-- Uso interno: donativo de uma encomenda no "em mão" de quem recebeu.
CREATE OR REPLACE FUNCTION public.cofre_record_purchase_extra(
  p_purchase_id uuid,
  p_extra numeric,
  p_holder_id uuid,
  p_method public.payment_method,
  p_occurred_on date DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(p_extra, 0) <= 0 THEN
    RETURN;
  END IF;
  INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by)
  VALUES ('donativo', p_extra, p_method, p_holder_id, p_purchase_id,
          COALESCE(p_occurred_on, (now() AT TIME ZONE 'Europe/Lisbon')::date),
          left(public.cofre_purchase_label(p_purchase_id) || ' · dado a mais', 300), auth.uid());
  UPDATE public.store_purchases SET extra_eur = extra_eur + p_extra, updated_at = now() WHERE id = p_purchase_id;
END;
$$;

-- "Pago": + o que a pessoa deu a mais (p_extra_eur), que fica para o clube.
DROP FUNCTION IF EXISTS public.mark_purchase_paid(uuid, boolean, public.payment_method, uuid);
CREATE OR REPLACE FUNCTION public.mark_purchase_paid(
  p_purchase_id uuid,
  p_deliver boolean DEFAULT false,
  p_method public.payment_method DEFAULT 'numerario',
  p_received_by uuid DEFAULT NULL,     -- NULL = quem está a confirmar
  p_extra_eur numeric DEFAULT 0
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
  v_extra numeric := round(COALESCE(p_extra_eur, 0), 2);
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão para confirmar pagamentos.';
  END IF;
  IF v_extra < 0 OR v_extra > 1000 THEN
    RAISE EXCEPTION 'Valor dado a mais inválido.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra foi reembolsada.';
  END IF;

  v_first_payment := v_purchase.paid_at IS NULL;
  IF v_extra > 0 AND NOT v_first_payment THEN
    RAISE EXCEPTION 'Esta compra já estava paga: regista o que deu a mais em "Deu a mais".';
  END IF;
  IF v_first_payment AND (COALESCE(v_purchase.amount_due_eur, 0) > 0 OR v_extra > 0) THEN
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
  IF v_first_payment AND v_extra > 0 THEN
    PERFORM public.cofre_record_purchase_extra(p_purchase_id, v_extra, v_receiver, v_method);
  END IF;
END;
$$;

-- "Deu a mais" numa encomenda que já estava paga.
CREATE OR REPLACE FUNCTION public.store_purchase_add_extra(
  p_purchase_id uuid,
  p_extra_eur numeric,
  p_received_by uuid DEFAULT NULL,      -- NULL = quem recebeu a encomenda (ou quem regista)
  p_method public.payment_method DEFAULT NULL,
  p_occurred_on date DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_purchase record;
  v_extra numeric := round(COALESCE(p_extra_eur, 0), 2);
  v_holder uuid;
  v_method public.payment_method;
  v_on date;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  IF v_extra <= 0 OR v_extra > 1000 THEN
    RAISE EXCEPTION 'Valor dado a mais inválido.';
  END IF;

  SELECT * INTO v_purchase FROM public.store_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra não encontrada.';
  END IF;
  IF v_purchase.paid_at IS NULL THEN
    RAISE EXCEPTION 'Esta compra ainda não foi paga: escreve o valor recebido ao confirmar o pagamento.';
  END IF;
  IF v_purchase.status = 'refunded' THEN
    RAISE EXCEPTION 'Esta compra foi reembolsada.';
  END IF;

  v_holder := COALESCE(p_received_by, v_purchase.received_by, auth.uid());
  v_method := COALESCE(p_method, v_purchase.payment_method, 'numerario');
  v_on := COALESCE(p_occurred_on, (v_purchase.paid_at AT TIME ZONE 'Europe/Lisbon')::date);
  IF v_on > (now() AT TIME ZONE 'Europe/Lisbon')::date THEN
    RAISE EXCEPTION 'A data não pode ser no futuro.';
  END IF;
  PERFORM public.cofre_assert_holder(v_holder);
  PERFORM pg_advisory_xact_lock(hashtext('cofre:' || v_holder::text));
  PERFORM public.cofre_record_purchase_extra(p_purchase_id, v_extra, v_holder, v_method, v_on);
END;
$$;

-- Corrigir quem recebeu / como foi pago: + o donativo da encomenda vai atrás.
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
  IF v_purchase.paid_at IS NULL OR (COALESCE(v_purchase.amount_due_eur, 0) <= 0 AND COALESCE(v_purchase.extra_eur, 0) <= 0) THEN
    RAISE EXCEPTION 'Esta compra não teve pagamento em dinheiro.';
  END IF;

  PERFORM public.cofre_assert_holder(p_received_by);

  IF EXISTS (
    SELECT 1 FROM public.club_cash_movements m
    WHERE m.purchase_id = p_purchase_id AND m.kind IN ('venda', 'donativo')
      AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.club_cash_movements m
      WHERE m.purchase_id = p_purchase_id AND m.kind IN ('venda', 'donativo')
        AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
        AND (m.holder_id <> p_received_by OR m.method <> p_method)
    ) THEN
      RAISE EXCEPTION 'Não há nada para corrigir.';
    END IF;

    FOR v_sale IN
      SELECT m.* FROM public.club_cash_movements m
      WHERE m.purchase_id = p_purchase_id AND m.kind IN ('venda', 'donativo')
        AND NOT EXISTS (SELECT 1 FROM public.club_cash_movements r WHERE r.reverses_id = m.id)
      ORDER BY m.created_at
    LOOP
      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by, reverses_id, pool, product_id)
      VALUES ('estorno', v_sale.amount_eur, v_sale.method, v_sale.holder_id, p_purchase_id, v_sale.occurred_on,
              'Estorno: ' || v_reason, auth.uid(), v_sale.id, v_sale.pool, v_sale.product_id);

      INSERT INTO public.club_cash_movements (kind, amount_eur, method, holder_id, purchase_id, occurred_on, description, created_by, pool, product_id)
      VALUES (v_sale.kind, v_sale.amount_eur, p_method, p_received_by, p_purchase_id, v_sale.occurred_on,
              left(public.cofre_purchase_label(p_purchase_id)
                || CASE WHEN v_sale.pool = 'fornecedor' THEN ' · custo para o fornecedor' ELSE '' END
                || CASE WHEN v_sale.kind = 'donativo' THEN ' · dado a mais' ELSE '' END
                || ' (corrigido: ' || v_reason || ')', 300),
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

-- ============================================================================
-- 8. PERMISSÕES
-- ============================================================================
-- Internas (só as outras funções e o service role).
REVOKE ALL ON FUNCTION public.quota_period_label(date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quota_period_label(date, date, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.quota_period_end(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quota_period_end(date, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.quota_plan_starts(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_plan_starts(uuid, date) TO service_role;
REVOKE ALL ON FUNCTION public.quota_is_payer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_is_payer(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_open_period(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_open_period(uuid, date) TO service_role;
REVOKE ALL ON FUNCTION public.quota_add_charges(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_add_charges(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_future_starts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_future_starts() TO service_role;
REVOKE ALL ON FUNCTION public.quota_can_act_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_can_act_for(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_collect_charges(uuid[], jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_collect_charges(uuid[], jsonb, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.quota_payment_label(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_payment_label(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.quota_record_movements(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_record_movements(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.cofre_record_purchase_extra(uuid, numeric, uuid, public.payment_method, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cofre_record_purchase_extra(uuid, numeric, uuid, public.payment_method, date) TO service_role;
-- quota_sync abre períodos: pg_cron / service role (o Painel chama-a pelo servidor).
REVOKE ALL ON FUNCTION public.quota_sync() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quota_sync() TO service_role;

-- Chamadas pelo site (cada uma verifica quem chama).
REVOKE ALL ON FUNCTION public.quota_my_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_declare_payment(uuid[], public.payment_method, uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_cancel_declaration(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_save_settings(boolean, text, numeric, integer, integer[], date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_record_payment(uuid[], public.payment_method, uuid, numeric, date, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_confirm_payment(uuid, public.payment_method, uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_reject_payment(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_reverse_payment(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_forgive(uuid[], text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_unforgive(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_forgive_period(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_unforgive_period(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quota_set_exempt(uuid, boolean, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_register(public.cash_movement_kind, numeric, public.payment_method, text, uuid, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_reverse(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_reclassify(uuid, public.cash_movement_kind, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_purchase_paid(uuid, boolean, public.payment_method, uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.store_purchase_add_extra(uuid, numeric, uuid, public.payment_method, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.correct_purchase_payment(uuid, uuid, public.payment_method, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.quota_my_overview() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_declare_payment(uuid[], public.payment_method, uuid, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_cancel_declaration(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_save_settings(boolean, text, numeric, integer, integer[], date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_record_payment(uuid[], public.payment_method, uuid, numeric, date, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_confirm_payment(uuid, public.payment_method, uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_reject_payment(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_reverse_payment(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_forgive(uuid[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_unforgive(uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_forgive_period(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_unforgive_period(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quota_set_exempt(uuid, boolean, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_register(public.cash_movement_kind, numeric, public.payment_method, text, uuid, date, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_reverse(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_reclassify(uuid, public.cash_movement_kind, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_purchase_paid(uuid, boolean, public.payment_method, uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_purchase_add_extra(uuid, numeric, uuid, public.payment_method, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.correct_purchase_payment(uuid, uuid, public.payment_method, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cofre_sign(public.cash_movement_kind, public.cash_movement_kind) TO authenticated, service_role;

-- ============================================================================
-- 9. PG_CRON (se existir no projeto): de hora a hora abre os períodos novos.
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'quotas-sync';
    PERFORM cron.schedule('quotas-sync', '10 * * * *', 'SELECT public.quota_sync();');
  END IF;
END $$;

COMMIT;
