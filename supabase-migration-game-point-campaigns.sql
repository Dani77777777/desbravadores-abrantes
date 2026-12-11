-- ============================================
-- CAMPANHAS DE PONTOS EM FILA
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-game-points-multiplier.sql (e antes do
-- deploy). Idempotente: corre-se inteira no SQL Editor e pode voltar a
-- correr-se. Decisão de 2026-12-11.
--
-- Até aqui cada jogo tinha UMA campanha de pontos multiplicados, guardada nas
-- colunas points_multiplier / multiplier_starts_at / multiplier_ends_at de
-- game_settings: programar uma nova apagava a que estava a decorrer.
-- Agora cada campanha é uma linha de game_point_campaigns e podem ficar várias
-- em fila no mesmo jogo:
--
--   • cada campanha tem multiplicador (×1,5 a ×10), início e fim;
--   • se duas se sobrepuserem, vale a MAIOR (não se somam);
--   • terminar uma que já começou fecha-a agora (fica no histórico);
--     cancelar uma que ainda não começou apaga-a.
--
-- As colunas antigas de game_settings ficam (não se apagam), mas deixam de
-- contar: a campanha que lá estivesse é copiada para a tabela nova e as
-- colunas voltam a 1 / NULL.
-- ============================================

BEGIN;

-- 1. TABELA -------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.game_point_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id text NOT NULL,
  multiplier numeric(4,2) NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT game_point_campaigns_multiplier_range CHECK (multiplier > 1 AND multiplier <= 10),
  CONSTRAINT game_point_campaigns_window CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS game_point_campaigns_game_ends_idx
  ON public.game_point_campaigns (game_id, ends_at);

ALTER TABLE public.game_point_campaigns ENABLE ROW LEVEL SECURITY;

-- Toda a gente vê (o Centro de Jogos e a página inicial mostram as campanhas).
DROP POLICY IF EXISTS "Anyone can view point campaigns" ON public.game_point_campaigns;
CREATE POLICY "Anyone can view point campaigns" ON public.game_point_campaigns
  FOR SELECT USING (true);

-- Só a coordenação cria, termina ou cancela (o mesmo critério de game_settings).
DROP POLICY IF EXISTS "Coordinators can insert point campaigns" ON public.game_point_campaigns;
CREATE POLICY "Coordinators can insert point campaigns" ON public.game_point_campaigns
  FOR INSERT WITH CHECK (public.get_my_role() = 'coordenador');

DROP POLICY IF EXISTS "Coordinators can update point campaigns" ON public.game_point_campaigns;
CREATE POLICY "Coordinators can update point campaigns" ON public.game_point_campaigns
  FOR UPDATE USING (public.get_my_role() = 'coordenador')
  WITH CHECK (public.get_my_role() = 'coordenador');

DROP POLICY IF EXISTS "Coordinators can delete point campaigns" ON public.game_point_campaigns;
CREATE POLICY "Coordinators can delete point campaigns" ON public.game_point_campaigns
  FOR DELETE USING (public.get_my_role() = 'coordenador');

GRANT SELECT ON public.game_point_campaigns TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.game_point_campaigns TO authenticated;
GRANT ALL ON public.game_point_campaigns TO service_role;


-- 2. A CAMPANHA ANTIGA PASSA PARA A TABELA ------------------------------------
-- Só as que ainda não acabaram. Depois as colunas antigas voltam ao normal,
-- por isso voltar a correr isto não duplica nada.

INSERT INTO public.game_point_campaigns (game_id, multiplier, starts_at, ends_at, created_by)
SELECT gs.game_id,
       gs.points_multiplier,
       COALESCE(gs.multiplier_starts_at, now()),
       gs.multiplier_ends_at,
       (SELECT p.id FROM public.profiles p WHERE p.id = gs.updated_by)
FROM public.game_settings gs
WHERE gs.points_multiplier > 1
  AND gs.multiplier_ends_at IS NOT NULL
  AND gs.multiplier_ends_at > now()
  AND gs.multiplier_ends_at > COALESCE(gs.multiplier_starts_at, now());

UPDATE public.game_settings
SET points_multiplier = 1, multiplier_starts_at = NULL, multiplier_ends_at = NULL
WHERE points_multiplier <> 1 OR multiplier_starts_at IS NOT NULL OR multiplier_ends_at IS NOT NULL;

COMMENT ON COLUMN public.game_settings.points_multiplier IS
  'Obsoleta desde 2026-12-11: as campanhas vivem em game_point_campaigns.';


-- 3. O QUE MULTIPLICA OS PONTOS AGORA ------------------------------------------
-- Mesma assinatura de sempre: as RPCs de prémios (Vantur, VanaTrilha,
-- VanaCódigo, VanaSentinela, VanaArca) não mudam. Sobreposição → vale a maior.

CREATE OR REPLACE FUNCTION public.game_points_multiplier(p_game_id text)
RETURNS numeric
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT max(c.multiplier)
    FROM public.game_point_campaigns c
    WHERE c.game_id = p_game_id
      AND c.starts_at <= now()
      AND c.ends_at > now()
  ), 1);
$$;

GRANT EXECUTE ON FUNCTION public.game_points_multiplier(text) TO anon, authenticated;

COMMIT;


-- 4. CONFIRMAÇÃO ---------------------------------------------------------------

SELECT game_id, multiplier, starts_at, ends_at,
       public.game_points_multiplier(game_id) AS multiplier_agora
FROM public.game_point_campaigns
WHERE ends_at > now()
ORDER BY game_id, starts_at;
