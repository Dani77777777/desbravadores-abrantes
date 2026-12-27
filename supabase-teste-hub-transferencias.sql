-- ============================================
-- TESTES: supabase-migration-hub-transferencias.sql
-- ============================================
-- Corre DEPOIS da migração, no SQL Editor do Supabase. Tudo dentro de BEGIN … ROLLBACK:
-- cria contas, um token e pedidos de teste e no fim desfaz tudo. Não fica nada gravado.
-- Se um teste falhar, para com «FALHOU: …». Se correr até ao fim sem erro, está tudo certo.
--
-- Uma chamada que grava e a consulta que a confirma ficam sempre em instruções separadas: na
-- mesma instrução, a consulta ainda via os dados de antes.
--
-- Passa com e sem supabase-migration-hub-transferencias-familia.sql.
--
-- O mesmo site faz aqui de clube antigo (pedidos s_…) e de clube novo (pedidos e_…).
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

DO $$
DECLARE
  c_token constant text := 'hub_teste_' || replace(gen_random_uuid()::text, '-', '');
  c1 uuid := gen_random_uuid();  -- coordenadora que decide
  c2 uuid := gen_random_uuid();  -- outro coordenador
  a  uuid := gen_random_uuid();  -- desbravadora que sai
  d  uuid := gen_random_uuid();  -- dirigente que sai
  b  uuid := gen_random_uuid();  -- desbravador que fica
  n1 uuid := gen_random_uuid();  -- conta nova da Ana
  n2 uuid := gen_random_uuid();  -- conta nova com outro nome
  s_ana uuid := gen_random_uuid();
  s_dir uuid := gen_random_uuid();
  s_x   uuid := gen_random_uuid();
  e_ana uuid := gen_random_uuid();
  e_x   uuid := gen_random_uuid();
  v_inicio timestamptz;
  v_ano int;
  v_prod uuid;
  v_compra uuid;
  v_familia uuid;
  v_linha uuid;
  v_sai jsonb;
  v_entra jsonb;
  r jsonb;
  r2 jsonb;
  j jsonb;
  dados jsonb;
  ex record;
  n bigint;
BEGIN
  -- Preparar ------------------------------------------------------------------
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  SELECT u, 'hub-' || u || '@exemplo.invalid', now(), jsonb_build_object('full_name', nome)
    FROM (VALUES (c1, 'Carla Ensaio'), (c2, 'Carlos Ensaio'), (a, 'Ana Ensaio'), (d, 'Dário Ensaio'), (b, 'Bruno Ensaio'),
                 (n1, 'Ana Maria Ensaio'), (n2, 'Pipoca Doce')) AS t(u, nome);
  PERFORM set_config('app.allow_role_change', 'on', true);
  UPDATE public.profiles SET role = 'coordenador' WHERE id IN (c1, c2);
  UPDATE public.profiles SET role = 'dirigente', leadership_section = 'exploradores', helper_role = NULL WHERE id = d;
  UPDATE public.profiles SET section = 'exploradores' WHERE id IN (a, d, b, n1, n2);
  PERFORM set_config('app.allow_role_change', '', true);
  INSERT INTO public.hub_tokens (token_hash) VALUES (encode(sha256(convert_to(c_token, 'UTF8')), 'hex'));

  -- A época de teste começou há 60 dias e só fecha daqui a 100.
  v_inicio := date_trunc('second', now()) - interval '60 days';
  UPDATE public.ranking_season_settings SET season_started_at = v_inicio, next_reset_at = now() + interval '100 days' WHERE id = 1
    RETURNING current_year INTO v_ano;
  PERFORM pg_temp.pontos(a, 7000, 300, v_inicio - interval '10 days');
  PERFORM pg_temp.pontos(a, 5000, 200);
  PERFORM pg_temp.pontos(d, 1500, 40);
  PERFORM pg_temp.pontos(b, 800, 500);
  PERFORM pg_temp.verifica((SELECT total_xp = 12000 AND season_xp = 5000 AND current_gold = 500 FROM public.profiles WHERE id = a), 'pontos de partida da Ana');

  -- 1. As contas do plano ----------------------------------------------------------
  FOR ex IN SELECT * FROM (VALUES
      (12000, 5000, 0.80, 1.00, 4000, 12000), (12000, 5000, 1.00, 0.80, 6250, 12000),
      (5000, 5000, 1.00, 0.80, 6250, 6250), (12000, 0, 0.80, 1.00, 0, 12000), (300, -50, 1.00, 0.80, 0, 300)
    ) AS t(total, epoca, antigo, novo, c, final) LOOP
    n := public.hub_transferencia_converter(ex.epoca, ex.antigo, ex.novo);
    PERFORM pg_temp.verifica(n = ex.c AND GREATEST(ex.total, n) = ex.final, 'conta ' || ex.total || '/' || ex.epoca || ' ' || ex.antigo || '→' || ex.novo);
  END LOOP;

  -- 2. Token errado em todas as funções do hub ----------------------------------------
  PERFORM pg_temp.recusa(format('SELECT public.%s', f), 'token_invalido', 'token errado: ' || f) FROM unnest(ARRAY[
    format('hub_transferencia_pedir(''errado'', %L, %L, ''X'')', s_ana, a), format('hub_transferencia_resumo(''errado'', %L)', s_ana),
    format('hub_transferencia_sair(''errado'', %L, ''{}'')', s_ana), format('hub_transferencia_propor(''errado'', %L, ''{}'')', s_ana),
    format('hub_transferencia_ligar(''errado'', %L, %L)', s_ana, a), format('hub_transferencia_entrar(NULL, %L, ''{}'')', s_ana),
    'hub_transferencias_estado(''errado'')', format('hub_transferencia_cancelar('''', %L)', s_ana),
    format('hub_transferencia_desfazer(''errado'', %L)', s_ana)]) f;

  -- 3. Pedir ------------------------------------------------------------------------
  r := public.hub_transferencia_pedir(c_token, s_ana, a, '  Clube   de Teste ', 'https://clube-teste.example');
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND r->>'nome' = 'Ana E.' AND r->>'estado' = 'por_decidir', 'pedido registado, com o nome do clube');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir(c_token, s_ana, a, 'Clube de Teste') = r, 'repetir o pedido devolve o mesmo');
  PERFORM pg_temp.verifica((SELECT outro_clube = 'Clube de Teste' FROM public.hub_transferencias WHERE id = s_ana), 'nome do clube limpo');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir(c_token, gen_random_uuid(), a, 'Outro')->>'codigo' = 'aberto', 'um só pedido aberto por pessoa');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir(c_token, s_ana, b, 'Outro')->>'codigo' = 'invalido', 'o mesmo id não serve para outra pessoa');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir(c_token, gen_random_uuid(), c1, 'Outro')->>'codigo' = 'conta', 'coordenador não pode pedir');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir(c_token, gen_random_uuid(), gen_random_uuid(), 'Outro')->>'codigo' = 'conta', 'conta que não existe');

  -- 4. O Gold fica bloqueado nos dois sentidos -------------------------------------------
  PERFORM pg_temp.sessao(a);
  PERFORM pg_temp.recusa(format('SELECT public.transfer_gold(%L, 10)', b), 'pedido de mudança de clube aberto', 'a Ana não pode dar Gold');
  PERFORM pg_temp.verifica(public.hub_transferencia_minha()->>'estado' = 'por_decidir', 'a Ana vê que tem um pedido');
  PERFORM pg_temp.sessao(b);
  PERFORM pg_temp.recusa(format('SELECT public.transfer_gold(%L, 10)', a), 'está a mudar de clube', 'a Ana não pode receber Gold');
  PERFORM public.transfer_gold(n2, 10);
  PERFORM pg_temp.verifica((SELECT current_gold = 10 FROM public.profiles WHERE id = n2), 'os outros continuam a poder transferir');
  PERFORM pg_temp.verifica(public.hub_transferencia_minha() IS NULL, 'o Bruno não tem pedido');

  -- 5. Sem decisão, o hub não consegue nada ------------------------------------------------
  PERFORM pg_temp.sessao(NULL);
  dados := '{"xp_total": 12000, "xp_epoca": 5000, "gold": 500, "gold_epoca": 200}';
  PERFORM pg_temp.verifica(public.hub_transferencia_resumo(c_token, s_ana)->>'codigo' = 'decisao', 'sem decisão não há valores');
  PERFORM pg_temp.verifica(public.hub_transferencia_sair(c_token, s_ana, dados)->>'codigo' = 'decisao', 'sem decisão não sai');
  PERFORM pg_temp.verifica(public.hub_transferencia_sair(c_token, gen_random_uuid(), dados)->>'codigo' = 'decisao', 'pedido desconhecido não sai');

  -- 6. Quem decide ---------------------------------------------------------------------------
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', s_ana), 'Só a coordenação', 'sem sessão não decide');
  PERFORM pg_temp.sessao(b);
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', s_ana), 'Só a coordenação', 'um membro não decide');
  PERFORM pg_temp.recusa('SELECT public.hub_transferencias_painel()', 'Só a coordenação', 'um membro não vê o painel');
  UPDATE public.hub_transferencias SET user_id = c2 WHERE id = s_ana;
  PERFORM pg_temp.sessao(c2);
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', s_ana), 'próprio pedido', 'ninguém decide o seu pedido');
  UPDATE public.hub_transferencias SET user_id = a WHERE id = s_ana;
  PERFORM pg_temp.sessao(c1);
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true)', s_ana), 'pais ou responsáveis', 'falta confirmar os pais');
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, false, ''  '')', s_ana), 'motivo', 'recusar pede motivo');

  -- 7. Pendências --------------------------------------------------------------------------------
  INSERT INTO public.store_products (name, type, price_eur) VALUES ('Artigo de teste', 'physical', 5) RETURNING id INTO v_prod;
  INSERT INTO public.store_purchases (user_id, product_id, price_eur, amount_due_eur) VALUES (a, v_prod, 5, 5) RETURNING id INTO v_compra;
  INSERT INTO public.club_families (name) VALUES ('Família Ensaio') RETURNING id INTO v_familia;
  INSERT INTO public.club_family_members (family_id, user_id, kind) VALUES (v_familia, a, 'child'), (v_familia, b, 'adult');
  SELECT x INTO j FROM jsonb_array_elements(public.hub_transferencias_painel()->'pedidos') x WHERE x->>'id' = s_ana::text;
  PERFORM pg_temp.verifica((SELECT bool_or(x->>'tipo' = 'encomendas' AND (x->>'impede')::boolean) AND bool_or(x->>'tipo' = 'familia' AND NOT (x->>'impede')::boolean)
    FROM jsonb_array_elements(j->'pendencias') x), 'o painel mostra a encomenda (impede) e a família (só avisa)');
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', s_ana), 'por resolver', 'com encomenda aberta não se aceita');
  DELETE FROM public.store_purchases WHERE id = v_compra;
  PERFORM public.hub_transferencia_decidir(s_ana, true, NULL, true);
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true, NULL, true)', s_ana), 'já foi tratado', 'não se aceita duas vezes');

  -- 8. Resumo, limites e pendência que aparece depois ----------------------------------------------
  PERFORM pg_temp.sessao(NULL);
  INSERT INTO public.hub_optout (user_id) VALUES (a);
  r := public.hub_transferencia_resumo(c_token, s_ana);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND r->'valores' = dados AND (r->>'fora_ranking')::boolean, 'resumo: valores e saída do ranking nacional');
  SELECT count(*) INTO n FROM public.points_log;
  FOREACH j IN ARRAY ARRAY[dados || '{"xp_total": 10999}', dados || '{"xp_epoca": 3999}', dados || '{"gold": -1}', dados || '{"gold": "500"}', dados - 'gold', NULL] LOOP
    PERFORM pg_temp.verifica(NOT (public.hub_transferencia_sair(c_token, s_ana, j)->>'ok')::boolean, 'recusado: ' || COALESCE(j::text, 'sem limites'));
  END LOOP;
  INSERT INTO public.store_purchases (user_id, product_id, price_eur, amount_due_eur) VALUES (a, v_prod, 5, 5) RETURNING id INTO v_compra;
  PERFORM pg_temp.verifica(public.hub_transferencia_sair(c_token, s_ana, dados)->>'codigo' = 'pendencias', 'encomenda feita depois de aceite trava a saída');
  DELETE FROM public.store_purchases WHERE id = v_compra;
  PERFORM pg_temp.verifica((SELECT count(*) = n FROM public.points_log) AND (SELECT role = 'desbravador' FROM public.profiles WHERE id = a), 'as recusas não mexeram em nada');

  -- 9. Sair -------------------------------------------------------------------------------------------
  INSERT INTO public.club_role_changes (profile_id, effective_on, new_role, new_leadership_section) VALUES (a, current_date + 30, 'dirigente', 'exploradores');
  v_sai := public.hub_transferencia_sair(c_token, s_ana, dados || '{"xp_total": 11500, "gold": 0}');
  PERFORM pg_temp.verifica((v_sai->>'ok')::boolean AND v_sai->'valores' = dados AND (v_sai->>'epoca')::int = v_ano, 'saiu com os valores certos (dentro da margem)');
  PERFORM pg_temp.verifica((SELECT role::text = 'antigo' AND season_xp = 0 AND current_gold = 0 AND total_xp = 7000 FROM public.profiles WHERE id = a), 'conta arquivada, sem Gold nem XP da época');
  SELECT count(*) INTO n FROM public.points_log WHERE target_user_id = a;
  PERFORM pg_temp.verifica(n = 3 AND public.hub_transferencia_sair(c_token, s_ana, dados) = v_sai, 'sair repetido devolve a primeira resposta');
  r := public.hub_transferencia_sair(c_token, s_ana, NULL);
  PERFORM pg_temp.verifica(r = v_sai AND (SELECT count(*) = n FROM public.points_log WHERE target_user_id = a), 'e não lança outra linha');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM public.club_family_members WHERE user_id = a)
    AND EXISTS (SELECT 1 FROM public.club_family_members WHERE user_id = b), 'saiu da família, a família ficou');
  PERFORM pg_temp.verifica((SELECT status = 'cancelada' FROM public.club_role_changes WHERE profile_id = a), 'mudança de cargo marcada foi cancelada');
  PERFORM pg_temp.verifica((public.hub_transferencia_cancelar(c_token, s_ana)->>'codigo') = 'concluida', 'depois de feita não se cancela');

  -- 10. A conta arquivada não aparece nem ganha pontos -----------------------------------------------------
  PERFORM pg_temp.pontos(a, 100, 100);
  PERFORM pg_temp.verifica((SELECT count(*) = n FROM public.points_log WHERE target_user_id = a), 'os pontos novos são ignorados');
  DELETE FROM public.hub_optout WHERE user_id = a;
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.ranking_nacional(c_token)->'jogadores') x WHERE x->>'id' = a::text)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.ranking_nacional(c_token)->'jogadores') x WHERE x->>'id' = b::text), 'já não vai para o hub');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM public.ranking_season_standings(v_inicio, now() + interval '1 day') s WHERE s.user_id = a), 'fora do ranking e do fecho da época');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM public.resolve_announcement_recipients(NULL, NULL, NULL, NULL) x WHERE x = a)
    AND EXISTS (SELECT 1 FROM public.resolve_announcement_recipients(NULL, NULL, NULL, NULL) x WHERE x = b), 'não recebe comunicados');
  PERFORM pg_temp.verifica(public.hub_transferencia_pedir(c_token, gen_random_uuid(), a, 'Outro')->>'erro' = 'Esta conta já mudou de clube.', 'não volta a pedir');
  PERFORM pg_temp.sessao(b);
  PERFORM pg_temp.recusa(format('SELECT public.transfer_gold(%L, 10)', a), 'já mudou de clube', 'não recebe Gold');
  PERFORM pg_temp.sessao(a);
  PERFORM pg_temp.verifica(public.hub_transferencia_minha()->>'clube' = 'Clube de Teste' AND public.hub_transferencia_minha()->>'site' = 'https://clube-teste.example', 'a página da conta arquivada sabe o clube e o site');
  PERFORM pg_temp.sessao(c1);
  PERFORM pg_temp.recusa(format('UPDATE public.profiles SET role = ''desbravador'' WHERE id = %L', a), 'mudou de clube', 'a Gestão não reabre a conta');
  PERFORM pg_temp.recusa(format('UPDATE public.profiles SET role = ''antigo'' WHERE id = %L', b), 'mudou de clube', 'a Gestão não arquiva contas');
  SELECT id INTO v_linha FROM public.points_log WHERE target_user_id = a AND description LIKE 'Transferência de clube%';
  PERFORM pg_temp.recusa(format('SELECT public.audit_get_editable_movement(%L, 0, 0)', v_linha), 'não podem ser alterados', 'a Auditoria não corrige a linha da mudança');

  -- 11. Clube novo: propor e decidir --------------------------------------------------------------------------
  PERFORM pg_temp.sessao(NULL);
  dados := jsonb_build_object('clube', 'Clube Antigo', 'nome', 'Ana E.', 'classe', 'exploradores', 'fora_ranking', true,
                              'valores', v_sai->'valores', 'coef_antigo', 0.80, 'coef_novo', 1.00);
  PERFORM pg_temp.verifica(public.hub_transferencia_propor(c_token, e_ana, dados)->>'estado' = 'por_decidir', 'proposta registada');
  PERFORM pg_temp.verifica(public.hub_transferencia_propor(c_token, e_x, dados || '{"coef_novo": 0}')->>'codigo' = 'invalido'
    AND public.hub_transferencia_propor(c_token, e_x, dados - 'valores')->>'codigo' = 'invalido'
    AND public.hub_transferencia_propor(c_token, e_x, dados || '{"nome": " "}')->>'codigo' = 'invalido'
    AND NOT EXISTS (SELECT 1 FROM public.hub_transferencias WHERE id = e_x), 'propostas inválidas não ficam');
  PERFORM pg_temp.verifica(public.hub_transferencia_propor(c_token, s_ana, dados)->>'codigo' = 'invalido', 'o mesmo clube não é antigo e novo');
  v_sai := v_sai || '{"coef_antigo": 0.80, "coef_novo": 1.00}';
  PERFORM pg_temp.verifica(public.hub_transferencia_entrar(c_token, e_ana, v_sai)->>'codigo' = 'decisao'
    AND public.hub_transferencia_ligar(c_token, e_ana, n1)->>'codigo' = 'decisao', 'sem decisão não entra nem liga a conta');
  PERFORM pg_temp.sessao(c1);
  SELECT x INTO j FROM jsonb_array_elements(public.hub_transferencias_painel()->'pedidos') x WHERE x->>'id' = e_ana::text;
  PERFORM pg_temp.verifica((j->>'xp_convertido')::int = 4000 AND (j->'valores'->>'xp_epoca')::int = 5000 AND (j->>'gold_eur')::numeric > 0, 'o painel mostra o XP original, o convertido e o Gold em euros');
  PERFORM public.hub_transferencia_decidir(e_ana, true);
  PERFORM pg_temp.sessao(NULL);
  r := public.hub_transferencias_estado(c_token, ARRAY[e_ana, s_ana, gen_random_uuid()]);
  PERFORM pg_temp.verifica((r->>'versao')::int IN (1, 2) AND jsonb_array_length(r->'pedidos') = 2, 'estado dos pedidos');
  SELECT x INTO j FROM jsonb_array_elements(r->'pedidos') x WHERE x->>'id' = e_ana::text;
  PERFORM pg_temp.verifica(j->'aceites' = v_sai->'valores' AND NOT (j->>'conta_ligada')::boolean, 'devolve os valores aceites');
  PERFORM pg_temp.verifica(public.hub_transferencia_propor(c_token, e_ana, jsonb_set(dados, '{valores,gold}', '1400'))->>'estado' = 'aceite', 'subida pequena: continua aceite');
  PERFORM pg_temp.verifica(public.hub_transferencia_propor(c_token, e_ana, jsonb_set(dados, '{valores,gold}', '1501'))->>'estado' = 'por_decidir', 'subida grande: volta à decisão');
  PERFORM public.hub_transferencia_propor(c_token, e_ana, dados);
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(e_ana, true);

  -- 12. Ligar a conta nova -----------------------------------------------------------------------------------------
  PERFORM pg_temp.sessao(NULL);
  PERFORM pg_temp.verifica(public.hub_transferencia_entrar(c_token, e_ana, v_sai)->>'codigo' = 'conta', 'sem conta não entra');
  PERFORM pg_temp.verifica(public.hub_transferencia_ligar(c_token, e_ana, c2)->>'codigo' = 'conta', 'a conta de um coordenador não serve');
  r := public.hub_transferencia_ligar(c_token, e_ana, n2);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND NOT (r->>'conta_confirmada')::boolean, 'nome diferente: fica por confirmar');
  PERFORM pg_temp.verifica(public.hub_transferencia_entrar(c_token, e_ana, v_sai)->>'codigo' = 'conta', 'por confirmar não entra');
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_confirmar_conta(%L, true)', e_ana), 'Só a coordenação', 'o hub não confirma a conta');
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_confirmar_conta(e_ana, false);
  PERFORM pg_temp.verifica((SELECT user_id IS NULL FROM public.hub_transferencias WHERE id = e_ana), '«não é»: a conta desliga-se');
  PERFORM pg_temp.sessao(NULL);
  PERFORM pg_temp.verifica((public.hub_transferencia_ligar(c_token, e_ana, n1)->>'conta_confirmada')::boolean, 'nome igual: confirmada sozinha');

  -- 13. Entrar --------------------------------------------------------------------------------------------------------
  PERFORM pg_temp.pontos(n1, 50, 5);
  PERFORM pg_temp.verifica(public.hub_transferencia_entrar(c_token, e_ana, jsonb_set(v_sai, '{valores,gold}', '1501'))->>'codigo' = 'limite', 'acima do aceite não entra');
  PERFORM pg_temp.verifica((SELECT count(*) = 1 FROM public.points_log WHERE target_user_id = n1), 'e não lança nada');
  v_entra := public.hub_transferencia_entrar(c_token, e_ana, v_sai);
  PERFORM pg_temp.verifica((v_entra->>'ok')::boolean AND (v_entra->>'xp_epoca')::int = 4000 AND NOT v_entra::text ILIKE '%gold%', 'entrou, e a resposta não leva Gold');
  PERFORM pg_temp.verifica((SELECT total_xp = 12050 AND season_xp = 4050 AND current_gold = 505 AND season_gold = 205 FROM public.profiles WHERE id = n1), 'somou ao que já tinha');
  r := public.hub_transferencia_entrar(c_token, e_ana, v_sai);
  r2 := public.hub_transferencia_entrar(c_token, e_ana, NULL);
  PERFORM pg_temp.verifica(r = v_entra AND r2 = v_entra AND (SELECT count(*) = 3 FROM public.points_log WHERE target_user_id = n1), 'entrar repetido não dá pontos outra vez');
  PERFORM pg_temp.verifica((SELECT role = 'desbravador' FROM public.profiles WHERE id = n1) AND EXISTS (SELECT 1 FROM public.hub_optout WHERE user_id = n1), 'entra como desbravador e continua fora do ranking nacional');
  PERFORM pg_temp.verifica((SELECT count(*) = 2 AND bool_and(category = 'transferencia' AND NOT is_suspicious) FROM public.points_audit
    WHERE target_user_id = n1 AND description LIKE 'Transferência de clube: veio de Clube Antigo%'), 'a Auditoria mostra as duas linhas como transferência');
  DELETE FROM public.hub_optout WHERE user_id = n1;
  DELETE FROM public.points_log WHERE target_user_id = n1 AND amount_xp = 50;
  SELECT x INTO j FROM jsonb_array_elements(public.ranking_nacional(c_token)->'jogadores') x WHERE x->>'id' = n1::text;
  PERFORM pg_temp.verifica(j IS NOT NULL AND j->>'ultima_atividade' IS NULL, 'os pontos trazidos não contam como atividade');

  -- 14. Desfazer: primeiro no clube novo, depois no antigo -----------------------------------------------------------------
  PERFORM pg_temp.sessao(n1);
  PERFORM public.transfer_gold(b, 300);
  PERFORM pg_temp.sessao(NULL);
  PERFORM pg_temp.verifica(public.hub_transferencia_desfazer(c_token, e_ana)->>'codigo' = 'gold', 'Gold gasto: não se desfaz');
  PERFORM pg_temp.sessao(b);
  PERFORM public.transfer_gold(n1, 300);
  PERFORM pg_temp.sessao(NULL);
  r := public.hub_transferencia_desfazer(c_token, e_ana);
  PERFORM pg_temp.verifica((r->>'ok')::boolean
    AND (SELECT total_xp = 0 AND current_gold = 0 FROM public.profiles WHERE id = n1), 'desfeita no clube novo');
  r := public.hub_transferencia_desfazer(c_token, s_ana);
  PERFORM pg_temp.verifica((r->>'ok')::boolean
    AND (SELECT role = 'desbravador' AND total_xp = 12000 AND season_xp = 5000 AND current_gold = 500 FROM public.profiles WHERE id = a), 'conta antiga como estava');
  r := public.hub_transferencia_desfazer(c_token, s_ana);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (SELECT current_gold = 500 FROM public.profiles WHERE id = a), 'desfazer duas vezes não duplica');
  PERFORM pg_temp.verifica(public.hub_transferencia_sair(c_token, s_ana, v_sai->'valores')->>'codigo' = 'decisao'
    AND public.hub_transferencia_entrar(c_token, e_ana, v_sai)->>'codigo' = 'decisao', 'depois de desfeita, o mesmo pedido já não serve');
  UPDATE public.hub_transferencias SET estado = 'concluida', concluido_em = now() - interval '15 days' WHERE id = e_ana;
  PERFORM pg_temp.verifica(public.hub_transferencia_desfazer(c_token, e_ana)->>'codigo' = 'prazo', 'ao fim de 14 dias já não se desfaz');

  -- 15. Dirigente, e voltar ao clube ------------------------------------------------------------------------------------------
  PERFORM public.hub_transferencia_pedir(c_token, s_dir, d, 'Clube de Teste');
  PERFORM pg_temp.sessao(c1);
  UPDATE public.profiles SET helper_role = 'coordenador' WHERE id = d;
  PERFORM public.hub_transferencia_decidir(s_dir, true, NULL, true);
  PERFORM pg_temp.sessao(NULL);
  v_sai := public.hub_transferencia_sair(c_token, s_dir, '{"xp_total": 1500, "xp_epoca": 1500, "gold": 40, "gold_epoca": 40}');
  PERFORM pg_temp.verifica((v_sai->>'ok')::boolean AND (SELECT role::text = 'antigo' AND helper_role IS NULL AND leadership_section IS NULL FROM public.profiles WHERE id = d), 'o dirigente perde o acesso à Gestão');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.ranking_nacional(c_token)->'lideres') x WHERE x->>'id' = d::text), 'e deixa de ser líder no hub');
  -- Volta com 3000 XP (900 desta época). Já cá tinha 0 de total depois de sair.
  dados := jsonb_build_object('clube', 'Clube de Teste', 'nome', 'Dário E.', 'valores', '{"xp_total": 3000, "xp_epoca": 900, "gold": 70, "gold_epoca": 0}'::jsonb, 'coef_antigo', 1.00, 'coef_novo', 1.00);
  PERFORM pg_temp.pontos(d, 999, 999);
  PERFORM public.hub_transferencia_propor(c_token, e_x, dados);
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(e_x, true);
  PERFORM pg_temp.sessao(NULL);
  PERFORM public.hub_transferencia_ligar(c_token, e_x, d);
  r := public.hub_transferencia_entrar(c_token, e_x, jsonb_build_object('epoca', v_ano, 'valores', dados->'valores', 'coef_antigo', 1, 'coef_novo', 1));
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (SELECT role = 'desbravador' AND total_xp = 3000 AND season_xp = 900 AND current_gold = 70 FROM public.profiles WHERE id = d), 'voltou: a conta reabre como desbravador, sem contar o XP duas vezes');
  r := public.hub_transferencia_desfazer(c_token, e_x);
  PERFORM pg_temp.verifica((r->>'ok')::boolean AND (SELECT role::text = 'antigo' FROM public.profiles WHERE id = d), 'desfazer o regresso volta a arquivar');
  r := public.hub_transferencia_desfazer(c_token, s_dir);
  PERFORM pg_temp.verifica((r->>'ok')::boolean
    AND (SELECT role = 'dirigente' AND leadership_section = 'exploradores' AND total_xp = 1500 FROM public.profiles WHERE id = d), 'desfazer devolve o cargo e a classe de liderança');

  -- 16. Cancelar, recusar, voltar atrás e caducar --------------------------------------------------------------------------------
  s_x := gen_random_uuid();
  PERFORM public.hub_transferencia_pedir(c_token, s_x, b, 'Clube de Teste');
  r := public.hub_transferencia_cancelar(c_token, s_x);
  PERFORM pg_temp.verifica(r->>'estado' = 'cancelada' AND NOT public.hub_transferencia_aberta(b), 'cancelar liberta o Gold');
  s_x := gen_random_uuid();
  PERFORM public.hub_transferencia_pedir(c_token, s_x, b, 'Clube de Teste');
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(s_x, true, NULL, true);
  PERFORM public.hub_transferencia_decidir(s_x, false, 'Os pais pediram para esperar.');
  PERFORM pg_temp.sessao(NULL);
  r := public.hub_transferencias_estado(c_token, ARRAY[s_x])->'pedidos'->0;
  PERFORM pg_temp.verifica(r->>'estado' = 'recusada' AND r->>'motivo' = 'Os pais pediram para esperar.', 'aceite e depois recusada, com o motivo');
  s_x := gen_random_uuid();
  PERFORM public.hub_transferencia_pedir(c_token, s_x, b, 'Clube de Teste');
  UPDATE public.hub_transferencias SET estado = 'aceite', criado_em = now() - interval '40 days' WHERE id = s_x;
  PERFORM pg_temp.verifica(NOT public.hub_transferencia_aberta(b), 'um pedido esquecido deixa de bloquear o Gold');
  PERFORM pg_temp.verifica(public.hub_transferencia_sair(c_token, s_x, '{"xp_total": 9999, "xp_epoca": 9999, "gold": 9999, "gold_epoca": 0}')->>'codigo' = 'prazo', 'e já não serve para sair');
  r := public.hub_transferencia_pedir(c_token, gen_random_uuid(), b, 'Clube de Teste');
  PERFORM pg_temp.verifica((r->>'ok')::boolean
    AND (SELECT estado = 'cancelada' FROM public.hub_transferencias WHERE id = s_x), 'nem impede um pedido novo');
  UPDATE public.hub_transferencias SET estado = 'cancelada' WHERE user_id = b;

  -- 17. Épocas --------------------------------------------------------------------------------------------------------------------
  s_x := gen_random_uuid();
  PERFORM public.hub_transferencia_pedir(c_token, s_x, b, 'Clube de Teste');
  UPDATE public.hub_transferencias SET estado = 'aceite' WHERE id = s_x;
  UPDATE public.ranking_season_settings SET next_reset_at = now() - interval '1 minute' WHERE id = 1;
  r := public.hub_transferencia_sair(c_token, s_x, '{"xp_total": 9999, "xp_epoca": 9999, "gold": 9999, "gold_epoca": 0}');
  PERFORM pg_temp.verifica(NOT (r->>'ok')::boolean
    AND (SELECT role = 'desbravador' FROM public.profiles WHERE id = b), 'com a época a fechar, espera');
  UPDATE public.ranking_season_settings SET next_reset_at = now() + interval '100 days' WHERE id = 1;
  -- O clube antigo já fechou a época e este ainda não: esta época não recebe nada.
  e_x := gen_random_uuid();
  dados := jsonb_build_object('clube', 'Clube Antigo', 'nome', 'Pipoca D.', 'valores', '{"xp_total": 2000, "xp_epoca": 1000, "gold": 30, "gold_epoca": 30}'::jsonb, 'coef_antigo', 1, 'coef_novo', 0.8);
  PERFORM public.hub_transferencia_propor(c_token, e_x, dados);
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(e_x, true);
  PERFORM pg_temp.sessao(NULL);
  PERFORM public.hub_transferencia_ligar(c_token, e_x, n2);
  r := public.hub_transferencia_entrar(c_token, e_x, dados || jsonb_build_object('epoca', v_ano + 1));
  PERFORM pg_temp.verifica((r->>'xp_epoca')::int = 0 AND (SELECT total_xp = 2000 AND season_xp = 0 AND current_gold = 40 AND season_gold = 10 FROM public.profiles WHERE id = n2), 'épocas diferentes: entra tudo como de épocas anteriores');

  -- 18. Clube na primeira época ----------------------------------------------------------------------------------------------------------
  UPDATE public.ranking_season_settings SET season_started_at = NULL WHERE id = 1;
  e_x := gen_random_uuid();
  PERFORM public.hub_transferencia_propor(c_token, e_x, dados);
  PERFORM pg_temp.sessao(c1);
  INSERT INTO public.points_log (target_user_id, amount_xp, amount_gold, description, created_at)
  VALUES (b, 1, 0, 'Vantur', now() + interval '100 days' - interval '1 year' - interval '1 day') RETURNING id INTO v_linha;
  PERFORM pg_temp.verifica(NOT (public.hub_transferencias_painel()->>'pode_receber')::boolean, 'o painel avisa que ainda não pode receber');
  PERFORM pg_temp.recusa(format('SELECT public.hub_transferencia_decidir(%L, true)', e_x), 'primeira época', 'com pontos de anos anteriores, só depois do fecho');
  UPDATE public.hub_transferencias SET estado = 'aceite', conta_confirmada = true, user_id = n2 WHERE id = e_x;
  PERFORM pg_temp.sessao(NULL);
  PERFORM pg_temp.verifica(public.hub_transferencia_entrar(c_token, e_x, dados || jsonb_build_object('epoca', v_ano))->>'codigo' = 'epoca', 'nem o hub o consegue');
  DELETE FROM public.points_log WHERE created_at < now() + interval '100 days' - interval '1 year';
  UPDATE public.hub_transferencias SET estado = 'por_decidir' WHERE id = e_x;
  PERFORM pg_temp.sessao(c1);
  PERFORM public.hub_transferencia_decidir(e_x, true);
  PERFORM pg_temp.verifica((SELECT season_started_at = next_reset_at - interval '1 year' FROM public.ranking_season_settings WHERE id = 1), 'sem pontos antigos, a data de início fica preenchida');

  -- 19. Permissões -----------------------------------------------------------------------------------------------------------------------------
  PERFORM pg_temp.verifica(has_function_privilege('anon', 'public.hub_transferencia_sair(text, uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('anon', 'public.hub_transferencia_entrar(text, uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('anon', 'public.ranking_nacional(text)', 'EXECUTE'), 'o hub chama com a chave publishable');
  PERFORM pg_temp.verifica(NOT has_function_privilege('anon', 'public.hub_transferencia_decidir(uuid, boolean, text, boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.hub_transferencias_painel()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.hub_transferencia_saldo(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.hub_transferencia_pendencias(uuid)', 'EXECUTE')
    AND NOT has_table_privilege('anon', 'public.hub_transferencias', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.hub_transferencias', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.hub_transferencias', 'UPDATE'), 'o resto fica fechado');
END $$;

SELECT 'Tudo certo: todos os testes passaram.' AS resultado;

ROLLBACK;
