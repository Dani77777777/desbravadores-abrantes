-- ============================================
-- ÉPOCAS DO RANKING: XP da época, histórico, reset anual e destaques
-- ============================================
-- Como funciona:
--   • Época = ano civil. O XP TOTAL nunca é tocado (dá o nível e os artigos da loja
--     com nível mínimo). Os rankings passam a ler um contador separado,
--     `profiles.season_xp`: a soma do XP do `points_log` desde o início da época.
--     É recalculado pelo mesmo trigger que já mantém o total_xp e o current_gold, e
--     protegido pelo mesmo `protect_point_totals`.
--   • A época atual (a deste ficheiro) conta "desde sempre": ao correr esta migração
--     season_xp = total_xp e o ranking não muda nada até ao primeiro fecho.
--   • Ranking XP = XP da época · Top Global = XP da época + Gold atual ·
--     Ranking Gold = Gold atual (o Gold nunca é posto a zero).
--   • Fecho da época (`ranking_close_season_internal`), numa só transação:
--       1. calcula os destaques (JSON) para a retrospetiva;
--       2. guarda o retrato final em `ranking_season_history` (só quem teve XP na
--          época, com as regras do ranking: desbravadores e dirigentes, sem contas
--          de teste nem contas só com email);
--       3. avança a época e recalcula o season_xp de todos (fica 0 para quem não
--          ganhou nada desde a fronteira).
--     NÃO escreve nada no points_log: Gold, compras, níveis e XP total ficam iguais.
--     Se alguma coisa falhar, nada fica gravado. Correr duas vezes para o mesmo ano
--     não faz nada (chave primária `ranking_seasons.year` + verificação do ano).
--   • A fronteira é a data/hora marcada (`next_reset_at`), não o momento em que a
--     função corre: pontos ganhos entre as 00:00 e a execução do pg_cron (até
--     5 minutos depois) já contam para a época nova.
--   • Agendamento como no VanaArca: pg_cron a cada 5 minutos chama
--     `ranking_process_season_reset()`, que decide se já é hora. Sem pg_cron, abrir
--     /leaderboard ou a Gestão chama a mesma função.
--   • O reset antigo da Auditoria (`reset_all_points`, que punha a 0 o XP total e o
--     Gold) deixa de poder ser chamado pela aplicação. As tabelas `points_seasons` /
--     `points_season_standings` ficam como estão.
--
-- Requer: supabase-migration-ranking-hide-tests.sql e
--         supabase-migration-points-security-audit.sql (já corridos).
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- Para desfazer: supabase-migration-ranking-seasons-revert.sql (depois do -gold-revert, se o
-- supabase-migration-ranking-seasons-gold.sql já tiver sido corrido).
-- ============================================


-- 0. Se o Gold da época já existe, este ficheiro já não deve ser corrido sozinho:
--    voltava a pôr as funções na versão sem Gold da época. Corre o -gold.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'season_gold') THEN
    RAISE EXCEPTION 'Já correste supabase-migration-ranking-seasons-gold.sql: não voltes a correr este ficheiro (corre o -gold, que já inclui tudo o que mudou).';
  END IF;
END $$;


-- 1. DEFINIÇÕES (uma linha) ------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ranking_season_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  current_year integer NOT NULL,                 -- ano da época aberta
  season_started_at timestamptz,                 -- NULL = desde sempre (primeira época)
  next_reset_at timestamptz NOT NULL,            -- quando a época aberta fecha
  updated_at timestamptz,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

INSERT INTO public.ranking_season_settings (id, current_year, season_started_at, next_reset_at)
VALUES (
  1,
  EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int,
  NULL,
  make_date(EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int + 1, 1, 1)::timestamp AT TIME ZONE 'Europe/Lisbon'
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.ranking_season_settings ENABLE ROW LEVEL SECURITY;
-- A data do próximo reset não é segredo (o /leaderboard pode mostrá-la).
DROP POLICY IF EXISTS "ranking_season_settings_select" ON public.ranking_season_settings;
CREATE POLICY "ranking_season_settings_select" ON public.ranking_season_settings
  FOR SELECT USING (true);
-- Sem políticas de escrita: só pelas funções abaixo.

-- Início da época aberta ('-infinity' na primeira época).
CREATE OR REPLACE FUNCTION public.ranking_season_start()
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT season_started_at FROM public.ranking_season_settings WHERE id = 1),
    '-infinity'::timestamptz
  );
$$;


-- 2. HISTÓRICO ------------------------------------------------------------------

-- Uma linha por época fechada. Os destaques (JSON) só a coordenação real os lê,
-- pela função ranking_season_retrospective(); o resto é público (seletor de ano).
CREATE TABLE IF NOT EXISTS public.ranking_seasons (
  year integer PRIMARY KEY,
  started_at timestamptz,                        -- NULL = desde sempre
  ended_at timestamptz NOT NULL,                 -- fronteira (exclusiva)
  closed_at timestamptz NOT NULL DEFAULT now(),  -- quando a função correu
  closed_by uuid,                                -- NULL = automático (pg_cron)
  manual boolean NOT NULL DEFAULT false,
  members_count integer NOT NULL DEFAULT 0,
  highlights jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Retrato final: uma linha por membro que teve XP na época.
CREATE TABLE IF NOT EXISTS public.ranking_season_history (
  year integer NOT NULL REFERENCES public.ranking_seasons(year) ON DELETE CASCADE,
  user_id uuid NOT NULL,          -- sem FK: o histórico sobrevive a contas apagadas
  full_name text,
  avatar_url text,
  role text NOT NULL,             -- desbravador / dirigente (cargo real)
  section text,                   -- classe (dos dirigentes: a que lideram)
  season_xp integer NOT NULL,     -- XP da época
  gold integer NOT NULL,          -- Gold no fim da época
  score integer NOT NULL,         -- Top Global = season_xp + gold
  rank_global integer NOT NULL,   -- posição no Top Global
  rank_xp integer NOT NULL,       -- posição no Ranking XP
  snapshot_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (year, user_id)
);

CREATE INDEX IF NOT EXISTS idx_ranking_season_history_year_rank
  ON public.ranking_season_history (year, rank_global);

ALTER TABLE public.ranking_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ranking_season_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ranking_seasons_select" ON public.ranking_seasons;
CREATE POLICY "ranking_seasons_select" ON public.ranking_seasons FOR SELECT USING (true);
DROP POLICY IF EXISTS "ranking_season_history_select" ON public.ranking_season_history;
CREATE POLICY "ranking_season_history_select" ON public.ranking_season_history FOR SELECT USING (true);

-- O histórico é público como o ranking; os destaques não (coluna fechada).
REVOKE ALL ON public.ranking_seasons FROM anon, authenticated;
GRANT SELECT (year, started_at, ended_at, closed_at, manual, members_count) ON public.ranking_seasons TO anon, authenticated;
REVOKE ALL ON public.ranking_season_history FROM anon, authenticated;
GRANT SELECT ON public.ranking_season_history TO anon, authenticated;
REVOKE ALL ON public.ranking_season_settings FROM anon, authenticated;
GRANT SELECT ON public.ranking_season_settings TO anon, authenticated;
GRANT ALL ON public.ranking_season_settings, public.ranking_seasons, public.ranking_season_history TO service_role;


-- 3. XP DA ÉPOCA NO PERFIL --------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS season_xp integer NOT NULL DEFAULT 0;

-- O trigger do points_log passa a recalcular também o season_xp.
CREATE OR REPLACE FUNCTION public.update_profile_totals()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid;
  v_start timestamptz := public.ranking_season_start();
BEGIN
  IF (TG_OP = 'DELETE') THEN
    uid := OLD.target_user_id;
  ELSE
    uid := NEW.target_user_id;
  END IF;

  -- Recalcular totais a partir do histórico real
  UPDATE public.profiles p
  SET total_xp = s.xp, current_gold = s.gold, season_xp = s.season, updated_at = now()
  FROM (
    SELECT COALESCE(SUM(amount_xp), 0)::int AS xp,
           COALESCE(SUM(amount_gold), 0)::int AS gold,
           COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= v_start), 0)::int AS season
    FROM public.points_log WHERE target_user_id = uid
  ) s
  WHERE p.id = uid;

  -- Se o target_user_id mudou num UPDATE (raro), atualizar também o utilizador antigo
  IF (TG_OP = 'UPDATE' AND OLD.target_user_id IS DISTINCT FROM NEW.target_user_id) THEN
    UPDATE public.profiles p
    SET total_xp = s.xp, current_gold = s.gold, season_xp = s.season, updated_at = now()
    FROM (
      SELECT COALESCE(SUM(amount_xp), 0)::int AS xp,
             COALESCE(SUM(amount_gold), 0)::int AS gold,
             COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= v_start), 0)::int AS season
      FROM public.points_log WHERE target_user_id = OLD.target_user_id
    ) s
    WHERE p.id = OLD.target_user_id;
  END IF;

  IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

-- O season_xp fica protegido como os outros totais: só pode ter o valor do histórico.
CREATE OR REPLACE FUNCTION public.protect_point_totals()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_xp integer;
  v_gold integer;
  v_season integer;
BEGIN
  -- SQL Editor / service role: sem restrições.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.total_xp IS NOT DISTINCT FROM OLD.total_xp
     AND NEW.current_gold IS NOT DISTINCT FROM OLD.current_gold
     AND NEW.season_xp IS NOT DISTINCT FROM OLD.season_xp THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(amount_xp), 0),
         COALESCE(SUM(amount_gold), 0),
         COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= public.ranking_season_start()), 0)
    INTO v_xp, v_gold, v_season
    FROM public.points_log WHERE target_user_id = NEW.id;

  IF TG_OP = 'INSERT' THEN
    -- Perfil novo começa com os totais do histórico (normalmente 0).
    NEW.total_xp := v_xp;
    NEW.current_gold := v_gold;
    NEW.season_xp := v_season;
    RETURN NEW;
  END IF;

  -- O recálculo feito pelo trigger do points_log dá sempre exatamente estes valores.
  IF NEW.total_xp IS DISTINCT FROM v_xp
     OR NEW.current_gold IS DISTINCT FROM v_gold
     OR NEW.season_xp IS DISTINCT FROM v_season THEN
    RAISE EXCEPTION 'Os totais de XP e Ouro só podem mudar através do histórico de pontos.';
  END IF;

  RETURN NEW;
END;
$$;

-- A Auditoria também deteta e corrige o season_xp (mesmo tipo de retorno).
CREATE OR REPLACE FUNCTION public.audit_points_mismatches()
RETURNS TABLE (user_id uuid, full_name text, total_xp integer, current_gold integer, log_xp integer, log_gold integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.total_xp, p.current_gold, s.xp::int, s.gold::int
  FROM public.profiles p
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(amount_xp), 0) AS xp, COALESCE(SUM(amount_gold), 0) AS gold,
           COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= public.ranking_season_start()), 0) AS season
    FROM public.points_log WHERE target_user_id = p.id
  ) s
  WHERE (auth.uid() IS NULL OR public.get_my_real_role() = 'coordenador')
    AND (p.total_xp <> s.xp OR p.current_gold <> s.gold OR p.season_xp <> s.season)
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
    UPDATE public.profiles
       SET total_xp = r.log_xp,
           current_gold = r.log_gold,
           season_xp = COALESCE((SELECT SUM(amount_xp) FROM public.points_log
                                  WHERE target_user_id = r.user_id
                                    AND created_at >= public.ranking_season_start()), 0)
     WHERE id = r.user_id;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.audit_points_mismatches() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.audit_fix_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_points_mismatches() TO authenticated;
GRANT EXECUTE ON FUNCTION public.audit_fix_totals() TO authenticated;

-- Preenchimento inicial (a primeira época conta desde sempre → igual ao total_xp).
UPDATE public.profiles p
   SET season_xp = s.season
  FROM (
    SELECT p2.id,
           COALESCE(SUM(pl.amount_xp) FILTER (WHERE pl.created_at >= public.ranking_season_start()), 0)::int AS season
      FROM public.profiles p2
      LEFT JOIN public.points_log pl ON pl.target_user_id = p2.id
     GROUP BY p2.id
  ) s
 WHERE s.id = p.id
   AND p.season_xp IS DISTINCT FROM s.season;


-- 4. RANKINGS A LER O XP DA ÉPOCA ------------------------------------------------

-- Mesmas colunas de antes (total_xp continua lá) + season_xp no fim.
-- combined_score (Top Global) passa a ser XP da época + Gold.
CREATE OR REPLACE VIEW public.leaderboard AS
SELECT
    id,
    full_name,
    avatar_url,
    CASE WHEN role = 'dirigente' THEN COALESCE(leadership_section, section) ELSE section END AS section,
    role,
    total_xp,
    current_gold,
    (season_xp + current_gold) as combined_score,
    is_invested,
    season_xp
FROM public.profiles
WHERE role IN ('desbravador', 'dirigente')
  AND NOT public.is_hidden_from_ranking(full_name)
ORDER BY season_xp DESC;

COMMENT ON VIEW public.leaderboard IS 'Public view for the club leaderboard: desbravadores and dirigentes (not coordenadores), without test accounts or accounts that only have an email. Rankings use season_xp (XP of the current season); total_xp is the lifetime XP (levels).';

-- Ecrã do Clube: a coluna total_xp passa a ser o XP da ÉPOCA até à data pedida
-- (mesmo tipo de retorno, por isso o ecrã não muda). O Gold continua a ser o saldo.
CREATE OR REPLACE FUNCTION public.get_leaderboard_at_date(target_date timestamp with time zone)
RETURNS TABLE (
  id uuid,
  full_name text,
  avatar_url text,
  section public.app_section,
  role public.app_role,
  is_invested boolean,
  total_xp bigint,
  current_gold bigint
)
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public AS $$
DECLARE
  v_start timestamptz := public.ranking_season_start();
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END,
    p.role,
    p.is_invested,
    COALESCE(SUM(pl.amount_xp) FILTER (WHERE pl.created_at >= v_start), 0)::bigint AS total_xp,
    COALESCE(SUM(pl.amount_gold), 0)::bigint AS current_gold
  FROM public.profiles p
  LEFT JOIN public.points_log pl ON p.id = pl.target_user_id AND pl.created_at <= target_date
  WHERE p.role IN ('desbravador', 'dirigente')
    AND NOT public.is_hidden_from_ranking(p.full_name)
  GROUP BY p.id, p.full_name, p.avatar_url, p.section, p.leadership_section, p.role, p.is_invested;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_leaderboard_at_date(timestamp with time zone) TO authenticated;


-- 5. CLASSIFICAÇÃO DE UM PERÍODO (uso interno) ------------------------------------
-- XP ganho em [p_start, p_end), Gold no fim (p_end) e posições. Só quem teve XP
-- na época (> 0), com as regras do ranking. Empates partilham a posição.

CREATE OR REPLACE FUNCTION public.ranking_season_standings(p_start timestamptz, p_end timestamptz)
RETURNS TABLE (
  user_id uuid, full_name text, avatar_url text, role text, section text,
  season_xp integer, gold integer, score integer, rank_global integer, rank_xp integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT p.id, p.full_name, p.avatar_url, p.role::text AS role,
           (CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END)::text AS section,
           COALESCE(SUM(pl.amount_xp) FILTER (WHERE pl.created_at >= p_start), 0)::int AS season_xp,
           COALESCE(SUM(pl.amount_gold), 0)::int AS gold
      FROM public.profiles p
      LEFT JOIN public.points_log pl ON pl.target_user_id = p.id AND pl.created_at < p_end
     WHERE p.role IN ('desbravador', 'dirigente')
       AND NOT public.is_hidden_from_ranking(p.full_name)
     GROUP BY p.id
  )
  SELECT b.id, b.full_name, b.avatar_url, b.role, b.section,
         b.season_xp, b.gold, (b.season_xp + b.gold) AS score,
         rank() OVER (ORDER BY b.season_xp + b.gold DESC)::int,
         rank() OVER (ORDER BY b.season_xp DESC)::int
    FROM base b
   WHERE b.season_xp > 0;
$$;

-- Pessoa em JSON (nome e foto atuais) para os destaques.
CREATE OR REPLACE FUNCTION public.ranking_person_json(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'user_id', p.id,
    'name', p.full_name,
    'avatar_url', p.avatar_url,
    'role', p.role,
    'section', CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END
  )
  FROM public.profiles p WHERE p.id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.ranking_game_label(p_game text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_game
    WHEN 'vantur' THEN 'VANTUR'
    WHEN 'vana-codigo' THEN 'VanaCódigo'
    WHEN 'vana-trilha' THEN 'VanaTrilha'
    WHEN 'vana-sentinela' THEN 'VanaSentinela'
    WHEN 'vana-arca' THEN 'VanaArca'
    WHEN 'vana-quest' THEN 'VanaQuest'
    WHEN 'vana-espada' THEN 'VanaEspada'
    WHEN 'vana-words' THEN 'VanaWords'
    WHEN 'vana-sketch' THEN 'VanaSketch'
    WHEN 'vana-camp' THEN 'VanaCamp'
    WHEN 'vana-coro' THEN 'VanaCoro'
    ELSE p_game
  END;
$$;


-- 6. DESTAQUES DA ÉPOCA (uso interno) ----------------------------------------------
-- Tudo o que a retrospetiva precisa, num JSON. Calculado no fecho (fica guardado,
-- mesmo que os dados dos jogos venham a ser apagados) e na pré-visualização.
-- Só entram membros que aparecem no ranking (sem coordenadores, contas de teste,
-- convidados nem bots). Cada bloco só corre se a tabela existir.
--
-- Partidas:
--   • a solo (game_plays: uma linha por jogo, membro, modo e dia de Lisboa):
--     1 partida por linha; VanaArca e VanaSentinela contam as partidas/rondas do dia
--     (attempts). game_plays só existe desde 1/10/2026 (VANTUR e VanaCódigo não
--     guardavam histórico antes disso).
--   • ao vivo: 1 partida por sessão terminada em que o membro jogou (sem sessões de teste).
-- Sequência dos diários: dias seguidos com pelo menos um de VANTUR, VanaCódigo,
-- VanaTrilha ou VanaSentinela.

CREATE OR REPLACE FUNCTION public.ranking_season_highlights(p_start timestamptz, p_end timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start_date date := (p_start AT TIME ZONE 'Europe/Lisbon')::date;
  v_end_date date := (p_end AT TIME ZONE 'Europe/Lisbon')::date;
  v_out jsonb;
  v_plays jsonb := '[]'::jsonb;   -- [{u, g, n}] partidas por membro e jogo
  v_tmp jsonb;
  v_members int;
  v_xp bigint := 0;
  v_gold bigint := 0;
  v_purchases int := 0;
  v_items int := 0;
  v_attend int := 0;
  v_events int := 0;
BEGIN
  v_out := jsonb_build_object(
    'generated_at', now(),
    'period', jsonb_build_object(
      'start', CASE WHEN isfinite(p_start) THEN p_start END,
      'end', p_end
    )
  );

  -- Classificação: top 10 (Top Global) e número de membros classificados.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'user_id', s.user_id, 'name', s.full_name, 'avatar_url', s.avatar_url,
           'role', s.role, 'section', s.section, 'season_xp', s.season_xp,
           'gold', s.gold, 'score', s.score, 'rank', s.rank_global
         ) ORDER BY s.rank_global, s.full_name), '[]'::jsonb)
    INTO v_tmp
    FROM (SELECT * FROM public.ranking_season_standings(p_start, p_end)
           ORDER BY rank_global, full_name LIMIT 10) s;
  SELECT count(*) INTO v_members FROM public.ranking_season_standings(p_start, p_end);
  v_out := v_out || jsonb_build_object('top', v_tmp, 'members_count', v_members);

  -- Melhor de cada classe (só desbravadores, pelo Top Global).
  SELECT COALESCE(jsonb_agg(t.x ORDER BY t.ord), '[]'::jsonb) INTO v_tmp
    FROM (
      SELECT DISTINCT ON (s.section)
             array_position(ARRAY['rebentos','ticoes','exploradores','companheiros','embaixadores'], s.section) AS ord,
             jsonb_build_object(
               'section', s.section, 'user_id', s.user_id, 'name', s.full_name,
               'avatar_url', s.avatar_url, 'score', s.score, 'season_xp', s.season_xp
             ) AS x
        FROM public.ranking_season_standings(p_start, p_end) s
       WHERE s.role = 'desbravador' AND s.section IS NOT NULL
       ORDER BY s.section, s.score DESC, s.full_name
    ) t;
  v_out := v_out || jsonb_build_object('best_by_section', v_tmp);

  -- Partidas a solo.
  IF to_regclass('public.game_plays') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', t.game_id, 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT gp.user_id, gp.game_id,
               SUM(CASE WHEN gp.game_id IN ('vana-arca', 'vana-sentinela')
                        THEN GREATEST(COALESCE(gp.attempts, 1), 0) ELSE 1 END)::int AS n
          FROM public.game_plays gp
         WHERE gp.play_date >= v_start_date AND gp.play_date < v_end_date
         GROUP BY gp.user_id, gp.game_id
      ) t;
  END IF;

  -- Partidas ao vivo (sessões terminadas, sem testes, convidados nem bots).
  IF to_regclass('public.vana_quest_participants') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', 'vana-quest', 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT qp.user_id, count(DISTINCT qs.id)::int AS n
          FROM public.vana_quest_participants qp
          JOIN public.vana_quest_sessions qs ON qs.id = qp.session_id
         WHERE qs.status = 'finished' AND qp.user_id IS NOT NULL AND NOT COALESCE(qp.is_guest, false)
           AND qs.created_at >= p_start AND qs.created_at < p_end
         GROUP BY qp.user_id
      ) t;
  END IF;

  IF to_regclass('public.vanaespada_players') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', 'vana-espada', 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT pl.user_id, count(DISTINCT se.id)::int AS n
          FROM public.vanaespada_players pl
          JOIN public.vanaespada_sessions se ON se.id = pl.session_id
         WHERE se.status = 'finished' AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_guest, false)
           AND se.created_at >= p_start AND se.created_at < p_end
         GROUP BY pl.user_id
      ) t;
  END IF;

  IF to_regclass('public.vanawords_players') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', 'vana-words', 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT pl.user_id, count(DISTINCT se.id)::int AS n
          FROM public.vanawords_players pl
          JOIN public.vanawords_sessions se ON se.id = pl.session_id
         WHERE se.status = 'finished' AND NOT se.is_test_session
           AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
           AND se.created_at >= p_start AND se.created_at < p_end
         GROUP BY pl.user_id
      ) t;
  END IF;

  IF to_regclass('public.vanasketch_players') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', 'vana-sketch', 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT pl.user_id, count(DISTINCT se.id)::int AS n
          FROM public.vanasketch_players pl
          JOIN public.vanasketch_sessions se ON se.id = pl.session_id
         WHERE se.status = 'finished' AND NOT se.is_test_session
           AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
           AND se.created_at >= p_start AND se.created_at < p_end
         GROUP BY pl.user_id
      ) t;
  END IF;

  IF to_regclass('public.vanacamp_players') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', 'vana-camp', 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT pl.user_id, count(DISTINCT se.id)::int AS n
          FROM public.vanacamp_players pl
          JOIN public.vanacamp_sessions se ON se.id = pl.session_id
         WHERE se.status = 'finished' AND NOT se.is_test_session
           AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
           AND se.created_at >= p_start AND se.created_at < p_end
         GROUP BY pl.user_id
      ) t;
  END IF;

  IF to_regclass('public.vanacoro_players') IS NOT NULL THEN
    SELECT v_plays || COALESCE(jsonb_agg(jsonb_build_object('u', t.user_id, 'g', 'vana-coro', 'n', t.n)), '[]'::jsonb)
      INTO v_plays
      FROM (
        SELECT pl.profile_id AS user_id, count(DISTINCT se.id)::int AS n
          FROM public.vanacoro_players pl
          JOIN public.vanacoro_sessions se ON se.id = pl.session_id
         WHERE se.status = 'finished' AND NOT se.is_test_session
           AND pl.profile_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
           AND se.created_at >= p_start AND se.created_at < p_end
         GROUP BY pl.profile_id
      ) t;
  END IF;

  -- Partidas por jogo: total, jogadores e quem jogou mais. E quem jogou mais no total.
  WITH x AS (
    SELECT r.u, r.g, r.n FROM jsonb_to_recordset(v_plays) AS r(u uuid, g text, n int)
  ),
  e AS (
    SELECT x.u, x.g, SUM(x.n)::int AS n, p.full_name
      FROM x JOIN public.profiles p ON p.id = x.u
     WHERE p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
     GROUP BY x.u, x.g, p.full_name
     HAVING SUM(x.n) > 0
  ),
  tot AS (
    SELECT e.g, SUM(e.n)::int AS total, count(*)::int AS players FROM e GROUP BY e.g
  ),
  best AS (
    SELECT DISTINCT ON (e.g) e.g, e.u, e.n FROM e ORDER BY e.g, e.n DESC, e.full_name
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'game_id', tot.g,
           'label', public.ranking_game_label(tot.g),
           'kind', CASE WHEN tot.g IN ('vantur','vana-codigo','vana-trilha','vana-sentinela','vana-arca') THEN 'solo' ELSE 'live' END,
           'plays', tot.total,
           'players', tot.players,
           'top', public.ranking_person_json(best.u) || jsonb_build_object('count', best.n)
         ) ORDER BY tot.total DESC, tot.g), '[]'::jsonb)
    INTO v_tmp
    FROM tot JOIN best ON best.g = tot.g;
  v_out := v_out || jsonb_build_object('games', v_tmp);

  WITH x AS (
    SELECT r.u, r.n FROM jsonb_to_recordset(v_plays) AS r(u uuid, g text, n int)
  ),
  e AS (
    SELECT x.u, SUM(x.n)::int AS n, p.full_name
      FROM x JOIN public.profiles p ON p.id = x.u
     WHERE p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
     GROUP BY x.u, p.full_name
  )
  SELECT jsonb_build_object(
           'top', (SELECT public.ranking_person_json(e.u) || jsonb_build_object('count', e.n)
                     FROM e WHERE e.n > 0 ORDER BY e.n DESC, e.full_name LIMIT 1),
           'total', COALESCE((SELECT SUM(e.n) FROM e), 0)
         )
    INTO v_tmp;
  v_out := v_out || jsonb_build_object('most_plays', v_tmp -> 'top', 'total_plays', v_tmp -> 'total');

  -- Maior sequência de dias seguidos nos diários.
  v_tmp := NULL;
  IF to_regclass('public.game_plays') IS NOT NULL THEN
    WITH d AS (
      SELECT DISTINCT gp.user_id AS u, gp.play_date AS d
        FROM public.game_plays gp
        JOIN public.profiles p ON p.id = gp.user_id
       WHERE gp.game_id IN ('vantur', 'vana-codigo', 'vana-trilha', 'vana-sentinela')
         AND gp.play_date >= v_start_date AND gp.play_date < v_end_date
         AND p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
    ),
    g AS (
      SELECT d.u, d.d, d.d - (row_number() OVER (PARTITION BY d.u ORDER BY d.d))::int AS grp FROM d
    ),
    s AS (
      SELECT g.u, count(*)::int AS len, min(g.d) AS first_day, max(g.d) AS last_day FROM g GROUP BY g.u, g.grp
    )
    SELECT public.ranking_person_json(s.u)
           || jsonb_build_object('days', s.len, 'from', s.first_day, 'to', s.last_day)
      INTO v_tmp
      FROM s JOIN public.profiles p ON p.id = s.u
     ORDER BY s.len DESC, s.last_day ASC, p.full_name
     LIMIT 1;
  END IF;
  v_out := v_out || jsonb_build_object('daily_streak', v_tmp);

  -- Mais Perguntas da Semana respondidas (VanaCoro, recolha).
  v_tmp := NULL;
  IF to_regclass('public.vanacoro_answers') IS NOT NULL THEN
    WITH a AS (
      SELECT a.profile_id AS u, count(DISTINCT a.question_id)::int AS n
        FROM public.vanacoro_answers a
        JOIN public.profiles p ON p.id = a.profile_id
       WHERE a.created_at >= p_start AND a.created_at < p_end
         AND p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
       GROUP BY a.profile_id
    )
    SELECT public.ranking_person_json(a.u)
           || jsonb_build_object(
                'count', a.n,
                'questions', (SELECT count(DISTINCT q.question_id) FROM public.vanacoro_answers q
                               WHERE q.created_at >= p_start AND q.created_at < p_end)
              )
      INTO v_tmp
      FROM a JOIN public.profiles p ON p.id = a.u
     ORDER BY a.n DESC, p.full_name
     LIMIT 1;
  END IF;
  v_out := v_out || jsonb_build_object('weekly_questions', v_tmp);

  -- Família vencedora: média do Top Global dos membros classificados (mín. 2).
  v_tmp := NULL;
  IF to_regclass('public.club_family_members') IS NOT NULL THEN
    WITH st AS (
      SELECT * FROM public.ranking_season_standings(p_start, p_end)
    ),
    fm AS (
      SELECT m.family_id, st.user_id, st.full_name, st.avatar_url, st.score
        FROM public.club_family_members m JOIN st ON st.user_id = m.user_id
    ),
    agg AS (
      SELECT f.id, f.name, count(*)::int AS n,
             round(avg(fm.score)::numeric, 1) AS average,
             SUM(fm.score)::int AS total,
             jsonb_agg(jsonb_build_object('user_id', fm.user_id, 'name', fm.full_name,
                                          'avatar_url', fm.avatar_url, 'score', fm.score)
                       ORDER BY fm.score DESC, fm.full_name) AS members
        FROM fm JOIN public.club_families f ON f.id = fm.family_id
       GROUP BY f.id, f.name
      HAVING count(*) >= 2
    )
    SELECT jsonb_agg(jsonb_build_object(
             'family_id', agg.id, 'name', agg.name, 'average', agg.average,
             'total', agg.total, 'members_count', agg.n, 'members', agg.members
           ) ORDER BY agg.average DESC, agg.total DESC, agg.name)
      INTO v_tmp
      FROM (SELECT * FROM agg ORDER BY average DESC, total DESC, name LIMIT 3) agg;
  END IF;
  v_out := v_out || jsonb_build_object('family', v_tmp -> 0, 'families', COALESCE(v_tmp, '[]'::jsonb));

  -- Presenças em eventos (presente ou atrasado).
  v_tmp := NULL;
  IF to_regclass('public.event_attendance') IS NOT NULL THEN
    WITH a AS (
      SELECT a.user_id AS u, count(*)::int AS n
        FROM public.event_attendance a
        JOIN public.events e ON e.id = a.event_id
        JOIN public.profiles p ON p.id = a.user_id
       WHERE a.status IN ('presente', 'atrasado')
         AND e.start_at >= p_start AND e.start_at < p_end
         AND p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
       GROUP BY a.user_id
    )
    SELECT public.ranking_person_json(a.u) || jsonb_build_object('count', a.n)
      INTO v_tmp
      FROM a JOIN public.profiles p ON p.id = a.u
     ORDER BY a.n DESC, p.full_name
     LIMIT 1;

    SELECT count(*)::int INTO v_attend
      FROM public.event_attendance a
      JOIN public.events e ON e.id = a.event_id
     WHERE a.status IN ('presente', 'atrasado')
       AND e.start_at >= p_start AND e.start_at < p_end;
    SELECT count(*)::int INTO v_events
      FROM public.events e
     WHERE e.is_finished AND e.start_at >= p_start AND e.start_at < p_end;
  END IF;
  v_out := v_out || jsonb_build_object('attendance', v_tmp);

  -- Melhor partida do VanaArca.
  v_tmp := NULL;
  IF to_regclass('public.vanaarca_runs') IS NOT NULL THEN
    SELECT public.ranking_person_json(r.user_id) || jsonb_build_object('score', r.score)
      INTO v_tmp
      FROM public.vanaarca_runs r
      JOIN public.profiles p ON p.id = r.user_id
     WHERE r.status = 'finished' AND r.score IS NOT NULL
       AND r.finished_at >= p_start AND r.finished_at < p_end
       AND p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
     ORDER BY r.score DESC, r.finished_at ASC
     LIMIT 1;
  END IF;
  v_out := v_out || jsonb_build_object('vanaarca_best', v_tmp);

  -- Maior sequência de respostas certas no VanaQuest.
  v_tmp := NULL;
  IF to_regclass('public.vana_quest_participants') IS NOT NULL THEN
    SELECT public.ranking_person_json(qp.user_id) || jsonb_build_object('streak', qp.max_streak)
      INTO v_tmp
      FROM public.vana_quest_participants qp
      JOIN public.vana_quest_sessions qs ON qs.id = qp.session_id
      JOIN public.profiles p ON p.id = qp.user_id
     WHERE qs.status = 'finished' AND NOT COALESCE(qp.is_guest, false)
       AND qs.created_at >= p_start AND qs.created_at < p_end
       AND COALESCE(qp.max_streak, 0) > 0
       AND p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name)
     ORDER BY qp.max_streak DESC, qs.created_at ASC
     LIMIT 1;
  END IF;
  v_out := v_out || jsonb_build_object('vanaquest_streak', v_tmp);

  -- Números do clube.
  SELECT COALESCE(SUM(pl.amount_xp) FILTER (WHERE pl.amount_xp > 0), 0),
         COALESCE(SUM(pl.amount_gold) FILTER (
           WHERE pl.amount_gold > 0
             AND COALESCE(pl.description, '') NOT ILIKE 'Transferência%'
             AND COALESCE(pl.description, '') NOT ILIKE 'Reembolso de compra%'
         ), 0)
    INTO v_xp, v_gold
    FROM public.points_log pl
    JOIN public.profiles p ON p.id = pl.target_user_id
   WHERE pl.created_at >= p_start AND pl.created_at < p_end
     AND COALESCE(pl.description, '') NOT ILIKE 'Herança de%'
     AND COALESCE(pl.description, '') NOT ILIKE 'Reset de pontos%'
     AND p.role IN ('desbravador', 'dirigente') AND NOT public.is_hidden_from_ranking(p.full_name);

  IF to_regclass('public.store_purchases') IS NOT NULL THEN
    SELECT count(*)::int, COALESCE(SUM(sp.quantity), 0)::int
      INTO v_purchases, v_items
      FROM public.store_purchases sp
     WHERE sp.paid_at IS NOT NULL
       AND sp.status IS DISTINCT FROM 'refunded'
       AND sp.created_at >= p_start AND sp.created_at < p_end;
  END IF;

  v_out := v_out || jsonb_build_object('club', jsonb_build_object(
    'members', v_members,
    'xp_earned', v_xp,
    'gold_earned', v_gold,
    'plays', COALESCE((v_out ->> 'total_plays')::int, 0),
    'purchases', v_purchases,
    'items', v_items,
    'attendances', v_attend,
    'events', v_events
  ));

  RETURN v_out;
END;
$$;


-- 7. FECHO DA ÉPOCA (uso interno) ---------------------------------------------------
-- Fecha a época p_year com a fronteira p_boundary. Tudo na mesma transação; o
-- FOR UPDATE nas definições serializa chamadas simultâneas. Se o ano já não é o
-- da época aberta, ou já está fechado, não faz nada.

CREATE OR REPLACE FUNCTION public.ranking_close_season_internal(
  p_year integer,
  p_boundary timestamptz,
  p_by uuid,
  p_manual boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
  v_start timestamptz;
  v_members int;
BEGIN
  SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'closed', false, 'reason', 'no_settings');
  END IF;

  -- Idempotente: a segunda chamada para o mesmo ano não faz nada.
  IF s.current_year IS DISTINCT FROM p_year
     OR EXISTS (SELECT 1 FROM public.ranking_seasons WHERE year = p_year) THEN
    RETURN jsonb_build_object('ok', true, 'closed', false, 'reason', 'already_closed', 'year', p_year);
  END IF;

  v_start := COALESCE(s.season_started_at, '-infinity'::timestamptz);
  IF p_boundary IS NULL OR p_boundary > now() OR p_boundary <= v_start THEN
    RAISE EXCEPTION 'Data de fecho inválida para a época %.', p_year;
  END IF;

  -- 1. Época + destaques
  INSERT INTO public.ranking_seasons (year, started_at, ended_at, closed_at, closed_by, manual, highlights)
  VALUES (p_year, s.season_started_at, p_boundary, now(), p_by, COALESCE(p_manual, false),
          public.ranking_season_highlights(v_start, p_boundary));

  -- 2. Retrato final
  INSERT INTO public.ranking_season_history
    (year, user_id, full_name, avatar_url, role, section, season_xp, gold, score, rank_global, rank_xp, snapshot_at)
  SELECT p_year, st.user_id, st.full_name, st.avatar_url, st.role, st.section,
         st.season_xp, st.gold, st.score, st.rank_global, st.rank_xp, now()
    FROM public.ranking_season_standings(v_start, p_boundary) st;
  GET DIAGNOSTICS v_members = ROW_COUNT;

  UPDATE public.ranking_seasons SET members_count = v_members WHERE year = p_year;

  -- 3. Época nova: começa na fronteira; o próximo fecho é a 1 de janeiro seguinte.
  UPDATE public.ranking_season_settings
     SET current_year = p_year + 1,
         season_started_at = p_boundary,
         next_reset_at = make_date(p_year + 2, 1, 1)::timestamp AT TIME ZONE 'Europe/Lisbon',
         updated_at = now(),
         updated_by = p_by
   WHERE id = 1;

  -- 4. XP da época de todos a partir da fronteira (normalmente 0).
  UPDATE public.profiles p
     SET season_xp = x.xp
    FROM (
      SELECT p2.id, COALESCE(SUM(pl.amount_xp), 0)::int AS xp
        FROM public.profiles p2
        LEFT JOIN public.points_log pl ON pl.target_user_id = p2.id AND pl.created_at >= p_boundary
       GROUP BY p2.id
    ) x
   WHERE x.id = p.id
     AND p.season_xp IS DISTINCT FROM x.xp;

  RETURN jsonb_build_object('ok', true, 'closed', true, 'year', p_year,
                            'members', v_members, 'boundary', p_boundary);
END;
$$;

REVOKE ALL ON FUNCTION public.ranking_season_standings(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ranking_person_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ranking_season_highlights(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ranking_close_season_internal(integer, timestamptz, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ranking_season_standings(timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ranking_season_highlights(timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ranking_close_season_internal(integer, timestamptz, uuid, boolean) TO service_role;


-- 8. RESET AUTOMÁTICO (pg_cron / service role) --------------------------------------
-- Fecha a época quando chega a hora. Se ficaram várias por fechar (servidor parado
-- mais de um ano), fecha-as por ordem.

CREATE OR REPLACE FUNCTION public.ranking_process_season_reset()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
  v_res jsonb;
  v_closed int := 0;
  v_guard int := 0;
BEGIN
  LOOP
    v_guard := v_guard + 1;
    EXIT WHEN v_guard > 5;
    SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1;
    EXIT WHEN NOT FOUND OR s.next_reset_at > now();
    v_res := public.ranking_close_season_internal(s.current_year, s.next_reset_at, NULL, false);
    EXIT WHEN NOT COALESCE((v_res ->> 'closed')::boolean, false);
    v_closed := v_closed + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'closed_seasons', v_closed,
    'next_reset_at', (SELECT next_reset_at FROM public.ranking_season_settings WHERE id = 1)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ranking_process_season_reset() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ranking_process_season_reset() TO service_role;


-- 9. FUNÇÕES DA GESTÃO (só coordenação real) ----------------------------------------

-- Mudar a data/hora do próximo reset (tem de ser no futuro e no máximo daqui a 2 anos).
CREATE OR REPLACE FUNCTION public.ranking_set_next_reset(p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Apenas a coordenação pode mudar a data do reset.';
  END IF;
  SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'As definições das épocas não existem.'; END IF;
  IF p_at IS NULL OR p_at <= now() THEN
    RAISE EXCEPTION 'O próximo reset tem de ser no futuro.';
  END IF;
  IF p_at > now() + interval '2 years' THEN
    RAISE EXCEPTION 'O próximo reset tem de ser nos próximos 2 anos.';
  END IF;

  UPDATE public.ranking_season_settings
     SET next_reset_at = p_at, updated_at = now(), updated_by = auth.uid()
   WHERE id = 1;

  RETURN jsonb_build_object('ok', true, 'next_reset_at', p_at);
END;
$$;

-- Pré-visualizar o fecho da época aberta (com os dados até agora). Não grava nada.
CREATE OR REPLACE FUNCTION public.ranking_preview_season()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
  v_start timestamptz;
  v_standings jsonb;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Apenas a coordenação pode ver a pré-visualização.';
  END IF;
  SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'As definições das épocas não existem.'; END IF;
  v_start := COALESCE(s.season_started_at, '-infinity'::timestamptz);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'user_id', st.user_id, 'full_name', st.full_name, 'avatar_url', st.avatar_url,
           'role', st.role, 'section', st.section, 'season_xp', st.season_xp,
           'gold', st.gold, 'score', st.score, 'rank_global', st.rank_global, 'rank_xp', st.rank_xp
         ) ORDER BY st.rank_global, st.full_name), '[]'::jsonb)
    INTO v_standings
    FROM public.ranking_season_standings(v_start, now()) st;

  RETURN jsonb_build_object(
    'year', s.current_year,
    'started_at', s.season_started_at,
    'until', now(),
    'next_reset_at', s.next_reset_at,
    'standings', v_standings,
    'highlights', public.ranking_season_highlights(v_start, now())
  );
END;
$$;

-- Fechar a época aberta já (botão com confirmação). p_year tem de ser o da época
-- aberta: um duplo clique não fecha duas épocas.
CREATE OR REPLACE FUNCTION public.ranking_close_season_now(p_year integer, p_confirm text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Apenas a coordenação pode fechar a época.';
  END IF;
  IF p_confirm IS DISTINCT FROM 'RESETAR' THEN
    RAISE EXCEPTION 'Confirmação inválida.';
  END IF;
  RETURN public.ranking_close_season_internal(p_year, now(), auth.uid(), true);
END;
$$;

-- Destaques para a retrospetiva: época fechada (guardados) ou a aberta (até agora).
CREATE OR REPLACE FUNCTION public.ranking_season_retrospective(p_year integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
  r public.ranking_seasons%ROWTYPE;
BEGIN
  IF public.get_my_real_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Apenas a coordenação pode ver a retrospetiva.';
  END IF;

  SELECT * INTO r FROM public.ranking_seasons WHERE year = p_year;
  IF FOUND THEN
    RETURN jsonb_build_object('year', r.year, 'closed', true, 'started_at', r.started_at,
                              'ended_at', r.ended_at, 'highlights', r.highlights);
  END IF;

  SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1;
  IF FOUND AND s.current_year = p_year THEN
    RETURN jsonb_build_object(
      'year', p_year, 'closed', false, 'started_at', s.season_started_at, 'ended_at', now(),
      'highlights', public.ranking_season_highlights(COALESCE(s.season_started_at, '-infinity'::timestamptz), now())
    );
  END IF;

  RAISE EXCEPTION 'Não há dados da época %.', p_year;
END;
$$;

REVOKE ALL ON FUNCTION public.ranking_set_next_reset(timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ranking_preview_season() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ranking_close_season_now(integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ranking_season_retrospective(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ranking_set_next_reset(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ranking_preview_season() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ranking_close_season_now(integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ranking_season_retrospective(integer) TO authenticated;


-- 10. O RESET ANTIGO DEIXA DE SE PODER USAR ------------------------------------------
-- Punha a 0 o XP total (níveis, loja) e o Gold. As épocas já arquivadas em
-- points_seasons ficam como estão.
DO $$
BEGIN
  IF to_regprocedure('public.reset_all_points(text, boolean, boolean, text)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.reset_all_points(text, boolean, boolean, text) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.preview_points_reset()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.preview_points_reset() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;


-- 11. pg_cron (se existir no projeto): a cada 5 minutos. A própria função decide se
--     já é hora, por isso a hora de verão e as mudanças no admin não mexem no cron.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'ranking-season-reset';
    PERFORM cron.schedule('ranking-season-reset', '*/5 * * * *', 'SELECT public.ranking_process_season_reset();');
  END IF;
END $$;


-- Verificação: época aberta, próximo reset (hora de Lisboa) e perfis com season_xp
-- diferente do total_xp (deve dar 0 enquanto a primeira época estiver aberta).
SELECT s.current_year AS epoca_aberta,
       (s.next_reset_at AT TIME ZONE 'Europe/Lisbon') AS proximo_reset_lisboa,
       (SELECT count(*) FROM public.profiles WHERE season_xp IS DISTINCT FROM total_xp) AS perfis_diferentes
FROM public.ranking_season_settings s WHERE s.id = 1;
