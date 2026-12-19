-- ============================================
-- VANA LOCAL: PONTOS DO VANACAMP JOGADO SEM INTERNET (Fase 4)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-app-local-resultados.sql. Idempotente.
--
-- Igual ao VanaQuest (fase 3): a app envia o lote assinado; o site volta a jogar o
-- jogo noite a noite e voto a voto (utils/app-local-vana-camp.ts), confirma o fim e
-- calcula os prémios com as regras do botão "Atribuir XP e Gold". Esta função grava
-- tudo de uma vez: a sessão nas tabelas do VanaCamp (source = 'local'), os jogadores,
-- as noites, os votos, os eventos refeitos pelo site e o points_log.
-- O VanaCamp é só para membros: não há "Por atribuir".
-- ============================================

BEGIN;

CREATE OR REPLACE FUNCTION public.app_local_apply_vana_camp(p jsonb)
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
  VALUES (v_id, 'vana-camp', v_device, v_played, v_batch->'payload', v_batch->>'signature', 'applied')
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'already';
  END IF;

  -- O código da sala é único na tabela: "local-<id>" nunca choca com os do site.
  INSERT INTO public.vanacamp_sessions
    (id, host_id, code, status, day_number, chat_mode, mayor_mode, role_assignment_mode, config_json,
     winner_side, rewards_awarded, created_at, ended_at, is_test_session, source, local_device_id)
  VALUES
    (v_id, v_host, 'local-' || v_id::text, 'finished', (v_session->>'day_number')::int, v_session->>'chat_mode',
     v_session->>'mayor_mode', v_session->>'role_assignment_mode', '{}'::jsonb, v_session->>'winner_side', true,
     v_played, (v_session->>'ended_at')::timestamptz, false, 'local', v_device);

  INSERT INTO public.vanacamp_players
    (id, session_id, user_id, display_name, role, is_mayor, is_alive, eliminated_on_day, eliminated_by, joined_at, is_bot)
  SELECT r.id, v_id, r.user_id, r.display_name, r.role, r.is_mayor, r.is_alive, r.eliminated_on_day, r.eliminated_by, r.joined_at, false
  FROM jsonb_to_recordset(COALESCE(p->'players', '[]'::jsonb)) AS r(
    id uuid, user_id uuid, display_name text, role text, is_mayor boolean, is_alive boolean,
    eliminated_on_day int, eliminated_by text, joined_at timestamptz);

  INSERT INTO public.vanacamp_night_actions (session_id, day_number, phase, actor_player_id, target_player_id, result, created_at)
  SELECT v_id, r.day_number, r.phase, r.actor_player_id, r.target_player_id, r.result, r.created_at
  FROM jsonb_to_recordset(COALESCE(p->'night_actions', '[]'::jsonb)) AS r(
    day_number int, phase text, actor_player_id uuid, target_player_id uuid, result text, created_at timestamptz);

  INSERT INTO public.vanacamp_votes (session_id, day_number, vote_type, voter_player_id, target_player_id, created_at)
  SELECT v_id, r.day_number, r.vote_type, r.voter_player_id, r.target_player_id, r.created_at
  FROM jsonb_to_recordset(COALESCE(p->'votes', '[]'::jsonb)) AS r(
    day_number int, vote_type text, voter_player_id uuid, target_player_id uuid, created_at timestamptz);

  INSERT INTO public.vanacamp_events (session_id, day_number, event_type, payload, created_at)
  SELECT v_id, r.day_number, r.event_type, COALESCE(r.payload, '{}'::jsonb), r.created_at
  FROM jsonb_to_recordset(COALESCE(p->'events', '[]'::jsonb)) AS r(
    day_number int, event_type text, payload jsonb, created_at timestamptz);

  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  SELECT r.target_user_id, v_host, r.amount_xp, r.amount_gold,
         public.app_local_points_description(r.description, v_played), public.app_local_points_date(v_played)
  FROM jsonb_to_recordset(COALESCE(p->'points', '[]'::jsonb)) AS r(target_user_id uuid, amount_xp int, amount_gold int, description text)
  WHERE r.amount_xp > 0 OR r.amount_gold > 0;

  UPDATE public.app_local_devices SET last_sync_at = now() WHERE id = v_device;
  RETURN 'applied';
END;
$$;

REVOKE ALL ON FUNCTION public.app_local_apply_vana_camp(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_local_apply_vana_camp(jsonb) TO service_role;

COMMIT;
