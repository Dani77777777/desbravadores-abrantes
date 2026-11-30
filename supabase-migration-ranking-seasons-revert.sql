-- ============================================
-- DESFAZER: supabase-migration-ranking-seasons.sql
-- ============================================
-- Volta tudo ao que era antes das épocas:
--   • os rankings voltam a ler o XP TOTAL;
--   • os triggers dos totais e a Auditoria voltam às versões anteriores;
--   • o reset antigo da Auditoria volta a poder ser chamado.
--
-- ATENÇÃO: APAGA o histórico das épocas (ranking_seasons, ranking_season_history,
-- incluindo os destaques da retrospetiva) e a coluna profiles.season_xp. Se já
-- houver épocas fechadas, guarda-as antes, por exemplo:
--   SELECT * FROM public.ranking_season_history;   → exportar em CSV
--   SELECT year, highlights FROM public.ranking_seasons;
--
-- O points_log nunca foi tocado pelas épocas, por isso o XP total, o Gold e os
-- níveis ficam exatamente iguais.
-- Corre este ficheiro inteiro no SQL Editor do Supabase.
-- ============================================

-- 1. pg_cron
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'ranking-season-reset';
  END IF;
END $$;


-- 2. Rankings com o XP total (a vista perde a coluna season_xp: tem de ser recriada).
DROP VIEW IF EXISTS public.leaderboard;
CREATE VIEW public.leaderboard AS
SELECT
    id,
    full_name,
    avatar_url,
    CASE WHEN role = 'dirigente' THEN COALESCE(leadership_section, section) ELSE section END AS section,
    role,
    total_xp,
    current_gold,
    (total_xp + current_gold) as combined_score,
    is_invested
FROM public.profiles
WHERE role IN ('desbravador', 'dirigente')
  AND NOT public.is_hidden_from_ranking(full_name)
ORDER BY total_xp DESC;

COMMENT ON VIEW public.leaderboard IS 'Public view for the club leaderboard: desbravadores and dirigentes (not coordenadores), without test accounts or accounts that only have an email.';
GRANT SELECT ON public.leaderboard TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_leaderboard_at_date(target_date timestamp with time zone)
RETURNS TABLE (
  id uuid,
  full_name text,
  avatar_url text,
  section app_section,
  role app_role,
  is_invested boolean,
  total_xp bigint,
  current_gold bigint
)
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END,
    p.role,
    p.is_invested,
    COALESCE(SUM(pl.amount_xp), 0)::bigint AS total_xp,
    COALESCE(SUM(pl.amount_gold), 0)::bigint AS current_gold
  FROM public.profiles p
  LEFT JOIN public.points_log pl ON p.id = pl.target_user_id AND pl.created_at <= target_date
  WHERE p.role IN ('desbravador', 'dirigente')
    AND NOT public.is_hidden_from_ranking(p.full_name)
  GROUP BY p.id, p.full_name, p.avatar_url, p.section, p.leadership_section, p.role, p.is_invested;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_leaderboard_at_date(timestamp with time zone) TO authenticated;


-- 3. Triggers dos totais e Auditoria (versões anteriores)
CREATE OR REPLACE FUNCTION public.update_profile_totals()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  uid uuid;
BEGIN
  IF (TG_OP = 'DELETE') THEN
    uid := OLD.target_user_id;
  ELSE
    uid := NEW.target_user_id;
  END IF;

  UPDATE public.profiles
  SET
    total_xp = COALESCE((SELECT SUM(amount_xp) FROM public.points_log WHERE target_user_id = uid), 0),
    current_gold = COALESCE((SELECT SUM(amount_gold) FROM public.points_log WHERE target_user_id = uid), 0),
    updated_at = now()
  WHERE id = uid;

  IF (TG_OP = 'UPDATE' AND OLD.target_user_id IS DISTINCT FROM NEW.target_user_id) THEN
    UPDATE public.profiles
    SET
      total_xp = COALESCE((SELECT SUM(amount_xp) FROM public.points_log WHERE target_user_id = OLD.target_user_id), 0),
      current_gold = COALESCE((SELECT SUM(amount_gold) FROM public.points_log WHERE target_user_id = OLD.target_user_id), 0),
      updated_at = now()
    WHERE id = OLD.target_user_id;
  END IF;

  IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_point_totals()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_xp integer;
  v_gold integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.total_xp IS NOT DISTINCT FROM OLD.total_xp
     AND NEW.current_gold IS NOT DISTINCT FROM OLD.current_gold THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(amount_xp), 0), COALESCE(SUM(amount_gold), 0)
    INTO v_xp, v_gold
    FROM public.points_log WHERE target_user_id = NEW.id;

  IF TG_OP = 'INSERT' THEN
    NEW.total_xp := v_xp;
    NEW.current_gold := v_gold;
    RETURN NEW;
  END IF;

  IF NEW.total_xp IS DISTINCT FROM v_xp OR NEW.current_gold IS DISTINCT FROM v_gold THEN
    RAISE EXCEPTION 'Os totais de XP e Ouro só podem mudar através do histórico de pontos.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_points_mismatches()
RETURNS TABLE (user_id uuid, full_name text, total_xp integer, current_gold integer, log_xp integer, log_gold integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.total_xp, p.current_gold, s.xp::int, s.gold::int
  FROM public.profiles p
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(amount_xp), 0) AS xp, COALESCE(SUM(amount_gold), 0) AS gold
    FROM public.points_log WHERE target_user_id = p.id
  ) s
  WHERE (auth.uid() IS NULL OR public.get_my_real_role() = 'coordenador')
    AND (p.total_xp <> s.xp OR p.current_gold <> s.gold)
  ORDER BY p.full_name;
$$;

CREATE OR REPLACE FUNCTION public.audit_fix_totals() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_count int := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Apenas a coordenação pode corrigir totais.';
  END IF;

  FOR r IN SELECT * FROM public.audit_points_mismatches() LOOP
    INSERT INTO public.points_audit_events (action, target_user_id, target_name, performed_by, performed_by_name, old_xp, old_gold, new_xp, new_gold, description)
    VALUES ('TOTALS_FIX', r.user_id, r.full_name, auth.uid(), (SELECT full_name FROM public.profiles WHERE id = auth.uid()),
            r.total_xp, r.current_gold, r.log_xp, r.log_gold,
            'Totais do perfil não batiam com o histórico de pontos');
    UPDATE public.profiles SET total_xp = r.log_xp, current_gold = r.log_gold WHERE id = r.user_id;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;
GRANT EXECUTE ON FUNCTION public.audit_points_mismatches() TO authenticated;
GRANT EXECUTE ON FUNCTION public.audit_fix_totals() TO authenticated;


-- 4. Funções, tabelas e coluna das épocas
DROP FUNCTION IF EXISTS public.ranking_season_retrospective(integer);
DROP FUNCTION IF EXISTS public.ranking_close_season_now(integer, text);
DROP FUNCTION IF EXISTS public.ranking_preview_season();
DROP FUNCTION IF EXISTS public.ranking_set_next_reset(timestamptz);
DROP FUNCTION IF EXISTS public.ranking_process_season_reset();
DROP FUNCTION IF EXISTS public.ranking_close_season_internal(integer, timestamptz, uuid, boolean);
DROP FUNCTION IF EXISTS public.ranking_season_highlights(timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.ranking_game_label(text);
DROP FUNCTION IF EXISTS public.ranking_person_json(uuid);
DROP FUNCTION IF EXISTS public.ranking_season_standings(timestamptz, timestamptz);

DROP TABLE IF EXISTS public.ranking_season_history;
DROP TABLE IF EXISTS public.ranking_seasons;

-- ranking_season_start() já não é usada pelos triggers (passo 3).
DROP FUNCTION IF EXISTS public.ranking_season_start();
DROP TABLE IF EXISTS public.ranking_season_settings;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS season_xp;


-- 5. O reset antigo volta a poder ser usado
DO $$
BEGIN
  IF to_regprocedure('public.reset_all_points(text, boolean, boolean, text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.reset_all_points(text, boolean, boolean, text) TO authenticated;
  END IF;
  IF to_regprocedure('public.preview_points_reset()') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.preview_points_reset() TO authenticated;
  END IF;
END $$;
