-- ============================================
-- MIGRAÇÃO: PERGUNTAS EMPRESTADAS AO ENCONTRO NACIONAL (Hub Nacional)
-- ============================================
-- Num encontro nacional joga-se o VanaCoro com perguntas feitas nas várias igrejas
-- («Perguntámos em Abrantes…»). A coordenação de cada clube escolhe, uma a uma, as perguntas
-- prontas que empresta; o hub reserva-as para um evento e, depois de jogadas, dá-as como gastas.
-- Plano: prompt-vanacoro-nacional.md.
--
--   • hub_perguntas                    — as emprestadas e o estado de cada uma.
--   • hub_perguntas_prontas(token)     — as que o hub pode reservar (sem as respostas).
--   • hub_reservar_perguntas(token, ids, evento, nome) — reserva e devolve o quadro final.
--   • hub_libertar_perguntas(token, ids, evento)       — desfaz a reserva das não jogadas.
--   • hub_perguntas_jogadas(token, ids, evento)        — ficam gastas, também para o clube.
--
-- Regras:
--   • Só sai do clube o quadro final: pergunta, número de pessoas, respostas do quadro e pontos.
--     Nunca as respostas de cada um nem quem respondeu.
--   • Por omissão não se empresta nada. As de teste («[Teste] …») nunca saem.
--   • Uma pergunta reservada não se joga no clube, não se descongela e não se apaga: é a base de
--     dados que o garante. Uma pergunta que está a ser jogada no clube não se reserva.
--   • Os pedidos podem repetir-se sem mudar nada. Uma pergunta só está reservada para um evento.
--   • Descongelar o quadro tira o empréstimo (as respostas podem mudar).
--
-- Respostas: { ok: true, … } ou { ok: false, erro } (pedido inválido: repetir não adianta).
-- Exceção 28000: token inválido ou revogado.
--
-- Requer: supabase-migration-hub-nacional.sql (token do hub) e as do VanaCoro até
--         supabase-migration-vana-coro-jogo.sql.
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

BEGIN;

-- 0. O QUE TEM DE EXISTIR ANTES ------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.hub_tokens') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-hub-nacional.sql.';
  END IF;
  IF to_regclass('public.vanacoro_board_entries') IS NULL OR to_regclass('public.vanacoro_rounds') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro as migrações do VanaCoro (até supabase-migration-vana-coro-jogo.sql).';
  END IF;
END $$;

-- 1. PERGUNTAS EMPRESTADAS -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hub_perguntas (
  question_id    uuid PRIMARY KEY REFERENCES public.vanacoro_questions(id) ON DELETE CASCADE,
  emprestada_em  timestamptz NOT NULL DEFAULT now(),
  emprestada_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reservada_em   timestamptz,
  evento_id      uuid,                       -- o do evento no hub
  evento_nome    text,
  jogada_em      timestamptz,
  CONSTRAINT hub_perguntas_reserva CHECK ((reservada_em IS NULL) = (evento_id IS NULL)),
  CONSTRAINT hub_perguntas_jogada CHECK (jogada_em IS NULL OR reservada_em IS NOT NULL)
);
ALTER TABLE public.hub_perguntas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_perguntas FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hub_perguntas TO service_role;

-- 2. UMA PERGUNTA RESERVADA FICA PARADA NO CLUBE -------------------------------------
CREATE OR REPLACE FUNCTION public.hub_pergunta_reservada(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.hub_perguntas WHERE question_id = p_id AND reservada_em IS NOT NULL AND jogada_em IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.hub_perguntas_guarda()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.hub_pergunta_reservada(OLD.id) THEN RAISE EXCEPTION 'pergunta_reservada'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.review_status = 'ready' AND (NEW.review_status <> 'ready' OR NEW.ready_at IS DISTINCT FROM OLD.ready_at) THEN
    IF public.hub_pergunta_reservada(OLD.id) THEN RAISE EXCEPTION 'pergunta_reservada'; END IF;
    DELETE FROM public.hub_perguntas WHERE question_id = OLD.id AND jogada_em IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS hub_perguntas_guarda ON public.vanacoro_questions;
CREATE TRIGGER hub_perguntas_guarda BEFORE UPDATE OF review_status, ready_at OR DELETE ON public.vanacoro_questions
  FOR EACH ROW EXECUTE FUNCTION public.hub_perguntas_guarda();

-- As rondas do clube nascem ao começar o jogo. Tranca a pergunta: nunca fica reservada e em jogo.
CREATE OR REPLACE FUNCTION public.hub_perguntas_guarda_ronda()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM public.vanacoro_questions WHERE id = NEW.question_id FOR SHARE;
  IF public.hub_pergunta_reservada(NEW.question_id) THEN RAISE EXCEPTION 'pergunta_reservada'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS hub_perguntas_guarda_ronda ON public.vanacoro_rounds;
CREATE TRIGGER hub_perguntas_guarda_ronda BEFORE INSERT ON public.vanacoro_rounds
  FOR EACH ROW EXECUTE FUNCTION public.hub_perguntas_guarda_ronda();

-- 3. O QUE O HUB PODE VER ------------------------------------------------------------
/* Emprestada, pronta, por jogar e que não está a ser jogada agora (um jogo largado a meio deixa
   de contar ao fim de um dia). Não olha à reserva. */
CREATE OR REPLACE FUNCTION public.hub_pergunta_disponivel(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.vanacoro_questions q JOIN public.hub_perguntas h ON h.question_id = q.id
     WHERE q.id = p_id AND q.review_status = 'ready' AND q.used_at IS NULL AND h.jogada_em IS NULL
       AND q.prompt NOT ILIKE '[Teste]%'
       AND NOT EXISTS (
         SELECT 1 FROM public.vanacoro_rounds r JOIN public.vanacoro_sessions s ON s.id = r.session_id
          WHERE r.question_id = q.id AND s.status <> 'finished' AND NOT s.is_test_session
            AND coalesce(s.started_at, s.created_at) > now() - interval '1 day'));
$$;

CREATE OR REPLACE FUNCTION public.hub_pergunta_pessoas(p_id uuid)
RETURNS int LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT count(DISTINCT respondent_key)::int FROM public.vanacoro_answers WHERE question_id = p_id AND NOT hidden;
$$;

REVOKE ALL ON FUNCTION public.hub_pergunta_reservada(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_pergunta_disponivel(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_pergunta_pessoas(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_perguntas_guarda() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_perguntas_guarda_ronda() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_pergunta_reservada(uuid) TO service_role;

-- { ok, perguntas: [{ id, pergunta, pessoas, respostas: 5 }] } — `respostas` é só quantas há no quadro.
CREATE OR REPLACE FUNCTION public.hub_perguntas_prontas(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000'; END IF;
  RETURN jsonb_build_object('ok', true, 'perguntas', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id', q.id, 'pergunta', q.prompt, 'pessoas', public.hub_pergunta_pessoas(q.id),
             'respostas', (SELECT count(*) FROM public.vanacoro_board_entries e WHERE e.question_id = q.id)) ORDER BY q.ready_at, q.id)
      FROM public.hub_perguntas h JOIN public.vanacoro_questions q ON q.id = h.question_id
     WHERE h.reservada_em IS NULL AND public.hub_pergunta_disponivel(q.id)), '[]'::jsonb));
END;
$$;

-- { ok, reservadas: [{ id, pergunta, pessoas, quadro: [{ lugar, texto, emoji, pontos }] }], recusadas: [id] }
CREATE OR REPLACE FUNCTION public.hub_reservar_perguntas(p_token text, p_ids uuid[], p_evento uuid, p_nome text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_reservadas uuid[];
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000'; END IF;
  IF p_evento IS NULL OR coalesce(btrim(p_nome), '') = '' OR coalesce(cardinality(p_ids), 0) NOT BETWEEN 1 AND 100 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Pedido inválido.');
  END IF;
  -- Sempre pela mesma ordem, para dois pedidos ao mesmo tempo não se bloquearem um ao outro.
  PERFORM 1 FROM public.vanacoro_questions WHERE id = ANY (p_ids) ORDER BY id FOR UPDATE;

  UPDATE public.hub_perguntas h
     SET reservada_em = now(), evento_id = p_evento, evento_nome = left(btrim(p_nome), 100)
   WHERE h.question_id = ANY (p_ids) AND h.reservada_em IS NULL AND public.hub_pergunta_disponivel(h.question_id);

  SELECT coalesce(array_agg(question_id), '{}') INTO v_reservadas FROM public.hub_perguntas
   WHERE question_id = ANY (p_ids) AND evento_id = p_evento AND jogada_em IS NULL;

  RETURN jsonb_build_object('ok', true,
    'reservadas', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', q.id, 'pergunta', q.prompt, 'pessoas', public.hub_pergunta_pessoas(q.id),
               'quadro', (SELECT jsonb_agg(jsonb_build_object('lugar', e.rank, 'texto', e.label, 'emoji', e.emoji, 'pontos', e.points) ORDER BY e.rank)
                            FROM public.vanacoro_board_entries e WHERE e.question_id = q.id)) ORDER BY q.ready_at, q.id)
        FROM public.vanacoro_questions q WHERE q.id = ANY (v_reservadas)), '[]'::jsonb),
    'recusadas', coalesce((SELECT jsonb_agg(DISTINCT i) FROM unnest(p_ids) i WHERE i <> ALL (v_reservadas)), '[]'::jsonb));
END;
$$;

-- { ok, libertadas } — volta a poder ser jogada no clube ou reservada outra vez.
CREATE OR REPLACE FUNCTION public.hub_libertar_perguntas(p_token text, p_ids uuid[], p_evento uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n int;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000'; END IF;
  UPDATE public.hub_perguntas SET reservada_em = NULL, evento_id = NULL, evento_nome = NULL
   WHERE question_id = ANY (p_ids) AND evento_id = p_evento AND jogada_em IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'libertadas', v_n);
END;
$$;

-- { ok, jogadas } — ficam «Jogada» no clube e não se repetem em lado nenhum.
CREATE OR REPLACE FUNCTION public.hub_perguntas_jogadas(p_token text, p_ids uuid[], p_evento uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n int;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000'; END IF;
  UPDATE public.hub_perguntas SET jogada_em = now()
   WHERE question_id = ANY (p_ids) AND evento_id = p_evento AND jogada_em IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.vanacoro_questions SET used_at = now()
   WHERE used_at IS NULL AND id IN (SELECT question_id FROM public.hub_perguntas WHERE question_id = ANY (p_ids) AND evento_id = p_evento AND jogada_em IS NOT NULL);
  RETURN jsonb_build_object('ok', true, 'jogadas', v_n);
END;
$$;

-- O hub chama-as com a chave publishable do clube; é o token que as protege.
REVOKE ALL ON FUNCTION public.hub_perguntas_prontas(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_reservar_perguntas(text, uuid[], uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_libertar_perguntas(text, uuid[], uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hub_perguntas_jogadas(text, uuid[], uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hub_perguntas_prontas(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_reservar_perguntas(text, uuid[], uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_libertar_perguntas(text, uuid[], uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_perguntas_jogadas(text, uuid[], uuid) TO anon, authenticated;

COMMIT;
