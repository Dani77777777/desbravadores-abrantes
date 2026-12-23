-- ============================================
-- MIGRAÇÃO: PONTOS DOS JOGOS NACIONAIS (recebidos do Hub Nacional)
-- ============================================
-- Num acampamento regional ou nacional joga-se com desbravadores de vários núcleos. O hub
-- calcula a classificação, o líder de cada núcleo escolhe a percentagem (10% a 150%) e só
-- então os pontos chegam aqui, já com os valores finais.
--
-- A receção fica TODA neste ficheiro: um clube que já esteja ligado ao hub só precisa de o
-- correr. O código do site só acrescenta a lista em Gestão → Hub Nacional.
--
--   • hub_lotes_pontos                — um registo por jogo recebido (o id é o do lote no hub).
--   • hub_receber_pontos(token, lote) — chamada pelo hub com o token do clube.
--
-- Formato do lote:
--   { "id": uuid, "jogo": "vana-quest", "evento": "Camporee 2027", "percentagem": 50,
--     "jogado_em": "2027-07-10T21:30:00Z",
--     "membros": [ { "id": uuid, "nome": "Tomás S.", "lugar": 1, "xp": 150, "gold": 75 } ] }
--   `xp` e `gold` já vêm com a percentagem aplicada; `lugar` é o da classificação nacional.
--
-- Respostas:
--   { ok: true, repetido, aplicados, ignorados: [{ id, nome, motivo }] }
--   { ok: false, erro }  — o lote tem dados inválidos: repetir o pedido não adianta.
--   exceção 28000        — token inválido ou revogado.
--   qualquer outro erro  — falha passageira: nada ficou gravado, o hub pode repetir.
--
-- Regras:
--   • O mesmo id nunca dá pontos duas vezes, nem com dois pedidos ao mesmo tempo. Repetido
--     devolve o resultado da primeira vez.
--   • Os multiplicadores e as campanhas do clube NÃO se aplicam a estes pontos.
--   • awarded_by_user_id = NULL: não foi ninguém deste clube (a Auditoria mostra «Hub Nacional»).
--   • Data e época: a hora do jogo, para contar na época certa. Se essa época já fechou, conta
--     agora e a descrição diz «jogado a dd/mm/aaaa». Nunca se mexe numa época fechada.
--   • Quem já não existe, ou já não é desbravador nem dirigente, fica em `ignorados` com o
--     motivo e não faz falhar os outros.
--   • Até 300 membros por lote e 1000 XP / 1000 Gold por linha. Não é um teto dos jogos (o
--     máximo a 150% é 450 XP e 225 Gold): só trava valores absurdos.
--
-- Requer: supabase-migration-hub-nacional.sql (token do hub) e
--         supabase-migration-ranking-seasons.sql (épocas do ranking).
-- NÃO precisa da loja do hub nem da app Vana Local: as funções delas que usa estão aqui, iguais.
-- Nos Açores: troca 'Europe/Lisbon' por 'Atlantic/Azores' neste ficheiro ANTES de o correr.
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

BEGIN;

-- 0. O QUE TEM DE EXISTIR ANTES ------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.hub_tokens') IS NULL OR to_regprocedure('public.hub_is_real_coordinator()') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-hub-nacional.sql.';
  END IF;
  IF to_regprocedure('public.ranking_season_start()') IS NULL OR to_regprocedure('public.ranking_game_label(text)') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-ranking-seasons.sql (e a -gold).';
  END IF;
END $$;

-- 1. FUNÇÕES PARTILHADAS --------------------------------------------------------------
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

-- 2. LOTES RECEBIDOS --------------------------------------------------------------------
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

-- 3. RECEBER UM LOTE (chamado pelo hub) ----------------------------------------------------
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
           v_rotulo || ' nacional — ' || v_evento || ' (' || (m->>'lugar')::int || '.º lugar)', v_jogado),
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
