-- ============================================
-- COFRE — MANDATOS DA COORDENAÇÃO (assinaturas do relatório)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-cofre.sql. Idempotente: corre-se inteira
-- no SQL Editor e pode voltar a correr-se. Decisões de 2026-12-10.
--
-- O site só sabe se alguém é desbravador, dirigente ou coordenador, e não
-- guarda quando o deixou de ser. Para o relatório do Cofre ter as assinaturas
-- de quem estava em funções NESSA ALTURA, guarda-se cada mandato:
-- pessoa, função (Diretor, Tesoureiro, ...), desde e até.
--
--  - profile_id é opcional: dá para registar quem já saiu ou não tem conta.
--    O nome fica guardado (person_name) e é o que se imprime.
--  - ends_on vazio = ainda em funções.
--  - Só a coordenação real lê e escreve (como o resto do Cofre). A gestão
--    grava diretamente na tabela; a RLS é que decide.
-- ============================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.club_mandates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  person_name text NOT NULL CHECK (length(btrim(person_name)) BETWEEN 1 AND 120),
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 60),
  starts_on   date NOT NULL,
  ends_on     date,
  created_by  uuid DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT club_mandates_dates_check CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS club_mandates_period_idx ON public.club_mandates(starts_on, ends_on);

ALTER TABLE public.club_mandates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Cofre: coordenação real lê mandatos" ON public.club_mandates;
CREATE POLICY "Cofre: coordenação real lê mandatos" ON public.club_mandates
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');

DROP POLICY IF EXISTS "Cofre: coordenação real cria mandatos" ON public.club_mandates;
CREATE POLICY "Cofre: coordenação real cria mandatos" ON public.club_mandates
  FOR INSERT WITH CHECK (public.get_my_real_role() = 'coordenador' AND created_by = auth.uid());

DROP POLICY IF EXISTS "Cofre: coordenação real altera mandatos" ON public.club_mandates;
CREATE POLICY "Cofre: coordenação real altera mandatos" ON public.club_mandates
  FOR UPDATE USING (public.get_my_real_role() = 'coordenador')
  WITH CHECK (public.get_my_real_role() = 'coordenador');

DROP POLICY IF EXISTS "Cofre: coordenação real apaga mandatos" ON public.club_mandates;
CREATE POLICY "Cofre: coordenação real apaga mandatos" ON public.club_mandates
  FOR DELETE USING (public.get_my_real_role() = 'coordenador');

REVOKE ALL ON public.club_mandates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.club_mandates TO authenticated;
GRANT ALL ON public.club_mandates TO service_role;

COMMIT;
