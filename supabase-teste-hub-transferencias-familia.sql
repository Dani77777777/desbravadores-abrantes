-- ============================================
-- TESTES: supabase-migration-hub-transferencias-familia.sql
-- ============================================
-- Corre DEPOIS da migração, no SQL Editor do Supabase. Tudo dentro de BEGIN … ROLLBACK:
-- cria contas, uma família, um token e pedidos de teste e no fim desfaz tudo. Não fica nada gravado.
-- Se um teste falhar, para com «FALHOU: …». Se correr até ao fim sem erro, está tudo certo.
--
-- O mesmo site faz aqui de clube antigo (grupos s_…) e de clube novo (grupos e_…).
-- ============================================

BEGIN;

CREATE FUNCTION pg_temp.verifica(p_ok boolean, p_nome text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_nome; END IF;
END;
$$;

-- Entrar com a sessão de alguém (NULL = o hub, sem sessão).
CREATE FUNCTION pg_temp.sessao(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
  PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '' ELSE jsonb_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
END;
$$;

-- A instrução tem de falhar com um erro que contenha este texto.
CREATE FUNCTION pg_temp.recusa(p_sql text, p_texto text, p_nome text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ILIKE '%' || p_texto || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'FALHOU: % (outro erro: %)', p_nome, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (não recusou)', p_nome;
END;
$$;

CREATE FUNCTION pg_temp.pontos(p_user uuid, p_xp int, p_gold int, p_quando timestamptz DEFAULT now()) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.points_log (target_user_id, amount_xp, amount_gold, description, created_at) VALUES (p_user, p_xp, p_gold, 'Vantur', p_quando);
$$;

-- [{ id, sub }, …] para pedir_grupo.
CREATE FUNCTION pg_temp.pessoas(VARIADIC p uuid[]) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'sub', s)) FROM unnest(p) s;
$$;

-- O id que uma pessoa tem num pedido.
CREATE FUNCTION pg_temp.linha(p_grupo uuid, p_nome text) RETURNS text LANGUAGE sql AS $$
  SELECT id::text FROM public.hub_transferencias WHERE grupo = p_grupo AND nome = p_nome;
$$;

DO $$
DECLARE
  c_token constant text := 'hub_teste_' || replace(gen_random_uuid()::text, '-', '');
  c1 uuid := gen_random_uuid();   -- coordenadora que decide
  c2 uuid := gen_random_uuid();   -- coordenador que também é pai
  mae uuid := gen_random_uuid();
  pai uuid := gen_random_uuid();
  f1 uuid := gen_random_uuid();   -- filha sem email
  f2 uuid := gen_random_uuid();   -- filho sem email
  jov uuid := gen_random_uuid();  -- filho com email próprio
  fora uuid := gen_random_uuid(); -- de outra família
  n_mae uuid := gen_random_uuid(); n_f1 uuid := gen_random_uuid(); n_f2 uuid := gen_random_uuid(); n_x uuid := gen_random_uuid();
  g uuid; s_1 uuid; e_1 uuid;
  fam uuid; fam_nova uuid; fam_c uuid;
  v_inicio timestamptz; v_ano int; v_prod uuid; v_compra uuid;
  r jsonb; r2 jsonb; j jsonb; pp jsonb; dados jsonb; v_sai jsonb; v_pronta jsonb;
  n bigint;
BEGIN
  -- Preparar ------------------------------------------------------------------
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  SELECT u, 'hub-' || u || '@exemplo.invalid', now(), jsonb_build_object('full_name', nome)
    FROM (VALUES (c1, 'Carla Ensaio'), (c2, 'Carlos Prova'), (mae, 'Marta Ensaio'), (pai, 'Paulo Ensaio'), (f1, 'Rita Ensaio'), (f2, 'Tiago Ensaio'),
                 (jov, 'Joana Ensaio'), (fora, 'Bruno Outro'), (n_mae, 'Marta Sofia Ensaio'), (n_f1, 'Rita Ensaio'), (n_f2, 'Tiago Ensaio'), (n_x, 'Pipoca Doce')) AS t(u, nome);
  PERFORM set_config('app.allow_role_change', 'on', true);
  UPDATE public.profiles SET role = 'coordenador' WHERE id IN (c1, c2);
  PERFORM set_config('app.allow_role_change', '', true);
  UPDATE public.profiles SET section = 'exploradores' WHERE id IN (mae, pai, f1, f2, jov, fora, n_mae, n_f1, n_f2, n_x);
  INSERT INTO public.hub_tokens (token_hash) VALUES (encode(sha256(convert_to(c_token, 'UTF8')), 'hex'));
  INSERT INTO public.club_families (name) VALUES ('Família Ensaio') RETURNING id INTO fam;
  INSERT INTO public.club_family_members (family_id, user_id, kind, managed, added_by)
  VALUES (fam, mae, 'adult', false, mae), (fam, f1, 'child', true, mae), (fam, f2, 'child', true, mae), (fam, jov, 'child', false, mae);
  INSERT INTO public.club_families (name) VALUES ('Ensaio nova') RETURNING id INTO fam_nova;
  INSERT INTO public.club_family_members (family_id, user_id, kind, managed, added_by)
  VALUES (fam_nova, n_mae, 'adult', false, n_mae), (fam_nova, n_f1, 'child', true, n_mae), (fam_nova, n_f2, 'child', true, n_mae);

  v_inicio := date_trunc('second', now()) - interval '60 days';
  UPDATE public.ranking_season_settings SET season_started_at = v_inicio, next_reset_at = now() + interval '100 days' WHERE id = 1
    RETURNING current_year INTO v_ano;
  PERFORM pg_temp.pontos(mae, 1000, 50);
  PERFORM pg_temp.pontos(f1, 4000, 100, v_inicio - interval '10 days');
  PERFORM pg_temp.pontos(f1, 2000, 30);
  PERFORM pg_temp.pontos(f2, 500, 10);
  PERFORM pg_temp.pontos(jov, 800, 20);

  -- 1. Token errado --------------------------------------------------------------
  g := gen_random_uuid();
  PERFORM pg_temp.recusa(format('SELECT public.%s', f), 'token_invalido', 'token errado: ' || f) FROM unnest(ARRAY[
    format('hub_transferencia_familia(''errado'', %L)', mae), format('hub_transferencia_pedir_grupo(''errado'', %L, %L, ''[]'', ''X'')', g, mae),
    format('hub_transferencia_resumo_grupo(''errado'', %L)', g), format('hub_transferencia_sair_grupo(NULL, %L, ''{}'')', g),
    format('hub_transferencia_propor_grupo(''errado'', %L, ''{}'')', g), format('hub_transferencia_ligar_grupo('''', %L, %L, ''{}'')', g, mae),
    format('hub_transferencia_pronta(''errado'', %L)', g), format('hub_transferencia_entrar_grupo(''errado'', %L, ''{}'')', g),
    format('hub_transferencia_cancelar_grupo(''errado'', %L)', g), format('hub_transferencia_desfazer_grupo(''errado'', %L)', g)]) f;

  -- 2. Quem aparece em «Quem vai mudar?» ---------------------------------------------
  r := public.hub_transferencia_familia(c_token, mae);
  PERFORM pg_temp.verifica(jsonb_array_length(r->'pessoas') = 4 AND r->'pessoas'->0->>'nome' = 'Marta E.' AND (r->'pessoas'->0->>'eu')::boolean, 'a mãe vê-se a si e às três crianças');
  PERFORM pg_temp.verifica(r::text NOT ILIKE '%Ensaio%' AND r::text NOT ILIKE '%gold%', 'só nomes curtos, sem pontos');
  PERFORM pg_temp.verifica(jsonb_array_length(public.hub_transferencia_familia(c_token, jov)->'pessoas') = 1, 'o jovem só se vê a si');
  PERFORM pg_temp.verifica(jsonb_array_length(public.hub_transferencia_familia(c_token, fora)->'pessoas') = 1, 'sem família também funciona');
  PERFORM pg_temp.verifica(public.hub_transferencia_familia(c_token, gen_random_uuid())->>'codigo' = 'conta', 'conta que não existe');
  UPDATE public.profiles SET full_name = 'Rita Maria Ensaio' WHERE id = f1;
  UPDATE public.profiles SET full_name = 'Rita Inês Ensaio' WHERE id = f2;
  r := public.hub_transferencia_familia(c_token, mae);
  PERFORM pg_temp.verifica(r::text LIKE '%Rita Maria E.%' AND r::text LIKE '%Rita Inês E.%', 'irmãs com o mesmo nome curto distinguem-se');
  g := gen_random_uuid();
  r := public.hub_transferencia_pedir_grupo(c_token, g, mae, pg_temp.pessoas(f1, f2), 'Clube Novo');
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND pg_temp.linha(g, 'Rita Maria E.') IS NOT NULL AND pg_temp.linha(g, 'Rita Inês E.') IS NOT NULL, 'e no pedido também');
  PERFORM public.hub_transferencia_cancelar_grupo(c_token, g);
  UPDATE public.profiles SET full_name = 'Rita Ensaio' WHERE id = f1;
  UPDATE public.profiles SET full_name = 'Tiago Ensaio' WHERE id = f2;

  -- 3. Quem pode pedir por quem -------------------------------------------------------
  g := gen_random_uuid();
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, g, mae, pg_temp.pessoas(mae, fora), 'Clube Novo')->>'codigo' = 'familia', 'não se pede por alguém de fora');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, g, jov, pg_temp.pessoas(f1), 'Clube Novo')->>'codigo' = 'familia', 'uma criança não pede pela irmã');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, g, f1, pg_temp.pessoas(mae), 'Clube Novo')->>'codigo' = 'familia', 'nem pela mãe');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, g, mae, '[]', 'Clube Novo')->>'codigo' = 'invalido'
    AND public.hub_transferencia_pedir_grupo(c_token, g, mae, pg_temp.pessoas(mae, mae), 'Clube Novo')->>'codigo' = 'invalido'
    AND public.hub_transferencia_pedir_grupo(c_token, g, mae, '[{"id": "x", "sub": "y"}]', 'Clube Novo')->>'codigo' = 'invalido', 'pedidos mal feitos');
  r := public.hub_transferencia_pedir_grupo(c_token, g, mae, pg_temp.pessoas(mae, f1), 'Clube Novo');
  PERFORM pg_temp.verifica(r->>'codigo' = 'familia' AND r->>'erro' LIKE '%Tiago E.%' AND r->>'erro' NOT LIKE '%Joana%', 'a mãe não deixa o Tiago preso (a Joana tem email)');
  INSERT INTO public.club_family_members (family_id, user_id, kind) VALUES (fam, pai, 'adult');
  r := public.hub_transferencia_pedir_grupo(c_token, g, mae, pg_temp.pessoas(mae, f1), 'Clube Novo');
  PERFORM pg_temp.verifica((r->>'ok')::boolean, 'com outro adulto na família, já pode');
  -- O pai sai entretanto da família: a coordenação já não consegue aceitar.
  DELETE FROM public.club_family_members WHERE user_id = pai;
  PERFORM pg_temp.sessao(c1);
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', pg_temp.linha(g, 'Marta E.')), 'por resolver', 'uma criança que ficou presa entretanto trava o pedido');
  PERFORM pg_temp.sessao(NULL);
  PERFORM public.hub_transferencia_cancelar_grupo(c_token, g, 'Teste');
  PERFORM pg_temp.verifica((SELECT count(*) = 2 AND bool_and(estado = 'cancelada' AND motivo = 'Teste') FROM public.hub_transferencias WHERE grupo = g), 'cancelar fecha o pedido inteiro');

  -- 4. Pedir: todos ou nenhum ------------------------------------------------------------
  g := gen_random_uuid();
  PERFORM public.hub_transferencia_pedir_grupo(c_token, g, jov, pg_temp.pessoas(jov), 'Clube Novo');
  s_1 := gen_random_uuid();
  pp := pg_temp.pessoas(mae, f1, f2, jov);
  r := public.hub_transferencia_pedir_grupo(c_token, s_1, mae, pp, 'Clube Novo', 'https://novo.example');
  PERFORM pg_temp.verifica(r->>'codigo' = 'aberto' AND r->>'nome' = 'Joana E.', 'a Joana já tinha pedido sozinha');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM public.hub_transferencias WHERE grupo = s_1) AND NOT public.hub_transferencia_aberta(mae), 'e o pedido dos outros não ficou');
  PERFORM public.hub_transferencia_cancelar_grupo(c_token, g);
  pp := pg_temp.pessoas(mae, f1, f2);
  r := public.hub_transferencia_pedir_grupo(c_token, s_1, mae, pp, 'Clube Novo', 'https://novo.example');
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND jsonb_array_length(r->'pessoas') = 3 AND r::text LIKE '%adulto%', 'pedido da família registado');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, s_1, mae, pp, 'Clube Novo') = r, 'repetir devolve o mesmo');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, s_1, mae, pg_temp.pessoas(mae, f1), 'Clube Novo')->>'codigo' = 'invalido', 'não se muda quem vai a meio');
  PERFORM pg_temp.verifica(public.hub_transferencia_aberta(f1) AND public.hub_transferencia_aberta(f2), 'o Gold das crianças também fica bloqueado');

  -- 5. O clube antigo decide tudo junto ----------------------------------------------------
  INSERT INTO public.store_products (name, type, price_eur) VALUES ('Artigo de teste', 'physical', 5) RETURNING id INTO v_prod;
  INSERT INTO public.store_purchases (user_id, product_id, price_eur, amount_due_eur) VALUES (f2, v_prod, 5, 5) RETURNING id INTO v_compra;
  PERFORM pg_temp.sessao(c1);
  SELECT jsonb_agg(x) INTO j FROM jsonb_array_elements(public.hub_transferencias_painel()->'pedidos') x WHERE x->>'grupo' = s_1::text;
  PERFORM pg_temp.verifica(jsonb_array_length(j) = 3 AND j->0->>'papel' = 'adulto' AND j->1->>'pedido_por' = 'Marta Ensaio' AND j->0->>'pedido_por' IS NULL, 'o painel mostra a família e quem pediu');
  PERFORM pg_temp.verifica(j->0->'pendencias'->0->>'texto' = 'Da família ficam neste clube: Joana E.', 'e quem fica');
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', pg_temp.linha(s_1, 'Marta E.')), 'assuntos de Tiago E.', 'a encomenda de uma criança trava todos');
  PERFORM pg_temp.verifica((SELECT bool_and(estado = 'por_decidir') FROM public.hub_transferencias WHERE grupo = s_1), 'e ninguém ficou aceite');
  DELETE FROM public.store_purchases WHERE id = v_compra;
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(s_1, 'Rita E.')::uuid, true, NULL, true);
  PERFORM pg_temp.verifica((SELECT count(*) = 3 AND bool_and(estado = 'aceite') FROM public.hub_transferencias WHERE grupo = s_1), 'aceitar um aceita todos');

  -- 6. O clube novo ---------------------------------------------------------------------------
  PERFORM pg_temp.sessao(NULL);
  r := public.hub_transferencia_resumo_grupo(c_token, s_1);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND jsonb_array_length(r->'pessoas') = 3, 'resumo da família');
  PERFORM pg_temp.verifica(public.hub_transferencia_resumo_grupo(c_token, gen_random_uuid())->>'codigo' = 'decisao', 'pedido desconhecido');
  -- Num site a sério o id é o mesmo nos dois lados; aqui o site é o mesmo, por isso a entrada leva outros.
  e_1 := gen_random_uuid();
  dados := jsonb_build_object('clube', 'Clube Antigo', 'coef_antigo', 1, 'coef_novo', 0.8, 'pessoas',
    (SELECT jsonb_agg(p || jsonb_build_object('id', gen_random_uuid())) FROM jsonb_array_elements(r->'pessoas') p));
  PERFORM pg_temp.verifica(public.hub_transferencia_propor_grupo(c_token, e_1, dados || '{"coef_novo": 9}')->>'codigo' = 'invalido'
    AND public.hub_transferencia_propor_grupo(c_token, e_1, dados - 'pessoas')->>'codigo' = 'invalido', 'propostas inválidas');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM public.hub_transferencias WHERE grupo = e_1), 'e não ficam');
  PERFORM pg_temp.verifica(public.hub_transferencia_propor_grupo(c_token, e_1, dados)->>'estado' = 'por_decidir', 'proposta da família');
  PERFORM pg_temp.verifica(public.hub_transferencia_propor_grupo(c_token, e_1, jsonb_set(dados, '{pessoas}', (dados->'pessoas') - 0))->>'codigo' = 'invalido', 'não se tira ninguém a meio');
  PERFORM pg_temp.verifica(public.hub_transferencia_pronta(c_token, e_1)->>'codigo' = 'decisao', 'sem decisão não está pronta');
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(e_1, 'Tiago E.')::uuid, true);
  PERFORM pg_temp.sessao(NULL);
  r := public.hub_transferencias_estado(c_token, ARRAY[e_1, s_1]);
  PERFORM pg_temp.verifica((r->>'versao')::int = 2 AND jsonb_array_length(r->'pedidos') = 6, 'estado pelo id do grupo');
  -- O XP de um sobe muito: volta tudo à decisão.
  r := jsonb_set(dados, '{pessoas,0,valores,gold}', '5000');
  r := public.hub_transferencia_propor_grupo(c_token, e_1, r);
  PERFORM pg_temp.verifica(r->>'estado' = 'por_decidir'
    AND (SELECT bool_and(estado = 'por_decidir') FROM public.hub_transferencias WHERE grupo = e_1), 'uma subida grande de um devolve o pedido inteiro');
  PERFORM public.hub_transferencia_propor_grupo(c_token, e_1, dados);
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(e_1, 'Tiago E.')::uuid, true);
  PERFORM pg_temp.sessao(NULL);

  -- 7. Ligar as contas -----------------------------------------------------------------------------
  j := jsonb_build_object(pg_temp.linha(e_1, 'Marta E.'), n_mae, pg_temp.linha(e_1, 'Rita E.'), n_f1, pg_temp.linha(e_1, 'Tiago E.'), n_f2);
  PERFORM pg_temp.verifica(public.hub_transferencia_ligar_grupo(c_token, e_1, n_mae, j - pg_temp.linha(e_1, 'Tiago E.'))->>'codigo' = 'conta'
    AND public.hub_transferencia_ligar_grupo(c_token, e_1, n_mae, j || jsonb_build_object(pg_temp.linha(e_1, 'Tiago E.'), n_f1))->>'codigo' = 'conta'
    AND public.hub_transferencia_ligar_grupo(c_token, e_1, n_mae, j || jsonb_build_object(pg_temp.linha(e_1, 'Tiago E.'), n_x))->>'codigo' = 'conta'
    AND public.hub_transferencia_ligar_grupo(c_token, e_1, n_f1, j)->>'codigo' = 'conta', 'falta um, repetida, de fora e pedida por uma criança');
  PERFORM pg_temp.verifica((SELECT bool_and(user_id IS NULL) FROM public.hub_transferencias WHERE grupo = e_1), 'e nenhuma ficou ligada');
  PERFORM pg_temp.verifica(public.hub_transferencia_pronta(c_token, e_1)->>'codigo' = 'conta', 'sem contas não está pronta');
  r := public.hub_transferencia_ligar_grupo(c_token, e_1, n_mae, j);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (r->>'conta_confirmada')::boolean, 'família ligada e confirmada pelo nome');
  UPDATE public.profiles SET full_name = 'Outro Nome' WHERE id = n_f2;
  UPDATE public.hub_transferencias SET conta_confirmada = false WHERE grupo = e_1;
  r := public.hub_transferencia_ligar_grupo(c_token, e_1, n_mae, j);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND NOT (r->>'conta_confirmada')::boolean AND public.hub_transferencia_pronta(c_token, e_1)->>'nome' = 'Tiago E.', 'um nome diferente espera pela coordenação');
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_confirmar_conta(pg_temp.linha(e_1, 'Tiago E.')::uuid, true);
  PERFORM pg_temp.sessao(NULL);
  UPDATE public.profiles SET full_name = 'Tiago Ensaio' WHERE id = n_f2;
  v_pronta := public.hub_transferencia_pronta(c_token, e_1);
  PERFORM pg_temp.verifica((v_pronta->>'ok')::boolean AND (SELECT count(*) = 3 FROM jsonb_object_keys(v_pronta->'pessoas')), 'pronta, com os valores aceites');

  -- 8. Sair: todos ou nenhum ----------------------------------------------------------------------------
  -- Os aceites vêm com os ids da entrada; aqui passam para os da saída.
  SELECT jsonb_object_agg(s.id::text, v_pronta->'pessoas'->(e.id::text)) INTO j
    FROM public.hub_transferencias s JOIN public.hub_transferencias e ON e.grupo = e_1 AND e.nome = s.nome WHERE s.grupo = s_1;
  SELECT count(*) INTO n FROM public.points_log;
  INSERT INTO public.store_purchases (user_id, product_id, price_eur, amount_due_eur) VALUES (f2, v_prod, 5, 5) RETURNING id INTO v_compra;
  r := public.hub_transferencia_sair_grupo(c_token, s_1, j);
  PERFORM pg_temp.verifica(r->>'codigo' = 'pendencias' AND r->>'nome' = 'Tiago E.', 'a encomenda do Tiago trava a saída');
  PERFORM pg_temp.verifica((SELECT count(*) = n FROM public.points_log) AND (SELECT bool_and(role::text <> 'antigo') FROM public.profiles WHERE id IN (mae, f1, f2))
    AND (SELECT count(*) = 4 FROM public.club_family_members WHERE family_id = fam), 'e ninguém saiu');
  DELETE FROM public.store_purchases WHERE id = v_compra;
  PERFORM pg_temp.verifica(NOT (public.hub_transferencia_sair_grupo(c_token, s_1, j - pg_temp.linha(s_1, 'Rita E.'))->>'ok')::boolean, 'faltam os valores de uma: não sai ninguém');
  v_sai := public.hub_transferencia_sair_grupo(c_token, s_1, j);
  PERFORM pg_temp.verifica((v_sai->>'ok')::boolean AND (v_sai->>'epoca')::int = v_ano AND (v_sai->'pessoas'->pg_temp.linha(s_1, 'Rita E.')->>'xp_total')::int = 6000, 'saíram os três');
  PERFORM pg_temp.verifica((SELECT bool_and(role::text = 'antigo' AND current_gold = 0) FROM public.profiles WHERE id IN (mae, f1, f2))
    AND (SELECT array_agg(user_id) = ARRAY[jov] FROM public.club_family_members WHERE family_id = fam), 'contas arquivadas; a Joana ficou na família');
  SELECT count(*) INTO n FROM public.points_log;
  r := public.hub_transferencia_sair_grupo(c_token, s_1, NULL);
  PERFORM pg_temp.verifica(r = v_sai AND (SELECT count(*) = n FROM public.points_log), 'sair repetido devolve o mesmo');
  PERFORM pg_temp.verifica((public.hub_transferencia_cancelar_grupo(c_token, s_1)->>'codigo') = 'concluida', 'depois de feita não se cancela');

  -- 9. Entrar: todos ou nenhum -----------------------------------------------------------------------------
  SELECT jsonb_object_agg(e.id::text, v_sai->'pessoas'->(s.id::text)) INTO j
    FROM public.hub_transferencias s JOIN public.hub_transferencias e ON e.grupo = e_1 AND e.nome = s.nome WHERE s.grupo = s_1;
  dados := jsonb_build_object('epoca', v_sai->'epoca', 'coef_antigo', 1, 'coef_novo', 0.8, 'pessoas', j);
  r := public.hub_transferencia_entrar_grupo(c_token, e_1, jsonb_set(dados, ARRAY['pessoas', pg_temp.linha(e_1, 'Tiago E.'), 'gold'], '9999'));
  PERFORM pg_temp.verifica(r->>'codigo' = 'limite' AND (SELECT count(*) = n FROM public.points_log), 'um acima do aceite: não entra ninguém');
  r := public.hub_transferencia_entrar_grupo(c_token, e_1, dados);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (r->'pessoas'->>pg_temp.linha(e_1, 'Rita E.'))::int = 2500 AND r::text NOT ILIKE '%gold%', 'entraram, e a resposta não leva Gold');
  PERFORM pg_temp.verifica((SELECT total_xp = 6000 AND season_xp = 2500 AND current_gold = 130 FROM public.profiles WHERE id = n_f1)
    AND (SELECT total_xp = 1250 AND current_gold = 50 FROM public.profiles WHERE id = n_mae)
    AND (SELECT total_xp = 625 AND current_gold = 10 FROM public.profiles WHERE id = n_f2), 'cada um com o seu XP e o seu Gold');
  SELECT count(*) INTO n FROM public.points_log;
  r2 := public.hub_transferencia_entrar_grupo(c_token, e_1, NULL);
  PERFORM pg_temp.verifica(r2 = r AND (SELECT count(*) = n FROM public.points_log), 'entrar repetido não dá pontos outra vez');
  PERFORM pg_temp.verifica((SELECT count(*) = 3 FROM public.club_family_members WHERE family_id = fam_nova), 'a família nova ficou como estava');

  -- 10. Desfazer: todos ou nenhum, e a família volta ---------------------------------------------------------------
  UPDATE public.hub_transferencias SET concluido_em = now() - interval '15 days' WHERE id = pg_temp.linha(e_1, 'Tiago E.')::uuid;
  r := public.hub_transferencia_desfazer_grupo(c_token, e_1);
  PERFORM pg_temp.verifica(r->>'codigo' = 'prazo' AND (SELECT count(*) = n FROM public.points_log), 'um fora do prazo: não se desfaz nada');
  UPDATE public.hub_transferencias SET concluido_em = now() WHERE grupo = e_1;
  r := public.hub_transferencia_desfazer_grupo(c_token, e_1);
  r2 := public.hub_transferencia_desfazer_grupo(c_token, s_1);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (r2->>'ok')::boolean AND (SELECT current_gold = 130 AND total_xp = 6000 AND role = 'desbravador' FROM public.profiles WHERE id = f1), 'desfeita nos dois lados');
  PERFORM pg_temp.verifica((SELECT count(*) = 4 FROM public.club_family_members WHERE family_id = fam)
    AND (SELECT managed AND kind = 'child' FROM public.club_family_members WHERE user_id = f1), 'e a família voltou como era');
  r := public.hub_transferencia_desfazer_grupo(c_token, s_1);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (SELECT current_gold = 130 FROM public.profiles WHERE id = f1), 'desfazer duas vezes não duplica');
  PERFORM pg_temp.verifica(public.hub_transferencia_desfazer_grupo(c_token, gen_random_uuid())->>'codigo' = 'decisao', 'desfazer um pedido desconhecido');

  -- 11. Só a criança muda, e quem pede não decide ----------------------------------------------------------------------
  INSERT INTO public.club_families (name) VALUES ('Família Prova') RETURNING id INTO fam_c;
  INSERT INTO public.club_family_members (family_id, user_id, kind, managed) VALUES (fam_c, c2, 'adult', false), (fam_c, fora, 'child', true);
  g := gen_random_uuid();
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir_grupo(c_token, g, c2, pg_temp.pessoas(c2, fora), 'Clube Novo')->>'codigo' = 'conta', 'um coordenador não sai');
  r := public.hub_transferencia_pedir_grupo(c_token, g, c2, pg_temp.pessoas(fora), 'Clube Novo');
  PERFORM pg_temp.verifica((r->>'ok')::boolean, 'mas pode pedir pelo filho');
  PERFORM pg_temp.sessao(c2);
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', pg_temp.linha(g, 'Bruno O.')), 'próprio pedido', 'e não o decide');
  SELECT x INTO j FROM jsonb_array_elements(public.hub_transferencias_painel()->'pedidos') x WHERE x->>'grupo' = g::text;
  PERFORM pg_temp.verifica((j->>'proprio')::boolean, 'o painel sabe que o pedido é dele');
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(g, 'Bruno O.')::uuid, false, 'Falta falar com a mãe.');
  PERFORM pg_temp.verifica((SELECT estado = 'recusada' FROM public.hub_transferencias WHERE grupo = g), 'outra pessoa decide');
  PERFORM pg_temp.sessao(NULL);

  -- 12. Voltar ao clube --------------------------------------------------------------------------------------------------
  UPDATE public.hub_transferencias SET estado = 'cancelada' WHERE estado IN ('por_decidir', 'aceite');
  DELETE FROM public.club_family_members WHERE user_id = jov;
  s_1 := gen_random_uuid();
  PERFORM public.hub_transferencia_pedir_grupo(c_token, s_1, mae, pg_temp.pessoas(mae, f1, f2), 'Clube Novo');
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(s_1, 'Marta E.')::uuid, true, NULL, true);
  PERFORM pg_temp.sessao(NULL);
  SELECT jsonb_object_agg(id::text, '{"xp_total": 9000, "xp_epoca": 9000, "gold": 900, "gold_epoca": 0}'::jsonb) INTO j FROM public.hub_transferencias WHERE grupo = s_1;
  r := public.hub_transferencia_sair_grupo(c_token, s_1, j);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND NOT EXISTS (SELECT 1 FROM public.club_families WHERE id = fam), 'saíram todos: a família deixou de existir');
  r := public.hub_transferencia_familia(c_token, mae);
  PERFORM pg_temp.verifica(jsonb_array_length(r->'pessoas') = 3 AND r->'pessoas'->0->>'impedimento' = 'Já mudou de clube.', 'a mãe arquivada continua a ver as crianças');
  PERFORM pg_temp.verifica(jsonb_array_length(public.hub_transferencia_familia(c_token, f1)->'pessoas') = 1, 'a criança arquivada só se vê a si');
  dados := '{"clube": "Clube Novo", "coef_antigo": 1, "coef_novo": 1}'::jsonb || jsonb_build_object('pessoas', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'nome', 'Rita E.', 'papel', 'crianca', 'valores', '{"xp_total": 6100, "xp_epoca": 100, "gold": 5, "gold_epoca": 5}'::jsonb),
    jsonb_build_object('id', gen_random_uuid(), 'nome', 'Marta E.', 'papel', 'adulto', 'valores', '{"xp_total": 1000, "xp_epoca": 0, "gold": 0, "gold_epoca": 0}'::jsonb)));
  -- Primeiro só a Rita: a conta dela é gerida e a mãe já cá não está.
  e_1 := gen_random_uuid();
  PERFORM public.hub_transferencia_propor_grupo(c_token, e_1, jsonb_set(dados, '{pessoas}', (dados->'pessoas') - 1));
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(e_1, 'Rita E.')::uuid, true);
  PERFORM pg_temp.sessao(NULL);
  PERFORM pg_temp.verifica(public.hub_transferencia_ligar_grupo(c_token, e_1, mae, jsonb_build_object(pg_temp.linha(e_1, 'Rita E.'), f1))->>'codigo' = 'familia', 'a criança sem email não volta sozinha');
  PERFORM public.hub_transferencia_cancelar_grupo(c_token, e_1);
  UPDATE public.hub_transferencias SET grupo = NULL WHERE grupo = e_1;
  -- Agora as duas.
  e_1 := gen_random_uuid();
  dados := jsonb_set(dados, '{pessoas,0,id}', to_jsonb(gen_random_uuid()));
  PERFORM public.hub_transferencia_propor_grupo(c_token, e_1, dados);
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(pg_temp.linha(e_1, 'Rita E.')::uuid, true);
  PERFORM pg_temp.sessao(NULL);
  r := public.hub_transferencia_ligar_grupo(c_token, e_1, mae, jsonb_build_object(pg_temp.linha(e_1, 'Rita E.'), f1, pg_temp.linha(e_1, 'Marta E.'), mae));
  PERFORM pg_temp.verifica((r->>'conta_confirmada')::boolean, 'com a mãe, sim');
  SELECT jsonb_object_agg(id::text, valores) INTO j FROM public.hub_transferencias WHERE grupo = e_1;
  r := public.hub_transferencia_entrar_grupo(c_token, e_1, jsonb_build_object('epoca', v_ano, 'coef_antigo', 1, 'coef_novo', 1, 'pessoas', j));
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (SELECT count(*) = 2 AND bool_or(managed) FROM public.club_family_members WHERE family_id = fam)
    AND (SELECT name = 'Família Ensaio' FROM public.club_families WHERE id = fam)
    AND (SELECT bool_and(role = 'desbravador') FROM public.profiles WHERE id IN (mae, f1)), 'as contas reabrem, já em família');
  PERFORM pg_temp.verifica((SELECT total_xp = 6100 FROM public.profiles WHERE id = f1), 'sem contar o XP duas vezes');
  PERFORM pg_temp.verifica(jsonb_array_length(public.hub_transferencia_familia(c_token, mae)->'pessoas') = 3, 'o Tiago, que ficou no outro clube, ainda pode voltar depois');
  r := public.hub_transferencia_desfazer_grupo(c_token, e_1);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (SELECT bool_and(role::text = 'antigo') FROM public.profiles WHERE id IN (mae, f1))
    AND NOT EXISTS (SELECT 1 FROM public.club_family_members WHERE user_id IN (mae, f1)), 'desfazer o regresso volta a arquivar');

  -- 13. Permissões ---------------------------------------------------------------------------------------------------------
  PERFORM pg_temp.verifica(has_function_privilege('anon', 'public.hub_transferencia_sair_grupo(text, uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('anon', 'public.hub_transferencia_familia(text, uuid)', 'EXECUTE'), 'o hub chama com a chave publishable');
  PERFORM pg_temp.verifica(NOT has_function_privilege('anon', 'public.hub_transferencia_decidir(uuid, boolean, text, boolean)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.hub_transferencia_criancas(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.hub_transferencia_linhas(uuid, text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.hub_transferencia_repor_familia(uuid, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.hub_transferencia_pendencias(uuid)', 'EXECUTE'), 'o resto fica fechado');
END $$;

SELECT 'Tudo certo: todos os testes passaram.' AS resultado;

ROLLBACK;
