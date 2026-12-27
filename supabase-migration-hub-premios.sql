-- ============================================
-- MIGRAÇÃO: PRÉMIOS NACIONAIS (recebidos do Hub Nacional)
-- ============================================
-- Num encontro com vários clubes, o super-admin do hub pode dar XP a um desbravador ou a um clube
-- que o mereça. O hub decide o valor e entrega-o aqui. Não há percentagem do líder nem Gold.
--
-- São tratados à parte dos jogos nacionais: tabela e função próprias. hub_receber_pontos() não muda.
--
-- Um clube que já esteja ligado ao hub só precisa de correr ESTE ficheiro:
--   • hub_premios_recebidos             — um registo por prémio recebido (o id é o do lote no hub).
--   • hub_receber_premio(token, premio) — chamada pelo hub com o token do clube.
--   • points_audit                      — origem nova `premio`. Sem ela, um prémio caía em «Sem
--                                         origem clara» e aparecia como suspeito.
--
-- Formato do prémio (um prémio é sempre para pessoas de um só clube, todas com o mesmo valor):
--   { "id": uuid, "tipo": "individual" | "clube", "evento": "Camporee 2027",
--     "motivo": "Melhor espírito de equipa", "xp": 50, "dado_em": "2027-07-11T18:00:00Z",
--     "membros": [ { "id": uuid, "nome": "Tomás S." } ] }
--
-- Respostas: as mesmas de hub_receber_pontos().
--   { ok: true, repetido, aplicados, ignorados: [{ id, nome, motivo }] }
--   { ok: false, erro }  — o prémio tem dados inválidos: repetir o pedido não adianta.
--   exceção 28000        — token inválido ou revogado.
--   qualquer outro erro  — falha passageira: nada ficou gravado, o hub pode repetir.
--
-- Regras:
--   • O mesmo id nunca dá pontos duas vezes, nem com dois pedidos ao mesmo tempo.
--   • Os multiplicadores e as campanhas do clube NÃO se aplicam.
--   • awarded_by_user_id = NULL: não foi ninguém deste clube (a Auditoria mostra «Hub Nacional»).
--   • Conta na época em que foi dado. Se essa época já fechou, conta agora e a descrição diz
--     «dado a dd/mm/aaaa». Nunca se mexe numa época fechada.
--   • Quem já não existe, ou já não é desbravador nem dirigente, fica em `ignorados`.
--   • De 1 a 300 XP por pessoa e até 300 pessoas. Os valores decidem-se no hub (50, 100 ou 150):
--     isto só trava valores absurdos se alguém roubar o token.
--
-- Requer: supabase-migration-hub-nacional.sql (token do hub) e
--         supabase-migration-ranking-seasons.sql (épocas do ranking).
-- NÃO precisa dos jogos nacionais, da loja do hub nem da app Vana Local.
-- ATENÇÃO: se voltares a correr supabase-migration-points-security-audit.sql, -audit-helper-label.sql,
-- -audit-vanasketch.sql ou -audit-pergunta-semana.sql, corre este outra vez a seguir: elas repõem
-- versões antigas da vista points_audit.
-- Nos Açores: troca 'Europe/Lisbon' por 'Atlantic/Azores' neste ficheiro ANTES de o correr.
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- Testes: supabase-teste-hub-premios.sql.
-- ============================================

BEGIN;

-- 0. O QUE TEM DE EXISTIR ANTES ------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.hub_tokens') IS NULL OR to_regprocedure('public.hub_is_real_coordinator()') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-hub-nacional.sql.';
  END IF;
  IF to_regprocedure('public.ranking_season_start()') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-ranking-seasons.sql (e a -gold).';
  END IF;
  IF to_regclass('public.points_audit') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-points-security-audit.sql e as outras da Auditoria.';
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

-- Data dos pontos: igual à de supabase-migration-app-local-resultados.sql.
CREATE OR REPLACE FUNCTION public.app_local_points_date(p_played_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN p_played_at >= public.ranking_season_start() THEN p_played_at ELSE now() END;
$$;
GRANT EXECUTE ON FUNCTION public.app_local_points_date(timestamptz) TO service_role;

-- 2. PRÉMIOS RECEBIDOS ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hub_premios_recebidos (
  id           uuid PRIMARY KEY,                    -- dado pelo hub; é o que evita repetidos
  tipo         text NOT NULL CHECK (tipo IN ('individual', 'clube')),
  evento       text NOT NULL,
  motivo       text NOT NULL,
  xp           integer NOT NULL CHECK (xp BETWEEN 1 AND 300),   -- a cada pessoa
  dado_em      timestamptz NOT NULL,
  recebido_em  timestamptz NOT NULL DEFAULT now(),
  conteudo     jsonb NOT NULL,                      -- o prémio tal como o hub o enviou
  aplicados    integer NOT NULL DEFAULT 0,          -- quantos membros receberam
  ignorados    jsonb NOT NULL DEFAULT '[]'::jsonb   -- [{ id, nome, motivo }]
);
CREATE INDEX IF NOT EXISTS hub_premios_recebidos_recebido_idx ON public.hub_premios_recebidos (recebido_em DESC);
COMMENT ON TABLE public.hub_premios_recebidos IS 'Prémios nacionais recebidos do Hub Nacional (um registo por prémio). Só hub_receber_premio() escreve.';

ALTER TABLE public.hub_premios_recebidos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hub: coordenação real lê os prémios recebidos" ON public.hub_premios_recebidos;
CREATE POLICY "Hub: coordenação real lê os prémios recebidos" ON public.hub_premios_recebidos
  FOR SELECT USING (public.hub_is_real_coordinator());
-- Sem políticas de escrita: ninguém escreve diretamente.
REVOKE ALL ON public.hub_premios_recebidos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hub_premios_recebidos TO authenticated;
GRANT ALL ON public.hub_premios_recebidos TO service_role;

-- 3. RECEBER UM PRÉMIO (chamado pelo hub) --------------------------------------------------
-- Os erros de validação usam o código HUB01: só esses voltam em { ok: false, erro }.
CREATE OR REPLACE FUNCTION public.hub_receber_premio(p_token text, p_premio jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  c_max_membros constant int := 300;
  c_max_xp constant int := 300;
  v_id uuid;
  v_tipo text;
  v_evento text;
  v_motivo text;
  v_xp int;
  v_dado timestamptz;
  v_membros jsonb;
  v_descricao text;
  v_ignorados jsonb;
  v_aplicados int;
  v_premio public.hub_premios_recebidos%ROWTYPE;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;

  -- Validar o prémio todo antes de escrever.
  IF p_premio IS NULL OR jsonb_typeof(p_premio) <> 'object' THEN
    RAISE EXCEPTION 'Prémio inválido.' USING ERRCODE = 'HUB01';
  END IF;
  IF COALESCE(p_premio->>'id', '') !~ c_uuid THEN
    RAISE EXCEPTION 'O id do prémio é inválido.' USING ERRCODE = 'HUB01';
  END IF;
  v_id := (p_premio->>'id')::uuid;

  -- Repetido (o caso normal: o hub não recebeu a primeira resposta).
  SELECT * INTO v_premio FROM public.hub_premios_recebidos WHERE id = v_id;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'repetido', true, 'aplicados', v_premio.aplicados, 'ignorados', v_premio.ignorados);
  END IF;

  v_tipo := COALESCE(p_premio->>'tipo', '');
  IF v_tipo NOT IN ('individual', 'clube') THEN
    RAISE EXCEPTION 'O tipo do prémio é inválido.' USING ERRCODE = 'HUB01';
  END IF;
  v_evento := btrim(regexp_replace(COALESCE(p_premio->>'evento', ''), '\s+', ' ', 'g'));
  IF char_length(v_evento) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'O nome do evento é inválido.' USING ERRCODE = 'HUB01';
  END IF;
  v_motivo := btrim(regexp_replace(COALESCE(p_premio->>'motivo', ''), '\s+', ' ', 'g'));
  IF char_length(v_motivo) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'O motivo do prémio é inválido.' USING ERRCODE = 'HUB01';
  END IF;
  -- Em dois passos: o Postgres não garante a ordem dentro de um OR, e o ::int rebentava com 1.5.
  IF jsonb_typeof(p_premio->'xp') IS DISTINCT FROM 'number' OR p_premio->>'xp' !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'O XP tem de ser um número inteiro entre 1 e %.', c_max_xp USING ERRCODE = 'HUB01';
  END IF;
  v_xp := (p_premio->>'xp')::int;
  IF v_xp NOT BETWEEN 1 AND c_max_xp THEN
    RAISE EXCEPTION 'O XP tem de ser um número inteiro entre 1 e %.', c_max_xp USING ERRCODE = 'HUB01';
  END IF;

  -- A data traz sempre o fuso (Z ou +01:00), para não depender da hora do servidor.
  BEGIN
    IF COALESCE(p_premio->>'dado_em', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:?[0-9]{2})$' THEN
      RAISE EXCEPTION 'A data do prémio é inválida.' USING ERRCODE = 'HUB01';
    END IF;
    v_dado := (p_premio->>'dado_em')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_time_zone_displacement_value THEN
    RAISE EXCEPTION 'A data do prémio é inválida.' USING ERRCODE = 'HUB01';
  END;
  -- Quem marca a hora é o servidor do hub: só se aceitam pequenas diferenças de relógio.
  IF v_dado > now() + interval '10 minutes' THEN
    RAISE EXCEPTION 'A data do prémio está no futuro.' USING ERRCODE = 'HUB01';
  END IF;
  v_dado := LEAST(v_dado, now());

  v_membros := p_premio->'membros';
  IF jsonb_typeof(v_membros) IS DISTINCT FROM 'array' OR jsonb_array_length(v_membros) = 0 THEN
    RAISE EXCEPTION 'O prémio não tem membros.' USING ERRCODE = 'HUB01';
  END IF;
  IF jsonb_array_length(v_membros) > c_max_membros THEN
    RAISE EXCEPTION 'O prémio tem membros a mais (máximo %).', c_max_membros USING ERRCODE = 'HUB01';
  END IF;
  IF v_tipo = 'individual' AND jsonb_array_length(v_membros) <> 1 THEN
    RAISE EXCEPTION 'Um prémio individual é só para uma pessoa.' USING ERRCODE = 'HUB01';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_membros) AS m
     WHERE jsonb_typeof(m) <> 'object' OR COALESCE(m->>'id', '') !~ c_uuid
  ) THEN
    RAISE EXCEPTION 'Há um membro com o id inválido.' USING ERRCODE = 'HUB01';
  END IF;
  IF (SELECT count(DISTINCT lower(m->>'id')) FROM jsonb_array_elements(v_membros) AS m) <> jsonb_array_length(v_membros) THEN
    RAISE EXCEPTION 'O prémio tem membros repetidos.' USING ERRCODE = 'HUB01';
  END IF;

  -- O registo entra ANTES dos pontos. Com dois pedidos ao mesmo tempo, o segundo espera aqui
  -- pelo primeiro e já o encontra gravado.
  INSERT INTO public.hub_premios_recebidos (id, tipo, evento, motivo, xp, dado_em, conteudo)
  VALUES (v_id, v_tipo, v_evento, v_motivo, v_xp, v_dado, p_premio)
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO v_premio FROM public.hub_premios_recebidos WHERE id = v_id;
    RETURN jsonb_build_object('ok', true, 'repetido', true, 'aplicados', v_premio.aplicados, 'ignorados', v_premio.ignorados);
  END IF;

  -- O fecho da época espera por este prémio (e este por ele): os pontos nunca caem numa época
  -- que está a fechar neste momento.
  PERFORM 1 FROM public.ranking_season_settings WHERE id = 1 FOR SHARE;

  -- Quem não recebe, e porquê (cargo REAL: um ajudante continua a ser desbravador).
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'motivo', x.motivo) ORDER BY x.nome, x.id), '[]'::jsonb)
    INTO v_ignorados
    FROM (
      SELECT (m->>'id')::uuid AS id,
             left(NULLIF(btrim(COALESCE(m->>'nome', '')), ''), 80) AS nome,
             CASE WHEN p.id IS NULL THEN 'A conta já não existe neste site.'
                  WHEN p.role NOT IN ('desbravador', 'dirigente') THEN 'Já não é desbravador nem dirigente.'
             END AS motivo
        FROM jsonb_array_elements(v_membros) AS m
        LEFT JOIN public.profiles p ON p.id = (m->>'id')::uuid
    ) x
   WHERE x.motivo IS NOT NULL;

  v_descricao := 'Prémio nacional — ' || v_evento || ': ' || v_motivo
    || CASE WHEN v_dado >= public.ranking_season_start() THEN ''
            ELSE ' (dado a ' || to_char(v_dado AT TIME ZONE 'Europe/Lisbon', 'DD/MM/YYYY') || ')' END;

  -- Sempre pela mesma ordem, para dois prémios ao mesmo tempo não se bloquearem um ao outro.
  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  SELECT (m->>'id')::uuid, NULL, v_xp, 0, v_descricao, public.app_local_points_date(v_dado)
    FROM jsonb_array_elements(v_membros) AS m
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_ignorados) AS i WHERE (i->>'id')::uuid = (m->>'id')::uuid)
   ORDER BY (m->>'id')::uuid;
  GET DIAGNOSTICS v_aplicados = ROW_COUNT;

  UPDATE public.hub_premios_recebidos SET aplicados = v_aplicados, ignorados = v_ignorados WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'repetido', false, 'aplicados', v_aplicados, 'ignorados', v_ignorados);

EXCEPTION WHEN SQLSTATE 'HUB01' THEN
  RETURN jsonb_build_object('ok', false, 'erro', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.hub_receber_premio(text, jsonb) FROM PUBLIC;
-- O hub chama-a com a chave publishable do clube; é o token que a protege.
GRANT EXECUTE ON FUNCTION public.hub_receber_premio(text, jsonb) TO anon, authenticated;

-- 4. AUDITORIA: ORIGEM «PRÉMIO» --------------------------------------------------------------
-- Igual à de supabase-migration-audit-pergunta-semana.sql, com uma linha a mais. Só conta como
-- prémio o que não tem autor: ninguém esconde pontos dados à mão escrevendo esta descrição.
CREATE OR REPLACE VIEW public.points_audit WITH (security_invoker = true) AS
SELECT
  y.*,
  (
    (y.is_self AND y.awarded_by_real_role IS DISTINCT FROM 'coordenador'
     AND y.category IN ('manual', 'tarefa', 'evento', 'sugestao'))
    OR y.category = 'outro'
  ) AS is_suspicious
FROM (
  SELECT
    x.id, x.created_at, x.target_user_id, x.target_name, x.target_avatar, x.target_section, x.target_role,
    x.awarded_by_user_id, x.awarded_by_name, x.awarded_by_role, x.awarded_by_real_role,
    x.awarded_by_helper_role, x.awarded_by_helper_section,
    x.amount_xp, x.amount_gold, x.description, x.event_id, x.is_self,
    CASE
      WHEN x.is_self AND x.awarded_by_real_role = 'coordenador'
           AND x.base_category IN ('manual', 'sugestao', 'outro') THEN 'auto'
      ELSE x.base_category
    END AS category
  FROM (
    SELECT
      pl.id,
      pl.created_at,
      pl.target_user_id,
      t.full_name              AS target_name,
      t.avatar_url             AS target_avatar,
      t.section::text          AS target_section,
      t.role::text             AS target_role,
      pl.awarded_by_user_id,
      a.full_name              AS awarded_by_name,
      COALESCE(a.helper_role, a.role)::text AS awarded_by_role,
      a.role::text             AS awarded_by_real_role,
      a.helper_role::text      AS awarded_by_helper_role,
      a.helper_section::text   AS awarded_by_helper_section,
      pl.amount_xp,
      pl.amount_gold,
      pl.description,
      pl.event_id,
      (pl.awarded_by_user_id IS NOT NULL AND pl.awarded_by_user_id = pl.target_user_id) AS is_self,
      CASE
        WHEN pl.description ILIKE 'Reset de pontos%'                  THEN 'reset'
        WHEN pl.event_id IS NOT NULL                                  THEN 'evento'
        WHEN pl.awarded_by_user_id IS NULL
         AND pl.description LIKE 'Prémio nacional — %'                THEN 'premio'
        WHEN pl.description ILIKE 'Tarefa concluída%'                 THEN 'tarefa'
        WHEN pl.description ILIKE 'Resgate de código%'
          OR pl.description ILIKE 'Questão resolvida%'                THEN 'qr'
        WHEN pl.description ILIKE 'Recompensa por sugestão%'          THEN 'sugestao'
        WHEN pl.description ILIKE 'Resposta a inquérito%'             THEN 'inquerito'
        WHEN pl.description ILIKE 'Compra na Loja%'
          OR pl.description ILIKE 'Desconto na Loja%'
          OR pl.description ILIKE 'Reembolso de compra%'              THEN 'loja'
        WHEN pl.description ILIKE 'Transferência%'                    THEN 'transferencia'
        WHEN pl.description ILIKE 'Pergunta da Semana%'               THEN 'pergunta'
        WHEN pl.description ILIKE 'Vantur%'
          OR pl.description ILIKE 'Vana%'
          OR pl.description ILIKE '%VanaWords%'
          OR pl.description ILIKE '%VanaSketch%'                      THEN 'jogo'
        WHEN COALESCE(a.helper_role, a.role)::text IN ('dirigente', 'coordenador') THEN 'manual'
        ELSE 'outro'
      END AS base_category
    FROM public.points_log pl
    LEFT JOIN public.profiles t ON t.id = pl.target_user_id
    LEFT JOIN public.profiles a ON a.id = pl.awarded_by_user_id
  ) x
) y;

GRANT SELECT ON public.points_audit TO authenticated;

COMMIT;
