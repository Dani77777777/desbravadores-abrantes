-- ============================================
-- MIGRAÇÃO: HUB NACIONAL DOS DESBRAVADORES DE PORTUGAL
-- ============================================
-- Prepara este clube para se ligar ao hub nacional:
--   • hub_tokens     — o "token do hub" (só o hash fica guardado; o token vê-se uma vez).
--   • hub_settings   — nome do clube que o hub mostra e se as fotos de perfil vão para o hub.
--   • hub_optout     — membros que não querem aparecer no ranking nacional.
--   • ranking_nacional(p_token) — devolve, por membro, o XP DA ÉPOCA (atividade.xp), o mesmo
--     do Ranking XP do site, por isso a ordem dentro do clube é igual à do site. Entra tudo
--     o que o site conta (presenças, tarefas, jogos, pontos à mão, multiplicadores...); o
--     hub corrige diferenças entre clubes com o coeficiente e os alertas.
--     Decisão de 2026-12-21: substitui a versão que só contava atividade nos jogos.
--
-- Quem entra: os mesmos do Ranking XP do site (desbravadores e dirigentes de cargo REAL,
-- sem contas de teste nem só com email), menos quem pediu para sair. Coordenadores NÃO
-- entram; aparecem só em `lideres` (sub + papel) para o hub saber quem pode pedir acesso
-- de líder.
--
-- Também seguem, só como informação, as contagens dos jogos desde 1 de janeiro:
--   vantur, vana_codigo, vana_sentinela (game_plays), vana_trilha, vana_arca (máx. 5/dia),
--   pergunta_semana, vana_quest, vana_espada, vana_words, vana_sketch, vana_camp, vana_coro.
-- ultima_atividade = último dia com XP ganho ou com um jogo (ativo = últimos 30 dias no hub).
-- proximas_atividades = os 3 próximos eventos do clube (título, início, online), para o mapa do hub.
-- A morada vem de lib/club-info.ts, servida em /api/hub/clube (a mesma da página de Contactos).
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

-- 1. TOKEN DO HUB -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hub_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,            -- SHA-256 (hex) do token; o token em si nunca fica
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  revoked_at timestamptz
);
ALTER TABLE public.hub_tokens ENABLE ROW LEVEL SECURITY;
-- Sem políticas: só as funções abaixo (SECURITY DEFINER) lhe tocam.

CREATE TABLE IF NOT EXISTS public.hub_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  club_name text NOT NULL DEFAULT 'Desbravadores de Abrantes',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hub_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.hub_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
-- Enviar as fotos de perfil ao hub? Decide a coordenação (desligado por omissão).
ALTER TABLE public.hub_settings ADD COLUMN IF NOT EXISTS enviar_fotos boolean NOT NULL DEFAULT false;

-- 2. OPT-OUT DOS MEMBROS ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hub_optout (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hub_optout ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "hub_optout_select_own" ON public.hub_optout;
CREATE POLICY "hub_optout_select_own" ON public.hub_optout FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "hub_optout_insert_own" ON public.hub_optout;
CREATE POLICY "hub_optout_insert_own" ON public.hub_optout FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "hub_optout_delete_own" ON public.hub_optout;
CREATE POLICY "hub_optout_delete_own" ON public.hub_optout FOR DELETE USING (auth.uid() = user_id);

-- 3. GESTÃO DO TOKEN (só coordenação REAL) --------------------------------------------
CREATE OR REPLACE FUNCTION public.hub_is_real_coordinator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'coordenador');
$$;

-- Gera um token novo (revoga o anterior) e devolve-o UMA vez.
CREATE OR REPLACE FUNCTION public.hub_gerar_token()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_token text;
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode gerar o token do hub.' USING ERRCODE = '42501';
  END IF;
  v_token := 'hub_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  UPDATE public.hub_tokens SET revoked_at = now() WHERE revoked_at IS NULL;
  INSERT INTO public.hub_tokens (token_hash, created_by)
  VALUES (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid());
  RETURN v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.hub_revogar_token()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode revogar o token do hub.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.hub_tokens SET revoked_at = now() WHERE revoked_at IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.hub_estado()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tok public.hub_tokens;
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação vê o estado do hub.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_tok FROM public.hub_tokens WHERE revoked_at IS NULL ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object(
    'club_name', (SELECT club_name FROM public.hub_settings WHERE id),
    'token_ativo', v_tok.id IS NOT NULL,
    'token_criado_em', v_tok.created_at,
    'token_ultimo_uso', v_tok.last_used_at,
    'optout', (SELECT count(*) FROM public.hub_optout),
    'enviar_fotos', (SELECT enviar_fotos FROM public.hub_settings WHERE id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.hub_definir_nome(p_nome text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode mudar o nome do clube no hub.' USING ERRCODE = '42501';
  END IF;
  IF p_nome IS NULL OR char_length(btrim(p_nome)) NOT BETWEEN 3 AND 80 THEN
    RAISE EXCEPTION 'O nome tem de ter entre 3 e 80 letras.';
  END IF;
  UPDATE public.hub_settings SET club_name = btrim(p_nome), updated_at = now() WHERE id;
END;
$$;

CREATE OR REPLACE FUNCTION public.hub_definir_fotos(p_enviar boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode decidir se as fotos vão para o hub.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.hub_settings SET enviar_fotos = COALESCE(p_enviar, false), updated_at = now() WHERE id;
END;
$$;

-- 4. RANKING NACIONAL ---------------------------------------------------------------
-- Nome curto: primeiro nome + inicial do apelido ("Ana Costa" → "Ana C.").
CREATE OR REPLACE FUNCTION public.hub_nome_curto(p_nome text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN array_length(a, 1) > 1 THEN a[1] || ' ' || upper(left(a[array_length(a, 1)], 1)) || '.'
    ELSE a[1]
  END
  FROM (SELECT regexp_split_to_array(btrim(p_nome), '\s+') AS a) x;
$$;

CREATE OR REPLACE FUNCTION public.ranking_nacional(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_arca_max_dia constant int := 5;
  v_hash text;
  v_tok_id uuid;
  v_year int := EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int;
  v_start_date date := make_date(EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int, 1, 1);
  v_start timestamptz := make_date(EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int, 1, 1)::timestamp AT TIME ZONE 'Europe/Lisbon';
  v_players jsonb;
  v_leaders jsonb;
  v_fotos boolean := COALESCE((SELECT enviar_fotos FROM public.hub_settings WHERE id), false);
  v_eventos jsonb;
BEGIN
  IF p_token IS NULL OR p_token = '' THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  v_hash := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  SELECT id INTO v_tok_id FROM public.hub_tokens WHERE token_hash = v_hash AND revoked_at IS NULL;
  IF v_tok_id IS NULL THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  UPDATE public.hub_tokens SET last_used_at = now() WHERE id = v_tok_id;

  WITH elegiveis AS (
    SELECT p.id, p.full_name, p.role::text AS papel, p.season_xp, p.avatar_url,
           (CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END)::text AS classe
      FROM public.profiles p
     WHERE p.role IN ('desbravador', 'dirigente')
       AND NOT public.is_hidden_from_ranking(p.full_name)
       AND NOT EXISTS (SELECT 1 FROM public.hub_optout o WHERE o.user_id = p.id)
       -- Os mesmos que o Ranking XP do site (vista leaderboard), menos quem saiu do hub.
  ),
  ultimo_xp AS (
    -- Último dia com XP ganho: conta para "ativo nos últimos 30 dias" no hub.
    SELECT pl.target_user_id AS uid, (max(pl.created_at) AT TIME ZONE 'Europe/Lisbon')::date AS dia
      FROM public.points_log pl
     WHERE pl.amount_xp > 0 AND pl.created_at >= v_start
     GROUP BY pl.target_user_id
  ),
  ev AS (
    -- Jogos a solo registados em game_plays (uma linha por jogo, membro, modo e dia).
    SELECT gp.user_id AS uid,
           replace(gp.game_id, '-', '_') AS tipo,
           1 AS n, gp.play_date AS dia
      FROM public.game_plays gp
     WHERE gp.game_id IN ('vantur', 'vana-codigo', 'vana-sentinela')
       AND gp.is_finished AND gp.play_date >= v_start_date
    UNION ALL
    SELECT r.user_id, 'vana_trilha', 1, r.run_date
      FROM public.vanatrilha_daily_runs r
     WHERE r.status IN ('completed', 'failed') AND r.run_date >= v_start_date
    UNION ALL
    SELECT a.user_id, 'vana_arca', LEAST(a.n, c_arca_max_dia)::int, a.run_date
      FROM (
        SELECT user_id, run_date, count(*) AS n
          FROM public.vanaarca_runs
         WHERE status = 'finished' AND run_date >= v_start_date
         GROUP BY user_id, run_date
      ) a
    UNION ALL
    SELECT q.profile_id, 'pergunta_semana', 1, (min(q.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanacoro_answers q
     WHERE q.profile_id IS NOT NULL AND q.created_at >= v_start
     GROUP BY q.profile_id, q.question_id
    -- Jogos ao vivo: 1 por sessão terminada (sem testes, bots nem convidados).
    UNION ALL
    SELECT qp.user_id, 'vana_quest', 1, (min(qs.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vana_quest_participants qp
      JOIN public.vana_quest_sessions qs ON qs.id = qp.session_id
     WHERE qs.status = 'finished' AND qp.user_id IS NOT NULL AND NOT COALESCE(qp.is_guest, false)
       AND qs.created_at >= v_start
     GROUP BY qp.user_id, qs.id
    UNION ALL
    SELECT pl.user_id, 'vana_espada', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanaespada_players pl
      JOIN public.vanaespada_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_guest, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.user_id, 'vana_words', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanawords_players pl
      JOIN public.vanawords_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.user_id, 'vana_sketch', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanasketch_players pl
      JOIN public.vanasketch_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.user_id, 'vana_camp', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanacamp_players pl
      JOIN public.vanacamp_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.profile_id, 'vana_coro', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanacoro_players pl
      JOIN public.vanacoro_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.profile_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.profile_id, se.id
  ),
  por_tipo AS (
    SELECT e.uid, e.tipo, SUM(e.n)::int AS n, max(e.dia) AS ultimo
      FROM ev e JOIN elegiveis el ON el.id = e.uid
     GROUP BY e.uid, e.tipo
  ),
  agg AS (
    SELECT t.uid,
           jsonb_object_agg(t.tipo, t.n) AS atividade,
           max(t.ultimo) AS ultima
      FROM por_tipo t GROUP BY t.uid
  )
  -- 'xp' = XP da época, igual ao Ranking XP do site (decide a posição no hub);
  -- as contagens dos jogos seguem só como informação.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', el.id,
           'nome', public.hub_nome_curto(el.full_name),
           'classe', el.classe,
           'papel', el.papel,
           -- Foto de perfil só se a coordenação ligou "Enviar fotos ao hub".
           'foto', CASE WHEN v_fotos THEN NULLIF(el.avatar_url, '') END,
           'ultima_atividade', NULLIF(GREATEST(COALESCE(a.ultima, '-infinity'::date), COALESCE(u.dia, '-infinity'::date)), '-infinity'::date),
           'atividade', COALESCE(a.atividade, '{}'::jsonb) || jsonb_build_object('xp', GREATEST(el.season_xp, 0))
         ) ORDER BY el.id), '[]'::jsonb)
    INTO v_players
    FROM elegiveis el
    LEFT JOIN agg a ON a.uid = el.id
    LEFT JOIN ultimo_xp u ON u.uid = el.id;

  -- Líderes (cargo real): só sub e papel, sem atividade nem nome.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'papel', p.role::text) ORDER BY p.id), '[]'::jsonb)
    INTO v_leaders
    FROM public.profiles p
   WHERE p.role IN ('dirigente', 'coordenador')
     AND NOT public.is_hidden_from_ranking(p.full_name);

  -- Próximas atividades do clube (para quem o encontra no mapa do hub): só título, início
  -- e se é online. Nunca o link online nem a descrição.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('titulo', e.title, 'inicio', e.start_at, 'online', e.is_online) ORDER BY e.start_at), '[]'::jsonb)
    INTO v_eventos
    FROM (
      SELECT title, start_at, is_online FROM public.events
       WHERE start_at > now() AND NOT is_finished
       ORDER BY start_at LIMIT 3
    ) e;

  RETURN jsonb_build_object(
    'versao_api', 1,
    'proximas_atividades', v_eventos,
    'nome_clube', (SELECT club_name FROM public.hub_settings WHERE id),
    'epoca', v_year,
    'gerado_em', now(),
    'jogadores', v_players,
    'lideres', v_leaders
  );
END;
$$;

-- 5. PERMISSÕES ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.hub_is_real_coordinator() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hub_gerar_token() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hub_revogar_token() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hub_estado() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hub_definir_nome(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hub_definir_fotos(boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ranking_nacional(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hub_is_real_coordinator() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_gerar_token() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_revogar_token() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_estado() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_definir_nome(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hub_definir_fotos(boolean) TO authenticated;
-- O hub chama-a com a chave publishable do clube; é o token que a protege.
GRANT EXECUTE ON FUNCTION public.ranking_nacional(text) TO anon, authenticated;
