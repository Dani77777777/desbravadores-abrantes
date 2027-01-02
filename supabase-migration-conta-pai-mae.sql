-- ============================================================================
-- Conta de pai/mãe: pedidos da coordenação
-- ============================================================================
-- Quando uma criança se regista com o email do pai ou da mãe, esse adulto fica
-- sem poder criar conta (um email só serve para uma conta). A coordenação faz
-- um pedido em Gestão → Membros → Gerir → Conta, e no Painel da criança aparece
-- o cartão para o adulto criar a conta dele. O email passa para o adulto; a
-- criança fica na família dele, com o XP, o Gold e o histórico intactos.
--
-- Um pedido por criança. A linha apaga-se quando a conta é criada ou quando a
-- coordenação cancela. Só as ações do servidor (service role) leem e escrevem.
--
-- Precisa da -club-families e da -cofre-quotas. Pode correr-se mais do que uma vez.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.parent_account_requests (
  -- A criança que está a usar o email do pai ou da mãe.
  user_id       uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- O adulto fica isento de quotas (não participa como desbravador).
  quota_exempt  boolean NOT NULL DEFAULT true,
  requested_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.parent_account_requests ENABLE ROW LEVEL SECURITY;
-- Sem políticas de propósito: o browser não lê nem escreve aqui diretamente.
REVOKE ALL ON public.parent_account_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.parent_account_requests TO service_role;
