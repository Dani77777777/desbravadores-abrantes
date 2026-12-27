-- ============================================
-- TESTES: supabase-migration-hub-premios.sql
-- ============================================
-- Corre DEPOIS da migração, no SQL Editor do Supabase. Tudo dentro de BEGIN … ROLLBACK:
-- cria contas, um token e prémios de teste e no fim desfaz tudo. Não fica nada gravado.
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
  a uuid := gen_random_uuid();   -- desbravadora
  b uuid := gen_random_uuid();   -- dirigente
  c uuid := gen_random_uuid();   -- coordenadora
  z uuid := gen_random_uuid();   -- não existe
  v_ind uuid := gen_random_uuid();
  v_clube uuid := gen_random_uuid();
  p jsonb;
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
  UPDATE public.game_settings SET points_multiplier = 3;

  p := jsonb_build_object(
    'id', v_ind, 'tipo', 'individual', 'evento', 'Camporee de Teste', 'motivo', 'Ajudou  na cozinha ', 'xp', 100,
    'dado_em', to_char((now() - interval '2 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'membros', jsonb_build_array(jsonb_build_object('id', a, 'nome', 'Ana E.')));

  -- 1. Token errado, vazio e em falta -------------------------------------------
  FOR v_caso IN SELECT * FROM (VALUES ('errado'), (''), (NULL)) AS t(tok) LOOP
    v_estado := NULL;
    BEGIN PERFORM public.hub_receber_premio(v_caso.tok, p);
    EXCEPTION WHEN OTHERS THEN v_estado := SQLSTATE; END;
    PERFORM pg_temp.verifica(v_estado = '28000', 'token errado dá exceção 28000');
  END LOOP;

  -- 2. Prémio individual: só XP, sem autor e sem multiplicador ------------------------
  r := public.hub_receber_premio(c_token, p);
  PERFORM pg_temp.verifica(r = '{"ok": true, "repetido": false, "aplicados": 1, "ignorados": []}'::jsonb, 'individual aceite: ' || r::text);
  PERFORM pg_temp.verifica((SELECT total_xp = 100 AND season_xp = 100 AND current_gold = 0 AND season_gold = 0 FROM public.profiles WHERE id = a), 'a Ana recebeu 100 XP e nenhum Gold');
  SELECT * INTO pl FROM public.points_log WHERE target_user_id = a;
  PERFORM pg_temp.verifica(pl.awarded_by_user_id IS NULL AND pl.amount_gold = 0, 'sem autor e sem Gold');
  PERFORM pg_temp.verifica(pl.description = 'Prémio nacional — Camporee de Teste: Ajudou na cozinha', 'descrição: ' || pl.description);
  PERFORM pg_temp.verifica(pl.created_at = (p->>'dado_em')::timestamptz, 'data = hora do prémio');
  PERFORM pg_temp.verifica((SELECT category = 'premio' AND NOT is_suspicious FROM public.points_audit WHERE id = pl.id), 'a Auditoria mostra-o como prémio e não como suspeito');
  PERFORM pg_temp.verifica((SELECT tipo = 'individual' AND xp = 100 AND motivo = 'Ajudou na cozinha' AND aplicados = 1 AND conteudo = p
    FROM public.hub_premios_recebidos WHERE id = v_ind), 'prémio guardado');

  -- 3. Prémio de clube: uma conta inexistente e uma coordenadora não fazem falhar os outros ---
  r := public.hub_receber_premio(c_token, p || jsonb_build_object('id', v_clube, 'tipo', 'clube', 'motivo', 'Melhor espírito de equipa', 'xp', 50,
    'membros', jsonb_build_array(
      jsonb_build_object('id', a, 'nome', 'Ana E.'), jsonb_build_object('id', b, 'nome', 'Bruno E.'),
      jsonb_build_object('id', c, 'nome', 'Carla E.'), jsonb_build_object('id', z, 'nome', 'Zé S.'))));
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (r->>'aplicados')::int = 2 AND jsonb_array_length(r->'ignorados') = 2, 'clube: dois receberam e dois ficaram de fora');
  PERFORM pg_temp.verifica(r->'ignorados'->0->>'nome' = 'Carla E.' AND r->'ignorados'->0->>'motivo' = 'Já não é desbravador nem dirigente.', 'motivo da coordenadora');
  PERFORM pg_temp.verifica(r->'ignorados'->1->>'nome' = 'Zé S.' AND r->'ignorados'->1->>'motivo' = 'A conta já não existe neste site.', 'motivo da conta inexistente');
  PERFORM pg_temp.verifica((SELECT total_xp = 150 FROM public.profiles WHERE id = a) AND (SELECT total_xp = 50 FROM public.profiles WHERE id = b)
    AND (SELECT total_xp = 0 FROM public.profiles WHERE id = c), 'clube: o mesmo valor para cada um');

  -- 4. Repetido (mesmo com o conteúdo mudado): o resultado da primeira vez -------------
  r2 := public.hub_receber_premio(c_token, p || jsonb_build_object('id', v_clube, 'xp', 300));
  PERFORM pg_temp.verifica((r2->>'repetido')::boolean AND r2 - 'repetido' = r - 'repetido', 'repetido devolve o mesmo resultado');
  PERFORM pg_temp.verifica((SELECT count(*) = 2 FROM public.points_log WHERE target_user_id = a), 'repetido não dá pontos outra vez');

  -- 5. Prémios inválidos: { ok: false } e nada gravado ------------------------------------
  SELECT count(*) INTO n FROM public.points_log;
  FOR v_caso IN SELECT * FROM (VALUES
    ('id inválido',          '{"id": "abc"}'::jsonb),
    ('tipo desconhecido',    '{"tipo": "nacional"}'),
    ('sem tipo',             '{"tipo": null}'),
    ('evento vazio',         '{"evento": "  "}'),
    ('motivo vazio',         '{"motivo": "  "}'),
    ('sem motivo',           '{"motivo": null}'),
    ('motivo comprido',      jsonb_build_object('motivo', repeat('a', 121))),
    ('xp 0',                 '{"xp": 0}'),
    ('xp negativo',          '{"xp": -50}'),
    ('xp decimal',           '{"xp": 1.5}'),
    ('xp texto',             '{"xp": "50"}'),
    ('xp nulo',              '{"xp": null}'),
    ('xp 301',               '{"xp": 301}'),
    ('xp enorme',            '{"xp": 99999999999}'),
    ('data futura',          jsonb_build_object('dado_em', to_char(now() + interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
    ('data sem fuso',        '{"dado_em": "2026-12-01T10:00:00"}'),
    ('data impossível',      '{"dado_em": "2026-13-45T10:00:00Z"}'),
    ('data infinita',        '{"dado_em": "infinity"}'),
    ('sem membros',          '{"membros": []}'),
    ('membros não é lista',  '{"membros": {}}'),
    ('membro sem id',        '{"membros": [{"nome": "Ana"}]}'),
    ('membro não é objeto',  '{"membros": [1]}'),
    ('individual para dois', jsonb_build_object('membros', jsonb_build_array(jsonb_build_object('id', a), jsonb_build_object('id', b)))),
    ('membro repetido',      jsonb_build_object('tipo', 'clube', 'membros', jsonb_build_array(jsonb_build_object('id', a), jsonb_build_object('id', upper(a::text))))),
    ('301 membros',          jsonb_build_object('tipo', 'clube', 'membros', (SELECT jsonb_agg(jsonb_build_object('id', gen_random_uuid())) FROM generate_series(1, 301))))
  ) AS t(nome, muda) LOOP
    r := public.hub_receber_premio(c_token, p || jsonb_build_object('id', gen_random_uuid()) || v_caso.muda);
    PERFORM pg_temp.verifica(NOT (r->>'ok')::boolean AND r->>'erro' <> '', 'recusado: ' || v_caso.nome);
  END LOOP;
  FOR v_caso IN SELECT * FROM (VALUES (NULL::jsonb), ('[]'::jsonb), ('"x"'::jsonb), ('null'::jsonb)) AS t(premio) LOOP
    r := public.hub_receber_premio(c_token, v_caso.premio);
    PERFORM pg_temp.verifica(NOT (r->>'ok')::boolean, 'recusado: o prémio não é um objeto');
  END LOOP;
  PERFORM pg_temp.verifica((SELECT count(*) = n FROM public.points_log), 'os recusados não gravaram pontos');
  PERFORM pg_temp.verifica((SELECT count(*) = 2 FROM public.hub_premios_recebidos WHERE evento = 'Camporee de Teste'), 'os recusados não ficaram registados');

  -- 6. Limite aceite: 300 XP -----------------------------------------------------------------
  r := public.hub_receber_premio(c_token, p || jsonb_build_object('id', gen_random_uuid(), 'xp', 300));
  PERFORM pg_temp.verifica((r->>'aplicados')::int = 1 AND (SELECT total_xp = 450 FROM public.profiles WHERE id = a), '300 XP aceites');

  -- 7. Pontos dados à mão com a mesma descrição não passam por prémio -----------------------------
  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, description) VALUES (b, b, 10, 'Prémio nacional — Inventado: eu mesmo');
  PERFORM pg_temp.verifica((SELECT category = 'manual' AND is_suspicious FROM public.points_audit WHERE target_user_id = b AND amount_xp = 10), 'dado a si próprio: continua suspeito');

  -- 8. Prémio de uma época já fechada: conta agora, e a descrição diz quando foi --------------
  UPDATE public.ranking_season_settings SET season_started_at = now() - interval '1 minute' WHERE id = 1;
  r := public.hub_receber_premio(c_token, p || jsonb_build_object('id', gen_random_uuid(), 'xp', 20, 'dado_em', '2026-01-05T23:30:00Z',
    'membros', jsonb_build_array(jsonb_build_object('id', b))));
  PERFORM pg_temp.verifica((r->>'aplicados')::int = 1, 'época fechada: aceite');
  SELECT * INTO pl FROM public.points_log WHERE target_user_id = b AND amount_xp = 20;
  PERFORM pg_temp.verifica(pl.created_at = now(), 'época fechada: conta na época aberta');
  PERFORM pg_temp.verifica(pl.description = 'Prémio nacional — Camporee de Teste: Ajudou na cozinha (dado a 05/01/2026)', 'época fechada: ' || pl.description);

  -- 9. Conta arquivada (mudou de clube): fica de fora e o prémio não falha ------------------------
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'app_role' AND e.enumlabel = 'antigo') THEN
    PERFORM set_config('app.hub_transferencia', 'on', true);
    EXECUTE 'UPDATE public.profiles SET role = $1::public.app_role WHERE id = $2' USING 'antigo', b;
    r := public.hub_receber_premio(c_token, p || jsonb_build_object('id', gen_random_uuid(), 'membros', jsonb_build_array(jsonb_build_object('id', b))));
    PERFORM pg_temp.verifica((r->>'ok')::boolean AND (r->>'aplicados')::int = 0 AND jsonb_array_length(r->'ignorados') = 1, 'conta arquivada fica de fora');
  END IF;

  -- 10. Token revogado ---------------------------------------------------------------------------
  UPDATE public.hub_tokens SET revoked_at = now() WHERE token_hash = encode(sha256(convert_to(c_token, 'UTF8')), 'hex');
  v_estado := NULL;
  BEGIN PERFORM public.hub_receber_premio(c_token, p);
  EXCEPTION WHEN OTHERS THEN v_estado := SQLSTATE; END;
  PERFORM pg_temp.verifica(v_estado = '28000', 'token revogado');

  -- 11. Quem lê e quem escreve os prémios ------------------------------------------------------------
  PERFORM pg_temp.verifica(has_function_privilege('anon', 'public.hub_receber_premio(text, jsonb)', 'EXECUTE'), 'o hub chama-a com a chave publishable');
  PERFORM pg_temp.verifica(NOT has_function_privilege('anon', 'public.hub_token_valido(text)', 'EXECUTE'), 'hub_token_valido fechada');
  PERFORM pg_temp.verifica(NOT has_table_privilege('anon', 'public.hub_premios_recebidos', 'SELECT'), 'anon não lê os prémios');
  PERFORM pg_temp.verifica(NOT has_table_privilege('authenticated', 'public.hub_premios_recebidos', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.hub_premios_recebidos', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.hub_premios_recebidos', 'DELETE'), 'ninguém escreve diretamente');
  PERFORM set_config('teste.a', a::text, true), set_config('teste.b', b::text, true), set_config('teste.c', c::text, true);
END $$;

-- RLS com a sessão de cada um: só a coordenação real vê os prémios.
SET LOCAL row_security = on;
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_quem text; n bigint;
BEGIN
  FOREACH v_quem IN ARRAY ARRAY['a', 'b', 'c'] LOOP
    PERFORM set_config('request.jwt.claim.sub', current_setting('teste.' || v_quem), true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('teste.' || v_quem), 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM public.hub_premios_recebidos WHERE evento = 'Camporee de Teste';
    IF (v_quem = 'c') IS DISTINCT FROM (n > 0) THEN RAISE EXCEPTION 'FALHOU: leitura dos prémios por % (% linhas)', v_quem, n; END IF;
  END LOOP;
END $$;
RESET ROLE;

SELECT 'Tudo certo: todos os testes passaram.' AS resultado;

ROLLBACK;
