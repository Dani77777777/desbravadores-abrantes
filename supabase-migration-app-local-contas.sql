-- ============================================
-- VANA LOCAL: CONTAS LIGADAS A UM PC
-- Desbravadores Abrantes
-- ============================================
-- Qualquer membro pode ligar a conta dele à app Vana Local num PC (Comunidade ou
-- Oficial). É como a ativação (supabase-migration-app-local.sql), mas quem confirma
-- é o próprio membro:
--
--  1. A app pede um código curto (POST /api/app-local/conta/pedir) com uma chave
--     PÚBLICA Ed25519 só para isto.
--  2. O membro abre /app-local/ligar?codigo=..., inicia sessão e confirma.
--     Só coordenadores, dirigentes e desbravadores INVESTIDOS (sem contas fantasma).
--  3. A app identifica-se depois com pedidos assinados (/api/app-local/conta/quem).
--
-- Ligar a conta não dá acesso ao modo Oficial nem a pontos (isso continua a ser só
-- dos PCs ativados por um coordenador). O membro vê os PCs no perfil e desliga-os.
--
-- Segurança: ninguém escreve pelo cliente — as rotas e as server actions usam a
-- service role DEPOIS de validar o código, a sessão, a investidura e a assinatura.
-- Cada membro só lê as ligações dele; os códigos só a service role.
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

BEGIN;

-- 1. PCs ligados a uma conta -------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_local_account_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_name   text NOT NULL CHECK (char_length(device_name) BETWEEN 1 AND 60),
  public_key    text NOT NULL UNIQUE,                 -- Ed25519, 32 bytes em base64
  app_version   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  revoked_at    timestamptz
);

CREATE INDEX IF NOT EXISTS app_local_account_links_user_idx
  ON public.app_local_account_links(user_id) WHERE revoked_at IS NULL;

COMMENT ON TABLE public.app_local_account_links IS 'Vana Local: PCs onde um membro ligou a conta (só identifica; não dá modo Oficial nem pontos).';

-- 2. Códigos de ligação (10 minutos) -----------------------------------------
CREATE TABLE IF NOT EXISTS public.app_local_link_codes (
  code               text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{6}$'),  -- sem o hífen
  device_public_key  text NOT NULL,
  device_name        text NOT NULL CHECK (char_length(device_name) BETWEEN 1 AND 60),
  app_version        text,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  link_id            uuid REFERENCES public.app_local_account_links(id) ON DELETE CASCADE,
  user_id            uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS app_local_link_codes_pending_idx
  ON public.app_local_link_codes(expires_at) WHERE status = 'pending';

COMMENT ON TABLE public.app_local_link_codes IS 'Vana Local: códigos curtos (10 min) que o membro confirma em /app-local/ligar.';

-- 3. RLS ----------------------------------------------------------------------
ALTER TABLE public.app_local_account_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_local_link_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vana Local: cada membro lê as suas ligações" ON public.app_local_account_links;
CREATE POLICY "Vana Local: cada membro lê as suas ligações" ON public.app_local_account_links
  FOR SELECT USING (user_id = auth.uid());

REVOKE ALL ON public.app_local_account_links FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.app_local_link_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_local_account_links TO authenticated;
GRANT ALL ON public.app_local_account_links TO service_role;
GRANT ALL ON public.app_local_link_codes TO service_role;

COMMIT;
