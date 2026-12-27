-- ============================================
-- MIGRAÇÃO: MUDANÇA DE CLUBE EM FAMÍLIA
-- ============================================
-- Uma criança gerida por um adulto muda de clube com ele, no mesmo pedido.
-- Regras: prompt-mudanca-de-clube.md, «Regra da família».
--
-- Cada pessoa continua a ter a sua linha em hub_transferencias, com o seu XP e o seu Gold. O que há de
-- novo é o `grupo`: o pedido do hub a que essas linhas pertencem. Uma pessoa sozinha é um grupo de um,
-- por isso o hub usa sempre as funções daqui.
--
--   Clube antigo                                        Clube novo
--   hub_transferencia_pedir_grupo   regista o pedido    hub_transferencia_propor_grupo  regista a proposta
--   hub_transferencia_resumo_grupo  dados p/ o novo     hub_transferencia_ligar_grupo   liga as contas novas
--   hub_transferencia_sair_grupo    fecha as contas     hub_transferencia_pronta        já podem entrar todos?
--                                                       hub_transferencia_entrar_grupo  lança os pontos
--   Os dois: hub_transferencia_familia, hub_transferencia_cancelar_grupo, hub_transferencia_desfazer_grupo.
--
-- O QUE NÃO PODE FALHAR
--   • Todos ou nenhum: cada função do grupo corre numa só transação. Se uma pessoa não puder, desfaz-se
--     o que já tinha sido feito às outras (exceção 'HUB02', apanhada dentro da função).
--   • Ninguém fica preso: um adulto não sai e deixa um perfil de criança sem quem entre nele.
--   • A ligação de família fica guardada em `familia` antes de a conta fechar, e volta com a pessoa.
--
-- Muda também estas funções de supabase-migration-hub-transferencias.sql, que ficam iguais no resto:
--   • hub_transferencia_pendencias — o aviso da família.
--   • hub_transferencia_decidir    — decide o pedido inteiro, e quem o pediu não o decide.
--   • hub_transferencias_estado    — `versao` 2, e aceita também ids de grupo.
--   • hub_transferencias_painel    — o grupo, o papel na família e quem pediu.
--
-- Requer: supabase-migration-hub-transferencias.sql. Num projeto novo já vem tudo no schema completo.
-- ATENÇÃO: se voltares a correr a -hub-transferencias.sql, corre este outra vez a seguir. Sem ele, o
-- hub deixa de aceitar mudanças com este clube (vê a `versao` 1).
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- Testes: supabase-teste-hub-transferencias-familia.sql.
-- ============================================

BEGIN;

-- 0. O QUE TEM DE EXISTIR ANTES ------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.hub_transferencias') IS NULL OR to_regprocedure('public.hub_transferencia_entrar(text, uuid, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-hub-transferencias.sql.';
  END IF;
  IF to_regclass('public.club_family_members') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro a migração das famílias do clube (club_families).';
  END IF;
END $$;

-- 1. COLUNAS NOVAS ---------------------------------------------------------------------
ALTER TABLE public.hub_transferencias ADD COLUMN IF NOT EXISTS grupo uuid;
ALTER TABLE public.hub_transferencias ADD COLUMN IF NOT EXISTS papel text CHECK (papel IN ('adulto', 'crianca'));
ALTER TABLE public.hub_transferencias ADD COLUMN IF NOT EXISTS pedido_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.hub_transferencias ADD COLUMN IF NOT EXISTS familia jsonb;
COMMENT ON COLUMN public.hub_transferencias.grupo IS 'Pedido do hub a que esta linha pertence. Vazio: pedido de uma pessoa, de antes das famílias.';
COMMENT ON COLUMN public.hub_transferencias.papel IS 'Lugar na família do clube antigo. Vazio: não estava em nenhuma.';
COMMENT ON COLUMN public.hub_transferencias.pedido_por IS 'Saída: quem pediu. Pode ser um adulto que fica no clube.';
COMMENT ON COLUMN public.hub_transferencias.familia IS 'Saída: a ligação à família antes de a conta fechar { id, nome, kind, managed, added_by }.';
CREATE INDEX IF NOT EXISTS hub_transferencias_grupo_idx ON public.hub_transferencias (grupo);

-- 2. INTERNAS ----------------------------------------------------------------------------
-- Bloqueia as linhas de um pedido, sempre pela mesma ordem, e devolve-as.
CREATE OR REPLACE FUNCTION public.hub_transferencia_linhas(p_grupo uuid, p_sentido text DEFAULT NULL)
RETURNS SETOF public.hub_transferencias LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM public.hub_transferencias
   WHERE COALESCE(grupo, id) = p_grupo AND (p_sentido IS NULL OR sentido = p_sentido)
   ORDER BY id FOR UPDATE;
$$;

-- «Maria Inês C.» em vez de «Maria C.»: para irmãos com o mesmo nome curto.
CREATE OR REPLACE FUNCTION public.hub_transferencia_nome_longo(p_nome text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN array_length(a, 1) > 1
              THEN array_to_string(a[1:array_length(a, 1) - 1], ' ') || ' ' || upper(left(a[array_length(a, 1)], 1)) || '.'
              ELSE a[1] END
    FROM (SELECT regexp_split_to_array(btrim(p_nome), '\s+') AS a) x;
$$;

-- A ligação guardada quando a conta fechou (a última, se já saiu mais do que uma vez).
CREATE OR REPLACE FUNCTION public.hub_transferencia_familia_guardada(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT familia FROM public.hub_transferencias
   WHERE user_id = p_user AND sentido = 'saida' AND estado = 'concluida'
   ORDER BY concluido_em DESC LIMIT 1;
$$;

-- As crianças em que esta conta manda: as da família e as que já saíram dela para outro clube.
CREATE OR REPLACE FUNCTION public.hub_transferencia_criancas(p_user uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH minha AS (
    SELECT family_id AS id FROM public.club_family_members WHERE user_id = p_user AND kind = 'adult'
    UNION
    SELECT (f->>'id')::uuid FROM public.hub_transferencia_familia_guardada(p_user) f
     WHERE f->>'kind' = 'adult' AND (SELECT role::text FROM public.profiles WHERE id = p_user) = 'antigo'
  )
  SELECT m.user_id FROM public.club_family_members m JOIN minha ON minha.id = m.family_id
   WHERE m.kind = 'child' AND m.user_id <> p_user
  UNION
  SELECT p.id FROM public.profiles p
    CROSS JOIN LATERAL public.hub_transferencia_familia_guardada(p.id) f
    JOIN minha ON minha.id = (f->>'id')::uuid
   WHERE p.role::text = 'antigo' AND f->>'kind' = 'child' AND p.id <> p_user;
$$;

-- Repõe a ligação à família de quem voltou (ou de quem viu a mudança desfeita).
CREATE OR REPLACE FUNCTION public.hub_transferencia_repor_familia(p_user uuid, p_familia jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_familia IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) THEN RETURN; END IF;
  -- Se toda a gente saiu, a família foi apagada: volta com o mesmo id, para os outros a encontrarem.
  INSERT INTO public.club_families (id, name) VALUES ((p_familia->>'id')::uuid, p_familia->>'nome') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.club_family_members (family_id, user_id, kind, managed, added_by)
  VALUES ((p_familia->>'id')::uuid, p_user, p_familia->>'kind', (p_familia->>'managed')::boolean,
          (SELECT id FROM public.profiles WHERE id = (p_familia->>'added_by')::uuid))
  ON CONFLICT DO NOTHING;
END;
$$;

-- Um adulto que sai não pode deixar um perfil de criança sem ninguém que entre nele.
-- Devolve os nomes das crianças que ficavam presas (vazio: pode sair).
CREATE OR REPLACE FUNCTION public.hub_transferencia_sem_adulto(p_user uuid, p_saem uuid[])
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT string_agg(public.hub_nome_curto(p.full_name), ', ' ORDER BY p.full_name)
    FROM public.club_family_members eu
    JOIN public.club_family_members m ON m.family_id = eu.family_id
    JOIN public.profiles p ON p.id = m.user_id
   WHERE eu.user_id = p_user AND eu.kind = 'adult'
     AND m.managed AND m.user_id <> ALL(p_saem)
     AND NOT EXISTS (SELECT 1 FROM public.club_family_members a
                      WHERE a.family_id = eu.family_id AND a.kind = 'adult' AND a.user_id <> ALL(p_saem));
$$;

-- Igual à da Fase 1, com o aviso da família no fim.
CREATE OR REPLACE FUNCTION public.hub_transferencia_pendencias(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v jsonb := '[]'::jsonb;
  n bigint;
  v_eur numeric;
  v_forn numeric;
  v_saem uuid[];
  v_nomes text;
BEGIN
  SELECT count(*) INTO n FROM public.store_purchases WHERE user_id = p_user AND status = 'pending';
  IF n > 0 THEN
    v := v || jsonb_build_object('tipo', 'encomendas', 'impede', true, 'aba', 'store',
      'texto', CASE WHEN n = 1 THEN '1 encomenda por pagar ou por entregar' ELSE n || ' encomendas por pagar ou por entregar' END);
  END IF;

  SELECT current_gold INTO n FROM public.profiles WHERE id = p_user;
  IF n < 0 THEN
    v := v || jsonb_build_object('tipo', 'gold', 'impede', true, 'aba', 'audit', 'texto', 'Gold negativo (' || n || ')');
  END IF;

  IF to_regclass('public.cofre_em_mao') IS NOT NULL THEN
    SELECT em_mao_eur, para_fornecedor_eur INTO v_eur, v_forn FROM public.cofre_em_mao WHERE holder_id = p_user;
    IF COALESCE(v_eur, 0) <> 0 OR COALESCE(v_forn, 0) <> 0 THEN
      v := v || jsonb_build_object('tipo', 'dinheiro', 'impede', true, 'aba', 'cofre', 'texto', 'Tem dinheiro do clube em mão');
    END IF;
  END IF;
  IF to_regclass('public.cofre_transfers') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.cofre_transfers WHERE status = 'pendente' AND p_user IN (from_holder, to_holder);
    IF n > 0 THEN
      v := v || jsonb_build_object('tipo', 'passagem', 'impede', true, 'aba', 'cofre', 'texto', 'Passagem de dinheiro por confirmar no Cofre');
    END IF;
  END IF;

  IF to_regclass('public.quota_charges') IS NOT NULL THEN
    SELECT count(*), COALESCE(sum(amount_eur), 0) INTO n, v_eur
      FROM public.quota_charges WHERE user_id = p_user AND payment_id IS NULL AND forgiven_at IS NULL;
    IF n > 0 THEN
      v := v || jsonb_build_object('tipo', 'quotas', 'impede', false, 'aba', 'quotas',
        'texto', 'Quotas ou contribuições por pagar: ' || replace(to_char(v_eur, 'FM999990.00'), '.', ',') || ' €');
    END IF;
  END IF;

  -- Quem sai no mesmo pedido (ou só esta pessoa).
  SELECT array_agg(o.user_id) INTO v_saem
    FROM public.hub_transferencias t
    JOIN public.hub_transferencias o ON COALESCE(o.grupo, o.id) = COALESCE(t.grupo, t.id) AND o.user_id IS NOT NULL
   WHERE t.user_id = p_user AND t.sentido = 'saida' AND t.estado IN ('por_decidir', 'aceite');
  v_saem := COALESCE(v_saem, '{}') || p_user;
  v_nomes := public.hub_transferencia_sem_adulto(p_user, v_saem);
  IF v_nomes IS NOT NULL THEN
    v := v || jsonb_build_object('tipo', 'familia', 'impede', true, 'aba', 'members',
      'texto', 'Na família não fica nenhum adulto para entrar na conta de ' || v_nomes);
  ELSE
    SELECT string_agg(public.hub_nome_curto(p.full_name), ', ' ORDER BY p.full_name) INTO v_nomes
      FROM public.club_family_members eu
      JOIN public.club_family_members m ON m.family_id = eu.family_id
      JOIN public.profiles p ON p.id = m.user_id
     WHERE eu.user_id = p_user AND m.user_id <> ALL(v_saem);
    IF v_nomes IS NOT NULL THEN
      v := v || jsonb_build_object('tipo', 'familia', 'impede', false, 'aba', 'members', 'texto', 'Da família ficam neste clube: ' || v_nomes);
    END IF;
  END IF;
  RETURN v;
END;
$$;

-- 3. OS DOIS CLUBES (chamadas pelo hub) ----------------------------------------------------
-- A conta que entrou no hub e as crianças em que manda. No clube antigo, para escolher quem vai; no
-- clube novo, para dizer que conta é de quem. O hub mostra e não guarda.
CREATE OR REPLACE FUNCTION public.hub_transferencia_familia(p_token text, p_sub uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v jsonb;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  WITH pessoas AS (
    SELECT p.*, public.hub_nome_curto(p.full_name) AS curto
      FROM public.profiles p
     WHERE p.id = p_sub OR p.id IN (SELECT public.hub_transferencia_criancas(p_sub))
  )
  SELECT jsonb_agg(jsonb_build_object(
           'sub', x.id, 'eu', x.id = p_sub, 'classe', x.section::text,
           'nome', COALESCE(CASE WHEN count_curto > 1 THEN public.hub_transferencia_nome_longo(x.full_name) ELSE x.curto END, 'Sem nome'),
           -- Porque não pode sair deste clube (vazio: pode).
           'impedimento', CASE
             WHEN x.role::text = 'antigo' THEN 'Já mudou de clube.'
             WHEN x.role NOT IN ('desbravador', 'dirigente') THEN 'Um coordenador tem de deixar primeiro o cargo.'
             WHEN COALESCE(btrim(x.full_name), '') = '' THEN 'Falta o nome no perfil do site do clube.'
             WHEN public.hub_transferencia_aberta(x.id) THEN 'Já tem um pedido aberto.' END
         ) ORDER BY x.id <> p_sub, x.full_name) INTO v
    FROM (SELECT pessoas.*, count(*) OVER (PARTITION BY lower(curto)) AS count_curto FROM pessoas) x;
  IF v IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_sub) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta já não existe neste site.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'pessoas', v);
END;
$$;

-- `versao` 2: o site sabe mudar famílias. p_ids aceita ids de pessoas e de grupos.
CREATE OR REPLACE FUNCTION public.hub_transferencias_estado(p_token text, p_ids uuid[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  RETURN jsonb_build_object('versao', 2, 'pedidos', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', t.id, 'grupo', COALESCE(t.grupo, t.id), 'sentido', t.sentido, 'estado', t.estado, 'motivo', t.motivo,
             'conta_ligada', t.sentido = 'entrada' AND t.user_id IS NOT NULL, 'conta_confirmada', t.conta_confirmada,
             'aceites', CASE WHEN t.sentido = 'entrada' AND t.estado = 'aceite' THEN t.valores - 'coef_antigo' - 'coef_novo' END
           ) ORDER BY t.criado_em, t.id), '[]'::jsonb)
      FROM public.hub_transferencias t
     WHERE t.id = ANY(COALESCE(p_ids[1:200], '{}')) OR t.grupo = ANY(COALESCE(p_ids[1:200], '{}'))));
END;
$$;

-- Cancelado por quem pediu, recusado no outro clube ou caducado.
CREATE OR REPLACE FUNCTION public.hub_transferencia_cancelar_grupo(p_token text, p_grupo uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  r jsonb;
  v jsonb := jsonb_build_object('ok', true, 'estado', 'cancelada');
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  -- Os do mesmo pedido estão sempre no mesmo estado: ou nenhum foi feito, ou foram todos.
  FOR t IN SELECT * FROM public.hub_transferencia_linhas(p_grupo) LOOP
    r := public.hub_transferencia_cancelar(p_token, t.id, p_motivo);
    IF NOT (r->>'ok')::boolean THEN RETURN r; END IF;
    v := r;
  END LOOP;
  RETURN v;
END;
$$;

-- Só o super-admin do hub, até 14 dias depois: primeiro no clube novo, depois no antigo.
CREATE OR REPLACE FUNCTION public.hub_transferencia_desfazer_grupo(p_token text, p_grupo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  r jsonb := jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  FOR t IN SELECT * FROM public.hub_transferencia_linhas(p_grupo) LOOP
    r := public.hub_transferencia_desfazer(p_token, t.id);
    IF NOT (r->>'ok')::boolean THEN
      r := r || jsonb_build_object('nome', t.nome);
      RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02';
    END IF;
    IF t.estado = 'concluida' AND t.sentido = 'saida' THEN
      PERFORM public.hub_transferencia_repor_familia(t.user_id, t.familia);
    ELSIF t.estado = 'concluida' AND t.reaberta THEN
      -- A conta voltou a ficar arquivada: sai outra vez da família.
      DELETE FROM public.club_family_members WHERE user_id = t.user_id;
    END IF;
  END LOOP;
  RETURN r;
EXCEPTION WHEN SQLSTATE 'HUB02' THEN
  RETURN r;
END;
$$;

-- 4. CLUBE ANTIGO (chamadas pelo hub) ----------------------------------------------------
-- p_por: a conta que entrou no hub. p_pessoas: [{ id, sub }], quem vai; p_por pode não estar lá.
CREATE OR REPLACE FUNCTION public.hub_transferencia_pedir_grupo(
  p_token text, p_grupo uuid, p_por uuid, p_pessoas jsonb, p_clube text, p_site text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  x record;
  r jsonb;
  v_subs uuid[];
  v_ids uuid[];
  v_presas text;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  IF jsonb_typeof(p_pessoas) = 'array' THEN
    SELECT array_agg((e->>'sub')::uuid ORDER BY e->>'sub'), array_agg((e->>'id')::uuid) INTO v_subs, v_ids FROM jsonb_array_elements(p_pessoas) e;
  END IF;
  IF p_grupo IS NULL OR p_por IS NULL OR v_subs IS NULL OR array_length(v_subs, 1) > 12
     OR array_position(v_subs, NULL) IS NOT NULL OR array_position(v_ids, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT s) FROM unnest(v_subs) s) <> array_length(v_subs, 1) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'O pedido está incompleto.');
  END IF;

  -- Sempre pela mesma ordem, para dois pedidos ao mesmo tempo não ficarem à espera um do outro.
  PERFORM 1 FROM public.profiles WHERE id = ANY(v_subs) ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.hub_transferencias WHERE COALESCE(grupo, id) = p_grupo) THEN
    IF (SELECT array_agg(user_id ORDER BY user_id::text) FROM public.hub_transferencias WHERE COALESCE(grupo, id) = p_grupo AND sentido = 'saida')
       IS DISTINCT FROM v_subs THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'Este pedido já existe para outras pessoas.');
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM unnest(v_subs) s WHERE s <> p_por AND s NOT IN (SELECT public.hub_transferencia_criancas(p_por))) THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'familia', 'erro', 'Só podes pedir por ti e pelas crianças da tua família.');
    END IF;
    IF p_por = ANY(v_subs) THEN
      v_presas := public.hub_transferencia_sem_adulto(p_por, v_subs);
      IF v_presas IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'familia', 'erro',
          'Sem ti, ninguém entrava na conta de ' || v_presas || ': leva a criança contigo, junta outro adulto à família ou dá-lhe um email próprio no site do clube.');
      END IF;
    END IF;

    FOR x IN SELECT (e->>'id')::uuid AS id, (e->>'sub')::uuid AS sub FROM jsonb_array_elements(p_pessoas) e ORDER BY e->>'sub' LOOP
      r := public.hub_transferencia_pedir(p_token, x.id, x.sub, p_clube, p_site);
      IF NOT (r->>'ok')::boolean THEN
        r := r || jsonb_build_object('nome', (SELECT public.hub_nome_curto(full_name) FROM public.profiles WHERE id = x.sub));
        RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02';
      END IF;
      UPDATE public.hub_transferencias t
         SET grupo = p_grupo, pedido_por = p_por,
             papel = (SELECT CASE m.kind WHEN 'adult' THEN 'adulto' ELSE 'crianca' END FROM public.club_family_members m WHERE m.user_id = x.sub)
       WHERE t.id = x.id;
    END LOOP;
    UPDATE public.hub_transferencias t SET nome = left(public.hub_transferencia_nome_longo(p.full_name), 60)
      FROM public.profiles p
     WHERE t.grupo = p_grupo AND p.id = t.user_id
       AND EXISTS (SELECT 1 FROM public.hub_transferencias o WHERE o.grupo = p_grupo AND o.id <> t.id AND lower(o.nome) = lower(t.nome));
  END IF;

  RETURN jsonb_build_object('ok', true, 'pessoas', (
    SELECT jsonb_agg(jsonb_build_object('id', t.id, 'sub', t.user_id, 'estado', t.estado, 'nome', t.nome, 'classe', t.classe, 'papel', t.papel) ORDER BY t.id)
      FROM public.hub_transferencias t WHERE COALESCE(t.grupo, t.id) = p_grupo));
EXCEPTION
  WHEN SQLSTATE 'HUB02' THEN RETURN r;
  WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'O pedido está incompleto.');
END;
$$;

-- Dados para o clube novo decidir. Só depois de este clube aceitar.
CREATE OR REPLACE FUNCTION public.hub_transferencia_resumo_grupo(p_token text, p_grupo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  r jsonb := jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  v jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  FOR t IN SELECT * FROM public.hub_transferencia_linhas(p_grupo, 'saida') LOOP
    r := public.hub_transferencia_resumo(p_token, t.id);
    IF NOT (r->>'ok')::boolean THEN RETURN r; END IF;
    v := v || ((r - 'ok') || jsonb_build_object('id', t.id, 'papel', t.papel));
  END LOOP;
  IF v = '[]'::jsonb THEN RETURN r; END IF;
  RETURN jsonb_build_object('ok', true, 'pessoas', v);
END;
$$;

-- Fecha as contas. p_aceites: { "<id>": { xp_total, … } }, como hub_transferencia_pronta os devolve.
CREATE OR REPLACE FUNCTION public.hub_transferencia_sair_grupo(p_token text, p_grupo uuid, p_aceites jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  r jsonb := jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  v jsonb := '{}'::jsonb;
  v_epoca jsonb;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  PERFORM 1 FROM public.hub_transferencia_linhas(p_grupo, 'saida');
  -- Dois adultos da mesma família a sair ao mesmo tempo, cada um a contar com o outro.
  PERFORM 1 FROM public.club_families
    WHERE id IN (SELECT m.family_id FROM public.club_family_members m JOIN public.hub_transferencias h ON h.user_id = m.user_id
                  WHERE COALESCE(h.grupo, h.id) = p_grupo AND h.sentido = 'saida')
    ORDER BY id FOR UPDATE;

  -- Os adultos primeiro: é a saída deles que pode deixar alguém preso.
  FOR t IN SELECT * FROM public.hub_transferencias WHERE COALESCE(grupo, id) = p_grupo AND sentido = 'saida' ORDER BY papel, id LOOP
    IF t.estado = 'aceite' THEN
      UPDATE public.hub_transferencias
         SET familia = (SELECT jsonb_build_object('id', f.id, 'nome', f.name, 'kind', m.kind, 'managed', m.managed, 'added_by', m.added_by)
                          FROM public.club_family_members m JOIN public.club_families f ON f.id = m.family_id WHERE m.user_id = t.user_id)
       WHERE id = t.id;
    END IF;
    r := public.hub_transferencia_sair(p_token, t.id, p_aceites->(t.id::text));
    IF NOT (r->>'ok')::boolean THEN
      r := r || jsonb_build_object('nome', t.nome);
      RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02';
    END IF;
    v_epoca := r->'epoca';
    v := v || jsonb_build_object(t.id::text, r->'valores');
  END LOOP;
  IF v = '{}'::jsonb THEN RETURN r; END IF;
  RETURN jsonb_build_object('ok', true, 'epoca', v_epoca, 'pessoas', v);
EXCEPTION WHEN SQLSTATE 'HUB02' THEN
  RETURN r;
END;
$$;

-- 5. CLUBE NOVO (chamadas pelo hub) ------------------------------------------------------
-- p_dados: { clube, coef_antigo, coef_novo, pessoas: [{ id, nome, classe, papel, fora_ranking, valores }] }.
CREATE OR REPLACE FUNCTION public.hub_transferencia_propor_grupo(p_token text, p_grupo uuid, p_dados jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  x jsonb;
  r jsonb := jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'A proposta está incompleta.');
  v_ids uuid[] := '{}';
  v_rever boolean := false;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  IF p_grupo IS NULL OR jsonb_typeof(p_dados->'pessoas') IS DISTINCT FROM 'array' OR jsonb_array_length(p_dados->'pessoas') NOT BETWEEN 1 AND 12 THEN
    RETURN r;
  END IF;
  PERFORM 1 FROM public.hub_transferencia_linhas(p_grupo);
  FOR x IN SELECT e FROM jsonb_array_elements(p_dados->'pessoas') e ORDER BY e->>'id' LOOP
    r := public.hub_transferencia_propor(p_token, (x->>'id')::uuid,
      x || jsonb_build_object('clube', p_dados->'clube', 'coef_antigo', p_dados->'coef_antigo', 'coef_novo', p_dados->'coef_novo'));
    IF NOT (r->>'ok')::boolean THEN RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02'; END IF;
    v_rever := v_rever OR r->>'estado' = 'por_decidir';
    v_ids := v_ids || (x->>'id')::uuid;
    UPDATE public.hub_transferencias SET grupo = p_grupo, papel = CASE WHEN x->>'papel' IN ('adulto', 'crianca') THEN x->>'papel' END
     WHERE id = (x->>'id')::uuid;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.hub_transferencias WHERE COALESCE(grupo, id) = p_grupo AND id <> ALL(v_ids)) THEN
    r := jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'As pessoas do pedido não podem mudar a meio.');
    RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02';
  END IF;
  -- Se os valores de um subiram muito, a coordenação volta a decidir o pedido inteiro.
  IF v_rever THEN
    UPDATE public.hub_transferencias SET estado = 'por_decidir', decidido_em = NULL, decidido_por = NULL WHERE grupo = p_grupo AND estado = 'aceite';
    r := jsonb_build_object('ok', true, 'estado', 'por_decidir');
  END IF;
  RETURN r;
EXCEPTION
  WHEN SQLSTATE 'HUB02' THEN RETURN r;
  WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'A proposta está incompleta.');
END;
$$;

-- p_sub: a conta que entrou no hub. p_contas: { "<id>": "<sub>" }, a conta deste site de cada pessoa.
-- Só servem a conta de quem entrou e as das crianças em que manda.
CREATE OR REPLACE FUNCTION public.hub_transferencia_ligar_grupo(p_token text, p_grupo uuid, p_sub uuid, p_contas jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  r jsonb := jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  v_sub uuid;
  v_usadas uuid[] := '{}';
  v_familia jsonb;
  v_todas boolean := true;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  FOR t IN SELECT * FROM public.hub_transferencia_linhas(p_grupo, 'entrada') LOOP
    v_sub := (p_contas->>(t.id::text))::uuid;
    r := CASE
      WHEN v_sub IS NULL THEN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Falta escolher a conta de ' || t.nome || '.')
      WHEN v_sub = ANY(v_usadas) THEN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Cada pessoa tem de ter a sua conta.')
      WHEN v_sub <> p_sub AND v_sub NOT IN (SELECT public.hub_transferencia_criancas(p_sub)) THEN
        jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Só podes ligar a tua conta e as das crianças da tua família.')
      WHEN EXISTS (SELECT 1 FROM public.hub_transferencias o WHERE o.user_id = v_sub AND o.sentido = 'entrada' AND o.estado = 'aceite'
                     AND COALESCE(o.grupo, o.id) <> p_grupo AND o.criado_em > now() - interval '31 days') THEN
        jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Esta conta já está ligada a outra mudança.')
      ELSE public.hub_transferencia_ligar(p_token, t.id, v_sub) END;
    IF NOT (r->>'ok')::boolean THEN RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02'; END IF;
    -- Irmãos com o mesmo nome curto trazem o nome mais comprido.
    UPDATE public.hub_transferencias h SET conta_confirmada = true
      FROM public.profiles p
     WHERE h.id = t.id AND p.id = v_sub AND lower(public.hub_transferencia_nome_longo(p.full_name)) = lower(t.nome);
    SELECT v_todas AND conta_confirmada INTO v_todas FROM public.hub_transferencias WHERE id = t.id;
    v_usadas := v_usadas || v_sub;
  END LOOP;
  IF v_usadas = '{}' THEN RETURN r; END IF;

  -- Uma criança sem email que volta ao clube precisa de um adulto que cá esteja ou que volte com ela.
  FOREACH v_sub IN ARRAY v_usadas LOOP
    IF (SELECT role::text FROM public.profiles WHERE id = v_sub) = 'antigo' THEN
      v_familia := public.hub_transferencia_familia_guardada(v_sub);
      IF COALESCE((v_familia->>'managed')::boolean, false)
         AND NOT EXISTS (SELECT 1 FROM public.club_family_members WHERE family_id = (v_familia->>'id')::uuid AND kind = 'adult')
         AND NOT EXISTS (SELECT 1 FROM unnest(v_usadas) o CROSS JOIN LATERAL public.hub_transferencia_familia_guardada(o) f
                          WHERE f->>'id' = v_familia->>'id' AND f->>'kind' = 'adult') THEN
        r := jsonb_build_object('ok', false, 'codigo', 'familia', 'erro',
          'A conta de ' || (SELECT public.hub_nome_curto(full_name) FROM public.profiles WHERE id = v_sub) || ' é gerida por um adulto, que tem de voltar ao clube com ela.');
        RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02';
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'conta_confirmada', v_todas);
EXCEPTION
  WHEN SQLSTATE 'HUB02' THEN RETURN r;
  WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'As contas escolhidas são inválidas.');
END;
$$;

-- O hub pergunta aqui antes de fechar as contas no clube antigo: depois disso já não há volta simples.
-- Devolve os valores aceites, que o hub passa a sair_grupo sem os guardar.
CREATE OR REPLACE FUNCTION public.hub_transferencia_pronta(p_token text, p_grupo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  v jsonb := '{}'::jsonb;
  v_epoca int;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  FOR t IN SELECT * FROM public.hub_transferencia_linhas(p_grupo, 'entrada') LOOP
    IF t.estado NOT IN ('aceite', 'concluida') THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'O clube novo não tem esta mudança aceite.');
    END IF;
    IF t.user_id IS NULL OR NOT t.conta_confirmada THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Falta ligar ou confirmar a conta nova.', 'nome', t.nome);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = t.user_id AND role <> 'coordenador') THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta nova já não pode receber a mudança.', 'nome', t.nome);
    END IF;
    v := v || jsonb_build_object(t.id::text, t.valores - 'coef_antigo' - 'coef_novo');
  END LOOP;
  IF v = '{}'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  END IF;
  v_epoca := public.hub_transferencia_epoca();
  IF NOT public.hub_transferencia_epoca_pronta(false) OR NOT isfinite(public.ranking_season_start()) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'epoca', 'erro', 'O clube novo ainda está na primeira época.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'epoca', v_epoca, 'pessoas', v);
EXCEPTION WHEN SQLSTATE 'HUB01' THEN
  RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', SQLERRM);
END;
$$;

-- Lança os pontos. p_saida: a resposta de sair_grupo no clube antigo, mais os coeficientes.
CREATE OR REPLACE FUNCTION public.hub_transferencia_entrar_grupo(p_token text, p_grupo uuid, p_saida jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  r jsonb := jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  v jsonb := '{}'::jsonb;
  v_epoca jsonb;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  FOR t IN SELECT * FROM public.hub_transferencia_linhas(p_grupo, 'entrada') LOOP
    r := public.hub_transferencia_entrar(p_token, t.id, jsonb_build_object('epoca', p_saida->'epoca', 'coef_antigo', p_saida->'coef_antigo',
      'coef_novo', p_saida->'coef_novo', 'valores', p_saida->'pessoas'->(t.id::text)));
    IF NOT (r->>'ok')::boolean THEN
      r := r || jsonb_build_object('nome', t.nome);
      RAISE EXCEPTION 'desfaz tudo' USING ERRCODE = 'HUB02';
    END IF;
    IF t.estado = 'aceite' AND (SELECT reaberta FROM public.hub_transferencias WHERE id = t.id) THEN
      PERFORM public.hub_transferencia_repor_familia(t.user_id, public.hub_transferencia_familia_guardada(t.user_id));
    END IF;
    v_epoca := r->'epoca';
    v := v || jsonb_build_object(t.id::text, r->'xp_epoca');
  END LOOP;
  IF v = '{}'::jsonb THEN RETURN r; END IF;
  RETURN jsonb_build_object('ok', true, 'epoca', v_epoca, 'pessoas', v);
EXCEPTION WHEN SQLSTATE 'HUB02' THEN
  RETURN r;
END;
$$;

-- 6. GESTÃO (só coordenação REAL) ------------------------------------------------------------
-- Decide o pedido inteiro, seja qual for a pessoa em que se carregou.
CREATE OR REPLACE FUNCTION public.hub_transferencia_decidir(p_id uuid, p_aceitar boolean, p_motivo text DEFAULT NULL, p_pais boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  v_grupo uuid;
  v_aceitar boolean := COALESCE(p_aceitar, false);
  v_motivo text := left(NULLIF(btrim(COALESCE(p_motivo, '')), ''), 300);
  v_sentido text;
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode decidir uma mudança de clube.' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(grupo, id) INTO v_grupo FROM public.hub_transferencias WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este pedido já foi tratado.'; END IF;

  FOR t IN SELECT * FROM public.hub_transferencia_linhas(v_grupo) LOOP
    v_sentido := t.sentido;
    -- Enquanto a mudança não for feita, a coordenação ainda pode voltar atrás e recusar.
    IF NOT (t.estado = 'por_decidir' OR (t.estado = 'aceite' AND NOT v_aceitar)) THEN
      RAISE EXCEPTION 'Este pedido já foi tratado.';
    END IF;
    IF auth.uid() IN (t.user_id, t.pedido_por) THEN
      RAISE EXCEPTION 'Ninguém decide o seu próprio pedido.' USING ERRCODE = '42501';
    END IF;
    IF NOT v_aceitar THEN
      IF v_motivo IS NULL THEN RAISE EXCEPTION 'Escreve o motivo: quem pediu vai vê-lo.'; END IF;
      UPDATE public.hub_transferencias SET estado = 'recusada', motivo = v_motivo, decidido_em = now(), decidido_por = auth.uid() WHERE id = t.id;
      CONTINUE;
    END IF;
    IF t.sentido = 'saida' THEN
      IF NOT COALESCE(p_pais, false) THEN
        RAISE EXCEPTION 'Confirma primeiro que falaste com os pais ou responsáveis.';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.hub_transferencia_pendencias(t.user_id)) x WHERE (x->>'impede')::boolean) THEN
        RAISE EXCEPTION 'Ainda há assuntos de % por resolver antes de poder sair.', t.nome;
      END IF;
    END IF;
    UPDATE public.hub_transferencias SET estado = 'aceite', motivo = NULL, decidido_em = now(), decidido_por = auth.uid() WHERE id = t.id;
  END LOOP;

  IF v_aceitar AND v_sentido = 'entrada' AND NOT public.hub_transferencia_epoca_pronta(true) THEN
    RAISE EXCEPTION 'Este clube está na primeira época e já tem pontos de anos anteriores: só pode receber depois do fecho da época.';
  END IF;
END;
$$;

-- Tudo o que Gestão → Hub Nacional mostra. O ecrã junta as linhas com o mesmo `grupo`.
CREATE OR REPLACE FUNCTION public.hub_transferencias_painel()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_taxa int := (public.get_gold_rate_info()->>'gold_per_euro')::int;
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação vê as mudanças de clube.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'gold_por_euro', v_taxa,
    'pode_receber', public.hub_transferencia_epoca_pronta(false),
    'pedidos', (
      SELECT COALESCE(jsonb_agg(x.linha ORDER BY x.aberto DESC, x.criado_em DESC, x.papel NULLS FIRST, x.nome), '[]'::jsonb)
        FROM (
          SELECT t.criado_em, t.papel, t.nome, t.estado IN ('por_decidir', 'aceite') AS aberto,
                 jsonb_build_object(
                   'id', t.id, 'sentido', t.sentido, 'estado', t.estado, 'nome', t.nome, 'classe', t.classe,
                   'grupo', COALESCE(t.grupo, t.id), 'papel', t.papel,
                   -- Só quando quem pediu é outra pessoa (um adulto pela criança).
                   'pedido_por', CASE WHEN t.pedido_por <> t.user_id THEN q.full_name END,
                   'outro_clube', t.outro_clube, 'motivo', t.motivo, 'criado_em', t.criado_em,
                   'decidido_em', t.decidido_em, 'concluido_em', t.concluido_em,
                   'user_id', t.user_id, 'conta_nome', p.full_name, 'conta_confirmada', t.conta_confirmada,
                   'proprio', EXISTS (SELECT 1 FROM public.hub_transferencias o
                                       WHERE COALESCE(o.grupo, o.id) = COALESCE(t.grupo, t.id) AND auth.uid() IN (o.user_id, o.pedido_por)),
                   'pendencias', CASE WHEN t.sentido = 'saida' AND t.estado IN ('por_decidir', 'aceite') AND t.user_id IS NOT NULL
                                      THEN public.hub_transferencia_pendencias(t.user_id) ELSE '[]'::jsonb END,
                   'valores', CASE WHEN t.sentido = 'saida' THEN COALESCE(t.resposta->'valores', public.hub_transferencia_saldo(t.user_id))
                                   ELSE t.valores - 'coef_antigo' - 'coef_novo' END,
                   'xp_convertido', CASE WHEN t.sentido = 'entrada' THEN COALESCE((t.resposta->>'xp_epoca')::int,
                     public.hub_transferencia_converter((t.valores->>'xp_epoca')::int, (t.valores->>'coef_antigo')::numeric, (t.valores->>'coef_novo')::numeric)) END,
                   'gold_eur', CASE WHEN t.sentido = 'entrada' THEN round((t.valores->>'gold')::numeric / v_taxa, 2) END
                 ) AS linha
            FROM public.hub_transferencias t
            LEFT JOIN public.profiles p ON p.id = t.user_id
            LEFT JOIN public.profiles q ON q.id = t.pedido_por
           ORDER BY t.estado IN ('por_decidir', 'aceite') DESC, t.criado_em DESC, t.grupo
           LIMIT 100
        ) x));
END;
$$;

-- 7. PERMISSÕES ----------------------------------------------------------------------------
-- O hub chama estas com a chave publishable do clube; é o token que as protege.
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'hub_transferencia_familia(text, uuid)', 'hub_transferencias_estado(text, uuid[])',
    'hub_transferencia_cancelar_grupo(text, uuid, text)', 'hub_transferencia_desfazer_grupo(text, uuid)',
    'hub_transferencia_pedir_grupo(text, uuid, uuid, jsonb, text, text)', 'hub_transferencia_resumo_grupo(text, uuid)',
    'hub_transferencia_sair_grupo(text, uuid, jsonb)', 'hub_transferencia_propor_grupo(text, uuid, jsonb)',
    'hub_transferencia_ligar_grupo(text, uuid, uuid, jsonb)', 'hub_transferencia_pronta(text, uuid)',
    'hub_transferencia_entrar_grupo(text, uuid, jsonb)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO anon, authenticated', f);
  END LOOP;
  -- Só com sessão (cada uma confirma quem é).
  FOREACH f IN ARRAY ARRAY['hub_transferencia_decidir(uuid, boolean, text, boolean)', 'hub_transferencias_painel()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
  -- Internas: ninguém as chama de fora.
  FOREACH f IN ARRAY ARRAY[
    'hub_transferencia_linhas(uuid, text)', 'hub_transferencia_nome_longo(text)', 'hub_transferencia_familia_guardada(uuid)',
    'hub_transferencia_criancas(uuid)', 'hub_transferencia_repor_familia(uuid, jsonb)', 'hub_transferencia_sem_adulto(uuid, uuid[])',
    'hub_transferencia_pendencias(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;

COMMIT;
