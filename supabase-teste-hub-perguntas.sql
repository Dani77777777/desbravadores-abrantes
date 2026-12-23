-- ============================================
-- TESTES: supabase-migration-hub-perguntas.sql
-- ============================================
-- Corre DEPOIS da migração, no SQL Editor do Supabase. Tudo dentro de BEGIN … ROLLBACK:
-- cria perguntas, um token e um jogo de teste e no fim desfaz tudo. Não fica nada gravado.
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

-- Uma pergunta pronta, com 3 respostas no quadro e uma resposta individual que nunca pode sair.
CREATE FUNCTION pg_temp.pergunta(p_texto text, p_emprestar boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.vanacoro_questions (prompt, opens_at, closes_at, review_status, ready_at)
  VALUES (p_texto, now() - interval '9 days', now() - interval '2 days', 'ready', now()) RETURNING id INTO v;
  INSERT INTO public.vanacoro_board_entries (question_id, rank, label, emoji, respondents, points)
  VALUES (v, 1, 'Tenda', '⛺', 6, 50), (v, 2, 'Lanterna', NULL, 4, 30), (v, 3, 'Água', NULL, 2, 20);
  IF p_emprestar THEN INSERT INTO public.hub_perguntas (question_id) VALUES (v); END IF;
  RETURN v;
END;
$$;

CREATE FUNCTION pg_temp.recusa(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'passou';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ' ' || SQLERRM;
END;
$$;

DO $$
DECLARE
  t constant text := 'hub_teste_' || replace(gen_random_uuid()::text, '-', '');
  host uuid := gen_random_uuid();
  e1 uuid := gen_random_uuid();
  e2 uuid := gen_random_uuid();
  a uuid; b uuid; teste uuid; naoemp uuid; jogada uuid; rever uuid; emjogo uuid;
  s uuid;
  r jsonb;
  f text;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  VALUES (host, 'hub-' || host || '@exemplo.invalid', now(), '{"full_name":"Ana Ensaio"}');
  INSERT INTO public.hub_tokens (token_hash) VALUES (encode(sha256(convert_to(t, 'UTF8')), 'hex'));

  a := pg_temp.pergunta('O que levas para o acampamento?');
  b := pg_temp.pergunta('Diz uma coisa que se perde sempre.');
  teste := pg_temp.pergunta('[Teste] Pergunta de ensaio');
  naoemp := pg_temp.pergunta('Esta fica só no clube?', false);
  jogada := pg_temp.pergunta('Esta já foi jogada no clube?');
  UPDATE public.vanacoro_questions SET used_at = now() WHERE id = jogada;
  rever := pg_temp.pergunta('Esta voltou para rever?');
  PERFORM public.vanacoro_unfreeze_board(rever);
  emjogo := pg_temp.pergunta('Esta está a ser jogada agora?');
  INSERT INTO public.vanacoro_answers (question_id, profile_id, raw_text, normalized_text)
  VALUES (a, host, 'resposta-secreta', 'resposta-secreta');
  INSERT INTO public.vanacoro_sessions (code, host_id, status, started_at)
  VALUES ('ZZTST1', host, 'playing', now()) RETURNING id INTO s;
  INSERT INTO public.vanacoro_rounds (session_id, question_id, round_number) VALUES (s, emjogo, 1);

  -- 1. Token ---------------------------------------------------------------------
  FOREACH f IN ARRAY ARRAY[
    'public.hub_perguntas_prontas(''errado'')',
    format('public.hub_reservar_perguntas(''errado'', ARRAY[%L]::uuid[], %L, ''X'')', a, e1),
    format('public.hub_libertar_perguntas(NULL, ARRAY[%L]::uuid[], %L)', a, e1),
    format('public.hub_perguntas_jogadas('''', ARRAY[%L]::uuid[], %L)', a, e1)] LOOP
    PERFORM pg_temp.verifica(pg_temp.recusa('SELECT ' || f) LIKE '28000%', 'token errado: ' || f);
  END LOOP;

  -- 2. O que o hub vê --------------------------------------------------------------
  r := public.hub_perguntas_prontas(t);
  PERFORM pg_temp.verifica(r::text LIKE '%' || a || '%' AND r::text LIKE '%' || b || '%', 'as emprestadas aparecem');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%' || teste || '%', 'as de teste não aparecem');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%' || naoemp || '%', 'as não emprestadas não aparecem');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%' || jogada || '%', 'as já jogadas não aparecem');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%' || rever || '%', 'as descongeladas não aparecem');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%' || emjogo || '%', 'as que estão em jogo não aparecem');
  PERFORM pg_temp.verifica(NOT EXISTS (SELECT 1 FROM public.hub_perguntas WHERE question_id = rever), 'descongelar tira o empréstimo');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%Tenda%', 'a lista não traz as respostas do quadro');

  -- 3. Reservar --------------------------------------------------------------------
  r := public.hub_reservar_perguntas(t, ARRAY[a, teste, naoemp, jogada, rever, emjogo], e1, 'Camporee de Teste');
  PERFORM pg_temp.verifica(jsonb_array_length(r->'reservadas') = 1 AND r->'reservadas'->0->>'id' = a::text, 'só reserva a que pode');
  PERFORM pg_temp.verifica(jsonb_array_length(r->'recusadas') = 5, 'diz quais recusou');
  PERFORM pg_temp.verifica(r->'reservadas'->0->'quadro'->0 = '{"lugar":1,"texto":"Tenda","emoji":"⛺","pontos":50}'::jsonb, 'traz o quadro final');
  PERFORM pg_temp.verifica((r->'reservadas'->0->>'pessoas')::int = 1, 'traz o número de pessoas');
  PERFORM pg_temp.verifica(r::text NOT LIKE '%secreta%' AND r::text NOT LIKE '%' || host || '%', 'nunca sai uma resposta individual nem quem respondeu');
  PERFORM pg_temp.verifica(public.hub_reservar_perguntas(t, ARRAY[a], e1, 'Camporee de Teste')->'reservadas' = r->'reservadas', 'repetir dá o mesmo');
  PERFORM pg_temp.verifica(jsonb_array_length(public.hub_reservar_perguntas(t, ARRAY[a], e2, 'Outro')->'reservadas') = 0, 'não se reserva para dois eventos');
  PERFORM pg_temp.verifica(public.hub_perguntas_prontas(t)::text NOT LIKE '%' || a || '%', 'a reservada sai da lista');
  PERFORM pg_temp.verifica((public.hub_reservar_perguntas(t, '{}', e1, 'X')->>'ok') = 'false', 'pedido vazio recusado');
  PERFORM pg_temp.verifica((public.hub_reservar_perguntas(t, ARRAY[b], e1, ' ')->>'ok') = 'false', 'evento sem nome recusado');

  -- 4. Reservada fica parada no clube ------------------------------------------------
  PERFORM pg_temp.verifica(pg_temp.recusa(format('SELECT public.vanacoro_unfreeze_board(%L)', a)) LIKE '%pergunta_reservada%', 'não se descongela');
  PERFORM pg_temp.verifica((SELECT count(*) = 3 FROM public.vanacoro_board_entries WHERE question_id = a), 'o quadro fica inteiro');
  PERFORM pg_temp.verifica(pg_temp.recusa(format('DELETE FROM public.vanacoro_questions WHERE id = %L', a)) LIKE '%pergunta_reservada%', 'não se apaga');
  PERFORM pg_temp.verifica(pg_temp.recusa(format('INSERT INTO public.vanacoro_rounds (session_id, question_id, round_number) VALUES (%L, %L, 2)', s, a)) LIKE '%pergunta_reservada%', 'não se joga');

  -- 5. Libertar ----------------------------------------------------------------------
  PERFORM pg_temp.verifica((public.hub_libertar_perguntas(t, ARRAY[a], e2)->>'libertadas') = '0', 'outro evento não a liberta');
  PERFORM pg_temp.verifica((public.hub_libertar_perguntas(t, ARRAY[a], e1)->>'libertadas') = '1', 'o próprio evento liberta');
  PERFORM pg_temp.verifica(public.hub_perguntas_prontas(t)::text LIKE '%' || a || '%', 'libertada volta à lista');

  -- 6. Jogada ------------------------------------------------------------------------
  PERFORM pg_temp.verifica((public.hub_perguntas_jogadas(t, ARRAY[a], e1)->>'jogadas') = '0', 'sem reserva não se dá como jogada');
  PERFORM public.hub_reservar_perguntas(t, ARRAY[a], e1, 'Camporee de Teste');
  PERFORM pg_temp.verifica((public.hub_perguntas_jogadas(t, ARRAY[a, b], e1)->>'jogadas') = '1', 'marca só as do evento');
  PERFORM pg_temp.verifica((SELECT used_at IS NOT NULL FROM public.vanacoro_questions WHERE id = a), 'fica jogada no clube');
  PERFORM pg_temp.verifica((SELECT used_at IS NULL FROM public.vanacoro_questions WHERE id = b), 'as outras ficam por jogar');
  PERFORM pg_temp.verifica((public.hub_perguntas_jogadas(t, ARRAY[a], e1)->>'jogadas') = '0', 'repetir não muda nada');
  PERFORM pg_temp.verifica((public.hub_libertar_perguntas(t, ARRAY[a], e1)->>'libertadas') = '0', 'jogada já não se liberta');
  PERFORM pg_temp.verifica(jsonb_array_length(public.hub_reservar_perguntas(t, ARRAY[a], e2, 'Outro')->'reservadas') = 0, 'jogada não se reserva outra vez');

  -- 7. Permissões ----------------------------------------------------------------------
  PERFORM pg_temp.verifica(NOT has_table_privilege('anon', 'public.hub_perguntas', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.hub_perguntas', 'SELECT'), 'ninguém lê a tabela diretamente');
  PERFORM pg_temp.verifica(NOT has_function_privilege('anon', 'public.hub_pergunta_disponivel(uuid)', 'EXECUTE'), 'as funções internas não são públicas');
  PERFORM pg_temp.verifica(has_function_privilege('anon', 'public.hub_perguntas_prontas(text)', 'EXECUTE'), 'o hub consegue chamar');
END $$;

SELECT 'Tudo certo: todos os testes passaram.' AS resultado;

ROLLBACK;
