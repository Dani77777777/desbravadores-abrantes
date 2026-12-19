-- ============================================
-- VANA LOCAL: PONTOS DO VANAESPADA JOGADO SEM INTERNET (Fase 5)
-- Desbravadores Abrantes
-- ============================================
-- Correr DEPOIS de supabase-migration-app-local-resultados.sql. Idempotente.
--
-- Igual ao VanaQuest (fase 3): a app envia o lote assinado (rondas + cada palpite com o
-- tempo); o site recalcula os pontos com o scoreLocate do jogo ao vivo e os versículos da
-- BD (utils/app-local-vana-espada.ts) e esta função grava tudo de uma vez: a sessão nas
-- tabelas do VanaEspada (source = 'local'), as rondas, os jogadores, os palpites, o
-- points_log e os convidados sem decisão ("Por atribuir").
-- ============================================

BEGIN;

CREATE OR REPLACE FUNCTION public.app_local_apply_vana_espada(p jsonb)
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
  VALUES (v_id, 'vana-espada', v_device, v_played, v_batch->'payload', v_batch->>'signature', 'applied')
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'already';
  END IF;

  -- O PIN só é único entre sessões por terminar; esta já nasce terminada.
  INSERT INTO public.vanaespada_sessions
    (id, host_id, pin, status, current_round, total_rounds, current_kind, settings, points_awarded_at,
     created_at, ended_at, source, local_device_id)
  VALUES
    (v_id, v_host, 'local', 'finished', (v_session->>'current_round')::int, (v_session->>'total_rounds')::int, 'locate',
     '{"physical_bible_only": true}'::jsonb, now(), v_played, v_played, 'local', v_device);

  INSERT INTO public.vanaespada_session_rounds
    (id, session_id, round_index, kind, verse_id, book_id, chapter, verse_start, verse_end, excerpt, translation, time_seconds)
  SELECT r.id, v_id, r.round_index, 'locate', r.verse_id, r.book_id, r.chapter, r.verse_start, r.verse_end, r.excerpt, r.translation, r.time_seconds
  FROM jsonb_to_recordset(COALESCE(p->'rounds', '[]'::jsonb)) AS r(
    id uuid, round_index int, verse_id uuid, book_id smallint, chapter smallint, verse_start smallint, verse_end smallint,
    excerpt text, translation text, time_seconds int);

  INSERT INTO public.vanaespada_players
    (id, session_id, user_id, is_guest, display_name, total_points, last_round_points, rewards_recipient_id, rewards_skipped, joined_at)
  SELECT r.id, v_id, r.user_id, r.is_guest, r.display_name, r.total_points, r.last_round_points, r.rewards_recipient_id, r.rewards_skipped, v_played
  FROM jsonb_to_recordset(COALESCE(p->'players', '[]'::jsonb)) AS r(
    id uuid, user_id uuid, is_guest boolean, display_name text, total_points int, last_round_points int,
    rewards_recipient_id uuid, rewards_skipped boolean);

  INSERT INTO public.vanaespada_answers
    (session_id, round_id, player_id, guess_book, guess_chapter, guess_verse, elapsed_ms, is_correct, points, breakdown, answered_at)
  SELECT v_id, r.round_id, r.player_id, r.guess_book, r.guess_chapter, r.guess_verse, r.elapsed_ms, r.is_correct, r.points, r.breakdown, r.answered_at
  FROM jsonb_to_recordset(COALESCE(p->'answers', '[]'::jsonb)) AS r(
    round_id uuid, player_id uuid, guess_book smallint, guess_chapter smallint, guess_verse smallint, elapsed_ms int,
    is_correct boolean, points int, breakdown jsonb, answered_at timestamptz);

  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
  SELECT r.target_user_id, v_host, r.amount_xp, r.amount_gold,
         public.app_local_points_description(r.description, v_played), public.app_local_points_date(v_played)
  FROM jsonb_to_recordset(COALESCE(p->'points', '[]'::jsonb)) AS r(target_user_id uuid, amount_xp int, amount_gold int, description text)
  WHERE r.amount_xp > 0 OR r.amount_gold > 0;

  INSERT INTO public.app_local_unassigned (batch_id, game_id, guest_name, xp, gold, played_at, description, suggested_user_id)
  SELECT v_id, 'vana-espada', r.guest_name, r.xp, r.gold, v_played, r.description, r.suggested_user_id
  FROM jsonb_to_recordset(COALESCE(p->'unassigned', '[]'::jsonb)) AS r(guest_name text, xp int, gold int, description text, suggested_user_id uuid)
  WHERE r.xp > 0 OR r.gold > 0;

  UPDATE public.app_local_devices SET last_sync_at = now() WHERE id = v_device;
  RETURN 'applied';
END;
$$;

REVOKE ALL ON FUNCTION public.app_local_apply_vana_espada(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_local_apply_vana_espada(jsonb) TO service_role;

COMMIT;
