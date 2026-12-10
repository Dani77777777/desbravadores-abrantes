-- ============================================
-- MUDANÇAS DE CARGO MARCADAS PARA UM DIA
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-cofre-mandatos.sql. Idempotente: corre-se
-- inteira no SQL Editor e pode voltar a correr-se. Decisões de 2026-12-10.
--
-- Em Membros → Gerir → Cargo marca-se, para uma pessoa e um dia:
--   - o cargo novo (desbravador, dirigente com ou sem classe, coordenador);
--   - se fica coordenador, opcionalmente a função a partir desse dia
--     (Diretor, Vice-Diretor, Secretário, Tesoureiro ou outra).
-- Nesse dia, numa só transação:
--   - o cargo muda;
--   - quem deixa de ser coordenador: as funções em curso terminam na véspera;
--   - quem fica coordenador com função nova: as funções em curso terminam na
--     véspera e a nova começa nesse dia.
-- Ex.: a Filipa passa a dirigente dos Rebentos e o Lukeny a coordenador com
-- a função de Secretário, os dois a 1 de janeiro: são duas mudanças marcadas.
--
-- Se o dia já chegou, faz-se logo. Se é no futuro, fica 'pendente' e é feita
-- por club_process_role_changes(): pg_cron de hora a hora e, sem pg_cron, ao
-- abrir a Gestão. As promoções a coordenador fazem-se antes das saídas do
-- mesmo dia, e o clube nunca fica sem coordenador. Uma que falhe fica
-- 'falhou' com o motivo e não trava as outras.
-- ============================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.club_role_changes (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id             uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  effective_on           date NOT NULL,
  new_role               public.app_role NOT NULL,
  new_leadership_section public.app_section,
  new_title              text CHECK (new_title IS NULL OR length(btrim(new_title)) BETWEEN 1 AND 60),
  status                 text NOT NULL DEFAULT 'pendente',
  error                  text,
  new_mandate_id         uuid REFERENCES public.club_mandates(id) ON DELETE SET NULL,
  created_by             uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  done_at                timestamptz,

  CONSTRAINT club_role_changes_status_check CHECK (status IN ('pendente', 'feita', 'cancelada', 'falhou')),
  CONSTRAINT club_role_changes_leadership_check CHECK (new_leadership_section IS NULL OR new_role = 'dirigente'),
  CONSTRAINT club_role_changes_title_check CHECK (new_title IS NULL OR new_role = 'coordenador')
);
-- Uma só mudança marcada por pessoa.
CREATE UNIQUE INDEX IF NOT EXISTS club_role_changes_one_pending
  ON public.club_role_changes(profile_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS club_role_changes_due_idx
  ON public.club_role_changes(effective_on) WHERE status = 'pendente';

ALTER TABLE public.club_role_changes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Coordenação real lê mudanças de cargo" ON public.club_role_changes;
CREATE POLICY "Coordenação real lê mudanças de cargo" ON public.club_role_changes
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
REVOKE ALL ON public.club_role_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.club_role_changes TO authenticated;
GRANT ALL ON public.club_role_changes TO service_role;

-- ----------------------------------------------------------------------------
-- Faz uma mudança (interna: só a criação e o processamento a chamam).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_role_change_apply(p_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  c public.club_role_changes%ROWTYPE;
  v_name text;
  v_role public.app_role;
  v_new uuid;
BEGIN
  SELECT * INTO c FROM public.club_role_changes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR c.status <> 'pendente' THEN
    RETURN;
  END IF;

  SELECT full_name, role INTO v_name, v_role FROM public.profiles WHERE id = c.profile_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Esta pessoa já não existe.';
  END IF;

  -- O clube nunca fica sem coordenador (também quando corre pelo pg_cron, sem sessão).
  IF v_role = 'coordenador' AND c.new_role <> 'coordenador'
     AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'coordenador' AND id <> c.profile_id) THEN
    RAISE EXCEPTION 'Não é possível tirar o cargo ao último coordenador.';
  END IF;

  -- Mudanças de cargo feitas por esta função (protect_role_columns).
  PERFORM set_config('app.allow_role_change', 'on', true);
  UPDATE public.profiles
     SET role = c.new_role,
         leadership_section = CASE WHEN c.new_role = 'dirigente' THEN c.new_leadership_section END
   WHERE id = c.profile_id;

  -- Deixa de ser coordenador, ou fica com uma função nova: as funções em curso terminam na véspera.
  IF c.new_role <> 'coordenador' OR c.new_title IS NOT NULL THEN
    UPDATE public.club_mandates
       SET ends_on = c.effective_on - 1
     WHERE profile_id = c.profile_id
       AND starts_on < c.effective_on
       AND (ends_on IS NULL OR ends_on >= c.effective_on);
  END IF;

  IF c.new_title IS NOT NULL THEN
    INSERT INTO public.club_mandates (profile_id, person_name, title, starts_on, created_by)
    VALUES (c.profile_id, COALESCE(NULLIF(btrim(v_name), ''), 'Sem nome'), btrim(c.new_title), c.effective_on, c.created_by)
    RETURNING id INTO v_new;
  END IF;

  UPDATE public.club_role_changes
     SET status = 'feita', done_at = now(), new_mandate_id = v_new, error = NULL
   WHERE id = p_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- Marcar uma mudança (coordenação real). Se o dia já chegou, faz-se logo.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.club_role_change_create(uuid, date, public.app_role, public.app_section, text);
CREATE OR REPLACE FUNCTION public.club_role_change_create(
  p_profile_id uuid,
  p_effective_on date,
  p_new_role public.app_role,
  p_new_leadership_section public.app_section DEFAULT NULL,
  p_new_title text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_role public.app_role;
  v_leadership public.app_section;
  v_title text := NULLIF(btrim(p_new_title), '');
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Só a coordenação pode marcar mudanças de cargo.';
  END IF;
  IF p_effective_on IS NULL THEN
    RAISE EXCEPTION 'Indica o dia da mudança.';
  END IF;
  IF p_new_role IS NULL THEN
    RAISE EXCEPTION 'Escolhe o cargo novo.';
  END IF;

  SELECT role, leadership_section INTO v_role, v_leadership FROM public.profiles WHERE id = p_profile_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membro não encontrado.';
  END IF;
  IF p_new_role <> 'dirigente' AND p_new_leadership_section IS NOT NULL THEN
    RAISE EXCEPTION 'Só os dirigentes têm classe de liderança.';
  END IF;
  IF p_new_role <> 'coordenador' AND v_title IS NOT NULL THEN
    RAISE EXCEPTION 'Só os coordenadores têm função na coordenação.';
  END IF;
  IF v_title IS NOT NULL AND length(v_title) > 60 THEN
    RAISE EXCEPTION 'O nome da função é demasiado comprido.';
  END IF;
  IF p_new_role = v_role
     AND (CASE WHEN p_new_role = 'dirigente' THEN p_new_leadership_section END) IS NOT DISTINCT FROM v_leadership
     AND v_title IS NULL THEN
    RAISE EXCEPTION 'Não muda nada: escolhe outro cargo, outra classe ou uma função.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.club_role_changes WHERE profile_id = p_profile_id AND status = 'pendente') THEN
    RAISE EXCEPTION 'Esta pessoa já tem uma mudança marcada. Cancela-a primeiro.';
  END IF;

  INSERT INTO public.club_role_changes
    (profile_id, effective_on, new_role, new_leadership_section, new_title, created_by)
  VALUES
    (p_profile_id, p_effective_on, p_new_role,
     CASE WHEN p_new_role = 'dirigente' THEN p_new_leadership_section END, v_title, auth.uid())
  RETURNING id INTO v_id;

  -- O dia já chegou: faz-se já (um erro desfaz tudo e aparece a quem marcou).
  IF p_effective_on <= v_today THEN
    PERFORM public.club_role_change_apply(v_id);
  END IF;

  RETURN v_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- Cancelar uma mudança marcada (ou arrumar uma que falhou).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_role_change_cancel(p_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Só a coordenação pode cancelar mudanças de cargo.';
  END IF;
  UPDATE public.club_role_changes
     SET status = 'cancelada', done_at = now()
   WHERE id = p_id AND status IN ('pendente', 'falhou');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Esta mudança já não está marcada.';
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- Faz as mudanças cujo dia já chegou (pg_cron / abrir a Gestão). Promoções a
-- coordenador primeiro, para quem sai no mesmo dia não ser o último.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_process_role_changes()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  n integer := 0;
  v_today date := (now() AT TIME ZONE 'Europe/Lisbon')::date;
BEGIN
  FOR r IN
    SELECT id FROM public.club_role_changes
     WHERE status = 'pendente' AND effective_on <= v_today
     ORDER BY effective_on, (new_role = 'coordenador') DESC, created_at
  LOOP
    BEGIN
      PERFORM public.club_role_change_apply(r.id);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.club_role_changes
         SET status = 'falhou', error = SQLERRM, done_at = now()
       WHERE id = r.id;
    END;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.club_role_change_apply(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_role_change_apply(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.club_process_role_changes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_process_role_changes() TO service_role;
REVOKE ALL ON FUNCTION public.club_role_change_create(uuid, date, public.app_role, public.app_section, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_role_change_create(uuid, date, public.app_role, public.app_section, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.club_role_change_cancel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_role_change_cancel(uuid) TO authenticated, service_role;

COMMIT;

-- pg_cron (se existir no projeto): de hora a hora. A função decide o que já é
-- para fazer (dia de Lisboa), por isso a hora de verão não mexe no cron.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'club-role-changes';
    PERFORM cron.schedule('club-role-changes', '5 * * * *', 'SELECT public.club_process_role_changes();');
  END IF;
END $$;
