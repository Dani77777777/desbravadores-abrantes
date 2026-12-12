-- ============================================
-- MIGRAÇÃO: Modo Infinito nos jogos diários (base + VANTUR + VanaCódigo + VanaTrilha)
-- ============================================
-- Um modo NOVO, ao lado dos que já existem. Os modos diários (tabelas, prémios,
-- limite de um jogo por dia) não mudam em nada.
--
--   • game_endless_settings  → por jogo: ligado/desligado, XP por vitória e máximo
--                              de XP por dia. Sem linha = ligado, 1 XP, máximo 10.
--   • endless_stats          → sequência atual e recorde de cada pessoa por jogo.
--   • vantur_endless_rounds,
--     vana_codigo_endless_rounds,
--     vanatrilha_endless_rounds → rondas do Infinito de cada jogo. Só o servidor
--                              escreve (service role): cada palpite passa por uma
--                              server action.
--   • award_endless_win()    → paga uma ronda ganha: só XP, sem Gold e sem
--                              multiplicador, até ao máximo do dia (dia de Lisboa).
--   • endless_plays          → analítica: uma linha por jogo + pessoa + dia (rondas,
--                              vitórias, tentativas, melhor sequência, XP). Fica
--                              mesmo depois de as rondas serem apagadas.
--   • cleanup_endless_rounds() → apaga as rondas acabadas com mais de 2 dias
--                              (pg_cron diário, se existir).
--
-- Descrições no points_log: 'Vantur (Infinito) - Vitória', 'VanaCódigo (Infinito) -
-- Vitória' e 'VanaTrilha (Infinito) - Vitória'. Começam pelo nome do jogo (a Auditoria põe-nas no jogo certo) e não
-- coincidem com as do desafio diário, por isso não mexem na regra "já recebeu hoje".
--
-- Requer: supabase-setup-vantur.sql, supabase-setup-vana-trilha.sql e
--         supabase-migration-helpers.sql (get_my_role()).
-- Corre no SQL Editor do Supabase ANTES do deploy. É idempotente.
-- ============================================

-- 1. Definições por jogo ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.game_endless_settings (
  game_id text PRIMARY KEY
    CHECK (game_id IN ('vantur', 'vana-codigo', 'vana-trilha', 'vana-sentinela')),
  enabled boolean NOT NULL DEFAULT true,
  xp_per_win integer NOT NULL DEFAULT 1 CHECK (xp_per_win BETWEEN 0 AND 20),
  daily_cap_xp integer NOT NULL DEFAULT 10 CHECK (daily_cap_xp BETWEEN 0 AND 200),
  updated_by uuid,              -- sem FK: a configuração sobrevive a contas apagadas
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.game_endless_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view endless settings" ON public.game_endless_settings;
CREATE POLICY "Anyone can view endless settings" ON public.game_endless_settings
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Coordinators can insert endless settings" ON public.game_endless_settings;
CREATE POLICY "Coordinators can insert endless settings" ON public.game_endless_settings
  FOR INSERT WITH CHECK (public.get_my_role() = 'coordenador');

DROP POLICY IF EXISTS "Coordinators can update endless settings" ON public.game_endless_settings;
CREATE POLICY "Coordinators can update endless settings" ON public.game_endless_settings
  FOR UPDATE USING (public.get_my_role() = 'coordenador')
  WITH CHECK (public.get_my_role() = 'coordenador');

GRANT SELECT ON public.game_endless_settings TO anon, authenticated;
GRANT INSERT, UPDATE ON public.game_endless_settings TO authenticated;

INSERT INTO public.game_endless_settings (game_id) VALUES ('vantur'), ('vana-codigo'), ('vana-trilha')
ON CONFLICT (game_id) DO NOTHING;


-- 2. Sequência e recorde ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.endless_stats (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  game_id text NOT NULL,
  current_streak integer NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  best_streak integer NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
  rounds integer NOT NULL DEFAULT 0 CHECK (rounds >= 0),
  wins integer NOT NULL DEFAULT 0 CHECK (wins >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);

ALTER TABLE public.endless_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own endless stats" ON public.endless_stats;
CREATE POLICY "Users view own endless stats" ON public.endless_stats
  FOR SELECT USING (auth.uid() = user_id);
-- Sem policies de escrita: só o trigger das rondas (SECURITY DEFINER) escreve.

GRANT SELECT ON public.endless_stats TO authenticated;


-- 2b. Analítica: uma linha por jogo + pessoa + dia de Lisboa -------------------
-- À parte de game_plays (que tem uma linha por modo e por dia): no Infinito há
-- muitas rondas por dia e misturá-las baralhava as médias do desafio diário.
-- Escrita só pelo trigger das rondas e por award_endless_win.
CREATE TABLE IF NOT EXISTS public.endless_plays (
  game_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  play_date date NOT NULL,
  rounds integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  attempts_won integer NOT NULL DEFAULT 0,  -- soma das tentativas das rondas ganhas
  best_streak integer NOT NULL DEFAULT 0,   -- maior sequência atingida nesse dia
  xp integer NOT NULL DEFAULT 0,
  hit_cap boolean NOT NULL DEFAULT false,   -- chegou ao máximo de XP do dia
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id, play_date)
);

CREATE INDEX IF NOT EXISTS endless_plays_date_idx ON public.endless_plays (play_date);

ALTER TABLE public.endless_plays ENABLE ROW LEVEL SECURITY;

-- Mesma regra de game_plays: coordenação vê tudo, dirigente vê a sua classe.
DROP POLICY IF EXISTS "endless_plays_select" ON public.endless_plays;
CREATE POLICY "endless_plays_select" ON public.endless_plays FOR SELECT USING (
  public.get_my_role() = 'coordenador'
  OR (
    public.get_my_role() = 'dirigente'
    AND (SELECT section::text FROM public.profiles WHERE id = user_id) = public.get_my_leadership_section()
  )
);

GRANT SELECT ON public.endless_plays TO authenticated;


-- 3. Rondas do VANTUR -------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vantur_endless_rounds (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  secret_word text NOT NULL,
  attempts text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'won', 'lost')),
  rewarded boolean NOT NULL DEFAULT false,
  reward_xp integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT vantur_endless_attempts_max CHECK (cardinality(attempts) <= 6)
);

CREATE INDEX IF NOT EXISTS vantur_endless_rounds_user_idx
  ON public.vantur_endless_rounds (user_id, created_at DESC);

-- Uma ronda em curso de cada vez por pessoa.
CREATE UNIQUE INDEX IF NOT EXISTS vantur_endless_rounds_one_playing
  ON public.vantur_endless_rounds (user_id) WHERE status = 'playing';

ALTER TABLE public.vantur_endless_rounds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own endless rounds" ON public.vantur_endless_rounds;
CREATE POLICY "Users view own endless rounds" ON public.vantur_endless_rounds
  FOR SELECT USING (auth.uid() = user_id);
-- Sem policies de escrita: as server actions escrevem com o service role, depois
-- de validarem cada palpite. Assim ninguém marca uma ronda como ganha à mão.

GRANT SELECT ON public.vantur_endless_rounds TO authenticated;


-- 3b. Rondas do VanaCódigo --------------------------------------------------
-- Palavras bíblicas (sem acentos) e um código ao acaso por ronda. Nunca usa o
-- banco do desafio diário, para não o gastar nem o revelar.
CREATE TABLE IF NOT EXISTS public.vana_codigo_endless_rounds (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  secret_text text NOT NULL CHECK (secret_text ~ '^[A-Z]+$'),
  code_type text NOT NULL CHECK (code_type IN ('morse', 'semaforo', 'cesar', 'numeros', 'atbash')),
  attempts text[] NOT NULL DEFAULT '{}',
  revealed_indices integer[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'won', 'lost')),
  rewarded boolean NOT NULL DEFAULT false,
  reward_xp integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT vana_codigo_endless_attempts_max CHECK (cardinality(attempts) <= 5)
);

CREATE INDEX IF NOT EXISTS vana_codigo_endless_rounds_user_idx
  ON public.vana_codigo_endless_rounds (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS vana_codigo_endless_rounds_one_playing
  ON public.vana_codigo_endless_rounds (user_id) WHERE status = 'playing';

ALTER TABLE public.vana_codigo_endless_rounds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own codigo endless rounds" ON public.vana_codigo_endless_rounds;
CREATE POLICY "Users view own codigo endless rounds" ON public.vana_codigo_endless_rounds
  FOR SELECT USING (auth.uid() = user_id);

GRANT SELECT ON public.vana_codigo_endless_rounds TO authenticated;


-- 3c. Rondas da VanaTrilha --------------------------------------------------
-- Cada ronda é UMA pergunta, de uma estação que não seja a do dia. As opções são
-- baralhadas por ronda (option_order[i] = índice original mostrado na posição i)
-- e o correct_index nunca sai do servidor. A sequência conta respostas certas.
CREATE TABLE IF NOT EXISTS public.vanatrilha_endless_rounds (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.vanatrilha_questions(id) ON DELETE CASCADE,
  option_order smallint[] NOT NULL CHECK (cardinality(option_order) = 4),
  chosen_index smallint CHECK (chosen_index BETWEEN 0 AND 3),  -- na ordem mostrada
  status text NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'won', 'lost')),
  rewarded boolean NOT NULL DEFAULT false,
  reward_xp integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS vanatrilha_endless_rounds_user_idx
  ON public.vanatrilha_endless_rounds (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS vanatrilha_endless_rounds_one_playing
  ON public.vanatrilha_endless_rounds (user_id) WHERE status = 'playing';

ALTER TABLE public.vanatrilha_endless_rounds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own trilha endless rounds" ON public.vanatrilha_endless_rounds;
CREATE POLICY "Users view own trilha endless rounds" ON public.vanatrilha_endless_rounds
  FOR SELECT USING (auth.uid() = user_id);

GRANT SELECT ON public.vanatrilha_endless_rounds TO authenticated;


-- 4. Sequência: atualizada quando uma ronda acaba --------------------------
CREATE OR REPLACE FUNCTION public.endless_round_finished()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_game text := TG_ARGV[0];
  v_won boolean := NEW.status = 'won';
  v_streak integer;
BEGIN
  IF OLD.status = 'playing' AND NEW.status IN ('won', 'lost') THEN
    INSERT INTO public.endless_stats AS s (user_id, game_id, current_streak, best_streak, rounds, wins)
    VALUES (NEW.user_id, v_game, CASE WHEN v_won THEN 1 ELSE 0 END,
            CASE WHEN v_won THEN 1 ELSE 0 END, 1, CASE WHEN v_won THEN 1 ELSE 0 END)
    ON CONFLICT (user_id, game_id) DO UPDATE SET
      current_streak = CASE WHEN v_won THEN s.current_streak + 1 ELSE 0 END,
      best_streak = GREATEST(s.best_streak, CASE WHEN v_won THEN s.current_streak + 1 ELSE 0 END),
      rounds = s.rounds + 1,
      wins = s.wins + CASE WHEN v_won THEN 1 ELSE 0 END,
      updated_at = now()
    RETURNING current_streak INTO v_streak;

    INSERT INTO public.endless_plays AS p
      (game_id, user_id, play_date, rounds, wins, attempts_won, best_streak)
    VALUES (
      v_game, NEW.user_id, (now() AT TIME ZONE 'Europe/Lisbon')::date, 1,
      CASE WHEN v_won THEN 1 ELSE 0 END,
      -- Tentativas da ronda ganha (na VanaTrilha cada ronda é uma resposta: 1).
      CASE WHEN v_won THEN COALESCE(jsonb_array_length(to_jsonb(NEW)->'attempts'), 1) ELSE 0 END,
      v_streak
    )
    ON CONFLICT (game_id, user_id, play_date) DO UPDATE SET
      rounds = p.rounds + 1,
      wins = p.wins + EXCLUDED.wins,
      attempts_won = p.attempts_won + EXCLUDED.attempts_won,
      best_streak = GREATEST(p.best_streak, EXCLUDED.best_streak),
      last_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vantur_endless_finished ON public.vantur_endless_rounds;
CREATE TRIGGER trg_vantur_endless_finished
  AFTER UPDATE OF status ON public.vantur_endless_rounds
  FOR EACH ROW EXECUTE FUNCTION public.endless_round_finished('vantur');

DROP TRIGGER IF EXISTS trg_vana_codigo_endless_finished ON public.vana_codigo_endless_rounds;
CREATE TRIGGER trg_vana_codigo_endless_finished
  AFTER UPDATE OF status ON public.vana_codigo_endless_rounds
  FOR EACH ROW EXECUTE FUNCTION public.endless_round_finished('vana-codigo');

DROP TRIGGER IF EXISTS trg_vanatrilha_endless_finished ON public.vanatrilha_endless_rounds;
CREATE TRIGGER trg_vanatrilha_endless_finished
  AFTER UPDATE OF status ON public.vanatrilha_endless_rounds
  FOR EACH ROW EXECUTE FUNCTION public.endless_round_finished('vana-trilha');


-- 5. Início do dia de Lisboa ----------------------------------------------
CREATE OR REPLACE FUNCTION public.endless_day_start()
RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT ((now() AT TIME ZONE 'Europe/Lisbon')::date)::timestamp AT TIME ZONE 'Europe/Lisbon';
$$;

GRANT EXECUTE ON FUNCTION public.endless_day_start() TO authenticated;


-- 6. Prémio de uma ronda ganha --------------------------------------------
-- Chamada com a sessão do próprio jogador (auth.uid()). Paga cada ronda no máximo
-- uma vez (coluna rewarded) e nunca passa do máximo de XP do dia nesse jogo.
-- Devolve { ok, xp, today_xp, cap, capped }.
CREATE OR REPLACE FUNCTION public.award_endless_win(p_game_id text, p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_desc text;
  v_enabled boolean := true;
  v_xp_per_win integer := 1;
  v_cap integer := 10;
  v_status text;
  v_owner uuid;
  v_rewarded boolean;
  v_today integer;
  v_xp integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Não autorizado.';
  END IF;

  v_desc := CASE p_game_id
    WHEN 'vantur' THEN 'Vantur (Infinito) - Vitória'
    WHEN 'vana-codigo' THEN 'VanaCódigo (Infinito) - Vitória'
    WHEN 'vana-trilha' THEN 'VanaTrilha (Infinito) - Vitória'
    ELSE NULL
  END;
  IF v_desc IS NULL THEN
    RAISE EXCEPTION 'Este jogo ainda não tem modo Infinito.';
  END IF;

  -- Um prémio de cada vez por pessoa e jogo: o máximo do dia não pode ser ultrapassado
  -- por dois pedidos ao mesmo tempo.
  PERFORM pg_advisory_xact_lock(hashtext('endless:' || p_game_id || ':' || v_uid::text));

  IF p_game_id = 'vantur' THEN
    SELECT user_id, status, rewarded INTO v_owner, v_status, v_rewarded
    FROM public.vantur_endless_rounds WHERE id = p_round_id FOR UPDATE;
  ELSIF p_game_id = 'vana-codigo' THEN
    SELECT user_id, status, rewarded INTO v_owner, v_status, v_rewarded
    FROM public.vana_codigo_endless_rounds WHERE id = p_round_id FOR UPDATE;
  ELSIF p_game_id = 'vana-trilha' THEN
    SELECT user_id, status, rewarded INTO v_owner, v_status, v_rewarded
    FROM public.vanatrilha_endless_rounds WHERE id = p_round_id FOR UPDATE;
  END IF;

  IF v_owner IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Não autorizado.';
  END IF;
  IF v_status IS DISTINCT FROM 'won' OR v_rewarded THEN
    RETURN jsonb_build_object('ok', false, 'xp', 0);
  END IF;

  SELECT enabled, xp_per_win, daily_cap_xp INTO v_enabled, v_xp_per_win, v_cap
  FROM public.game_endless_settings WHERE game_id = p_game_id;
  IF NOT FOUND THEN
    v_enabled := true; v_xp_per_win := 1; v_cap := 10;
  END IF;

  SELECT COALESCE(sum(amount_xp), 0) INTO v_today
  FROM public.points_log
  WHERE target_user_id = v_uid
    AND description = v_desc
    AND created_at >= public.endless_day_start();

  v_xp := CASE WHEN v_enabled THEN LEAST(v_xp_per_win, GREATEST(v_cap - v_today, 0)) ELSE 0 END;

  IF v_xp > 0 THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (v_uid, v_uid, v_xp, 0, v_desc);
  END IF;

  IF p_game_id = 'vantur' THEN
    UPDATE public.vantur_endless_rounds SET rewarded = true, reward_xp = v_xp WHERE id = p_round_id;
  ELSIF p_game_id = 'vana-codigo' THEN
    UPDATE public.vana_codigo_endless_rounds SET rewarded = true, reward_xp = v_xp WHERE id = p_round_id;
  ELSIF p_game_id = 'vana-trilha' THEN
    UPDATE public.vanatrilha_endless_rounds SET rewarded = true, reward_xp = v_xp WHERE id = p_round_id;
  END IF;

  UPDATE public.endless_plays SET
    xp = xp + v_xp,
    hit_cap = hit_cap OR (v_enabled AND v_cap > 0 AND v_today + v_xp >= v_cap)
  WHERE game_id = p_game_id
    AND user_id = v_uid
    AND play_date = (now() AT TIME ZONE 'Europe/Lisbon')::date;

  RETURN jsonb_build_object(
    'ok', true,
    'xp', v_xp,
    'today_xp', v_today + v_xp,
    'cap', v_cap,
    'capped', v_today + v_xp >= v_cap
  );
END;
$$;

REVOKE ALL ON FUNCTION public.award_endless_win(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_endless_win(text, uuid) TO authenticated;


-- 7. Limpeza das rondas ------------------------------------------------------
-- Uma ronda acabada já não serve para nada: a sequência e o recorde estão em
-- endless_stats, o XP de hoje conta-se no points_log e o prémio é pago quando a
-- ronda acaba. Por isso apagam-se as rondas acabadas com mais de 2 dias, para a
-- tabela não crescer sem fim. A ronda em curso nunca é apagada.
-- A server action também apaga as rondas antigas de quem começa uma ronda nova;
-- o cron apanha quem deixou de jogar.
CREATE OR REPLACE FUNCTION public.cleanup_endless_rounds()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
  v_more integer;
BEGIN
  DELETE FROM public.vantur_endless_rounds
  WHERE status <> 'playing'
    AND COALESCE(finished_at, created_at) < now() - interval '2 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  DELETE FROM public.vana_codigo_endless_rounds
  WHERE status <> 'playing'
    AND COALESCE(finished_at, created_at) < now() - interval '2 days';
  GET DIAGNOSTICS v_more = ROW_COUNT;
  v_deleted := v_deleted + v_more;

  DELETE FROM public.vanatrilha_endless_rounds
  WHERE status <> 'playing'
    AND COALESCE(finished_at, created_at) < now() - interval '2 days';
  GET DIAGNOSTICS v_more = ROW_COUNT;

  RETURN v_deleted + v_more;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_endless_rounds() FROM PUBLIC, anon, authenticated;

-- pg_cron (se existir no projeto): todos os dias às 04:15 UTC.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'endless-rounds-cleanup';
    PERFORM cron.schedule('endless-rounds-cleanup', '15 4 * * *', 'SELECT public.cleanup_endless_rounds();');
  END IF;
END $$;
