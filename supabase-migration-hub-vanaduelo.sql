-- ============================================
-- MIGRAÇÃO: PONTOS DO VANADUELO (recebidos do Hub Nacional)
-- ============================================
-- O VanaDuelo só existe na app Vana Local. O hub confirma cada jogo, decide quem ganha e
-- entrega os pontos aqui com hub_receber_pontos(), como já faz com os jogos nacionais.
--
-- Um clube que já esteja ligado ao hub só precisa de correr ESTE ficheiro:
--   • ranking_nacional      — cada jogador passa a levar `investido` (profiles.is_invested). O
--                             resto fica igual e o versao_api continua a 1 (é só um acrescento).
--   • ranking_game_label    — passa a conhecer o VanaDuelo.
--   • hub_receber_pontos    — aceita o VanaDuelo, sempre a 100%. No histórico aparece
--                             «VanaDuelo (1.º lugar)». Os jogos nacionais ficam como estavam.
--   • hub_lotes_pontos      — a tabela e as funções de supabase-migration-hub-jogos-nacionais.sql,
--                             iguais, para quem ainda não a tenha corrido.
--
-- Formato do lote: o dos jogos nacionais, com "jogo": "vana-duelo" e "percentagem": 100. O
-- "evento" continua obrigatório, mas não aparece no histórico.
--
-- Requer: supabase-migration-hub-nacional.sql (token do hub) e
--         supabase-migration-ranking-seasons.sql (épocas do ranking).
-- ATENÇÃO: se voltares a correr supabase-migration-hub-nacional.sql, -hub-jogos-nacionais.sql ou
-- -ranking-seasons.sql, corre este outra vez a seguir: elas repõem versões antigas destas funções.
-- Nos Açores: troca 'Europe/Lisbon' por 'Atlantic/Azores' neste ficheiro ANTES de o correr.
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- Testes: supabase-teste-hub-vanaduelo.sql.
-- ============================================

BEGIN;

-- 0. O QUE TEM DE EXISTIR ANTES ------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.hub_tokens') IS NULL OR to_regprocedure('public.ranking_nacional(text)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'hub_settings' AND column_name = 'enviar_fotos') THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-hub-nacional.sql (a versão atual).';
  END IF;
  IF to_regprocedure('public.ranking_season_start()') IS NULL OR to_regprocedure('public.ranking_game_label(text)') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-ranking-seasons.sql (e a -gold).';
  END IF;
END $$;

-- 1. NOME DO JOGO ---------------------------------------------------------------------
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
    WHEN 'vana-duelo' THEN 'VanaDuelo' -- só existe na app Vana Local
    ELSE p_game
  END;
$$;

-- 2. RANKING NACIONAL, COM A INVESTIDURA -------------------------------------------------
-- As permissões ficam as que já tinha.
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
    SELECT p.id, p.full_name, p.role::text AS papel, p.season_xp, p.avatar_url, p.is_invested AS investido,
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
           -- No VanaDuelo só ganham pontos os investidos e os dirigentes (quem decide é o hub).
           'investido', el.investido,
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

-- 3. FUNÇÕES PARTILHADAS E LOTES RECEBIDOS -----------------------------------------------
-- Tudo igual a supabase-migration-hub-jogos-nacionais.sql.
-- Token do hub: igual à de supabase-migration-hub-loja.sql.
CREATE OR REPLACE FUNCTION public.hub_token_valido(p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_token IS NULL OR p_token = '' THEN RETURN false; END IF;
  SELECT id INTO v_id FROM public.hub_tokens
   WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') AND revoked_at IS NULL;
  IF v_id IS NULL THEN RETURN false; END IF;
  UPDATE public.hub_tokens SET last_used_at = now() WHERE id = v_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.hub_token_valido(text) FROM PUBLIC, anon, authenticated;

-- Data e descrição dos pontos: iguais às de supabase-migration-app-local-resultados.sql.
CREATE OR REPLACE FUNCTION public.app_local_points_date(p_played_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN p_played_at >= public.ranking_season_start() THEN p_played_at ELSE now() END;
$$;

CREATE OR REPLACE FUNCTION public.app_local_points_description(p_base text, p_played_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p_base || CASE WHEN p_played_at >= public.ranking_season_start() THEN ''
    ELSE ' (jogado a ' || to_char(p_played_at AT TIME ZONE 'Europe/Lisbon', 'DD/MM/YYYY') || ')' END;
$$;
GRANT EXECUTE ON FUNCTION public.app_local_points_date(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.app_local_points_description(text, timestamptz) TO service_role;

CREATE TABLE IF NOT EXISTS public.hub_lotes_pontos (
  id           uuid PRIMARY KEY,                    -- dado pelo hub; é o que evita repetidos
  jogo         text NOT NULL,                       -- vana-quest, ...
  evento       text NOT NULL,
  percentagem  integer NOT NULL CHECK (percentagem BETWEEN 10 AND 150),
  jogado_em    timestamptz NOT NULL,
  recebido_em  timestamptz NOT NULL DEFAULT now(),
  conteudo     jsonb NOT NULL,                      -- o lote tal como o hub o enviou
  aplicados    integer NOT NULL DEFAULT 0,          -- quantos membros receberam
  ignorados    jsonb NOT NULL DEFAULT '[]'::jsonb   -- [{ id, nome, motivo }]
);
CREATE INDEX IF NOT EXISTS hub_lotes_pontos_recebido_idx ON public.hub_lotes_pontos (recebido_em DESC);
COMMENT ON TABLE public.hub_lotes_pontos IS 'Pontos de jogos nacionais recebidos do Hub Nacional (um registo por jogo). Só hub_receber_pontos() escreve.';

ALTER TABLE public.hub_lotes_pontos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hub: coordenação real lê os lotes de pontos" ON public.hub_lotes_pontos;
CREATE POLICY "Hub: coordenação real lê os lotes de pontos" ON public.hub_lotes_pontos
  FOR SELECT USING (public.hub_is_real_coordinator());
-- Sem políticas de escrita: ninguém escreve diretamente.
REVOKE ALL ON public.hub_lotes_pontos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hub_lotes_pontos TO authenticated;
GRANT ALL ON public.hub_lotes_pontos TO service_role;

-- 4. RECEBER UM LOTE (chamado pelo hub) ----------------------------------------------------
-- Os erros de validação usam o código HUB01: só esses voltam em { ok: false, erro }.
CREATE OR REPLACE FUNCTION public.hub_receber_pontos(p_token text, p_lote jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  c_inteiro constant text := '^[0-9]{1,6}$';
  c_max_membros constant int := 300;
  c_max_pontos constant int := 1000;
  v_id uuid;
  v_jogo text;
  v_rotulo text;
  v_evento text;
  v_pct int;
  v_jogado timestamptz;
  v_membros jsonb;
  v_ignorados jsonb;
  v_aplicados int;
  v_lote public.hub_lotes_pontos%ROWTYPE;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;

  -- Validar o lote todo antes de escrever.
  IF p_lote IS NULL OR jsonb_typeof(p_lote) <> 'object' THEN
    RAISE EXCEPTION 'Lote inválido.' USING ERRCODE = 'HUB01';
  END IF;
  IF COALESCE(p_lote->>'id', '') !~ c_uuid THEN
    RAISE EXCEPTION 'O id do lote é inválido.' USING ERRCODE = 'HUB01';
  END IF;
  v_id := (p_lote->>'id')::uuid;

  -- Repetido (o caso normal: o hub não recebeu a primeira resposta).
  SELECT * INTO v_lote FROM public.hub_lotes_pontos WHERE id = v_id;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'repetido', true, 'aplicados', v_lote.aplicados, 'ignorados', v_lote.ignorados);
  END IF;

  v_jogo := COALESCE(p_lote->>'jogo', '');
  v_rotulo := public.ranking_game_label(v_jogo);
  IF v_jogo !~ '^vana-[a-z]+$' OR v_rotulo = v_jogo THEN
    RAISE EXCEPTION 'Este site não conhece o jogo do lote.' USING ERRCODE = 'HUB01';
  END IF;
  v_evento := btrim(regexp_replace(COALESCE(p_lote->>'evento', ''), '\s+', ' ', 'g'));
  IF char_length(v_evento) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'O nome do evento é inválido.' USING ERRCODE = 'HUB01';
  END IF;
  IF jsonb_typeof(p_lote->'percentagem') IS DISTINCT FROM 'number' OR p_lote->>'percentagem' !~ c_inteiro
     OR (p_lote->>'percentagem')::int NOT BETWEEN 10 AND 150 THEN
    RAISE EXCEPTION 'A percentagem tem de ser um número inteiro entre 10 e 150.' USING ERRCODE = 'HUB01';
  END IF;
  v_pct := (p_lote->>'percentagem')::int;
  -- No VanaDuelo não há percentagem do líder: os valores são iguais para todos os clubes.
  IF v_jogo = 'vana-duelo' AND v_pct <> 100 THEN
    RAISE EXCEPTION 'No VanaDuelo a percentagem é sempre 100.' USING ERRCODE = 'HUB01';
  END IF;

  -- A data traz sempre o fuso (Z ou +01:00), para não depender da hora do servidor.
  BEGIN
    IF COALESCE(p_lote->>'jogado_em', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:?[0-9]{2})$' THEN
      RAISE EXCEPTION 'A data do jogo é inválida.' USING ERRCODE = 'HUB01';
    END IF;
    v_jogado := (p_lote->>'jogado_em')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_time_zone_displacement_value THEN
    RAISE EXCEPTION 'A data do jogo é inválida.' USING ERRCODE = 'HUB01';
  END;
  -- Margem de 24 h para relógios desacertados (a mesma dos jogos da app Vana Local).
  IF v_jogado > now() + interval '24 hours' THEN
    RAISE EXCEPTION 'A data do jogo está no futuro.' USING ERRCODE = 'HUB01';
  END IF;
  -- Um relógio adiantado não pode pôr pontos com data futura.
  v_jogado := LEAST(v_jogado, now());

  v_membros := p_lote->'membros';
  IF jsonb_typeof(v_membros) IS DISTINCT FROM 'array' OR jsonb_array_length(v_membros) = 0 THEN
    RAISE EXCEPTION 'O lote não tem membros.' USING ERRCODE = 'HUB01';
  END IF;
  IF jsonb_array_length(v_membros) > c_max_membros THEN
    RAISE EXCEPTION 'O lote tem membros a mais (máximo %).', c_max_membros USING ERRCODE = 'HUB01';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_membros) AS m
     WHERE jsonb_typeof(m) <> 'object' OR COALESCE(m->>'id', '') !~ c_uuid
  ) THEN
    RAISE EXCEPTION 'Há um membro com o id inválido.' USING ERRCODE = 'HUB01';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_membros) AS m, unnest(ARRAY['lugar', 'xp', 'gold']) AS campo
     WHERE jsonb_typeof(m->campo) IS DISTINCT FROM 'number' OR m->>campo !~ c_inteiro
        OR (campo = 'lugar' AND m->>campo ~ '^0+$')
  ) THEN
    RAISE EXCEPTION 'O lugar, o XP e o Gold têm de ser números inteiros a partir de 0 (o lugar a partir de 1).' USING ERRCODE = 'HUB01';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_membros) AS m
     WHERE (m->>'xp')::int > c_max_pontos OR (m->>'gold')::int > c_max_pontos
  ) THEN
    RAISE EXCEPTION 'Há pontos acima do máximo por membro (%).', c_max_pontos USING ERRCODE = 'HUB01';
  END IF;
  IF (SELECT count(DISTINCT lower(m->>'id')) FROM jsonb_array_elements(v_membros) AS m) <> jsonb_array_length(v_membros) THEN
    RAISE EXCEPTION 'O lote tem membros repetidos.' USING ERRCODE = 'HUB01';
  END IF;

  -- O registo entra ANTES dos pontos. Com dois pedidos ao mesmo tempo, o segundo espera aqui
  -- pelo primeiro e já o encontra gravado.
  INSERT INTO public.hub_lotes_pontos (id, jogo, evento, percentagem, jogado_em, conteudo)
  VALUES (v_id, v_jogo, v_evento, v_pct, v_jogado, p_lote)
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO v_lote FROM public.hub_lotes_pontos WHERE id = v_id;
    RETURN jsonb_build_object('ok', true, 'repetido', true, 'aplicados', v_lote.aplicados, 'ignorados', v_lote.ignorados);
  END IF;

  -- O fecho da época espera por este lote (e este por ele): os pontos nunca caem numa época
  -- que está a fechar neste momento.
  PERFORM 1 FROM public.ranking_season_settings WHERE id = 1 FOR SHARE;

  -- Quem não recebe, e porquê (cargo REAL: um ajudante continua a ser desbravador).
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'motivo', x.motivo) ORDER BY x.lugar, x.id), '[]'::jsonb)
    INTO v_ignorados
    FROM (
      SELECT (m->>'id')::uuid AS id,
             left(NULLIF(btrim(COALESCE(m->>'nome', '')), ''), 80) AS nome,
             (m->>'lugar')::int AS lugar,
             CASE WHEN p.id IS NULL THEN 'A conta já não existe neste site.'
                  WHEN p.role NOT IN ('desbravador', 'dirigente') THEN 'Já não é desbravador nem dirigente.'
                  WHEN (m->>'xp')::int = 0 AND (m->>'gold')::int = 0 THEN 'Não tem pontos a receber.'
             END AS motivo
        FROM jsonb_array_elements(v_membros) AS m
        LEFT JOIN public.profiles p ON p.id = (m->>'id')::uuid
    ) x
   WHERE x.motivo IS NOT NULL;

  -- Sempre pela mesma ordem, para dois lotes ao mesmo tempo não se bloquearem um ao outro.
  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  SELECT (m->>'id')::uuid, NULL, (m->>'xp')::int, (m->>'gold')::int,
         public.app_local_points_description(
           v_rotulo || CASE WHEN v_jogo = 'vana-duelo' THEN '' ELSE ' nacional — ' || v_evento END
             || ' (' || (m->>'lugar')::int || '.º lugar)', v_jogado),
         public.app_local_points_date(v_jogado)
    FROM jsonb_array_elements(v_membros) AS m
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_ignorados) AS i WHERE (i->>'id')::uuid = (m->>'id')::uuid)
   ORDER BY (m->>'id')::uuid;
  GET DIAGNOSTICS v_aplicados = ROW_COUNT;

  UPDATE public.hub_lotes_pontos SET aplicados = v_aplicados, ignorados = v_ignorados WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'repetido', false, 'aplicados', v_aplicados, 'ignorados', v_ignorados);

EXCEPTION WHEN SQLSTATE 'HUB01' THEN
  RETURN jsonb_build_object('ok', false, 'erro', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.hub_receber_pontos(text, jsonb) FROM PUBLIC;
-- O hub chama-a com a chave publishable do clube; é o token que a protege.
GRANT EXECUTE ON FUNCTION public.hub_receber_pontos(text, jsonb) TO anon, authenticated;

COMMIT;
