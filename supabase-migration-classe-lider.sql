-- ============================================
-- MIGRAÇÃO: Classe Líder
-- ============================================
-- Classe nova, a seguir aos Embaixadores: 'lideres'. É a única que não depende da idade.
--   • Só a coordenação a dá e a tira (Membros → Gerir → Cargo → Classe pessoal).
--   • Quem é Líder deixa de ter passagem de lenço por idade: não aparece nas
--     sugestões, não muda com "Confirmar todas" e corrigir a data de nascimento
--     também não lhe muda a classe.
--   • Se a coordenação o voltar a pôr noutra classe, as sugestões por idade voltam.
--   • A classe é a pessoal (o lenço); não muda o cargo nem dá acesso à Gestão.
--
-- Corre este ficheiro inteiro no SQL Editor do Supabase, ANTES do deploy do site.
-- É idempotente. Não muda a classe de ninguém.
-- ============================================

-- O valor novo não pode ser usado como enum na mesma transação em que nasce (o SQL
-- Editor corre tudo numa só): por isso as funções abaixo comparam sempre em texto.
ALTER TYPE public.app_section ADD VALUE IF NOT EXISTS 'lideres';

-- 1. Etiqueta e ordem --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.section_label(s text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE s
    WHEN 'rebentos'     THEN 'Rebentos'
    WHEN 'ticoes'       THEN 'Tições'
    WHEN 'exploradores' THEN 'Exploradores'
    WHEN 'companheiros' THEN 'Companheiros'
    WHEN 'embaixadores' THEN 'Embaixadores'
    WHEN 'lideres'      THEN 'Líderes'
    ELSE initcap(s)
  END;
$$;

CREATE OR REPLACE FUNCTION public.section_rank(s text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE s
    WHEN 'rebentos' THEN 1 WHEN 'ticoes' THEN 2 WHEN 'exploradores' THEN 3
    WHEN 'companheiros' THEN 4 WHEN 'embaixadores' THEN 5 WHEN 'lideres' THEN 6 ELSE 0
  END;
$$;

-- 2. Trigger do perfil: a primeira data de nascimento não tira ninguém dos Líderes ------
CREATE OR REPLACE FUNCTION public.handle_lifecycle_changes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  kid_name text := COALESCE(NEW.full_name, 'Desbravador');
  v_is_admin boolean;
  v_reset boolean;
  v_notify boolean;
  v_reason text;
  v_section_changed boolean := false;
BEGIN
  -- Perfil novo: classe calculada pela idade.
  IF TG_OP = 'INSERT' THEN
    IF NEW.birth_date IS NOT NULL AND NEW.role = 'desbravador' THEN
      NEW.section := public.calculate_section(NEW.birth_date);
    END IF;
    RETURN NEW;
  END IF;

  -- auth.uid() NULL = SQL Editor / service role → sem restrições.
  v_is_admin := auth.uid() IS NULL
    OR COALESCE(current_setting('app.allow_section_change', true), '') = 'on'
    OR public.get_my_role() = 'coordenador';

  -- Primeira data de nascimento num perfil já existente (onboarding): classe pela idade, sem avisos.
  -- Quem já é Líder fica Líder: essa classe não depende da idade.
  IF OLD.birth_date IS NULL AND NEW.birth_date IS NOT NULL
     AND NEW.section IS NOT DISTINCT FROM OLD.section
     AND NEW.section::text <> 'lideres'
     AND NEW.role = 'desbravador' THEN
    NEW.section := public.calculate_section(NEW.birth_date);
    IF NEW.section IS DISTINCT FROM OLD.section THEN
      INSERT INTO public.section_changes (user_id, from_section, to_section, changed_by, reason)
      VALUES (NEW.id, OLD.section, NEW.section, auth.uid(), 'onboarding');
    END IF;
    RETURN NEW;
  END IF;

  -- Mudança de classe.
  IF NEW.section IS DISTINCT FROM OLD.section THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Só a coordenação pode mudar a classe de um membro.';
    END IF;

    v_section_changed := true;
    v_reset  := COALESCE(NULLIF(current_setting('app.section_reset_investiture', true), ''), 'on') <> 'off';
    v_notify := COALESCE(NULLIF(current_setting('app.section_notify', true), ''), 'on') <> 'off';
    v_reason := COALESCE(NULLIF(current_setting('app.section_change_reason', true), ''), 'manual');

    IF v_reset THEN
      NEW.is_invested := false;
    END IF;
    NEW.dismissed_section_suggestion := NULL;

    INSERT INTO public.section_changes (user_id, from_section, to_section, changed_by, reason, investiture_reset)
    VALUES (NEW.id, OLD.section, NEW.section, auth.uid(), v_reason, v_reset AND OLD.is_invested);

    IF v_notify AND NEW.role = 'desbravador' THEN
      IF public.section_rank(NEW.section::text) > public.section_rank(OLD.section::text) THEN
        INSERT INTO public.announcements (title, message, target_user_id, audience)
        VALUES (
          'Nova etapa! 🆙',
          'Parabéns, ' || kid_name || '! Passaste dos ' || public.section_label(OLD.section::text)
            || ' para os ' || public.section_label(NEW.section::text) || '.'
            || CASE WHEN v_reset THEN ' Prepara-te para a tua nova investidura! 🧣' ELSE '' END,
          NEW.id,
          'member'
        );
      ELSE
        INSERT INTO public.announcements (title, message, target_user_id, audience)
        VALUES (
          'A tua classe foi atualizada',
          'Olá, ' || kid_name || '! A tua classe passou a ser ' || public.section_label(NEW.section::text) || '.',
          NEW.id,
          'member'
        );
      END IF;
    END IF;
  END IF;

  -- Investidura (quando não foi o próprio trigger a reiniciá-la).
  IF NEW.is_invested IS DISTINCT FROM OLD.is_invested AND NOT v_section_changed THEN
    IF NOT (
      v_is_admin
      OR (public.get_my_role() = 'dirigente' AND NEW.section::text = public.get_my_leadership_section())
    ) THEN
      RAISE EXCEPTION 'Sem permissão para alterar a investidura.';
    END IF;

    IF NEW.is_invested THEN
      INSERT INTO public.announcements (title, message, target_user_id, audience)
      VALUES (
        'Investidura concluída! 🧣',
        'Parabéns, ' || kid_name || '! És agora oficialmente um membro investido dos '
          || public.section_label(NEW.section::text) || '. Usa o teu lenço com orgulho!',
        NEW.id,
        'member'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Sugestões por idade: sem os Líderes ------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_section_suggestions() RETURNS TABLE(id uuid, full_name text, avatar_url text, birth_date date, age integer, section public.app_section, suggested_section public.app_section, is_invested boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT p.id, p.full_name, p.avatar_url, p.birth_date,
         date_part('year', age(p.birth_date))::int,
         p.section, public.calculate_section(p.birth_date), p.is_invested
  FROM public.profiles p
  WHERE public.get_my_role() = 'coordenador'
    AND p.role = 'desbravador'
    AND p.birth_date IS NOT NULL
    AND p.section::text <> 'lideres' -- Líder: sem passagem de lenço por idade
    AND public.calculate_section(p.birth_date) <> p.section
    AND p.dismissed_section_suggestion IS DISTINCT FROM public.calculate_section(p.birth_date)
  ORDER BY public.section_rank(p.section::text), p.full_name;
$$;

-- 4. Aplicar sugestões por idade: nunca mexe nos Líderes --------------------------------
CREATE OR REPLACE FUNCTION public.apply_age_sections(p_member_ids uuid[], p_reset_investiture boolean DEFAULT true, p_notify boolean DEFAULT true) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_count int;
BEGIN
  IF public.get_my_role() IS DISTINCT FROM 'coordenador' THEN
    RAISE EXCEPTION 'Só a coordenação pode mudar a classe de um membro.';
  END IF;

  PERFORM set_config('app.section_reset_investiture', CASE WHEN p_reset_investiture THEN 'on' ELSE 'off' END, true);
  PERFORM set_config('app.section_notify', CASE WHEN p_notify THEN 'on' ELSE 'off' END, true);
  PERFORM set_config('app.section_change_reason', 'idade', true);

  UPDATE public.profiles p
     SET section = public.calculate_section(p.birth_date)
   WHERE p.id = ANY(p_member_ids)
     AND p.role = 'desbravador'
     AND p.birth_date IS NOT NULL
     AND p.section::text <> 'lideres' -- Líder: sem passagem de lenço por idade
     AND public.calculate_section(p.birth_date) <> p.section;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
