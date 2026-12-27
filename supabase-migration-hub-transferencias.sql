-- ============================================
-- MIGRAÇÃO: MUDANÇA DE CLUBE (com o Hub Nacional como intermediário)
-- ============================================
-- Um membro pede no hub para mudar de clube e leva o XP e o Gold. O hub só leva a informação
-- de um lado para o outro: quem decide é a coordenação de cada clube, no seu próprio site.
-- Plano e regras: prompt-mudanca-de-clube.md.
--
-- O mesmo site serve de clube antigo e de clube novo:
--   Clube antigo                                  Clube novo
--   hub_transferencia_pedir   regista o pedido    hub_transferencia_propor  regista a proposta
--   hub_transferencia_resumo  dados p/ o novo     hub_transferencia_ligar   liga a conta nova
--   hub_transferencia_sair    fecha a conta       hub_transferencia_entrar  lança os pontos
--   Os dois: hub_transferencias_estado, hub_transferencia_cancelar, hub_transferencia_desfazer.
--   Na Gestão: hub_transferencias_painel, hub_transferencia_decidir, hub_transferencia_confirmar_conta.
--
-- O QUE NÃO PODE FALHAR
--   • sair e entrar nunca se repetem: o mesmo id devolve sempre a primeira resposta. É por isso que
--     o hub não precisa de guardar o Gold (se falhar a meio, volta a perguntar ao clube antigo).
--   • O token do hub sozinho não cria pontos: sem a coordenação aceitar o pedido AQUI, sair e
--     entrar recusam.
--   • A conta que saiu fica com o cargo 'antigo'. Os rankings, o hub, a taxa do Gold e as quotas só
--     aceitam 'desbravador' e 'dirigente', por isso sai sozinha de lá. Compara-se SEMPRE em texto
--     (role::text = 'antigo'): um valor novo de um enum não se pode usar na transação que o cria.
--
-- Muda também estas funções, que ficam iguais no resto:
--   • transfer_gold                   — bloqueada enquanto há um pedido aberto.
--   • resolve_announcement_recipients — as contas arquivadas não recebem comunicados.
--   • ranking_nacional                — os pontos que vieram de outro clube não contam como atividade.
--
-- Requer: supabase-migration-hub-vanaduelo.sql (não precisa da loja do hub nem da app Vana Local),
-- as épocas do ranking e as mudanças de cargo. Num projeto novo já vem tudo no schema completo.
-- ATENÇÃO: se voltares a correr -hub-nacional.sql, -hub-vanaduelo.sql ou
-- -classes-and-announcements.sql, corre este outra vez a seguir.
-- Nos Açores: troca 'Europe/Lisbon' por 'Atlantic/Azores' neste ficheiro ANTES de o correr.
-- Corre este ficheiro inteiro no SQL Editor do Supabase. É idempotente.
-- Testes: supabase-teste-hub-transferencias.sql.
-- ============================================

BEGIN;

-- 0. O QUE TEM DE EXISTIR ANTES ------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.hub_token_valido(text)') IS NULL OR to_regprocedure('public.ranking_nacional(text)') IS NULL
     OR to_regclass('public.hub_lotes_pontos') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-hub-vanaduelo.sql.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'season_gold') THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-ranking-seasons-gold.sql.';
  END IF;
  IF to_regclass('public.club_role_changes') IS NULL THEN
    RAISE EXCEPTION 'Falta correr primeiro supabase-migration-mudancas-cargo.sql.';
  END IF;
END $$;

-- 1. CONTA ARQUIVADA ------------------------------------------------------------------
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'antigo';

-- Só a mudança de clube arquiva ou reabre uma conta. Sem isto, a Gestão (ou uma mudança de cargo
-- marcada) podia reabrir uma conta cujos pontos já estão noutro clube.
CREATE OR REPLACE FUNCTION public.hub_transferencia_guarda_cargo()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role AND 'antigo' IN (NEW.role::text, OLD.role::text)
     AND COALESCE(current_setting('app.hub_transferencia', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Esta conta mudou de clube: o cargo só volta a mudar se a pessoa regressar pelo hub.';
  END IF;
  -- Uma conta arquivada também não fica como ajudante (o cargo de ajudante dá acesso à Gestão).
  IF NEW.role::text = 'antigo' THEN
    NEW.helper_role := NULL;
    NEW.helper_section := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_hub_transferencia_guarda_cargo ON public.profiles;
CREATE TRIGGER trg_hub_transferencia_guarda_cargo BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.hub_transferencia_guarda_cargo();

-- Uma conta arquivada não ganha nem perde pontos. A linha é ignorada em vez de dar erro, para não
-- falhar um jogo ou uma presença inteira por causa de uma pessoa.
CREATE OR REPLACE FUNCTION public.hub_transferencia_ignora_pontos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
BEGIN
  -- FOR KEY SHARE (o mesmo bloqueio que a chave estrangeira pede a seguir): se a conta estiver a
  -- sair neste instante, espera e já a vê arquivada. Sem isto, um ponto podia ficar para trás.
  SELECT role::text INTO v_role FROM public.profiles WHERE id = NEW.target_user_id FOR KEY SHARE;
  IF v_role = 'antigo' THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_hub_transferencia_ignora_pontos ON public.points_log;
CREATE TRIGGER trg_hub_transferencia_ignora_pontos BEFORE INSERT ON public.points_log
  FOR EACH ROW EXECUTE FUNCTION public.hub_transferencia_ignora_pontos();

-- 2. PEDIDOS --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hub_transferencias (
  id               uuid PRIMARY KEY,                -- dado pelo hub
  sentido          text NOT NULL CHECK (sentido IN ('saida', 'entrada')),
  user_id          uuid REFERENCES public.profiles(id) ON DELETE SET NULL, -- saída: quem sai; entrada: a conta ligada
  nome             text NOT NULL,                   -- nome curto («Ana C.»), como no hub
  classe           text,
  outro_clube      text NOT NULL,
  outro_site       text CHECK (outro_site IS NULL OR outro_site ~ '^https?://[^[:space:]]+$'),
  estado           text NOT NULL DEFAULT 'por_decidir'
                   CHECK (estado IN ('por_decidir', 'aceite', 'recusada', 'cancelada', 'concluida', 'desfeita')),
  valores          jsonb,                           -- entrada: { xp_total, xp_epoca, gold, gold_epoca, coef_antigo, coef_novo }
  fora_ranking     boolean NOT NULL DEFAULT false,  -- saiu do ranking nacional no clube antigo
  conta_confirmada boolean NOT NULL DEFAULT false,  -- entrada: a conta ligada é mesmo desta pessoa
  motivo           text CHECK (motivo IS NULL OR char_length(motivo) <= 300),
  decidido_em      timestamptz,
  decidido_por     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  concluido_em     timestamptz,
  linhas           uuid[] NOT NULL DEFAULT '{}',    -- linhas do points_log lançadas
  resposta         jsonb,                           -- o que sair/entrar devolveram da primeira vez
  cargo_anterior   text,                            -- para desfazer
  classe_lideranca_anterior text,
  reaberta         boolean NOT NULL DEFAULT false,  -- entrada: a conta estava arquivada (voltou ao clube)
  criado_em        timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.hub_transferencias IS 'Mudanças de clube pedidas no Hub Nacional. Só as funções hub_transferencia_* escrevem.';
CREATE UNIQUE INDEX IF NOT EXISTS hub_transferencias_saida_aberta_uq ON public.hub_transferencias (user_id)
  WHERE sentido = 'saida' AND estado IN ('por_decidir', 'aceite');
CREATE INDEX IF NOT EXISTS hub_transferencias_user_idx ON public.hub_transferencias (user_id);

ALTER TABLE public.hub_transferencias ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Hub: coordenação real lê as mudanças de clube" ON public.hub_transferencias;
CREATE POLICY "Hub: coordenação real lê as mudanças de clube" ON public.hub_transferencias
  FOR SELECT USING (public.hub_is_real_coordinator());
-- Sem políticas de escrita: ninguém escreve diretamente.
REVOKE ALL ON public.hub_transferencias FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hub_transferencias TO authenticated;
GRANT ALL ON public.hub_transferencias TO service_role;

-- Há um pedido de saída aberto? Um pedido esquecido (o hub caduca-os aos 30 dias) deixa de bloquear.
CREATE OR REPLACE FUNCTION public.hub_transferencia_aberta(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.hub_transferencias
                  WHERE user_id = p_user AND sentido = 'saida' AND estado IN ('por_decidir', 'aceite')
                    AND criado_em > now() - interval '31 days');
$$;

-- O que a pessoa ainda tem por resolver neste clube. `impede`: não pode sair assim.
CREATE OR REPLACE FUNCTION public.hub_transferencia_pendencias(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v jsonb := '[]'::jsonb;
  n bigint;
  v_eur numeric;
  v_forn numeric;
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

  IF EXISTS (SELECT 1 FROM public.club_family_members WHERE user_id = p_user)
     OR EXISTS (SELECT 1 FROM public.family_account_links WHERE p_user IN (owner_user_id, associated_user_id)) THEN
    v := v || jsonb_build_object('tipo', 'familia', 'impede', false, 'aba', 'members', 'texto', 'Está numa família: ao sair, deixa de estar ligado a ela');
  END IF;
  RETURN v;
END;
$$;

-- Um clube na primeira época tem season_started_at vazio e todo o histórico conta como desta época:
-- o XP antigo de quem chega estragava o ranking. Sem pontos de anos anteriores, pode preencher-se a
-- data sem mudar a posição de ninguém. Com pontos, só depois do fecho da época.
CREATE OR REPLACE FUNCTION public.hub_transferencia_epoca_pronta(p_aplicar boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
  v_inicio timestamptz;
BEGIN
  SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1;
  IF s.season_started_at IS NOT NULL THEN RETURN true; END IF;
  v_inicio := s.next_reset_at - interval '1 year';
  IF EXISTS (SELECT 1 FROM public.points_log WHERE created_at < v_inicio) THEN RETURN false; END IF;
  IF p_aplicar THEN
    UPDATE public.ranking_season_settings SET season_started_at = v_inicio, updated_at = now()
     WHERE id = 1 AND season_started_at IS NULL;
  END IF;
  RETURN true;
END;
$$;

-- Bloqueia o fecho da época até ao fim da transação e devolve o ano da época aberta.
CREATE OR REPLACE FUNCTION public.hub_transferencia_epoca()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.ranking_season_settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.ranking_season_settings WHERE id = 1 FOR SHARE;
  IF s.next_reset_at <= now() THEN
    RAISE EXCEPTION 'A época deste clube está a fechar. Tenta daqui a pouco.' USING ERRCODE = 'HUB01';
  END IF;
  RETURN s.current_year;
END;
$$;

-- Lê { xp_total, xp_epoca, gold, gold_epoca } e recusa o que não for número inteiro.
CREATE OR REPLACE FUNCTION public.hub_transferencia_valores(p jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  campo text;
BEGIN
  FOREACH campo IN ARRAY ARRAY['xp_total', 'xp_epoca', 'gold', 'gold_epoca'] LOOP
    IF jsonb_typeof(p->campo) IS DISTINCT FROM 'number' OR p->>campo !~ '^-?[0-9]{1,8}$'
       OR (campo <> 'gold_epoca' AND (p->>campo)::int < 0) THEN
      RAISE EXCEPTION 'Os valores da mudança são inválidos (%).', campo USING ERRCODE = 'HUB01';
    END IF;
  END LOOP;
  RETURN jsonb_build_object('xp_total', (p->>'xp_total')::int, 'xp_epoca', (p->>'xp_epoca')::int,
                            'gold', (p->>'gold')::int, 'gold_epoca', (p->>'gold_epoca')::int);
END;
$$;

-- Lê os dois coeficientes (0,10 a 2,00, como no hub).
CREATE OR REPLACE FUNCTION public.hub_transferencia_coeficientes(p jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  campo text;
BEGIN
  FOREACH campo IN ARRAY ARRAY['coef_antigo', 'coef_novo'] LOOP
    IF jsonb_typeof(p->campo) IS DISTINCT FROM 'number' OR (p->>campo)::numeric NOT BETWEEN 0.1 AND 2 THEN
      RAISE EXCEPTION 'O coeficiente é inválido (%).', campo USING ERRCODE = 'HUB01';
    END IF;
  END LOOP;
  RETURN jsonb_build_object('coef_antigo', (p->>'coef_antigo')::numeric, 'coef_novo', (p->>'coef_novo')::numeric);
END;
$$;

-- XP da época no clube novo. NÃO MUDAR: com os dois coeficientes, os pontos nacionais ficam iguais.
CREATE OR REPLACE FUNCTION public.hub_transferencia_converter(p_xp integer, p_coef_antigo numeric, p_coef_novo numeric)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT round(GREATEST(p_xp, 0) * p_coef_antigo / p_coef_novo)::int;
$$;

-- Os valores passam o que o clube novo aceitou? A pessoa continua a jogar até sair, por isso há margem.
CREATE OR REPLACE FUNCTION public.hub_transferencia_passa_limite(p_valores jsonb, p_aceites jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT (p_valores->>'xp_total')::int > (p_aceites->>'xp_total')::int + 1000
      OR (p_valores->>'xp_epoca')::int > (p_aceites->>'xp_epoca')::int + 1000
      OR (p_valores->>'gold')::int     > (p_aceites->>'gold')::int + 1000;
$$;

-- O que a conta tem neste momento, pelo histórico (a verdade; os totais do perfil saem daqui).
CREATE OR REPLACE FUNCTION public.hub_transferencia_saldo(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'xp_total', GREATEST(COALESCE(sum(amount_xp), 0), 0)::int,
    'xp_epoca', GREATEST(COALESCE(sum(amount_xp) FILTER (WHERE created_at >= public.ranking_season_start()), 0), 0)::int,
    'gold', COALESCE(sum(amount_gold), 0)::int,
    'gold_epoca', COALESCE(sum(amount_gold) FILTER (WHERE created_at >= public.ranking_season_start()), 0)::int)
    FROM public.points_log WHERE target_user_id = p_user;
$$;

-- 3. CLUBE ANTIGO (chamadas pelo hub) ----------------------------------------------------
-- Em todas: token inválido é exceção (28000); o resto volta em { ok: false, codigo, erro }.
CREATE OR REPLACE FUNCTION public.hub_transferencia_pedir(p_token text, p_id uuid, p_sub uuid, p_clube text, p_site text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  p public.profiles%ROWTYPE;
  v_clube text := left(btrim(regexp_replace(COALESCE(p_clube, ''), '\s+', ' ', 'g')), 80);
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  IF p_id IS NULL OR v_clube = '' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'O pedido está incompleto.');
  END IF;

  SELECT * INTO p FROM public.profiles WHERE id = p_sub FOR UPDATE;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id;
  IF FOUND THEN
    IF t.sentido <> 'saida' OR t.user_id IS DISTINCT FROM p_sub THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'Este pedido já existe para outra pessoa.');
    END IF;
    RETURN jsonb_build_object('ok', true, 'estado', t.estado, 'nome', t.nome, 'classe', t.classe);
  END IF;

  IF p.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta já não existe neste site.');
  END IF;
  IF p.role NOT IN ('desbravador', 'dirigente') THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro',
      CASE WHEN p.role::text = 'antigo' THEN 'Esta conta já mudou de clube.' ELSE 'Um coordenador tem de deixar primeiro o cargo.' END);
  END IF;
  IF COALESCE(btrim(p.full_name), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Falta o nome no perfil do site do clube.');
  END IF;
  -- Um pedido esquecido (o hub caduca-os aos 30 dias) não impede um novo.
  UPDATE public.hub_transferencias SET estado = 'cancelada', motivo = 'O pedido caducou.'
   WHERE user_id = p_sub AND sentido = 'saida' AND estado IN ('por_decidir', 'aceite') AND NOT public.hub_transferencia_aberta(p_sub);
  IF public.hub_transferencia_aberta(p_sub) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'aberto', 'erro', 'Já há um pedido de mudança aberto.');
  END IF;

  INSERT INTO public.hub_transferencias (id, sentido, user_id, nome, classe, outro_clube, outro_site)
  VALUES (p_id, 'saida', p_sub, public.hub_nome_curto(p.full_name), p.section::text, v_clube,
          CASE WHEN p_site ~ '^https?://[^[:space:]]+$' THEN left(p_site, 200) END)
  RETURNING * INTO t;
  RETURN jsonb_build_object('ok', true, 'estado', t.estado, 'nome', t.nome, 'classe', t.classe);
END;
$$;

-- Dados para o clube novo decidir. Só depois de este clube aceitar.
CREATE OR REPLACE FUNCTION public.hub_transferencia_resumo(p_token text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id AND sentido = 'saida';
  IF NOT FOUND OR t.estado <> 'aceite' OR t.user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'O clube antigo ainda não aceitou esta mudança.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'nome', t.nome, 'classe', t.classe,
    'fora_ranking', EXISTS (SELECT 1 FROM public.hub_optout WHERE user_id = t.user_id),
    'valores', public.hub_transferencia_saldo(t.user_id));
END;
$$;

-- Fecha a conta. p_aceites: os valores que o clube novo aceitou (hub_transferencias_estado de lá).
CREATE OR REPLACE FUNCTION public.hub_transferencia_sair(p_token text, p_id uuid, p_aceites jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  p public.profiles%ROWTYPE;
  v_epoca int;
  v jsonb;
  v_linha uuid;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id AND sentido = 'saida' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  END IF;
  -- Repetido (o hub não recebeu a primeira resposta): devolve o mesmo, sem mexer em nada.
  IF t.estado = 'concluida' THEN RETURN t.resposta; END IF;
  IF t.estado <> 'aceite' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'O clube antigo não tem esta mudança aceite.');
  END IF;
  -- Passado o prazo, o Gold deixou de estar bloqueado: já não se pode fechar a conta com este pedido.
  IF NOT public.hub_transferencia_aberta(t.user_id) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'prazo', 'erro', 'O pedido caducou.');
  END IF;

  v_epoca := public.hub_transferencia_epoca();
  SELECT * INTO p FROM public.profiles WHERE id = t.user_id FOR UPDATE;
  IF NOT FOUND OR p.role NOT IN ('desbravador', 'dirigente') THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta já não pode sair (foi apagada ou mudou de cargo).');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.hub_transferencia_pendencias(t.user_id)) x WHERE (x->>'impede')::boolean) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'pendencias', 'erro', 'Há assuntos por resolver no clube antigo.');
  END IF;

  v := public.hub_transferencia_saldo(t.user_id);
  -- NÃO MUDAR para o entrar(): depois de a conta fechar, uma recusa deixava a pessoa sem pontos nos dois lados.
  IF public.hub_transferencia_passa_limite(v, public.hub_transferencia_valores(p_aceites)) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'limite', 'erro', 'Os valores subiram muito desde que o clube novo aceitou.');
  END IF;

  -- A saída é lançada antes de arquivar: a seguir, a conta já não recebe linhas.
  IF (v->>'xp_epoca')::int <> 0 OR (v->>'gold')::int <> 0 THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (t.user_id, NULL, -(v->>'xp_epoca')::int, -(v->>'gold')::int, 'Transferência de clube: foi para ' || t.outro_clube)
    RETURNING id INTO v_linha;
  END IF;

  PERFORM set_config('app.hub_transferencia', 'on', true), set_config('app.allow_role_change', 'on', true);
  UPDATE public.profiles SET role = 'antigo'::text::public.app_role WHERE id = t.user_id;
  PERFORM set_config('app.hub_transferencia', '', true), set_config('app.allow_role_change', '', true);

  -- O que deixa de fazer sentido numa conta arquivada.
  UPDATE public.club_role_changes SET status = 'cancelada', done_at = now() WHERE profile_id = t.user_id AND status = 'pendente';
  DELETE FROM public.family_account_links WHERE t.user_id IN (owner_user_id, associated_user_id);
  DELETE FROM public.club_family_members WHERE user_id = t.user_id;
  DELETE FROM public.push_subscriptions WHERE user_id = t.user_id;
  DELETE FROM public.event_rsvps r USING public.events e WHERE r.user_id = t.user_id AND e.id = r.event_id AND e.start_at > now();

  v := jsonb_build_object('ok', true, 'epoca', v_epoca, 'valores', v);
  UPDATE public.hub_transferencias
     SET estado = 'concluida', concluido_em = now(), resposta = v,
         linhas = CASE WHEN v_linha IS NULL THEN '{}'::uuid[] ELSE ARRAY[v_linha] END,
         cargo_anterior = p.role::text, classe_lideranca_anterior = p.leadership_section::text
   WHERE id = p_id;
  RETURN v;

EXCEPTION WHEN SQLSTATE 'HUB01' THEN
  RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', SQLERRM);
END;
$$;

-- 4. CLUBE NOVO (chamadas pelo hub) ------------------------------------------------------
-- p_dados: { clube, nome, classe, fora_ranking, valores: {…}, coef_antigo, coef_novo }.
-- Repetir atualiza os valores enquanto a coordenação não decide. Depois de aceite, só volta à
-- decisão se os valores tiverem passado o que foi aceite.
CREATE OR REPLACE FUNCTION public.hub_transferencia_propor(p_token text, p_id uuid, p_dados jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  v jsonb;
  v_clube text := left(btrim(regexp_replace(COALESCE(p_dados->>'clube', ''), '\s+', ' ', 'g')), 80);
  v_nome text := left(btrim(regexp_replace(COALESCE(p_dados->>'nome', ''), '\s+', ' ', 'g')), 60);
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  IF p_id IS NULL OR v_clube = '' OR v_nome = '' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'A proposta está incompleta.');
  END IF;
  v := public.hub_transferencia_valores(p_dados->'valores') || public.hub_transferencia_coeficientes(p_dados);

  INSERT INTO public.hub_transferencias (id, sentido, nome, classe, outro_clube, valores, fora_ranking)
  VALUES (p_id, 'entrada', v_nome, left(p_dados->>'classe', 40), v_clube, v, COALESCE((p_dados->>'fora_ranking')::boolean, false))
  ON CONFLICT (id) DO NOTHING;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id FOR UPDATE;
  IF t.sentido <> 'entrada' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', 'Os dois clubes não podem ser o mesmo.');
  END IF;

  IF t.estado = 'por_decidir' OR (t.estado = 'aceite' AND public.hub_transferencia_passa_limite(v, t.valores)) THEN
    UPDATE public.hub_transferencias
       SET valores = v, estado = 'por_decidir', decidido_em = NULL, decidido_por = NULL,
           fora_ranking = COALESCE((p_dados->>'fora_ranking')::boolean, false)
     WHERE id = p_id RETURNING * INTO t;
  END IF;
  RETURN jsonb_build_object('ok', true, 'estado', t.estado);

EXCEPTION WHEN SQLSTATE 'HUB01' THEN
  RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', SQLERRM);
END;
$$;

-- Liga a conta deste site ao pedido. O hub só chama com a pessoa a entrar com essa conta.
CREATE OR REPLACE FUNCTION public.hub_transferencia_ligar(p_token text, p_id uuid, p_sub uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  p public.profiles%ROWTYPE;
  v_igual boolean;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id AND sentido = 'entrada' FOR UPDATE;
  IF NOT FOUND OR t.estado <> 'aceite' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'O clube novo não tem esta mudança aceite.');
  END IF;
  SELECT * INTO p FROM public.profiles WHERE id = p_sub;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Esta conta não existe no site do clube.');
  END IF;
  IF p.role = 'coordenador' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta de um coordenador não pode receber uma mudança.');
  END IF;
  IF public.hub_transferencia_aberta(p_sub) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Esta conta tem um pedido para sair do clube.');
  END IF;
  -- O nome curto tem de bater certo; se não bater, a coordenação confirma que é a mesma pessoa.
  v_igual := COALESCE(lower(public.hub_nome_curto(p.full_name)) = lower(t.nome), false);
  UPDATE public.hub_transferencias
     SET user_id = p_sub, conta_confirmada = v_igual OR COALESCE(user_id = p_sub AND conta_confirmada, false)
   WHERE id = p_id RETURNING * INTO t;
  RETURN jsonb_build_object('ok', true, 'conta_confirmada', t.conta_confirmada);
END;
$$;

-- Lança os pontos. p_saida: a resposta de sair() no clube antigo, mais os coeficientes.
CREATE OR REPLACE FUNCTION public.hub_transferencia_entrar(p_token text, p_id uuid, p_saida jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  v_role text;
  v jsonb;
  c jsonb;
  v_epoca int;
  v_xp_epoca int;      -- XP que entra nesta época
  v_xp_antes int;      -- XP que entra em épocas anteriores
  v_gold_epoca int;
  v_tem int := 0;
  v_linhas uuid[] := '{}';
  v_linha uuid;
  v_reabrir boolean;
  v_descricao text;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id AND sentido = 'entrada' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  END IF;
  IF t.estado = 'concluida' THEN RETURN t.resposta; END IF;
  IF t.estado <> 'aceite' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'O clube novo não tem esta mudança aceite.');
  END IF;
  IF NOT t.conta_confirmada OR t.user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'Falta ligar ou confirmar a conta nova.');
  END IF;

  v := public.hub_transferencia_valores(p_saida->'valores');
  c := public.hub_transferencia_coeficientes(p_saida);
  IF public.hub_transferencia_passa_limite(v, t.valores) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'limite', 'erro', 'Os valores passam o que o clube novo aceitou.');
  END IF;

  v_epoca := public.hub_transferencia_epoca();
  IF NOT public.hub_transferencia_epoca_pronta(false) OR NOT isfinite(public.ranking_season_start()) THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'epoca', 'erro', 'O clube novo ainda está na primeira época.');
  END IF;
  SELECT role::text INTO v_role FROM public.profiles WHERE id = t.user_id FOR UPDATE;
  IF NOT FOUND OR v_role = 'coordenador' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta nova já não pode receber a mudança.');
  END IF;

  IF (p_saida->>'epoca')::int IS NOT DISTINCT FROM v_epoca THEN
    v_xp_epoca := public.hub_transferencia_converter((v->>'xp_epoca')::int, (c->>'coef_antigo')::numeric, (c->>'coef_novo')::numeric);
    v_gold_epoca := (v->>'gold_epoca')::int;
  ELSE
    -- Os dois clubes estão em épocas diferentes: esta época não recebe nada.
    v_xp_epoca := 0;
    v_gold_epoca := 0;
  END IF;

  -- O nível nunca desce: o que faltar para o XP total que trazia entra em épocas anteriores.
  v_reabrir := v_role = 'antigo';
  IF v_reabrir THEN
    -- Voltou ao clube: o XP que cá deixou já faz parte do total que traz.
    SELECT GREATEST(COALESCE(sum(amount_xp), 0), 0)::int INTO v_tem FROM public.points_log WHERE target_user_id = t.user_id;
    PERFORM set_config('app.hub_transferencia', 'on', true), set_config('app.allow_role_change', 'on', true);
    UPDATE public.profiles SET role = 'desbravador' WHERE id = t.user_id;
    PERFORM set_config('app.hub_transferencia', '', true), set_config('app.allow_role_change', '', true);
  END IF;
  v_xp_antes := GREATEST((v->>'xp_total')::int - v_xp_epoca - v_tem, 0);

  -- Duas linhas: os totais saem sempre do histórico, e o que é de outros anos não pode contar nesta época.
  v_descricao := 'Transferência de clube: veio de ' || t.outro_clube;
  IF v_xp_epoca <> 0 OR v_gold_epoca <> 0 THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
    VALUES (t.user_id, NULL, v_xp_epoca, v_gold_epoca, v_descricao) RETURNING id INTO v_linha;
    v_linhas := v_linhas || v_linha;
  END IF;
  IF v_xp_antes <> 0 OR (v->>'gold')::int - v_gold_epoca <> 0 THEN
    INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description, created_at)
    VALUES (t.user_id, NULL, v_xp_antes, (v->>'gold')::int - v_gold_epoca, v_descricao || ' (épocas anteriores)',
            public.ranking_season_start() - interval '1 second') RETURNING id INTO v_linha;
    v_linhas := v_linhas || v_linha;
  END IF;
  IF t.fora_ranking THEN
    INSERT INTO public.hub_optout (user_id) VALUES (t.user_id) ON CONFLICT DO NOTHING;
  END IF;

  v := jsonb_build_object('ok', true, 'epoca', v_epoca, 'xp_epoca', v_xp_epoca);
  UPDATE public.hub_transferencias
     SET estado = 'concluida', concluido_em = now(), resposta = v, linhas = v_linhas, reaberta = v_reabrir
   WHERE id = p_id;
  RETURN v;

EXCEPTION WHEN SQLSTATE 'HUB01' THEN
  RETURN jsonb_build_object('ok', false, 'codigo', 'invalido', 'erro', SQLERRM);
END;
$$;

-- 5. OS DOIS CLUBES (chamadas pelo hub) ----------------------------------------------------
-- `versao` diz ao hub que o site já tem as mudanças de clube. `aceites` só vem nas entradas.
CREATE OR REPLACE FUNCTION public.hub_transferencias_estado(p_token text, p_ids uuid[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  RETURN jsonb_build_object('versao', 1, 'pedidos', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', t.id, 'sentido', t.sentido, 'estado', t.estado, 'motivo', t.motivo,
             'conta_ligada', t.sentido = 'entrada' AND t.user_id IS NOT NULL, 'conta_confirmada', t.conta_confirmada,
             'aceites', CASE WHEN t.sentido = 'entrada' AND t.estado = 'aceite' THEN t.valores - 'coef_antigo' - 'coef_novo' END
           )), '[]'::jsonb)
      FROM public.hub_transferencias t
     WHERE t.id = ANY(COALESCE(p_ids[1:200], '{}'))));
END;
$$;

-- Cancelado pelo membro, recusado no outro clube ou caducado.
CREATE OR REPLACE FUNCTION public.hub_transferencia_cancelar(p_token text, p_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', true, 'estado', 'cancelada'); END IF;
  IF t.estado = 'concluida' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'concluida', 'erro', 'A mudança já foi feita.');
  END IF;
  IF t.estado IN ('por_decidir', 'aceite') THEN
    UPDATE public.hub_transferencias SET estado = 'cancelada', motivo = left(NULLIF(btrim(COALESCE(p_motivo, '')), ''), 300)
     WHERE id = p_id RETURNING * INTO t;
  END IF;
  RETURN jsonb_build_object('ok', true, 'estado', t.estado);
END;
$$;

-- Só o super-admin do hub, até 14 dias depois: primeiro no clube novo, depois no antigo.
CREATE OR REPLACE FUNCTION public.hub_transferencia_desfazer(p_token text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  v_gold int;
  v_tira int;
BEGIN
  IF NOT public.hub_token_valido(p_token) THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Este clube não conhece o pedido.');
  END IF;
  IF t.estado = 'desfeita' THEN RETURN jsonb_build_object('ok', true, 'estado', 'desfeita'); END IF;
  IF t.estado <> 'concluida' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'decisao', 'erro', 'Esta mudança não chegou a ser feita.');
  END IF;
  IF t.concluido_em < now() - interval '14 days' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'prazo', 'erro', 'Já passaram mais de 14 dias.');
  END IF;
  PERFORM 1 FROM public.profiles WHERE id = t.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'conta', 'erro', 'A conta já não existe neste site.');
  END IF;

  IF t.sentido = 'entrada' THEN
    SELECT COALESCE(sum(amount_gold), 0) INTO v_gold FROM public.points_log WHERE target_user_id = t.user_id;
    SELECT COALESCE(sum(amount_gold), 0) INTO v_tira FROM public.points_log WHERE id = ANY(t.linhas);
    IF v_gold < v_tira THEN
      RETURN jsonb_build_object('ok', false, 'codigo', 'gold', 'erro', 'O Gold que trouxe já foi gasto no clube novo.');
    END IF;
  END IF;

  DELETE FROM public.points_log WHERE id = ANY(t.linhas);
  PERFORM set_config('app.hub_transferencia', 'on', true), set_config('app.allow_role_change', 'on', true);
  IF t.sentido = 'saida' THEN
    UPDATE public.profiles SET role = t.cargo_anterior::public.app_role WHERE id = t.user_id;
    UPDATE public.profiles SET leadership_section = t.classe_lideranca_anterior::public.app_section
     WHERE id = t.user_id AND role = 'dirigente';
  ELSIF t.reaberta THEN
    UPDATE public.profiles SET role = 'antigo'::text::public.app_role WHERE id = t.user_id;
  END IF;
  PERFORM set_config('app.hub_transferencia', '', true), set_config('app.allow_role_change', '', true);

  UPDATE public.hub_transferencias SET estado = 'desfeita' WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'estado', 'desfeita');
END;
$$;

-- 6. GESTÃO (só coordenação REAL) ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hub_transferencia_decidir(p_id uuid, p_aceitar boolean, p_motivo text DEFAULT NULL, p_pais boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
  v_motivo text := left(NULLIF(btrim(COALESCE(p_motivo, '')), ''), 300);
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode decidir uma mudança de clube.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id FOR UPDATE;
  -- Enquanto a mudança não for feita, a coordenação ainda pode voltar atrás e recusar.
  IF NOT FOUND OR NOT (t.estado = 'por_decidir' OR (t.estado = 'aceite' AND NOT COALESCE(p_aceitar, false))) THEN
    RAISE EXCEPTION 'Este pedido já foi tratado.';
  END IF;
  IF t.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Ninguém decide o seu próprio pedido.' USING ERRCODE = '42501';
  END IF;

  IF NOT COALESCE(p_aceitar, false) THEN
    IF v_motivo IS NULL THEN RAISE EXCEPTION 'Escreve o motivo: quem pediu vai vê-lo.'; END IF;
    UPDATE public.hub_transferencias SET estado = 'recusada', motivo = v_motivo, decidido_em = now(), decidido_por = auth.uid() WHERE id = p_id;
    RETURN;
  END IF;

  IF t.sentido = 'saida' THEN
    IF NOT COALESCE(p_pais, false) THEN
      RAISE EXCEPTION 'Confirma primeiro que falaste com os pais ou responsáveis.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.hub_transferencia_pendencias(t.user_id)) x WHERE (x->>'impede')::boolean) THEN
      RAISE EXCEPTION 'Ainda há assuntos por resolver antes de poder sair.';
    END IF;
  ELSIF NOT public.hub_transferencia_epoca_pronta(true) THEN
    RAISE EXCEPTION 'Este clube está na primeira época e já tem pontos de anos anteriores: só pode receber depois do fecho da época.';
  END IF;
  UPDATE public.hub_transferencias SET estado = 'aceite', motivo = NULL, decidido_em = now(), decidido_por = auth.uid() WHERE id = p_id;
END;
$$;

-- O nome da conta nova não é igual ao do pedido: a coordenação diz se é a mesma pessoa.
CREATE OR REPLACE FUNCTION public.hub_transferencia_confirmar_conta(p_id uuid, p_certo boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.hub_transferencias%ROWTYPE;
BEGIN
  IF NOT public.hub_is_real_coordinator() THEN
    RAISE EXCEPTION 'Só a coordenação pode confirmar a conta.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.hub_transferencias WHERE id = p_id AND sentido = 'entrada' FOR UPDATE;
  IF NOT FOUND OR t.estado <> 'aceite' OR t.user_id IS NULL THEN
    RAISE EXCEPTION 'Este pedido não tem nenhuma conta por confirmar.';
  END IF;
  -- «Não é»: a pessoa volta a ligar a conta certa no hub.
  UPDATE public.hub_transferencias
     SET conta_confirmada = COALESCE(p_certo, false), user_id = CASE WHEN p_certo THEN user_id END
   WHERE id = p_id;
END;
$$;

-- Tudo o que Gestão → Hub Nacional mostra.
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
      SELECT COALESCE(jsonb_agg(x.linha ORDER BY x.aberto DESC, x.criado_em DESC), '[]'::jsonb)
        FROM (
          SELECT t.criado_em, t.estado IN ('por_decidir', 'aceite') AS aberto,
                 jsonb_build_object(
                   'id', t.id, 'sentido', t.sentido, 'estado', t.estado, 'nome', t.nome, 'classe', t.classe,
                   'outro_clube', t.outro_clube, 'motivo', t.motivo, 'criado_em', t.criado_em,
                   'decidido_em', t.decidido_em, 'concluido_em', t.concluido_em,
                   'user_id', t.user_id, 'conta_nome', p.full_name, 'conta_confirmada', t.conta_confirmada,
                   'proprio', COALESCE(t.user_id = auth.uid(), false),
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
           ORDER BY t.estado IN ('por_decidir', 'aceite') DESC, t.criado_em DESC
           LIMIT 100
        ) x));
END;
$$;

-- O próprio membro: o pedido aberto (Perfil) ou o clube para onde foi (conta arquivada).
CREATE OR REPLACE FUNCTION public.hub_transferencia_minha()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('estado', t.estado, 'clube', t.outro_clube, 'site', t.outro_site, 'concluido_em', t.concluido_em)
    FROM public.hub_transferencias t
   WHERE t.user_id = auth.uid() AND t.sentido = 'saida'
     AND (t.estado = 'concluida' OR public.hub_transferencia_aberta(t.user_id) AND t.estado IN ('por_decidir', 'aceite'))
   ORDER BY t.criado_em DESC LIMIT 1;
$$;

-- 7. FUNÇÕES QUE JÁ EXISTIAM ---------------------------------------------------------------
-- transfer_gold: igual, com o bloqueio dos pedidos de mudança abertos no início.
CREATE OR REPLACE FUNCTION public.transfer_gold(recipient_id uuid, amount integer, transfer_description text DEFAULT 'Transferência de Gold'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  sender_id uuid := auth.uid();
  sender_gold integer;
  recipient_name text;
  sender_name text;
BEGIN
  -- 0. Com um pedido de mudança de clube aberto, o Gold não entra nem sai.
  IF public.hub_transferencia_aberta(sender_id) THEN
    RAISE EXCEPTION 'Tens um pedido de mudança de clube aberto: não podes transferir Gold até ficar resolvido.';
  END IF;
  IF public.hub_transferencia_aberta(recipient_id) THEN
    RAISE EXCEPTION 'Essa pessoa está a mudar de clube e não pode receber Gold agora.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id IN (sender_id, recipient_id) AND role::text = 'antigo') THEN
    RAISE EXCEPTION 'Essa conta já mudou de clube.';
  END IF;

  -- 1. Validações iniciais
  IF amount <= 0 THEN
    RAISE EXCEPTION 'O valor da transferência deve ser superior a zero.';
  END IF;

  IF sender_id = recipient_id THEN
    RAISE EXCEPTION 'Não podes transferir Gold para ti mesmo.';
  END IF;

  -- 2. Verificar saldo do remetente
  SELECT current_gold, full_name INTO sender_gold, sender_name FROM public.profiles WHERE id = sender_id;
  
  IF sender_gold < amount THEN
    RAISE EXCEPTION 'Saldo insuficiente. Tens apenas % 🪙.', sender_gold;
  END IF;

  -- 3. Obter nome do destinatário para o log
  SELECT full_name INTO recipient_name FROM public.profiles WHERE id = recipient_id;
  IF recipient_name IS NULL THEN
    RAISE EXCEPTION 'Destinatário não encontrado.';
  END IF;

  -- 4. Registar a saída (Remetente)
  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
  VALUES (sender_id, sender_id, 0, -amount, transfer_description || ' para ' || recipient_name);

  -- 5. Registar a entrada (Destinatário)
  INSERT INTO public.points_log (target_user_id, awarded_by_user_id, amount_xp, amount_gold, description)
  VALUES (recipient_id, sender_id, 0, amount, transfer_description || ' de ' || sender_name);

  -- O gatilho 'on_points_log_change' tratará de atualizar os totais em 'public.profiles' automaticamente.
END;
$$;

-- resolve_announcement_recipients: igual, sem as contas arquivadas.
CREATE OR REPLACE FUNCTION public.resolve_announcement_recipients(p_target_user_id uuid, p_target_section text, p_target_role text, p_author_id uuid) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT p.id
  FROM public.profiles p
  WHERE CASE
    WHEN p_target_user_id IS NOT NULL THEN
      p.id = p_target_user_id
    WHEN p_target_role = 'desbravador' THEN
      p.role = 'desbravador'
      AND (p_target_section IS NULL OR p.section::text = p_target_section)
    WHEN p_target_role IS NOT NULL THEN
      COALESCE(p.helper_role, p.role)::text = p_target_role
      AND (p_target_section IS NULL OR COALESCE(p.helper_section, p.leadership_section)::text = p_target_section)
    WHEN p_target_section IS NOT NULL THEN
      p.section::text = p_target_section
      OR (COALESCE(p.helper_role, p.role) = 'dirigente'
          AND COALESCE(p.helper_section, p.leadership_section)::text = p_target_section)
    ELSE true
  END
  AND (p_target_user_id IS NOT NULL OR p_author_id IS NULL OR p.id <> p_author_id)
  AND p.role::text <> 'antigo'; -- contas que mudaram de clube
$$;

-- ranking_nacional: igual à de supabase-migration-hub-vanaduelo.sql, com uma condição a mais em ultimo_xp.
CREATE OR REPLACE FUNCTION public.ranking_nacional(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_arca_max_dia constant int := 5;
  v_hash text;
  v_tok_id uuid;
  v_year int := EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int;
  v_start_date date := make_date(EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int, 1, 1);
  v_start timestamptz := make_date(EXTRACT(year FROM now() AT TIME ZONE 'Europe/Lisbon')::int, 1, 1)::timestamp AT TIME ZONE 'Europe/Lisbon';
  v_players jsonb;
  v_leaders jsonb;
  v_fotos boolean := COALESCE((SELECT enviar_fotos FROM public.hub_settings WHERE id), false);
  v_eventos jsonb;
BEGIN
  IF p_token IS NULL OR p_token = '' THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  v_hash := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  SELECT id INTO v_tok_id FROM public.hub_tokens WHERE token_hash = v_hash AND revoked_at IS NULL;
  IF v_tok_id IS NULL THEN
    RAISE EXCEPTION 'token_invalido' USING ERRCODE = '28000';
  END IF;
  UPDATE public.hub_tokens SET last_used_at = now() WHERE id = v_tok_id;

  WITH elegiveis AS (
    SELECT p.id, p.full_name, p.role::text AS papel, p.season_xp, p.avatar_url, p.is_invested AS investido,
           (CASE WHEN p.role = 'dirigente' THEN COALESCE(p.leadership_section, p.section) ELSE p.section END)::text AS classe
      FROM public.profiles p
     WHERE p.role IN ('desbravador', 'dirigente')
       AND NOT public.is_hidden_from_ranking(p.full_name)
       AND NOT EXISTS (SELECT 1 FROM public.hub_optout o WHERE o.user_id = p.id)
       -- Os mesmos que o Ranking XP do site (vista leaderboard), menos quem saiu do hub.
  ),
  ultimo_xp AS (
    -- Último dia com XP ganho: conta para "ativo nos últimos 30 dias" no hub.
    SELECT pl.target_user_id AS uid, (max(pl.created_at) AT TIME ZONE 'Europe/Lisbon')::date AS dia
      FROM public.points_log pl
     WHERE pl.amount_xp > 0 AND pl.created_at >= v_start
       -- Os pontos trazidos de outro clube não são atividade neste.
       AND NOT EXISTS (SELECT 1 FROM public.hub_transferencias ht WHERE ht.user_id = pl.target_user_id AND pl.id = ANY(ht.linhas))
     GROUP BY pl.target_user_id
  ),
  ev AS (
    -- Jogos a solo registados em game_plays (uma linha por jogo, membro, modo e dia).
    SELECT gp.user_id AS uid,
           replace(gp.game_id, '-', '_') AS tipo,
           1 AS n, gp.play_date AS dia
      FROM public.game_plays gp
     WHERE gp.game_id IN ('vantur', 'vana-codigo', 'vana-sentinela')
       AND gp.is_finished AND gp.play_date >= v_start_date
    UNION ALL
    SELECT r.user_id, 'vana_trilha', 1, r.run_date
      FROM public.vanatrilha_daily_runs r
     WHERE r.status IN ('completed', 'failed') AND r.run_date >= v_start_date
    UNION ALL
    SELECT a.user_id, 'vana_arca', LEAST(a.n, c_arca_max_dia)::int, a.run_date
      FROM (
        SELECT user_id, run_date, count(*) AS n
          FROM public.vanaarca_runs
         WHERE status = 'finished' AND run_date >= v_start_date
         GROUP BY user_id, run_date
      ) a
    UNION ALL
    SELECT q.profile_id, 'pergunta_semana', 1, (min(q.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanacoro_answers q
     WHERE q.profile_id IS NOT NULL AND q.created_at >= v_start
     GROUP BY q.profile_id, q.question_id
    -- Jogos ao vivo: 1 por sessão terminada (sem testes, bots nem convidados).
    UNION ALL
    SELECT qp.user_id, 'vana_quest', 1, (min(qs.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vana_quest_participants qp
      JOIN public.vana_quest_sessions qs ON qs.id = qp.session_id
     WHERE qs.status = 'finished' AND qp.user_id IS NOT NULL AND NOT COALESCE(qp.is_guest, false)
       AND qs.created_at >= v_start
     GROUP BY qp.user_id, qs.id
    UNION ALL
    SELECT pl.user_id, 'vana_espada', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanaespada_players pl
      JOIN public.vanaespada_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_guest, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.user_id, 'vana_words', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanawords_players pl
      JOIN public.vanawords_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.user_id, 'vana_sketch', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanasketch_players pl
      JOIN public.vanasketch_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.user_id, 'vana_camp', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanacamp_players pl
      JOIN public.vanacamp_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.user_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.user_id, se.id
    UNION ALL
    SELECT pl.profile_id, 'vana_coro', 1, (min(se.created_at) AT TIME ZONE 'Europe/Lisbon')::date
      FROM public.vanacoro_players pl
      JOIN public.vanacoro_sessions se ON se.id = pl.session_id
     WHERE se.status = 'finished' AND NOT se.is_test_session
       AND pl.profile_id IS NOT NULL AND NOT COALESCE(pl.is_bot, false)
       AND se.created_at >= v_start
     GROUP BY pl.profile_id, se.id
  ),
  por_tipo AS (
    SELECT e.uid, e.tipo, SUM(e.n)::int AS n, max(e.dia) AS ultimo
      FROM ev e JOIN elegiveis el ON el.id = e.uid
     GROUP BY e.uid, e.tipo
  ),
  agg AS (
    SELECT t.uid,
           jsonb_object_agg(t.tipo, t.n) AS atividade,
           max(t.ultimo) AS ultima
      FROM por_tipo t GROUP BY t.uid
  )
  -- 'xp' = XP da época, igual ao Ranking XP do site (decide a posição no hub);
  -- as contagens dos jogos seguem só como informação.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', el.id,
           'nome', public.hub_nome_curto(el.full_name),
           'classe', el.classe,
           'papel', el.papel,
           -- No VanaDuelo só ganham pontos os investidos e os dirigentes (quem decide é o hub).
           'investido', el.investido,
           -- Foto de perfil só se a coordenação ligou "Enviar fotos ao hub".
           'foto', CASE WHEN v_fotos THEN NULLIF(el.avatar_url, '') END,
           'ultima_atividade', NULLIF(GREATEST(COALESCE(a.ultima, '-infinity'::date), COALESCE(u.dia, '-infinity'::date)), '-infinity'::date),
           'atividade', COALESCE(a.atividade, '{}'::jsonb) || jsonb_build_object('xp', GREATEST(el.season_xp, 0))
         ) ORDER BY el.id), '[]'::jsonb)
    INTO v_players
    FROM elegiveis el
    LEFT JOIN agg a ON a.uid = el.id
    LEFT JOIN ultimo_xp u ON u.uid = el.id;

  -- Líderes (cargo real): só sub e papel, sem atividade nem nome.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'papel', p.role::text) ORDER BY p.id), '[]'::jsonb)
    INTO v_leaders
    FROM public.profiles p
   WHERE p.role IN ('dirigente', 'coordenador')
     AND NOT public.is_hidden_from_ranking(p.full_name);

  -- Próximas atividades do clube (para quem o encontra no mapa do hub): só título, início
  -- e se é online. Nunca o link online nem a descrição.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('titulo', e.title, 'inicio', e.start_at, 'online', e.is_online) ORDER BY e.start_at), '[]'::jsonb)
    INTO v_eventos
    FROM (
      SELECT title, start_at, is_online FROM public.events
       WHERE start_at > now() AND NOT is_finished
       ORDER BY start_at LIMIT 3
    ) e;

  RETURN jsonb_build_object(
    'versao_api', 1,
    'proximas_atividades', v_eventos,
    'nome_clube', (SELECT club_name FROM public.hub_settings WHERE id),
    'epoca', v_year,
    'gerado_em', now(),
    'jogadores', v_players,
    'lideres', v_leaders
  );
END;
$$;

-- 8. PERMISSÕES ----------------------------------------------------------------------------
-- O hub chama estas com a chave publishable do clube; é o token que as protege.
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'hub_transferencia_pedir(text, uuid, uuid, text, text)', 'hub_transferencia_resumo(text, uuid)',
    'hub_transferencia_sair(text, uuid, jsonb)', 'hub_transferencia_propor(text, uuid, jsonb)',
    'hub_transferencia_ligar(text, uuid, uuid)', 'hub_transferencia_entrar(text, uuid, jsonb)',
    'hub_transferencias_estado(text, uuid[])', 'hub_transferencia_cancelar(text, uuid, text)',
    'hub_transferencia_desfazer(text, uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO anon, authenticated', f);
  END LOOP;
  -- Só com sessão (cada uma confirma quem é).
  FOREACH f IN ARRAY ARRAY[
    'hub_transferencia_decidir(uuid, boolean, text, boolean)', 'hub_transferencia_confirmar_conta(uuid, boolean)',
    'hub_transferencias_painel()', 'hub_transferencia_minha()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
  -- Internas: ninguém as chama de fora.
  FOREACH f IN ARRAY ARRAY[
    'hub_transferencia_aberta(uuid)', 'hub_transferencia_pendencias(uuid)', 'hub_transferencia_epoca_pronta(boolean)',
    'hub_transferencia_epoca()', 'hub_transferencia_saldo(uuid)', 'hub_transferencia_valores(jsonb)',
    'hub_transferencia_coeficientes(jsonb)', 'hub_transferencia_converter(integer, numeric, numeric)',
    'hub_transferencia_passa_limite(jsonb, jsonb)', 'hub_transferencia_guarda_cargo()', 'hub_transferencia_ignora_pontos()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;

COMMIT;
