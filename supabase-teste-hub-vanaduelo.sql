-- ============================================
-- TESTES: supabase-migration-hub-vanaduelo.sql
-- ============================================
-- Corre DEPOIS da migração, no SQL Editor do Supabase. Tudo dentro de BEGIN … ROLLBACK:
-- cria contas, um token e lotes de teste e no fim desfaz tudo. Não fica nada gravado.
-- Se um teste falhar, para com «FALHOU: …». Se correr até ao fim sem erro, está tudo certo.
--
-- As validações do lote que são comuns aos jogos nacionais (ids, datas, limites, permissões)
-- estão em supabase-teste-hub-jogos-nacionais.sql, que também tem de continuar a passar.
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
  a uuid := gen_random_uuid();   -- desbravadora investida
  b uuid := gen_random_uuid();   -- desbravador por investir
  d uuid := gen_random_uuid();   -- dirigente
  c uuid := gen_random_uuid();   -- coordenadora
  v_lote uuid := gen_random_uuid();
  l jsonb;
  r jsonb;
  r2 jsonb;
  j jsonb;
  n bigint;
  v_pct int;
  pl record;
BEGIN
  -- Preparar ------------------------------------------------------------------
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  SELECT u, 'hub-' || u || '@exemplo.invalid', now(), jsonb_build_object('full_name', nome)
    FROM (VALUES (a, 'Ana Ensaio'), (b, 'Bruno Ensaio'), (d, 'Dário Ensaio'), (c, 'Carla Ensaio')) AS t(u, nome);
  PERFORM set_config('app.allow_role_change', 'on', true);
  -- A investidura só se muda com sessão de coordenação: primeiro a Carla, depois o resto por ela.
  UPDATE public.profiles SET role = 'coordenador' WHERE id = c;
  UPDATE public.profiles SET role = 'dirigente' WHERE id = d;
  PERFORM set_config('request.jwt.claim.sub', c::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
  UPDATE public.profiles SET is_invested = true WHERE id = a;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.hub_tokens (token_hash) VALUES (encode(sha256(convert_to(c_token, 'UTF8')), 'hex'));

  -- 1. O ranking nacional leva a investidura, e o resto fica igual ------------------------
  r := public.ranking_nacional(c_token);
  PERFORM pg_temp.verifica((r->>'versao_api')::int = 1, 'versao_api continua a 1');
  PERFORM pg_temp.verifica((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k)
    = ARRAY['epoca', 'gerado_em', 'jogadores', 'lideres', 'nome_clube', 'proximas_atividades', 'versao_api'], 'os campos da resposta são os de sempre');
  SELECT x INTO j FROM jsonb_array_elements(r->'jogadores') x WHERE x->>'id' = a::text;
  PERFORM pg_temp.verifica(j->'investido' = 'true'::jsonb, 'a Ana é investida');
  PERFORM pg_temp.verifica((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(j) k)
    = ARRAY['atividade', 'classe', 'foto', 'id', 'investido', 'nome', 'papel', 'ultima_atividade'], 'cada jogador só ganhou o campo investido');
  PERFORM pg_temp.verifica(j->>'nome' = 'Ana E.' AND j->>'papel' = 'desbravador', 'nome curto e papel');
  SELECT x INTO j FROM jsonb_array_elements(r->'jogadores') x WHERE x->>'id' = b::text;
  PERFORM pg_temp.verifica(j->'investido' = 'false'::jsonb, 'o Bruno não é investido');
  SELECT x INTO j FROM jsonb_array_elements(r->'jogadores') x WHERE x->>'id' = d::text;
  PERFORM pg_temp.verifica(j->>'papel' = 'dirigente' AND jsonb_typeof(j->'investido') = 'boolean', 'o dirigente vai com o papel e com o campo');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'jogadores') x WHERE x->>'id' = c::text), 'a coordenadora não entra nos jogadores');

  -- 2. Nome do jogo -------------------------------------------------------------------------
  PERFORM pg_temp.verifica(public.ranking_game_label('vana-duelo') = 'VanaDuelo', 'nome do VanaDuelo');
  PERFORM pg_temp.verifica(public.ranking_game_label('vana-coro') = 'VanaCoro' AND public.ranking_game_label('vantur') = 'VANTUR'
    AND public.ranking_game_label('xadrez') = 'xadrez', 'os outros nomes ficam iguais');

  -- 3. Lote do VanaDuelo ----------------------------------------------------------------------
  l := jsonb_build_object(
    'id', v_lote, 'jogo', 'vana-duelo', 'evento', 'VanaDuelo de Teste', 'percentagem', 100,
    'jogado_em', to_char((now() - interval '2 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'membros', jsonb_build_array(
      jsonb_build_object('id', a, 'nome', 'Ana E.', 'lugar', 1, 'xp', 30, 'gold', 15),
      jsonb_build_object('id', d, 'nome', 'Dário E.', 'lugar', 2, 'xp', 10, 'gold', 5),
      jsonb_build_object('id', c, 'nome', 'Carla E.', 'lugar', 3, 'xp', 10, 'gold', 5)));
  r := public.hub_receber_pontos(c_token, l);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND NOT (r->>'repetido')::boolean AND (r->>'aplicados')::int = 2, 'lote aceite, dois receberam');
  PERFORM pg_temp.verifica(jsonb_array_length(r->'ignorados') = 1 AND r->'ignorados'->0->>'id' = c::text
    AND r->'ignorados'->0->>'motivo' = 'Já não é desbravador nem dirigente.', 'a coordenadora fica de fora, com o motivo');
  SELECT * INTO pl FROM public.points_log WHERE target_user_id = a;
  PERFORM pg_temp.verifica(pl.description = 'VanaDuelo (1.º lugar)', 'descrição: ' || pl.description);
  PERFORM pg_temp.verifica(pl.amount_xp = 30 AND pl.amount_gold = 15 AND pl.awarded_by_user_id IS NULL
    AND pl.created_at = (l->>'jogado_em')::timestamptz, 'valores, sem autor, à hora do jogo');
  PERFORM pg_temp.verifica((SELECT description = 'VanaDuelo (2.º lugar)' FROM public.points_log WHERE target_user_id = d), 'descrição do 2.º lugar');
  PERFORM pg_temp.verifica((SELECT total_xp = 30 AND season_xp = 30 AND current_gold = 15 FROM public.profiles WHERE id = a), 'totais e época da Ana');
  PERFORM pg_temp.verifica((SELECT jogo = 'vana-duelo' AND percentagem = 100 AND aplicados = 2 AND conteudo = l FROM public.hub_lotes_pontos WHERE id = v_lote), 'lote guardado');

  -- 4. Repetido não dá pontos outra vez ----------------------------------------------------------
  r2 := public.hub_receber_pontos(c_token, l);
  PERFORM pg_temp.verifica((r2->>'repetido')::boolean AND r2 - 'repetido' = r - 'repetido', 'repetido devolve o mesmo resultado');
  PERFORM pg_temp.verifica((SELECT count(*) = 1 FROM public.points_log WHERE target_user_id = a), 'repetido não dá pontos outra vez');

  -- 5. No VanaDuelo a percentagem é sempre 100 ------------------------------------------------------
  SELECT count(*) INTO n FROM public.points_log;
  FOREACH v_pct IN ARRAY ARRAY[10, 50, 99, 101, 150] LOOP
    r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(), 'percentagem', v_pct));
    PERFORM pg_temp.verifica(NOT (r->>'ok')::boolean AND r->>'erro' = 'No VanaDuelo a percentagem é sempre 100.', 'recusado: ' || v_pct || '%');
  END LOOP;
  PERFORM pg_temp.verifica((SELECT count(*) = n FROM public.points_log)
    AND (SELECT count(*) = 1 FROM public.hub_lotes_pontos WHERE evento = 'VanaDuelo de Teste'), 'os recusados não gravaram nada');

  -- 6. Três jogos no mesmo dia: a Auditoria mostra-os como jogo e não como suspeitos ------------------
  FOR n IN 1..2 LOOP
    r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(),
      'membros', jsonb_build_array(jsonb_build_object('id', a, 'nome', 'Ana E.', 'lugar', 1, 'xp', 30, 'gold', 15))));
    PERFORM pg_temp.verifica((r->>'aplicados')::int = 1, 'mais um jogo no mesmo dia');
  END LOOP;
  PERFORM pg_temp.verifica((SELECT count(*) = 3 AND bool_and(category = 'jogo' AND NOT is_suspicious)
    FROM public.points_audit WHERE target_user_id = a), 'Auditoria: três jogos, nenhum suspeito');

  -- 7. Os jogos nacionais continuam como estavam -------------------------------------------------------
  r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(), 'jogo', 'vana-quest', 'evento', 'Camporee de Teste', 'percentagem', 50,
    'membros', jsonb_build_array(jsonb_build_object('id', b, 'nome', 'Bruno E.', 'lugar', 4, 'xp', 90, 'gold', 45))));
  PERFORM pg_temp.verifica((r->>'aplicados')::int = 1 AND (SELECT description = 'VanaQuest nacional — Camporee de Teste (4.º lugar)'
    FROM public.points_log WHERE target_user_id = b), 'VanaQuest nacional: percentagem livre e a descrição de sempre');

  -- 8. Jogo de uma época já fechada ---------------------------------------------------------------------
  UPDATE public.ranking_season_settings SET season_started_at = now() - interval '1 minute' WHERE id = 1;
  r := public.hub_receber_pontos(c_token, l || jsonb_build_object('id', gen_random_uuid(), 'jogado_em', '2026-01-05T21:30:00Z',
    'membros', jsonb_build_array(jsonb_build_object('id', b, 'lugar', 2, 'xp', 10, 'gold', 5))));
  SELECT * INTO pl FROM public.points_log WHERE target_user_id = b AND amount_xp = 10;
  PERFORM pg_temp.verifica(pl.created_at = now() AND pl.description = 'VanaDuelo (2.º lugar) (jogado a 05/01/2026)', 'época fechada: ' || pl.description);

  -- 9. Permissões: iguais às de antes ---------------------------------------------------------------------
  PERFORM pg_temp.verifica(has_function_privilege('anon', 'public.ranking_nacional(text)', 'EXECUTE')
    AND has_function_privilege('anon', 'public.hub_receber_pontos(text, jsonb)', 'EXECUTE'), 'o hub chama as duas com a chave publishable');
  PERFORM pg_temp.verifica(NOT has_function_privilege('anon', 'public.hub_token_valido(text)', 'EXECUTE')
    AND NOT has_table_privilege('anon', 'public.hub_lotes_pontos', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.hub_lotes_pontos', 'INSERT'), 'o resto continua fechado');
END $$;

SELECT 'Tudo certo: todos os testes passaram.' AS resultado;

ROLLBACK;
