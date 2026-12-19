-- ============================================
-- VANAQUEST: SUGESTÕES DOS MEMBROS E QUESTS PARTILHADAS COM A COMUNIDADE
-- (Fase 6 da app Vana Local)
-- Desbravadores Abrantes
-- ============================================
-- 1. Sugestões: coordenação, dirigentes e desbravadores INVESTIDOS sugerem VanaQuests,
--    na página /jogos/vana-quest/sugerir ou na app Vana Local ("Enviar ao clube", com a
--    conta ligada ao PC). A Gestão do VanaQuest (coordenação e dirigentes) aprova — fica
--    uma quest oficial e o autor ganha o XP escolhido por quem aprova — ou recusa, com
--    uma nota. O autor recebe um aviso.
-- 2. Partilha: na Gestão, uma quest pode ser "partilhada com a comunidade". A app mostra-a
--    na secção "Do clube" a quem tem a conta deste clube ligada ao PC (pedido assinado).
--    Continua a ser jogo da Comunidade: nunca dá XP nem Gold.
--
-- Segurança: ninguém escreve pelo cliente. As server actions e as rotas usam a service
-- role DEPOIS de validar a sessão, o cargo REAL / a investidura e a assinatura da app.
-- A aprovação corre numa função (uma transação, uma só vez por sugestão).
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- ============================================

BEGIN;

-- 1. Partilha com a comunidade -------------------------------------------------
ALTER TABLE public.vana_quests ADD COLUMN IF NOT EXISTS shared_with_community boolean NOT NULL DEFAULT false;
ALTER TABLE public.vana_quests ADD COLUMN IF NOT EXISTS shared_at timestamptz;

COMMENT ON COLUMN public.vana_quests.shared_with_community IS 'Vana Local: aparece na secção "Do clube" da app a quem tem a conta deste clube ligada (modo Comunidade, sem pontos).';

-- 2. Sugestões ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vana_quest_suggestions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title         text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description   text CHECK (description IS NULL OR char_length(description) <= 500),
  theme         text NOT NULL DEFAULT 'normal' CHECK (theme ~ '^[a-z0-9-]{1,30}$'),
  questions     jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) BETWEEN 1 AND 50),
  source        text NOT NULL DEFAULT 'site' CHECK (source IN ('site', 'app')),
  link_id       uuid REFERENCES public.app_local_account_links(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note   text CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  reviewed_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at   timestamptz,
  xp_awarded    integer CHECK (xp_awarded IS NULL OR xp_awarded BETWEEN 0 AND 500),
  quest_id      uuid REFERENCES public.vana_quests(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vana_quest_suggestions_author_idx ON public.vana_quest_suggestions(author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vana_quest_suggestions_pending_idx ON public.vana_quest_suggestions(created_at) WHERE status = 'pending';

COMMENT ON TABLE public.vana_quest_suggestions IS 'VanaQuests sugeridas pelos membros (site ou app Vana Local), revistas na Gestão do VanaQuest.';

ALTER TABLE public.vana_quest_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Sugestões: o autor vê as suas" ON public.vana_quest_suggestions;
CREATE POLICY "Sugestões: o autor vê as suas" ON public.vana_quest_suggestions
  FOR SELECT USING (author_id = auth.uid());

DROP POLICY IF EXISTS "Sugestões: a Gestão do VanaQuest vê todas" ON public.vana_quest_suggestions;
CREATE POLICY "Sugestões: a Gestão do VanaQuest vê todas" ON public.vana_quest_suggestions
  FOR SELECT USING (public.get_my_real_role() IN ('coordenador', 'dirigente'));

REVOKE ALL ON public.vana_quest_suggestions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vana_quest_suggestions TO authenticated;
GRANT ALL ON public.vana_quest_suggestions TO service_role;

-- 3. Aprovar: quest oficial + XP + aviso, numa transação e uma só vez ---------------
-- Devolve o id da quest criada, ou NULL se a sugestão já não estava por rever.
CREATE OR REPLACE FUNCTION public.approve_vana_quest_suggestion(p_id uuid, p_reviewer uuid, p_xp integer)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s       public.vana_quest_suggestions%ROWTYPE;
  v_quest uuid;
BEGIN
  IF p_xp IS NULL OR p_xp < 0 OR p_xp > 500 THEN
    RAISE EXCEPTION 'XP inválido.';
  END IF;

  UPDATE public.vana_quest_suggestions
     SET status = 'approved', reviewed_by = p_reviewer, reviewed_at = now(), xp_awarded = p_xp
   WHERE id = p_id AND status = 'pending'
  RETURNING * INTO s;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.vana_quests (title, description, theme, created_by)
  VALUES (s.title, s.description, s.theme, p_reviewer)
  RETURNING id INTO v_quest;

  INSERT INTO public.vana_quest_questions (
    vana_quest_id, question_text, option_a, option_b, option_c, option_d,
    correct_option, explanation, time_seconds, points_multiplier, question_order
  )
  SELECT v_quest, q->>'question_text', q->>'option_a', q->>'option_b', q->>'option_c', q->>'option_d',
         q->>'correct_option', NULLIF(q->>'explanation', ''),
         COALESCE((q->>'time_seconds')::int, 20), COALESCE((q->>'points_multiplier')::int, 1), (t.ord - 1)::int
    FROM jsonb_array_elements(s.questions) WITH ORDINALITY AS t(q, ord);

  UPDATE public.vana_quest_suggestions SET quest_id = v_quest WHERE id = p_id;

  IF p_xp > 0 THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (s.author_id, p_reviewer, p_xp, 0, 'VanaQuest sugerida aprovada: ' || s.title);
  END IF;

  INSERT INTO public.announcements (title, message, target_user_id, audience)
  VALUES (
    'A tua VanaQuest foi aprovada! 🎉',
    '«' || s.title || '» passou a ser uma VanaQuest do clube.'
      || CASE WHEN p_xp > 0 THEN ' Ganhaste ' || p_xp || ' XP.' ELSE '' END,
    s.author_id,
    'member'
  );

  RETURN v_quest;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_vana_quest_suggestion(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_vana_quest_suggestion(uuid, uuid, integer) TO service_role;

COMMIT;
