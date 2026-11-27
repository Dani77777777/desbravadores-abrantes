-- ============================================
-- CONTAS POR CONFIRMAR
-- Desbravadores Abrantes
-- ============================================
-- Quem se regista no site recebe um link de confirmação por email. Até agora o
-- trigger handle_new_user criava logo o perfil, por isso as contas que nunca
-- eram confirmadas apareciam como membros (admin, contagens, sorteios, equipas…)
-- e ficavam para sempre.
--
-- Depois desta migração:
--  1. O perfil só é criado quando o email é confirmado (ou logo, quando a conta
--     já nasce confirmada, como os perfis das famílias). Uma conta por confirmar
--     não tem perfil, por isso não conta como membro em lado nenhum.
--  2. Quando o link de confirmação expira (unconfirmed_account_ttl(), 1 hora,
--     igual ao "Email OTP Expiration" do Supabase), a conta é apagada por
--     delete_expired_unconfirmed_accounts(): pelo pg_cron a cada 10 minutos e
--     também ao abrir Gestão → Membros. A pessoa pode voltar a registar-se com
--     o mesmo email.
--  3. A coordenação vê as contas por confirmar em Gestão → Membros, com o tempo
--     que falta até serem apagadas (list_unconfirmed_accounts(), só service_role).
--
-- Se mudares o "Email OTP Expiration" em Authentication → Providers → Email,
-- muda também o intervalo em unconfirmed_account_ttl().
--
-- Para ver ANTES de correr quais contas vão ser apagadas logo no fim:
--   SELECT email, COALESCE(confirmation_sent_at, created_at) AS enviado
--   FROM auth.users
--   WHERE email_confirmed_at IS NULL AND last_sign_in_at IS NULL
--     AND COALESCE(confirmation_sent_at, created_at) < now() - interval '1 hour'
--   ORDER BY 2;
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

BEGIN;

-- 1. Validade do link de confirmação (um só sítio) --------------------------
CREATE OR REPLACE FUNCTION public.unconfirmed_account_ttl()
RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT interval '1 hour';
$$;

-- 2. O perfil nasce com a confirmação do email ------------------------------
-- A função continua a mesma (ON CONFLICT DO NOTHING); mudam só os triggers.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_url, role, section, total_xp, current_gold, is_invested)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.raw_user_meta_data->>'avatar_url',
    'desbravador',
    'rebentos',
    0,
    0,
    false
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Conta que já nasce confirmada (famílias, contas criadas pelo admin do Supabase).
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  WHEN (NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.handle_new_user();

-- Registo normal: o perfil aparece quando a pessoa abre o link de confirmação.
DROP TRIGGER IF EXISTS on_auth_user_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_confirmed
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.handle_new_user();

-- 3. Apagar as contas cujo link já expirou ----------------------------------
-- Só contas de email que nunca foram confirmadas nem usadas para entrar. As
-- salvaguardas de baixo nunca deviam falhar (sem confirmação não se entra), mas
-- garantem que uma conta com cargo ou com onboarding feito nunca é apagada aqui.
-- Cada conta é apagada à parte: se uma falhar, as outras seguem.
CREATE OR REPLACE FUNCTION public.delete_expired_unconfirmed_accounts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_deleted integer := 0;
BEGIN
  FOR v_id IN
    SELECT u.id
    FROM auth.users u
    WHERE u.email_confirmed_at IS NULL
      AND u.last_sign_in_at IS NULL
      AND u.email IS NOT NULL
      AND COALESCE(u.raw_app_meta_data->>'provider', 'email') = 'email'
      AND COALESCE(u.confirmation_sent_at, u.created_at) < now() - public.unconfirmed_account_ttl()
      AND NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = u.id
          AND (p.role IS DISTINCT FROM 'desbravador' OR p.birth_date IS NOT NULL)
      )
  LOOP
    BEGIN
      DELETE FROM auth.users WHERE id = v_id;
      v_deleted := v_deleted + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'delete_expired_unconfirmed_accounts: % não foi apagada (%)', v_id, SQLERRM;
    END;
  END LOOP;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_expired_unconfirmed_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_expired_unconfirmed_accounts() TO service_role;

-- 4. Lista para Gestão → Membros (só o servidor chama, depois de ver o cargo) --
DROP FUNCTION IF EXISTS public.list_unconfirmed_accounts();
CREATE FUNCTION public.list_unconfirmed_accounts()
RETURNS TABLE (id uuid, email text, sent_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id,
         u.email::text,
         COALESCE(u.confirmation_sent_at, u.created_at),
         COALESCE(u.confirmation_sent_at, u.created_at) + public.unconfirmed_account_ttl()
  FROM auth.users u
  WHERE u.email_confirmed_at IS NULL
    AND u.last_sign_in_at IS NULL
    AND u.email IS NOT NULL
    AND COALESCE(u.raw_app_meta_data->>'provider', 'email') = 'email'
  ORDER BY 4;
$$;

REVOKE ALL ON FUNCTION public.list_unconfirmed_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_unconfirmed_accounts() TO service_role;

-- 5. Perfis que já existiam de contas ainda dentro do prazo ------------------
-- (as de prazo expirado saem inteiras no passo 7). Se a pessoa confirmar depois,
-- o trigger do passo 2 volta a criar o perfil.
DO $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN
    SELECT p.id
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE u.email_confirmed_at IS NULL
      AND u.last_sign_in_at IS NULL
      AND p.role = 'desbravador'
      AND p.birth_date IS NULL
  LOOP
    BEGIN
      DELETE FROM public.profiles WHERE id = v_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'perfil % por confirmar não foi apagado (%)', v_id, SQLERRM;
    END;
  END LOOP;
END $$;

COMMIT;

-- 6. pg_cron (se existir no projeto): a cada 10 minutos. Sem pg_cron, abrir
--    Gestão → Membros (coordenação) chama a função.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'auth-delete-unconfirmed-accounts';
    PERFORM cron.schedule('auth-delete-unconfirmed-accounts', '*/10 * * * *', 'SELECT public.delete_expired_unconfirmed_accounts();');
  END IF;
END $$;

-- 7. Apagar já as que expiraram (devolve quantas foram apagadas).
SELECT public.delete_expired_unconfirmed_accounts() AS contas_apagadas;
