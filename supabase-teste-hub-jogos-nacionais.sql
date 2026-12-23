-- ============================================
-- TESTES: supabase-migration-hub-jogos-nacionais.sql
-- ============================================
-- Corre DEPOIS da migração, no SQL Editor do Supabase. Tudo dentro de BEGIN … ROLLBACK:
-- cria contas, um token e lotes de teste e no fim desfaz tudo. Não fica nada gravado.
-- Se um teste falhar, para com «FALHOU: …». Se correr até ao fim sem erro, está tudo certo.
--
-- Só não testa dois pedidos ao mesmo tempo (é preciso duas ligações à base de dados).
-- ============================================

BEGIN;

CREATE FUNCTION pg_temp.verifica(p_ok boolean, p_nome text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_nome; END IF;
END;
$$;

DO $$
DECLARE
  c_token constant text := 'hub_teste_' || replace(gen_random_uuid()::text, '-', '');
  a uuid := gen_random_uuid();   -- desbravador
  b uuid := gen_random_uuid();   -- desbravador que passa a dirigente
  c uuid := gen_random_uuid();   -- coordenador
  z uuid := gen_random_uuid();   -- não existe
  v_lote uuid := gen_random_uuid();
  l jsonb;
  r jsonb;
  r2 jsonb;
  n bigint;
  v_caso record;
  v_estado text;
  pl record;
BEGIN
  -- Preparar ------------------------------------------------------------------
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  SELECT u, 'hub-' || u || '@exemplo.invalid', now(), jsonb_build_object('full_name', nome)
    FROM (VALUES (a, 'Ana Ensaio'), (b, 'Bruno Ensaio'), (c, 'Carla Ensaio')) AS t(u, nome);
  PERFORM set_config('app.allow_role_change', 'on', true);
  UPDATE public.profiles SET role = 'dirigente' WHERE id = b;
  UPDATE public.profiles SET role = 'coordenador' WHERE id = c;
  INSERT INTO public.hub_tokens (token_hash) VALUES (encode(sha256(convert_to(c_token, 'UTF8')), 'hex'));
  -- Uma campanha ativa não pode mexer nestes pontos.
  UPDATE public.game_settings SET points_multiplier = 3 WHERE game_id = 'vana-quest';

  l := jsonb_build_object(
    'id', v_lote, 'jogo', 'vana-quest', 'evento', 'Camporee de Teste', 'percentagem', 50,
    'jogado_em', to_char((now() - interval '2 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'membros', jsonb_build_array(
      jsonb_build_object('id', a, 'nome', 'Ana E.', 'lugar', 1, 'xp', 150, 'gold', 75),
      jsonb_build_object('id', b, 'nome', 'Bruno E.', 'lugar', 4, 'xp', 90, 'gold', 45),
      jsonb_build_object('id', c, 'nome', 'Carla E.', 'lugar', 5, 'xp', 80, 'gold', 40),
      jsonb_build_object('id', z, 'nome', 'Zé S.', 'lugar', 6, 'xp', 70, 'gold', 35)));

  -- 1. Token errado, vazio e revogado -------------------------------------------
  FOR v_caso IN SELECT * FROM (VALUES ('errado'), (''), (NULL)) AS t(tok) LOOP
    v_estado := NULL;
    BEGIN PERFORM public.hub_receber_pontos(v_caso.tok, l);
    EXCEPTION WHEN OTHERS THEN v_estado := SQLSTATE; END;
    PERFORM pg_temp.verifica(v_estado = '28000', 'token errado dá exceção 28000');
  END LOOP;

  -- 2. Lote normal: uma conta inexistente e um coordenador não fazem falhar os outros ----
  r := public.hub_receber_pontos(c_token, l);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND NOT (r->>'repetido')::boolean, 'lote normal aceite');
  PERFORM pg_temp.verifica((r->>'aplicados')::int = 2, 'dois membros receberam');
  PERFORM pg_temp.verifica(jsonb_array_length(r->'ignorados') = 2, 'dois ignorados');
  PERFORM pg_temp.verifica(r->'ignorados'->0->>'motivo' = 'Já não é desbravador nem dirigente.', 'motivo do coordenador');
  PERFORM pg_temp.verifica(r->'ignorados'->1->>'motivo' = 'A conta já não existe neste site.' AND r->'ignorados'->1->>'nome' = 'Zé S.', 'motivo e nome da conta inexistente');
  PERFORM pg_temp.verifica((SELECT total_xp = 150 AND season_xp = 150 AND current_gold = 75 FROM public.profiles WHERE id = a), 'totais da Ana, sem multiplicador');
  PERFORM pg_temp.verifica((SELECT total_xp = 90 AND current_gold = 45 FROM public.profiles WHERE id = b), 'totais do Bruno');
  PERFORM pg_temp.verifica((SELECT total_xp = 0 AND current_gold = 0 FROM public.profiles WHERE id = c), 'o coordenador não recebeu');
  SELECT * INTO pl FROM public.points_log WHERE target_user_id = a;
  PERFORM pg_temp.verifica(pl.awarded_by_user_id IS NULL, 'sem autor');
  PERFORM pg_temp.verifica(pl.description = 'VanaQuest nacional — Camporee de Teste (1.º lugar)', 'descrição: ' || pl.description);
  PERFORM pg_temp.verifica(pl.created_at = (l->>'jogado_em')::timestamptz, 'data = hora do jogo');
  PERFORM pg_temp.verifica((SELECT category = 'jogo' AND NOT is_suspicious FROM public.points_audit WHERE id = pl.id), 'a Auditoria mostra-o como jogo e não como suspeito');
  PERFORM pg_temp.verifica((SELECT aplicados = 2 AND percentagem = 50 AND conteudo = l FROM public.hub_lotes_pontos WHERE id = v_lote), 'lote guardado');

  -- 3. Repetido (mesmo com o conteúdo mudado): o resultado da primeira vez -------------
  r2 := public.hub_receber_pontos(c_token, l || '{"percentagem": 150}');
  PERFORM pg_temp.verifica((r2->>'repetido')::boolean, 'repetido');
  PERFORM pg_temp.verifica(r2 - 'repetido' = r - 'repetido', 'repetido devolve o mesmo resultado');
  PERFORM pg_temp.verifica((SELECT count(*) = 1 FROM public.points_log WHERE target_user_id = a), 'repetido não dá pontos outra vez');

  -- 4. Lotes inválidos: { ok: false } e nada gravado ------------------------------------
  SELECT count(*) INTO n FROM public.points_log;
  FOR v_caso IN SELECT * FROM (VALUES
    ('percentagem 9',        '{"percentagem": 9}'::jsonb),
    ('percentagem 151',      '{"percentagem": 151}'),
    ('percentagem 52.5',     '{"percentagem": 52.5}'),
    ('percentagem texto',    '{"percentagem": "50"}'),
    ('percentagem nula',     '{"percentagem": null}'),
    ('id inválido',          '{"id": "abc"}'),
    ('jogo desconhecido',    '{"jogo": "xadrez"}'),
    ('jogo desconhecido 2',  '{"jogo": "vana-xadrez"}'),
    ('evento vazio',         '{"evento": "  "}'),
    ('data futura',          jsonb_build_object('jogado_em', to_char(now() + interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
    ('data sem fuso',        '{"jogado_em": "2026-12-01T10:00:00"}'),
    ('data impossível',      '{"jogado_em": "2026-13-45T10:00:00Z"}'),
    ('data infinita',        '{"jogado_em": "infinity"}'),
    ('sem membros',          '{"membros": []}'),
    ('membros não é lista',  '{"membros": {}}'),
    ('membro sem id',        '{"membros": [{"lugar": 1, "xp": 1, "gold": 1}]}'),
    ('membro não é objeto',  '{"membros": [1]}'),
    ('xp negativo',          jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', -5, 'gold', 0)))),
    ('xp decimal',           jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', 1.5, 'gold', 0)))),
    ('xp enorme',            jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', 99999999999, 'gold', 0)))),
    ('xp 1001',              jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', 1001, 'gold', 0)))),
    ('sem gold',             jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', 1)))),
    ('lugar 0',              jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 0, 'xp', 1, 'gold', 0)))),
    ('membro repetido',      jsonb_build_object('membros', jsonb_build_array(
                               jsonb_build_object('id', a, 'lugar', 1, 'xp', 1, 'gold', 0),
                               jsonb_build_object('id', upper(a::text), 'lugar', 2, 'xp', 1, 'gold', 0)))),
    ('301 membros',          jsonb_build_object('membros', (SELECT jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'lugar', g, 'xp', 1, 'gold', 0)) FROM generate_series(1, 301) g)))
  ) AS t(nome, muda) LOOP
    r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid()) || v_caso.muda);
    PERFORM pg_temp.verifica(NOT (r->>'ok')::boolean AND r->>'erro' <> '', 'recusado: ' || v_caso.nome);
  END LOOP;
  FOR v_caso IN SELECT * FROM (VALUES (NULL::jsonb), ('[]'::jsonb), ('"x"'::jsonb), ('null'::jsonb)) AS t(lote) LOOP
    r := public.hub_receber_pontos(c_token, v_caso.lote);
    PERFORM pg_temp.verifica(NOT (r->>'ok')::boolean, 'recusado: o lote não é um objeto');
  END LOOP;
  PERFORM pg_temp.verifica((SELECT count(*) = n FROM public.points_log), 'os lotes recusados não gravaram pontos');
  PERFORM pg_temp.verifica((SELECT count(*) = 1 FROM public.hub_lotes_pontos WHERE evento = 'Camporee de Teste'), 'os lotes recusados não ficaram registados');

  -- 5. Limites aceites: 10%, 150% e sem pontos ---------------------------------------------
  r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(), 'percentagem', 10,
    'membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', 0, 'gold', 0))));
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (r->>'aplicados')::int = 0 AND r->'ignorados'->0->>'motivo' = 'Não tem pontos a receber.', '10% e linha sem pontos');
  r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(), 'percentagem', 150,
    'membros', jsonb_build_array(jsonb_build_object('id', a, 'lugar', 1, 'xp', 450, 'gold', 225))));
  PERFORM pg_temp.verifica((r->>'aplicados')::int = 1 AND (SELECT total_xp = 600 AND current_gold = 300 FROM public.profiles WHERE id = a), '150%: 450 XP e 225 Gold');

  -- 6. Jogo de uma época já fechada: conta agora, e a descrição diz quando foi --------------
  UPDATE public.ranking_season_settings SET season_started_at = now() - interval '1 minute' WHERE id = 1;
  r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(), 'jogado_em', '2026-01-05T23:30:00Z',
    'membros', jsonb_build_array(jsonb_build_object('id', b, 'lugar', 2, 'xp', 20, 'gold', 10))));
  PERFORM pg_temp.verifica((r->>'aplicados')::int = 1, 'época fechada: aceite');
  SELECT * INTO pl FROM public.points_log WHERE target_user_id = b AND amount_xp = 20;
  PERFORM pg_temp.verifica(pl.created_at = now(), 'época fechada: conta na época aberta');
  PERFORM pg_temp.verifica(pl.description LIKE 'VanaQuest nacional — Camporee de Teste (2.º lugar) (jogado a 05/01/2026)', 'época fechada: ' || pl.description);

  -- 7. Token revogado ---------------------------------------------------------------------------
  UPDATE public.hub_tokens SET revoked_at = now() WHERE token_hash = encode(sha256(convert_to(c_token, 'UTF8')), 'hex');
  v_estado := NULL;
  BEGIN PERFORM public.hub_receber_pontos(c_token, l);
  EXCEPTION WHEN OTHERS THEN v_estado := SQLSTATE; END;
  PERFORM pg_temp.verifica(v_estado = '28000', 'token revogado');

  -- 8. Quem lê e quem escreve os lotes ------------------------------------------------------------
  PERFORM pg_temp.verifica(has_function_privilege('anon', 'public.hub_receber_pontos(text, jsonb)', 'EXECUTE'), 'o hub chama-a com a chave publishable');
  PERFORM pg_temp.verifica(NOT has_function_privilege('anon', 'public.hub_token_valido(text)', 'EXECUTE'), 'hub_token_valido fechada');
  PERFORM pg_temp.verifica(NOT has_table_privilege('anon', 'public.hub_lotes_pontos', 'SELECT'), 'anon não lê os lotes');
  PERFORM pg_temp.verifica(NOT has_table_privilege('authenticated', 'public.hub_lotes_pontos', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.hub_lotes_pontos', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.hub_lotes_pontos', 'DELETE'), 'ninguém escreve diretamente');
  PERFORM set_config('teste.a', a::text, true), set_config('teste.b', b::text, true), set_config('teste.c', c::text, true);
END $$;

-- RLS com a sessão de cada um: só a coordenação real vê os lotes.
SET LOCAL row_security = on;
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_quem text; n bigint;
BEGIN
  FOREACH v_quem IN ARRAY ARRAY['a', 'b', 'c'] LOOP
    PERFORM set_config('request.jwt.claim.sub', current_setting('teste.' || v_quem), true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('teste.' || v_quem), 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM public.hub_lotes_pontos WHERE evento = 'Camporee de Teste';
    IF (v_quem = 'c') IS DISTINCT FROM (n > 0) THEN RAISE EXCEPTION 'FALHOU: leitura dos lotes por % (% linhas)', v_quem, n; END IF;
  END LOOP;
END $$;
RESET ROLE;

SELECT 'Tudo certo: todos os testes passaram.' AS resultado;

ROLLBACK;
