-- ============================================
-- VANA LOCAL: PONTOS DOS JOGOS SEM INTERNET (Fase 3)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-app-local.sql. Idempotente.
--
-- A app Vana Local guarda cada jogo oficial terminado num "lote" assinado pela chave
-- do PC e envia-o quando houver net (POST /api/app-local/resultados). O site:
--
--  1. Verifica a assinatura e o PC. Um lote já recebido responde "já aplicado" (o
--     mesmo lote enviado 3 vezes conta uma vez: app_local_batches.id é único).
--  2. RECALCULA tudo a partir das respostas e das perguntas da BD (os totais da app
--     não contam) e valida o que dá para validar. Se algo não bater certo, o lote fica
--     REJEITADO com o motivo (Gestão → Vana Local → Lotes rejeitados).
--  3. Recria a sessão nas tabelas do jogo (source = 'local', datas = hora do jogo), por
--     isso entra nas estatísticas e no histórico como qualquer outra sessão.
--  4. Dá os pontos (membros → o próprio; convidado com destinatário → o membro
--     escolhido; convidado que dispensou → nada; convidado SEM decisão → fica em
--     app_local_unassigned, "Por atribuir").
--  5. Data e época: o points_log fica com a hora do JOGO, para contar na época certa.
--     Se essa época já fechou, usa-se now() e a descrição diz "jogado a dd/mm/aaaa"
--     (nunca se mexe numa época fechada).
--  Tudo numa transação: app_local_apply_vana_quest() faz os passos 3–5 de uma vez.
-- ============================================

BEGIN;

-- 1. Origem das sessões dos jogos ao vivo ------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vana_quest_sessions', 'vanacamp_sessions', 'vanaespada_sessions', 'vanasketch_sessions', 'vanawords_sessions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT ''site''', t);
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS local_device_id uuid REFERENCES public.app_local_devices(id) ON DELETE SET NULL', t);
    END IF;
  END LOOP;
END $$;

-- 2. Lotes recebidos ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_local_batches (
  id          uuid PRIMARY KEY,                    -- = local_session_id gerado na app
  game_id     text NOT NULL,
  device_id   uuid REFERENCES public.app_local_devices(id) ON DELETE SET NULL,
  played_at   timestamptz NOT NULL,
  payload     jsonb NOT NULL,                      -- o lote tal como a app o enviou
  signature   text NOT NULL,
  status      text NOT NULL CHECK (status IN ('applied', 'rejected')),
  reason      text,                                -- motivo da rejeição
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_local_batches_rejected_idx ON public.app_local_batches(created_at DESC) WHERE status = 'rejected';

-- 3. Pontos de convidados sem destinatário -----------------------------------
CREATE TABLE IF NOT EXISTS public.app_local_unassigned (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id           uuid NOT NULL REFERENCES public.app_local_batches(id) ON DELETE CASCADE,
  game_id            text NOT NULL,
  guest_name         text NOT NULL,
  xp                 integer NOT NULL CHECK (xp >= 0),
  gold               integer NOT NULL CHECK (gold >= 0),
  played_at          timestamptz NOT NULL,
  description        text NOT NULL,                -- base da descrição do points_log
  suggested_user_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'assigned', 'discarded')),
  assigned_to        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_by        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_local_unassigned_pending_idx ON public.app_local_unassigned(created_at) WHERE status = 'pending';

-- 4. RLS: só leitura, só coordenação real (como o resto da Vana Local) ---------
ALTER TABLE public.app_local_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_local_unassigned ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vana Local: coordenação real lê os lotes" ON public.app_local_batches;
CREATE POLICY "Vana Local: coordenação real lê os lotes" ON public.app_local_batches
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');
DROP POLICY IF EXISTS "Vana Local: coordenação real lê os pontos por atribuir" ON public.app_local_unassigned;
CREATE POLICY "Vana Local: coordenação real lê os pontos por atribuir" ON public.app_local_unassigned
  FOR SELECT USING (public.get_my_real_role() = 'coordenador');

REVOKE ALL ON public.app_local_batches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.app_local_unassigned FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_local_batches TO authenticated;
GRANT SELECT ON public.app_local_unassigned TO authenticated;
GRANT ALL ON public.app_local_batches TO service_role;
GRANT ALL ON public.app_local_unassigned TO service_role;

-- 5. Data dos pontos: a do jogo, a não ser que a época dele já tenha fechado ----
CREATE OR REPLACE FUNCTION public.app_local_points_date(p_played_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN p_played_at >= public.ranking_season_start() THEN p_played_at ELSE now() END;
$$;

CREATE OR REPLACE FUNCTION public.app_local_points_description(p_base text, p_played_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p_base || CASE WHEN p_played_at >= public.ranking_season_start() THEN ''
    ELSE ' (jogado a ' || to_char(p_played_at AT TIME ZONE 'Europe/Lisbon', 'DD/MM/YYYY') || ')' END;
$$;

-- 6. Aplicar um lote do VanaQuest (já recalculado e validado pelo servidor) -----
-- Devolve 'applied' ou 'already' (lote repetido: não faz nada). Tudo ou nada.
CREATE OR REPLACE FUNCTION public.app_local_apply_vana_quest(p jsonb)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch    jsonb := p->'batch';
  v_session  jsonb := p->'session';
  v_id       uuid := (v_batch->>'id')::uuid;
  v_device   uuid := (v_batch->>'device_id')::uuid;
  v_played   timestamptz := (v_batch->>'played_at')::timestamptz;
BEGIN
  INSERT INTO public.app_local_batches (id, game_id, device_id, played_at, payload, signature, status)
  VALUES (v_id, 'vana-quest', v_device, v_played, v_batch->'payload', v_batch->>'signature', 'applied')
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'already';
  END IF;

  INSERT INTO public.vana_quest_sessions
    (id, vana_quest_id, host_id, pin, status, current_question_index, created_at, ended_at, points_awarded_at, source, local_device_id)
  VALUES
    ((v_session->>'id')::uuid, (v_session->>'vana_quest_id')::uuid, (v_session->>'host_id')::uuid, v_session->>'pin',
     'finished', (v_session->>'current_question_index')::int, v_played, (v_session->>'ended_at')::timestamptz, now(), 'local', v_device);

  INSERT INTO public.vana_quest_participants
    (id, session_id, user_id, guest_name, is_guest, display_name, total_points, correct_answers, current_streak, max_streak,
     rewards_recipient_id, rewards_skipped, joined_at)
  SELECT r.id, (v_session->>'id')::uuid, r.user_id, r.guest_name, r.is_guest, r.display_name, r.total_points, r.correct_answers,
         r.current_streak, r.max_streak, r.rewards_recipient_id, r.rewards_skipped, v_played
  FROM jsonb_to_recordset(COALESCE(p->'participants', '[]'::jsonb)) AS r(
    id uuid, user_id uuid, guest_name text, is_guest boolean, display_name text, total_points numeric, correct_answers int,
    current_streak int, max_streak int, rewards_recipient_id uuid, rewards_skipped boolean);

  INSERT INTO public.vana_quest_answers
    (session_id, participant_id, question_id, chosen_option, elapsed_ms, is_correct, speed_points, streak_bonus, final_points, streak_at_answer, answered_at)
  SELECT (v_session->>'id')::uuid, r.participant_id, r.question_id, r.chosen_option, r.elapsed_ms, r.is_correct, r.speed_points,
         r.streak_bonus, r.final_points, r.streak_at_answer, r.answered_at
  FROM jsonb_to_recordset(COALESCE(p->'answers', '[]'::jsonb)) AS r(
    participant_id uuid, question_id uuid, chosen_option text, elapsed_ms int, is_correct boolean, speed_points numeric,
    streak_bonus numeric, final_points numeric, streak_at_answer int, answered_at timestamptz);

  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  SELECT r.target_user_id, (v_session->>'host_id')::uuid, r.amount_xp, r.amount_gold,
         public.app_local_points_description(r.description, v_played), public.app_local_points_date(v_played)
  FROM jsonb_to_recordset(COALESCE(p->'points', '[]'::jsonb)) AS r(target_user_id uuid, amount_xp int, amount_gold int, description text)
  WHERE r.amount_xp > 0 OR r.amount_gold > 0;

  INSERT INTO public.app_local_unassigned (batch_id, game_id, guest_name, xp, gold, played_at, description, suggested_user_id)
  SELECT v_id, 'vana-quest', r.guest_name, r.xp, r.gold, v_played, r.description, r.suggested_user_id
  FROM jsonb_to_recordset(COALESCE(p->'unassigned', '[]'::jsonb)) AS r(guest_name text, xp int, gold int, description text, suggested_user_id uuid)
  WHERE r.xp > 0 OR r.gold > 0;

  UPDATE public.app_local_devices SET last_sync_at = now() WHERE id = v_device;
  RETURN 'applied';
END;
$$;

-- 7. "Por atribuir": dar os pontos de um convidado a um membro (ou descartar) ----
CREATE OR REPLACE FUNCTION public.app_local_assign_unassigned(p_id uuid, p_user uuid, p_by uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE r public.app_local_unassigned;
BEGIN
  SELECT * INTO r FROM public.app_local_unassigned WHERE id = p_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  VALUES (p_user, p_by, r.xp, r.gold,
          public.app_local_points_description(r.description || ' (doado por ' || r.guest_name || ')', r.played_at),
          public.app_local_points_date(r.played_at));
  UPDATE public.app_local_unassigned
     SET status = 'assigned', assigned_to = p_user, resolved_by = p_by, resolved_at = now()
   WHERE id = p_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.app_local_apply_vana_quest(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_local_assign_unassigned(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_local_apply_vana_quest(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.app_local_assign_unassigned(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.app_local_points_date(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.app_local_points_description(text, timestamptz) TO service_role;

COMMIT;
