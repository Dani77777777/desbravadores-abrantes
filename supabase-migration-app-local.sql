-- ============================================
-- VANA LOCAL: PCs ATIVADOS PARA O MODO OFICIAL (Fase 2)
-- Desbravadores Abrantes
-- ============================================
-- A app Vana Local (repositório vana-local) transforma um PC no anfitrião dos jogos
-- ao vivo, na rede local e sem internet. Para jogar em modo Oficial (conteúdo do
-- clube e, na fase 3, pontos), um coordenador ativa o PC uma vez:
--
--  1. A app pede um código curto (POST /api/app-local/ativacao/pedir) e mostra-o.
--  2. O coordenador abre /app-local/ativar?codigo=..., inicia sessão e confirma.
--     Fica criado o dispositivo, com a chave PÚBLICA Ed25519 da app.
--  3. A app descarrega o pacote oficial assinado (POST /api/app-local/pacote),
--     com um pedido assinado pela chave privada dela (que nunca sai do PC).
--     Cada descarga renova a ativação por 30 dias.
--
-- A app nunca pede nem guarda a palavra-passe da conta do coordenador.
-- Em Gestão → Vana Local a coordenação vê os PCs e pode revogá-los.
--
-- Segurança: só a coordenação REAL lê estas tabelas (como o Cofre). Ninguém
-- escreve pelo cliente: as rotas e as server actions usam a service role
-- DEPOIS de validar o código, a assinatura e o cargo.
--
-- Fase 3 (pontos offline) acrescenta os lotes de resultados e os pontos por
-- atribuir noutra migração.
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

BEGIN;

-- 1. PCs ativados ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_local_devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  public_key    text NOT NULL UNIQUE,                 -- Ed25519, 32 bytes em base64
  activated_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_sync_at  timestamptz,
  expires_at    timestamptz NOT NULL,                 -- renovada a cada pacote (30 dias)
  revoked_at    timestamptz,
  revoked_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  app_version   text
);

COMMENT ON TABLE public.app_local_devices IS 'Vana Local: PCs ativados por um coordenador para o modo Oficial. Revogado = não renova nem envia.';

-- 2. Códigos de ativação (como o login das smart TVs) -----------------------
CREATE TABLE IF NOT EXISTS public.app_local_activation_codes (
  code               text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{6}$'),  -- sem o hífen
  device_public_key  text NOT NULL,
  device_name        text NOT NULL CHECK (char_length(device_name) BETWEEN 1 AND 60),
  app_version        text,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  device_id          uuid REFERENCES public.app_local_devices(id) ON DELETE CASCADE,
  approved_by        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL               -- 10 minutos
);

CREATE INDEX IF NOT EXISTS app_local_activation_codes_pending_idx
  ON public.app_local_activation_codes(expires_at) WHERE status = 'pending';

COMMENT ON TABLE public.app_local_activation_codes IS 'Vana Local: códigos curtos (10 min) que um coordenador confirma em /app-local/ativar.';

-- 3. RLS: só leitura, só coordenação real. Escrita só pela service role -----
ALTER TABLE public.app_local_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_local_activation_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vana Local: coordenação real lê os PCs" ON public.app_local_devices;
CREATE POLICY "Vana Local: coordenação real lê os PCs" ON public.app_local_devices
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');

DROP POLICY IF EXISTS "Vana Local: coordenação real lê os códigos" ON public.app_local_activation_codes;
CREATE POLICY "Vana Local: coordenação real lê os códigos" ON public.app_local_activation_codes
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');

REVOKE ALL ON public.app_local_devices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.app_local_activation_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_local_devices TO authenticated;
GRANT SELECT ON public.app_local_activation_codes TO authenticated;
GRANT ALL ON public.app_local_devices TO service_role;
GRANT ALL ON public.app_local_activation_codes TO service_role;

COMMIT;
