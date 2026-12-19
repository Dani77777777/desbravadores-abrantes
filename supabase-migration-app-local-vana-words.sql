-- ============================================
-- VANA LOCAL: PONTOS DO VANAWORDS JOGADO SEM INTERNET (Fase 5)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-app-local-resultados.sql. Idempotente.
--
-- Igual ao VanaCamp (fase 4): a app envia o lote assinado (equipas, grelha e cada turno
-- com a dica e as palavras reveladas); o site volta a jogar o jogo turno a turno
-- (utils/app-local-vana-words.ts), confirma o vencedor e calcula os prémios com as regras
-- do botão "Atribuir XP e Gold". Esta função grava tudo de uma vez: a sessão nas tabelas
-- do VanaWords (source = 'local'), os jogadores, a grelha, os turnos e o points_log.
-- O VanaWords é só para membros: não há "Por atribuir".
-- ============================================

BEGIN;

CREATE OR REPLACE FUNCTION public.app_local_apply_vana_words(p jsonb)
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
  v_host     uuid := (v_session->>'host_id')::uuid;
BEGIN
  INSERT INTO public.app_local_batches (id, game_id, device_id, played_at, payload, signature, status)
  VALUES (v_id, 'vana-words', v_device, v_played, v_batch->'payload', v_batch->>'signature', 'applied')
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'already';
  END IF;

  -- O código da sala é único na tabela: "local-<id>" nunca choca com os do site.
  INSERT INTO public.vanawords_sessions
    (id, host_id, code, status, current_team, current_phase, current_hint, current_hint_number, guesses_remaining,
     winner_team, win_reason, board_version, is_test_session, rewards_awarded, created_at, started_at, ended_at,
     source, local_device_id)
  VALUES
    (v_id, v_host, 'local-' || v_id::text, 'finished', v_session->>'current_team', v_session->>'current_phase',
     v_session->>'current_hint', (v_session->>'current_hint_number')::int, (v_session->>'guesses_remaining')::int,
     v_session->>'winner_team', v_session->>'win_reason', (v_session->>'board_version')::int, false, true,
     v_played, (v_session->>'started_at')::timestamptz, (v_session->>'ended_at')::timestamptz,
     'local', v_device);

  -- Membros (o gatilho vanawords_check_bot exige user_id em quem não é bot).
  INSERT INTO public.vanawords_players
    (id, session_id, user_id, display_name, team, is_arauto, is_bot, arauto_response, joined_at)
  SELECT r.id, v_id, r.user_id, r.display_name, r.team, r.is_arauto, false,
         CASE WHEN r.is_arauto THEN 'accepted' ELSE 'pending' END, r.joined_at
  FROM jsonb_to_recordset(COALESCE(p->'players', '[]'::jsonb)) AS r(
    id uuid, user_id uuid, display_name text, team text, is_arauto boolean, joined_at timestamptz);

  INSERT INTO public.vanawords_words (session_id, word, team, grid_pos, is_revealed, revealed_at)
  SELECT v_id, r.word, r.team, r.grid_pos, r.is_revealed, r.revealed_at
  FROM jsonb_to_recordset(COALESCE(p->'words', '[]'::jsonb)) AS r(
    word text, team text, grid_pos int, is_revealed boolean, revealed_at timestamptz);

  INSERT INTO public.vanawords_turns (session_id, team, hint_word, hint_number, words_revealed, end_reason, turn_order, created_at)
  SELECT v_id, r.team, r.hint_word, r.hint_number, COALESCE(r.words_revealed, '[]'::jsonb), r.end_reason, r.turn_order, r.created_at
  FROM jsonb_to_recordset(COALESCE(p->'turns', '[]'::jsonb)) AS r(
    team text, hint_word text, hint_number int, words_revealed jsonb, end_reason text, turn_order int, created_at timestamptz);

  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  SELECT r.target_user_id, v_host, r.amount_xp, r.amount_gold,
         public.app_local_points_description(r.description, v_played), public.app_local_points_date(v_played)
  FROM jsonb_to_recordset(COALESCE(p->'points', '[]'::jsonb)) AS r(target_user_id uuid, amount_xp int, amount_gold int, description text)
  WHERE r.amount_xp > 0 OR r.amount_gold > 0;

  UPDATE public.app_local_devices SET last_sync_at = now() WHERE id = v_device;
  RETURN 'applied';
END;
$$;

REVOKE ALL ON FUNCTION public.app_local_apply_vana_words(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_local_apply_vana_words(jsonb) TO service_role;

COMMIT;
