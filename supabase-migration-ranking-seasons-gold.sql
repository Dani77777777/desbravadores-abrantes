-- ============================================
-- ÉPOCAS DO RANKING: GOLD DA ÉPOCA no Top Global e no Ranking Gold
-- ============================================
-- Ajuste a supabase-migration-ranking-seasons.sql (corre esse primeiro):
--   • Novo contador `profiles.season_gold`: TODO o Gold que entrou e saiu desde o
--     início da época (ganhos, loja, transferências, heranças), mantido pelo mesmo
--     trigger e protegido como os outros totais. Pode ficar negativo (quem gasta na
--     loja Gold juntado em anos anteriores). O saldo (`current_gold`) não muda.
--   • Top Global = XP da época + Gold da época · Ranking Gold = Gold da época.
--     Na primeira época (desde sempre) o Gold da época é igual ao saldo, por isso o
--     ranking não muda até ao primeiro fecho; a 1 de janeiro todos começam a 0.
--   • O retrato anual guarda o XP da época, o Gold da época (season_gold), o Global
--     (score) e, só como informação, o saldo no fim (gold).
--   • Destaques por jogo da retrospetiva: só jogos em que quem jogou mais tem
--     pelo menos 5 partidas.
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- Para desfazer: supabase-migration-ranking-seasons-gold-revert.sql.
-- ============================================


-- 1. GOLD DA ÉPOCA NO PERFIL --------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS season_gold integer NOT NULL DEFAULT 0;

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
  SET total_xp = s.xp, current_gold = s.gold, season_xp = s.season, season_gold = s.season_gold, updated_at = now()
  FROM (
    SELECT COALESCE(SUM(amount_xp), 0)::int AS xp,
           COALESCE(SUM(amount_gold), 0)::int AS gold,
           COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= v_start), 0)::int AS season,
           COALESCE(SUM(amount_gold) FILTER (WHERE created_at >= v_start), 0)::int AS season_gold
    FROM public.points_log WHERE target_user_id = uid
  ) s
  WHERE p.id = uid;

  -- Se o target_user_id mudou num UPDATE (raro), atualizar também o utilizador antigo
  IF (TG_OP = 'UPDATE' AND OLD.target_user_id IS DISTINCT FROM NEW.target_user_id) THEN
    UPDATE public.profiles p
    SET total_xp = s.xp, current_gold = s.gold, season_xp = s.season, season_gold = s.season_gold, updated_at = now()
    FROM (
      SELECT COALESCE(SUM(amount_xp), 0)::int AS xp,
             COALESCE(SUM(amount_gold), 0)::int AS gold,
             COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= v_start), 0)::int AS season,
           COALESCE(SUM(amount_gold) FILTER (WHERE created_at >= v_start), 0)::int AS season_gold
      FROM public.points_log WHERE target_user_id = OLD.target_user_id
    ) s
    WHERE p.id = OLD.target_user_id;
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
  v_season integer;
  v_season_gold integer;
BEGIN
  -- SQL Editor / service role: sem restrições.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.total_xp IS NOT DISTINCT FROM OLD.total_xp
     AND NEW.current_gold IS NOT DISTINCT FROM OLD.current_gold
     AND NEW.season_xp IS NOT DISTINCT FROM OLD.season_xp
     AND NEW.season_gold IS NOT DISTINCT FROM OLD.season_gold THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(amount_xp), 0),
         COALESCE(SUM(amount_gold), 0),
         COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= public.ranking_season_start()), 0),
         COALESCE(SUM(amount_gold) FILTER (WHERE created_at >= public.ranking_season_start()), 0)
    INTO v_xp, v_gold, v_season, v_season_gold
    FROM public.points_log WHERE target_user_id = NEW.id;

  IF TG_OP = 'INSERT' THEN
    -- Perfil novo começa com os totais do histórico (normalmente 0).
    NEW.total_xp := v_xp;
    NEW.current_gold := v_gold;
    NEW.season_xp := v_season;
    NEW.season_gold := v_season_gold;
    RETURN NEW;
  END IF;

  -- O recálculo feito pelo trigger do points_log dá sempre exatamente estes valores.
  IF NEW.total_xp IS DISTINCT FROM v_xp
     OR NEW.current_gold IS DISTINCT FROM v_gold
     OR NEW.season_xp IS DISTINCT FROM v_season
     OR NEW.season_gold IS DISTINCT FROM v_season_gold THEN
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
    SELECT COALESCE(SUM(amount_xp), 0) AS xp, COALESCE(SUM(amount_gold), 0) AS gold,
           COALESCE(SUM(amount_xp) FILTER (WHERE created_at >= public.ranking_season_start()), 0) AS season,
           COALESCE(SUM(amount_gold) FILTER (WHERE created_at >= public.ranking_season_start()), 0) AS season_gold
    FROM public.points_log WHERE target_user_id = p.id
  ) s
  WHERE (auth.uid() IS NULL OR public.get_my_real_role() = 'coordenador')
    AND (p.total_xp <> s.xp OR p.current_gold <> s.gold OR p.season_xp <> s.season OR p.season_gold <> s.season_gold)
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
                                    AND created_at >= public.ranking_season_start()), 0),
           season_gold = COALESCE((SELECT SUM(amount_gold) FROM public.points_log
                                    WHERE target_user_id = r.user_id
                                      AND created_at >= public.ranking_season_start()), 0)
     WHERE id = r.user_id;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;


-- Preenchimento (na primeira época conta desde sempre → igual ao saldo de Gold).
UPDATE public.profiles p
   SET season_gold = s.season_gold
  FROM (
    SELECT p2.id,
           COALESCE(SUM(pl.amount_gold) FILTER (WHERE pl.created_at >= public.ranking_season_start()), 0)::int AS season_gold
      FROM public.profiles p2
      LEFT JOIN public.points_log pl ON pl.target_user_id = p2.id
     GROUP BY p2.id
  ) s
 WHERE s.id = p.id
   AND p.season_gold IS DISTINCT FROM s.season_gold;


-- 2. RANKINGS: Top Global = XP da época + Gold da época; Ranking Gold = Gold da época ----

-- Mesmas colunas de antes + season_gold no fim. current_gold continua a ser o saldo.
CREATE OR REPLACE VIEW public.leaderboard AS
SELECT
    id,
    full_name,
    avatar_url,
    CASE WHEN role = 'dirigente' THEN COALESCE(leadership_section, section) ELSE section END AS section,
    role,
    total_xp,
    current_gold,
    (season_xp + season_gold) as combined_score,
    is_invested,
    season_xp,
    season_gold
FROM public.profiles
WHERE role IN ('desbravador', 'dirigente')
  AND NOT public.is_hidden_from_ranking(full_name)
ORDER BY season_xp DESC;

-- Ecrã do Clube: a coluna current_gold passa a ser o Gold da ÉPOCA até à data pedida.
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
    COALESCE(SUM(pl.amount_gold) FILTER (WHERE pl.created_at >= v_start), 0)::bigint AS current_gold
  FROM public.profiles p
  LEFT JOIN public.points_log pl ON p.id = pl.target_user_id AND pl.created_at <= target_date
  WHERE p.role IN ('desbravador', 'dirigente')
    AND NOT public.is_hidden_from_ranking(p.full_name)
  GROUP BY p.id, p.full_name, p.avatar_url, p.section, p.leadership_section, p.role, p.is_invested;
END;
$$;


-- 3. HISTÓRICO, DESTAQUES E FECHO --------------------------------------------------

-- O retrato guarda o Gold da época; a coluna gold continua a ser o saldo no fim.
ALTER TABLE public.ranking_season_history
  ADD COLUMN IF NOT EXISTS season_gold integer NOT NULL DEFAULT 0;

-- Muda o tipo de retorno: tem de ser apagada antes.
DROP FUNCTION IF EXISTS public.ranking_season_standings(timestamptz, timestamptz);
CREATE OR REPLACE FUNCTION public.ranking_season_standings(p_start timestamptz, p_end timestamptz)
RETURNS TABLE (
  user_id uuid, full_name text, avatar_url text, role text, section text,
  season_xp integer, season_gold integer, gold integer, score integer, rank_global integer, rank_xp integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT p.id, p.full_name, p.avatar_url, p.role::text AS role,
           (CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END)::text AS section,
           COALESCE(SUM(pl.amount_xp) FILTER (WHERE pl.created_at >= p_start), 0)::int AS season_xp,
           COALESCE(SUM(pl.amount_gold) FILTER (WHERE pl.created_at >= p_start), 0)::int AS season_gold,
           COALESCE(SUM(pl.amount_gold), 0)::int AS gold
      FROM public.profiles p
      LEFT JOIN public.points_log pl ON pl.target_user_id = p.id AND pl.created_at < p_end
     WHERE p.role IN ('desbravador', 'dirigente')
       AND NOT public.is_hidden_from_ranking(p.full_name)
     GROUP BY p.id
  )
  SELECT b.id, b.full_name, b.avatar_url, b.role, b.section,
         b.season_xp, b.season_gold, b.gold, (b.season_xp + b.season_gold) AS score,
         rank() OVER (ORDER BY b.season_xp + b.season_gold DESC)::int,
         rank() OVER (ORDER BY b.season_xp DESC)::int
    FROM base b
   WHERE b.season_xp > 0;
$$;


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
           'gold', s.season_gold, 'balance', s.gold, 'score', s.score, 'rank', s.rank_global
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
    FROM tot JOIN best ON best.g = tot.g
   WHERE best.n >= 5; -- só jogos em que quem jogou mais tem pelo menos 5 partidas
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
    (year, user_id, full_name, avatar_url, role, section, season_xp, season_gold, gold, score, rank_global, rank_xp, snapshot_at)
  SELECT p_year, st.user_id, st.full_name, st.avatar_url, st.role, st.section,
         st.season_xp, st.season_gold, st.gold, st.score, st.rank_global, st.rank_xp, now()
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

  -- 4. XP e Gold da época de todos a partir da fronteira (normalmente 0).
  UPDATE public.profiles p
     SET season_xp = x.xp, season_gold = x.gold
    FROM (
      SELECT p2.id, COALESCE(SUM(pl.amount_xp), 0)::int AS xp, COALESCE(SUM(pl.amount_gold), 0)::int AS gold
        FROM public.profiles p2
        LEFT JOIN public.points_log pl ON pl.target_user_id = p2.id AND pl.created_at >= p_boundary
       GROUP BY p2.id
    ) x
   WHERE x.id = p.id
     AND (p.season_xp IS DISTINCT FROM x.xp OR p.season_gold IS DISTINCT FROM x.gold);

  RETURN jsonb_build_object('ok', true, 'closed', true, 'year', p_year,
                            'members', v_members, 'boundary', p_boundary);
END;
$$;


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
           'role', st.role, 'section', st.section, 'season_xp', st.season_xp, 'season_gold', st.season_gold,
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


REVOKE ALL ON FUNCTION public.ranking_season_standings(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ranking_season_highlights(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ranking_close_season_internal(integer, timestamptz, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ranking_season_standings(timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ranking_season_highlights(timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ranking_close_season_internal(integer, timestamptz, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.ranking_preview_season() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ranking_preview_season() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.audit_points_mismatches() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.audit_fix_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_points_mismatches() TO authenticated;
GRANT EXECUTE ON FUNCTION public.audit_fix_totals() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_leaderboard_at_date(timestamp with time zone) TO authenticated;


-- Verificação: perfis com Gold da época diferente do saldo (deve dar 0 enquanto a
-- primeira época estiver aberta) e o Top Global atual.
SELECT (SELECT count(*) FROM public.profiles WHERE season_gold IS DISTINCT FROM current_gold) AS perfis_diferentes;
