-- ============================================================================
-- VERIFICADOR DA BASE DE DADOS — Desbravadores de Abrantes
-- ============================================================================
-- Diz se todas as migrações foram corridas e se a base está saudável.
--
-- COMO USAR: Supabase → SQL Editor → colar o ficheiro todo → Run.
--   A 1.ª linha é o resumo. As linhas com ❌ são para resolver, as ⚠️ são para ver.
--
-- SÓ LÊ: não altera dados, tabelas nem permissões. As funções que cria são temporárias
-- (pg_temp) e desaparecem quando a ligação fecha. Pode correr-se quantas vezes se quiser.
-- Não mostra nomes nem emails, só contagens.
--
-- COMO SABE: não há registo das migrações corridas, por isso compara a base com o estado que
-- resulta de correr as 125 migrações pela ordem do README (até supabase-migration-conta-pai-mae.sql, 2027-01-02):
-- 3959 objetos (tabelas, colunas, funções, políticas, permissões, triggers, Realtime…).
-- As funções comparam-se pelo conteúdo, por isso também apanha versões antigas.
--
-- MIGRAÇÃO NOVA: este ficheiro foi gerado e tem de voltar a ser gerado. Até lá, uma função que a
-- migração nova mude aparece aqui como diferente.
-- ============================================================================

-- 1. O QUE HÁ NA BASE -----------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.vbd_atual()
RETURNS TABLE (k text, n text, s text)
LANGUAGE plpgsql STABLE SET search_path = '' AS $vbd$
BEGIN
  RETURN QUERY
  WITH ext AS (SELECT d.objid, d.classid FROM pg_catalog.pg_depend d WHERE d.deptype = 'e'),
  rel AS (
    SELECT c.* FROM pg_catalog.pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND NOT EXISTS (SELECT 1 FROM ext WHERE ext.objid = c.oid AND ext.classid = 'pg_catalog.pg_class'::regclass)
  ),
  fn AS (
    SELECT p.*, p.proname || '(' || replace(replace(oidvectortypes(p.proargtypes), 'public.', ''), ', ', ',') || ')' AS assinatura
      FROM pg_catalog.pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND NOT EXISTS (SELECT 1 FROM ext WHERE ext.objid = p.oid AND ext.classid = 'pg_catalog.pg_proc'::regclass)
  ),
  cru (tipo, nome, texto, modo) AS (
    -- modo: 0 = comparar tal e qual, 1 = expressão (limpa-se a escrita), 2 = corpo de função
    SELECT 'enum', t.typname || '.' || e.enumlabel, '', 0
      FROM pg_catalog.pg_enum e JOIN pg_catalog.pg_type t ON t.oid = e.enumtypid WHERE t.typnamespace = 'public'::regnamespace
    UNION ALL SELECT CASE r.relkind WHEN 'r' THEN 'tabela' ELSE 'vista' END, r.relname::text, '', 0 FROM rel r WHERE r.relkind IN ('r', 'p', 'v', 'm')
    UNION ALL SELECT 'rls', r.relname::text, r.relrowsecurity::text, 0 FROM rel r WHERE r.relkind = 'r'
    UNION ALL SELECT 'vistadef', r.relname::text, pg_get_viewdef(r.oid) || coalesce(array_to_string(r.reloptions, ','), ''), 1 FROM rel r WHERE r.relkind = 'v'
    UNION ALL SELECT 'coluna', r.relname || '.' || a.attname, replace(format_type(a.atttypid, a.atttypmod), 'public.', '') || CASE WHEN a.attnotnull AND r.relkind = 'r' THEN ' not null' ELSE '' END, 0
      FROM rel r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid WHERE r.relkind IN ('r', 'v') AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL SELECT 'omissao', r.relname || '.' || a.attname, pg_get_expr(d.adbin, d.adrelid), 1
      FROM rel r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid JOIN pg_catalog.pg_attrdef d ON d.adrelid = r.oid AND d.adnum = a.attnum WHERE r.relkind = 'r'
    UNION ALL SELECT 'funcao', f.assinatura, f.prosecdef::text || coalesce(array_to_string(f.proconfig, ','), '') || '|' || replace(pg_get_function_result(f.oid), 'public.', '') || '|' || f.prosrc, 2 FROM fn f
    UNION ALL SELECT 'exec', f.assinatura, concat_ws(',', CASE WHEN has_function_privilege('anon', f.oid, 'EXECUTE') THEN 'anon' END,
                CASE WHEN has_function_privilege('authenticated', f.oid, 'EXECUTE') THEN 'authenticated' END,
                CASE WHEN has_function_privilege('service_role', f.oid, 'EXECUTE') THEN 'service_role' END), 0 FROM fn f
    UNION ALL SELECT 'grant', r.relname::text, coalesce((SELECT string_agg(u || ':' || pr, ',' ORDER BY u COLLATE "C", pr COLLATE "C")
                FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) u, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) pr
               WHERE has_table_privilege(u, r.oid, pr)), 'ninguém'), 0 FROM rel r WHERE r.relkind IN ('r', 'v')
    UNION ALL SELECT 'colgrant', r.relname || '.' || a.attname, coalesce((SELECT string_agg(u || ':' || pr, ',' ORDER BY u COLLATE "C", pr COLLATE "C")
                FROM unnest(ARRAY['anon', 'authenticated']) u, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) pr
               WHERE has_column_privilege(u, r.oid, a.attnum, pr)), 'ninguém'), 0
      FROM rel r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid WHERE r.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL SELECT 'trigger', ns.nspname || '.' || c.relname || '.' || t.tgname, p.proname || ':' || t.tgtype || ':' || t.tgenabled::text, 0
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
     WHERE NOT t.tgisinternal AND (ns.nspname = 'public' OR (ns.nspname = 'auth' AND c.relname = 'users'))
    UNION ALL SELECT 'indice', r.relname::text, pg_get_indexdef(r.oid), 1 FROM rel r
     WHERE r.relkind = 'i' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conindid = r.oid)
    UNION ALL SELECT 'restricao', r.relname || '.' || c.conname, pg_get_constraintdef(c.oid), 1
      FROM pg_catalog.pg_constraint c JOIN rel r ON r.oid = c.conrelid WHERE c.contype IN ('p', 'u', 'f', 'c', 'x')
    UNION ALL SELECT 'politica', p.schemaname || '.' || p.tablename || '.' || p.policyname, p.permissive || p.cmd || array_to_string(p.roles, ',') || '|' || coalesce(p.qual, '') || '|' || coalesce(p.with_check, ''), 1
      FROM pg_catalog.pg_policies p WHERE p.schemaname = 'public' OR (p.schemaname = 'storage' AND p.tablename = 'objects')
    UNION ALL SELECT 'realtime', t.tablename::text, '', 0 FROM pg_catalog.pg_publication_tables t WHERE t.pubname = 'supabase_realtime' AND t.schemaname = 'public'
    UNION ALL SELECT 'replica', r.relname::text, r.relreplident::text, 0 FROM rel r WHERE r.relkind = 'r' AND r.relreplident <> 'd'
  )
  SELECT c.tipo, c.nome, CASE c.modo
      WHEN 0 THEN c.texto
      WHEN 1 THEN left(md5(regexp_replace(regexp_replace(regexp_replace(lower(c.texto),
             '::"?[a-z_.]+"?( precision| varying| with(out)? time zone)?(\(\d+(,\d+)?\))?(\[\])?', '', 'g'),
             '\m[a-z_0-9]+\.', '', 'g'), '[\s()]', '', 'g')), 8)
      ELSE left(md5(regexp_replace(regexp_replace(replace(c.texto, 'Atlantic/Azores', 'Europe/Lisbon'), '--[^\n]*', '', 'g'), '\s', '', 'g')), 8)
    END
  FROM cru c;
END;
$vbd$;

-- 2. O QUE DEVIA HAVER ----------------------------------------------------------
-- Uma linha por ficheiro: número ~ ficheiro ~ recomendação (S = pode correr-se sozinho,
-- N = não repetir, ou a lista dos que se correm a seguir).
CREATE OR REPLACE FUNCTION pg_temp.vbd_ficheiros() RETURNS TABLE (i int, ficheiro text, conselho text)
LANGUAGE sql IMMUTABLE AS $vbd$
  SELECT split_part(l, '~', 1)::int, split_part(l, '~', 2), split_part(l, '~', 3)
    FROM regexp_split_to_table(replace($dados$1~supabase-setup.sql~N
2~supabase-push-setup.sql~S
3~supabase-setup-store.sql~N
4~supabase/migrations/20260225_qr_system.sql~N
5~supabase/migrations/20240301_qr_limit_trigger.sql~S
6~supabase-setup-vantur.sql~S
7~supabase-setup-vana-quest.sql~N
8~supabase-migration-vana-quest-v2.sql~10
9~supabase-migration-vana-quest-v3.sql~S
10~supabase-migration-vana-quest-v4.sql~S
11~supabase-migration-vana-quest-v5.sql~S
12~supabase-setup-vana-camp.sql~N
13~supabase-migration-vana-camp-v2-test-mode.sql~87
14~supabase-setup-surveys.sql~N
15~supabase-setup-vana-words.sql~N
16~supabase-migration-vana-words-word-bank.sql~N
17~supabase-migration-vana-words-realtime-delete.sql~S
18~supabase-setup-surveys-embed.sql~S
19~supabase-migration-vana-quest-explanation.sql~S
20~supabase-migration-vana-quest-rewards-decision.sql~S
21~supabase-migration-event-revert.sql~N
22~supabase-migration-helpers.sql~N
23~supabase-migration-event-optional-end.sql~S
24~supabase-migration-store-product-images.sql~N
25~supabase-migration-vana-words-reveal-on-finish.sql~S
26~supabase-migration-vana-words-swap-request.sql~S
27~supabase-migration-vana-words-arauto-choice.sql~S
28~supabase-migration-vana-words-public-present.sql~N
29~supabase-migration-store-v2-euros.sql~N
30~supabase-migration-levels-revert.sql~N
31~supabase-setup-vana-codigo.sql~91
32~supabase-setup-vana-sketch.sql~N
33~supabase-migration-vana-sketch-bots.sql~S
34~supabase-setup-vana-trilha.sql~91
35~supabase-seed-vana-trilha-questions.sql~S
36~supabase-migration-classes-and-announcements.sql~N
37~supabase-migration-points-security-audit.sql~97,124
38~supabase-migration-role-safeguards.sql~S
39~supabase-migration-points-reset.sql~N
40~supabase-migration-game-settings.sql~S
41~supabase-migration-game-settings-vana-camp.sql~S
42~supabase-migration-game-settings-vana-sketch.sql~S
43~supabase-migration-game-settings-vana-codigo.sql~S
44~supabase-migration-game-settings-vana-espada.sql~S
45~supabase-setup-vana-espada.sql~S
46~supabase-seed-vana-espada.sql~S
47~supabase-migration-vana-espada-acf-fix.sql~S
48~supabase-migration-game-points-multiplier.sql~91,104
49~supabase-setup-tools-raffle.sql~S
50~supabase-migration-audit-helper-label.sql~124
51~supabase-migration-event-rsvp.sql~S
52~supabase-setup-tools-timer-trips.sql~S
53~supabase-setup-tools-teams.sql~S
54~supabase-setup-tools-club-screen.sql~97
55~supabase-migration-leaderboard-dirigentes.sql~N
56~supabase-migration-store-preorders.sql~N
57~supabase-migration-store-quantity.sql~N
58~supabase-migration-store-self-cancel.sql~N
59~supabase-migration-store-volume-discount.sql~108,118
60~supabase-setup-game-analytics.sql~S
61~supabase-migration-event-location-map.sql~S
62~supabase-setup-vana-sentinela.sql~91
63~supabase-migration-vana-sentinela-convidados-premios.sql~91
64~supabase-migration-game-analytics-vana-sentinela.sql~94
65~supabase-migration-event-online.sql~N
66~supabase-migration-event-rsvp-leader-response.sql~N
67~supabase/migrations/20261017_family_accounts.sql~68
68~supabase/migrations/20261017_family_accounts_multiple_profiles.sql~S
69~supabase-migration-event-invites.sql~S
70~supabase-migration-vana-sketch-fixes.sql~S
71~supabase-migration-vana-sketch-packs.sql~S
72~supabase-setup-vana-coro.sql~74
73~supabase-seed-vana-coro-perguntas.sql~S
74~supabase-migration-vana-coro-grupos.sql~S
75~supabase-migration-audit-vanasketch.sql~124
76~supabase-migration-vana-coro-jogo.sql~77
77~supabase-migration-vana-coro-duelo.sql~S
78~supabase-migration-vana-coro-familias.sql~S
79~supabase-setup-event-checkin.sql~S
80~supabase-migration-club-families.sql~S
81~supabase-migration-audit-pergunta-semana.sql~124
82~supabase-migration-store-security-fix.sql~N
83~supabase-migration-cofre.sql~N
84~supabase-migration-ranking-hide-tests.sql~N
85~supabase-migration-club-families-delete-fix.sql~S
86~supabase-migration-question-raffle-prizes.sql~S
87~supabase-migration-vana-camp-security-fix.sql~S
88~supabase-migration-client-errors.sql~S
89~supabase-migration-vana-sketch-calling.sql~S
90~supabase-migration-audit-edit-movements.sql~S
91~supabase-migration-points-rebalance.sql~S
92~supabase-migration-vana-quest-themes.sql~S
93~supabase-setup-vana-arca.sql~S
94~supabase-migration-game-analytics-vana-arca.sql~S
95~supabase-migration-unconfirmed-accounts.sql~S
96~supabase-migration-ranking-seasons.sql~N
97~supabase-migration-ranking-seasons-gold.sql~S
98~supabase-migration-store-preorder-costs.sql~101,102,103,108,118
99~supabase-migration-cofre-mandatos.sql~S
100~supabase-migration-mudancas-cargo.sql~S
101~supabase-migration-cofre-quotas.sql~102,103
102~supabase-migration-cofre-contribuicoes.sql~103
103~supabase-migration-cofre-inscricoes.sql~S
104~supabase-migration-game-point-campaigns.sql~S
105~supabase-migration-event-ja-link.sql~S
106~supabase-migration-modo-infinito.sql~S
107~supabase-vantur-mais-palavras.sql~S
108~supabase-migration-store-gifts.sql~118
109~supabase-migration-app-local.sql~S
110~supabase-migration-app-local-resultados.sql~S
111~supabase-migration-app-local-vana-camp.sql~S
112~supabase-migration-app-local-vana-espada.sql~S
113~supabase-migration-app-local-vana-words.sql~S
114~supabase-migration-app-local-contas.sql~S
115~supabase-migration-vana-quest-sugestoes.sql~S
116~supabase-migration-classe-lider.sql~S
117~supabase-migration-hub-nacional.sql~122,123
118~supabase-migration-hub-loja.sql~S
119~supabase-migration-hub-jogos-nacionais.sql~121,122,123
120~supabase-migration-hub-perguntas.sql~S
121~supabase-migration-hub-vanaduelo.sql~122,123
122~supabase-migration-hub-transferencias.sql~123
123~supabase-migration-hub-transferencias-familia.sql~S
124~supabase-migration-hub-premios.sql~S
125~supabase-migration-conta-pai-mae.sql~S$dados$, chr(13), ''), '\n') l;
$vbd$;

-- Uma linha por objeto: ficheiro ~ tipo ~ nome ~ valor esperado ~ versões antigas (valor@ficheiro).
CREATE OR REPLACE FUNCTION pg_temp.vbd_esperado() RETURNS TABLE (i int, k text, n text, s text, antigas text)
LANGUAGE sql IMMUTABLE AS $vbd$
  SELECT split_part(l, '~', 1)::int,
         CASE split_part(l, '~', 2) WHEN 'e' THEN 'enum' WHEN 't' THEN 'tabela' WHEN 'v' THEN 'vista' WHEN 'r' THEN 'rls' WHEN 'd' THEN 'vistadef' WHEN 'c' THEN 'coluna' WHEN 'o' THEN 'omissao' WHEN 'f' THEN 'funcao' WHEN 'x' THEN 'exec' WHEN 'g' THEN 'grant' WHEN 'q' THEN 'colgrant' WHEN 'k' THEN 'trigger' WHEN 'i' THEN 'indice' WHEN 's' THEN 'restricao' WHEN 'p' THEN 'politica' WHEN 'm' THEN 'realtime' WHEN 'y' THEN 'replica' END,
         split_part(l, '~', 3), split_part(l, '~', 4), split_part(l, '~', 5)
    FROM regexp_split_to_table(replace($dados$1~e~app_section.rebentos~
1~e~app_section.ticoes~
1~e~app_section.exploradores~
1~e~app_section.companheiros~
1~e~app_section.embaixadores~
1~e~app_role.desbravador~
1~e~app_role.dirigente~
1~e~app_role.coordenador~
1~e~attendance_status.presente~
1~e~attendance_status.atrasado~
1~e~attendance_status.faltou~
1~t~points_log~
1~t~profiles~
1~t~tasks~
1~t~task_completions~
1~t~suggestions~
1~t~event_attendance~
1~t~events~
1~t~announcements~
1~r~profiles~true
1~r~tasks~true
1~r~task_completions~true
1~r~suggestions~true
1~r~event_attendance~true
1~r~events~true
1~c~points_log.id~uuid not null
1~c~points_log.target_user_id~uuid not null
1~c~points_log.awarded_by_user_id~uuid
1~c~points_log.amount_xp~integer not null
1~c~points_log.amount_gold~integer not null
1~c~points_log.description~text
1~c~points_log.created_at~timestamp with time zone not null
1~c~profiles.id~uuid not null
1~c~profiles.full_name~text
1~c~profiles.avatar_url~text
1~c~profiles.birth_date~date
1~c~profiles.role~app_role not null
1~c~profiles.section~app_section not null
1~c~profiles.leadership_section~app_section
1~c~profiles.total_xp~integer not null
1~c~profiles.current_gold~integer not null
1~c~profiles.is_invested~boolean not null
1~c~profiles.created_at~timestamp with time zone not null
1~c~profiles.updated_at~timestamp with time zone not null
1~c~tasks.id~uuid not null
1~c~tasks.title~text not null
1~c~tasks.description~text
1~c~tasks.created_by_user_id~uuid
1~c~tasks.target_section~text
1~c~tasks.xp_reward~integer not null
1~c~tasks.gold_reward~integer not null
1~c~tasks.deadline~date
1~c~tasks.created_at~timestamp with time zone not null
1~c~task_completions.id~uuid not null
1~c~task_completions.task_id~uuid not null
1~c~task_completions.user_id~uuid not null
1~c~task_completions.completed_at~timestamp with time zone not null
1~c~task_completions.points_awarded~boolean not null
1~c~task_completions.awarded_by_user_id~uuid
1~c~suggestions.id~uuid not null
1~c~suggestions.user_id~uuid not null
1~c~suggestions.target~text not null
1~c~suggestions.content~text not null
1~c~suggestions.is_read~boolean not null
1~c~suggestions.points_awarded~boolean not null
1~c~suggestions.created_at~timestamp with time zone not null
1~c~leaderboard.id~uuid
1~c~leaderboard.full_name~text
1~c~leaderboard.avatar_url~text
1~c~leaderboard.section~app_section
1~c~leaderboard.role~app_role
1~c~leaderboard.total_xp~integer
1~c~leaderboard.current_gold~integer
1~c~leaderboard.combined_score~integer
1~c~leaderboard.is_invested~boolean
1~c~event_attendance.id~uuid not null
1~c~event_attendance.event_id~uuid not null
1~c~event_attendance.user_id~uuid not null
1~c~event_attendance.status~attendance_status not null
1~c~event_attendance.points_awarded~boolean not null
1~c~event_attendance.awarded_at~timestamp with time zone
1~c~event_attendance.created_at~timestamp with time zone not null
1~c~event_attendance.updated_at~timestamp with time zone not null
1~c~events.id~uuid not null
1~c~events.title~text not null
1~c~events.description~text
1~c~events.location~text
1~c~events.start_at~timestamp with time zone not null
1~c~events.target_section~text
1~c~events.xp_reward~integer not null
1~c~events.gold_reward~integer not null
1~c~events.late_discount_percent~double precision not null
1~c~events.absent_penalty_percent~double precision not null
1~c~events.created_by~uuid
1~c~events.is_finished~boolean not null
1~c~events.created_at~timestamp with time zone not null
1~c~events.updated_at~timestamp with time zone not null
1~c~announcements.id~uuid not null
1~c~announcements.author_id~uuid
1~c~announcements.title~text not null
1~c~announcements.message~text not null
1~c~announcements.target_user_id~uuid
1~c~announcements.target_section~text
1~c~announcements.target_role~text
1~c~announcements.created_at~timestamp with time zone not null
1~o~profiles.role~b3a6821d
1~o~profiles.section~73265132
1~o~profiles.total_xp~cfcd2084
1~o~profiles.current_gold~cfcd2084
1~o~profiles.is_invested~68934a3e
1~o~profiles.created_at~97bc592b
1~o~profiles.updated_at~97bc592b
1~o~points_log.id~bf35f775
1~o~points_log.amount_xp~cfcd2084
1~o~points_log.amount_gold~cfcd2084
1~o~points_log.created_at~97bc592b
1~o~points_log.awarded_by_user_id~9871d3a2
1~o~announcements.id~bf35f775
1~o~announcements.created_at~97bc592b
1~o~tasks.id~bf35f775
1~o~tasks.xp_reward~cfcd2084
1~o~tasks.gold_reward~cfcd2084
1~o~tasks.created_at~97bc592b
1~o~task_completions.id~bf35f775
1~o~task_completions.completed_at~97bc592b
1~o~task_completions.points_awarded~68934a3e
1~o~suggestions.id~bf35f775
1~o~suggestions.is_read~68934a3e
1~o~suggestions.points_awarded~68934a3e
1~o~suggestions.created_at~97bc592b
1~o~events.id~bf35f775
1~o~events.xp_reward~cfcd2084
1~o~events.gold_reward~cfcd2084
1~o~events.late_discount_percent~8e296a06
1~o~events.absent_penalty_percent~cfcd2084
1~o~events.is_finished~68934a3e
1~o~events.created_at~97bc592b
1~o~events.updated_at~97bc592b
1~o~event_attendance.id~bf35f775
1~o~event_attendance.status~350de467
1~o~event_attendance.points_awarded~68934a3e
1~o~event_attendance.created_at~97bc592b
1~o~event_attendance.updated_at~97bc592b
1~f~get_my_section()~81f86bda
1~f~calculate_section(date)~1921a38d
1~x~get_my_section()~anon,authenticated,service_role
1~x~calculate_section(date)~anon,authenticated,service_role
1~g~points_log~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~profiles~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~tasks~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~task_completions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~suggestions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~leaderboard~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~event_attendance~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~g~announcements~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
1~q~events.id~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.title~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.description~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.location~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.start_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.end_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.target_section~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.xp_reward~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.gold_reward~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.late_discount_percent~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.absent_penalty_percent~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.created_by~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.is_finished~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.created_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~q~events.updated_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
1~k~public.points_log.on_points_log_change~update_profile_totals:29:O
1~s~points_log.points_log_pkey~90276e02
1~s~points_log.points_log_target_user_id_fkey~dcec6363
1~s~points_log.points_log_awarded_by_user_id_fkey~3bfe5d37
1~s~points_log.points_log_event_id_fkey~20c73c7b
1~s~profiles.profiles_pkey~90276e02
1~s~profiles.profiles_id_fkey~1fc60a3c
1~s~tasks.tasks_pkey~90276e02
1~s~tasks.tasks_created_by_user_id_fkey~470a4d4d
1~s~task_completions.task_completions_pkey~90276e02
1~s~task_completions.task_completions_task_id_user_id_key~caf6075b
1~s~task_completions.task_completions_task_id_fkey~f18482f8
1~s~task_completions.task_completions_user_id_fkey~2b5aabff
1~s~task_completions.task_completions_awarded_by_user_id_fkey~3bfe5d37
1~s~suggestions.suggestions_target_check~78e6b53c
1~s~suggestions.suggestions_pkey~90276e02
1~s~suggestions.suggestions_user_id_fkey~2b5aabff
1~s~event_attendance.event_attendance_pkey~90276e02
1~s~event_attendance.event_attendance_event_id_user_id_key~f2d30d96
1~s~event_attendance.event_attendance_event_id_fkey~f0c0f096
1~s~event_attendance.event_attendance_user_id_fkey~2b5aabff
1~s~events.events_pkey~90276e02
1~s~events.events_created_by_fkey~c4a76d59
1~s~announcements.announcements_pkey~90276e02
1~s~announcements.announcements_author_id_fkey~fbec6855
1~s~announcements.announcements_target_user_id_fkey~dcec6363
1~p~public.profiles.Users can view own profile~cbfe4af9
1~p~public.profiles.Leaders can view their charges~e9744708
1~p~public.profiles.Coordinators can view all~da1c5cbb
1~p~public.profiles.Users can update own~2d728907
1~p~public.profiles.Coordinators can update profiles~9096c89a
1~p~public.points_log.Users can view own points~1d99b8c6
1~p~public.task_completions.Desbravadores can mark tasks complete~b191169f
1~p~public.announcements.Authors can delete their announcements~1a63b577
1~p~public.tasks.View relevant tasks~34f6c529
1~p~public.tasks.Leaders can create tasks~6a2e06f3
1~p~public.tasks.Task creators can update tasks~19970d57
1~p~public.tasks.Task creators can delete tasks~27ddd4e9
1~p~public.task_completions.Users can view relevant completions~252d440b
1~p~public.task_completions.Leaders can award points on completions~75080fb1
1~p~public.task_completions.Leaders can delete completions~f233d21d
1~p~public.suggestions.Users can view own suggestions~31e1ca63
1~p~public.suggestions.Users can insert suggestions~b191169f
1~p~public.suggestions.Users can delete own suggestions~a5192f6a
1~p~public.suggestions.Leaders can view suggestions~80c85e79
1~p~public.suggestions.Leaders can mark suggestions as read~e132d5e1
1~p~public.profiles.Public can view desbravador leaderboard info~e3209e2e
1~p~public.events.View relevant events~34f6c529
1~p~public.events.Leaders can manage events~6feedd29
1~p~public.event_attendance.Users can view own attendance~252d440b
1~p~public.event_attendance.Leaders can manage attendance~29a18c45
1~p~storage.objects.Public Access~3e61ca49
1~p~storage.objects.Authenticated users can upload avatars~f4ae1cba
1~p~storage.objects.Users can update their own avatars~b520f55d
1~p~storage.objects.Users can delete their own avatars~b74ef5ed
2~t~push_subscriptions~
2~r~push_subscriptions~true
2~c~push_subscriptions.id~uuid not null
2~c~push_subscriptions.user_id~uuid not null
2~c~push_subscriptions.endpoint~text not null
2~c~push_subscriptions.p256dh~text not null
2~c~push_subscriptions.auth~text not null
2~c~push_subscriptions.created_at~timestamp with time zone not null
2~o~push_subscriptions.id~bf35f775
2~o~push_subscriptions.created_at~97bc592b
2~g~push_subscriptions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
2~s~push_subscriptions.push_subscriptions_pkey~90276e02
2~s~push_subscriptions.push_subscriptions_user_id_endpoint_key~98be2249
2~s~push_subscriptions.push_subscriptions_user_id_fkey~2b5aabff
2~p~public.push_subscriptions.Users can manage own push subscriptions~7f40bcab
3~e~product_type.physical~
3~e~product_type.digital~
3~e~purchase_status.pending~
3~e~purchase_status.delivered~
3~e~purchase_status.refunded~
3~t~digital_keys~
3~t~store_products~
3~t~store_purchases~
3~r~digital_keys~true
3~r~store_products~true
3~r~store_purchases~true
3~c~digital_keys.id~uuid not null
3~c~digital_keys.product_id~uuid not null
3~c~digital_keys.key_value~text not null
3~c~digital_keys.is_used~boolean
3~c~digital_keys.created_at~timestamp with time zone
3~c~store_products.id~uuid not null
3~c~store_products.name~text not null
3~c~store_products.description~text
3~c~store_products.type~product_type not null
3~c~store_products.stock~integer not null
3~c~store_products.image_url~text
3~c~store_products.restrictions~jsonb
3~c~store_products.is_active~boolean
3~c~store_products.min_level~integer
3~c~store_products.created_at~timestamp with time zone
3~c~store_products.updated_at~timestamp with time zone
3~c~store_purchases.id~uuid not null
3~c~store_purchases.product_id~uuid not null
3~c~store_purchases.status~purchase_status not null
3~c~store_purchases.digital_key_delivered~text
3~c~store_purchases.created_at~timestamp with time zone
3~c~store_purchases.updated_at~timestamp with time zone
3~o~store_products.id~bf35f775
3~o~store_products.stock~cfcd2084
3~o~store_products.restrictions~9613c3fc
3~o~store_products.is_active~b326b506
3~o~store_products.min_level~cfcd2084
3~o~store_products.created_at~97bc592b
3~o~store_products.updated_at~97bc592b
3~o~digital_keys.id~bf35f775
3~o~digital_keys.is_used~68934a3e
3~o~digital_keys.created_at~97bc592b
3~o~store_purchases.id~bf35f775
3~o~store_purchases.status~d1dfad06
3~o~store_purchases.created_at~97bc592b
3~o~store_purchases.updated_at~97bc592b
3~g~digital_keys~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
3~g~store_purchases~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
3~q~store_products.id~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.name~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.description~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.price~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.type~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.stock~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.image_url~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.restrictions~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.is_active~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.min_level~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.created_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~q~store_products.updated_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
3~s~digital_keys.digital_keys_pkey~90276e02
3~s~digital_keys.digital_keys_product_id_fkey~08d4c9f3
3~s~store_products.store_products_price_check~bc8868d7
3~s~store_products.store_products_min_level_check~eb2d9f65
3~s~store_products.store_products_pkey~90276e02
3~s~store_purchases.store_purchases_pkey~90276e02
3~s~store_purchases.store_purchases_user_id_fkey~2b5aabff
3~s~store_purchases.store_purchases_product_id_fkey~08d4c9f3
3~p~public.store_purchases.Users can view own purchases~3c7423ea
4~t~qr_codes~
4~t~qr_scans~
4~r~qr_codes~true
4~r~qr_scans~true
4~c~qr_codes.id~uuid not null
4~c~qr_codes.code~text not null
4~c~qr_codes.title~text not null
4~c~qr_codes.content~text
4~c~qr_codes.xp_reward~integer not null
4~c~qr_codes.gold_reward~integer not null
4~c~qr_codes.auto_claim~boolean not null
4~c~qr_codes.max_uses_global~integer
4~c~qr_codes.is_question~boolean not null
4~c~qr_codes.correct_answers~text[]
4~c~qr_codes.created_at~timestamp with time zone not null
4~c~qr_codes.updated_at~timestamp with time zone not null
4~c~qr_scans.id~uuid not null
4~c~qr_scans.qr_code_id~uuid not null
4~c~qr_scans.user_id~uuid not null
4~c~qr_scans.points_awarded~boolean not null
4~c~qr_scans.created_at~timestamp with time zone not null
4~o~qr_codes.id~bf35f775
4~o~qr_codes.xp_reward~cfcd2084
4~o~qr_codes.gold_reward~cfcd2084
4~o~qr_codes.auto_claim~b326b506
4~o~qr_codes.is_question~68934a3e
4~o~qr_codes.created_at~97bc592b
4~o~qr_codes.updated_at~97bc592b
4~o~qr_scans.id~bf35f775
4~o~qr_scans.points_awarded~68934a3e
4~o~qr_scans.created_at~97bc592b
4~g~qr_codes~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
4~g~qr_scans~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
4~s~qr_codes.qr_codes_pkey~90276e02
4~s~qr_codes.qr_codes_code_key~856fb44e
4~s~qr_scans.qr_scans_pkey~90276e02
4~s~qr_scans.qr_scans_qr_code_id_user_id_key~fcb9bbee
4~s~qr_scans.qr_scans_qr_code_id_fkey~8dd32070
4~s~qr_scans.qr_scans_user_id_fkey~2b5aabff
4~p~public.qr_codes.Authenticated users can view QR codes~04e51bc3
4~p~public.qr_codes.Coordinators can manage QR codes~a4d58508
4~p~public.qr_scans.Users can view own scans~01feac18
4~p~public.qr_scans.Coordinators can view all scans~c860fa0c
4~p~public.qr_scans.Users can insert own scans~8abedade
4~m~qr_codes~
4~m~qr_scans~
5~f~check_qr_limit()~e7cec9a3
5~x~check_qr_limit()~anon,authenticated,service_role
5~k~public.qr_scans.tr_check_qr_limit~check_qr_limit:7:O
6~t~vantur_sessions~
6~t~vantur_dictionary~
6~t~portuguese_words~
6~r~vantur_sessions~true
6~r~vantur_dictionary~true
6~r~portuguese_words~true
6~c~vantur_sessions.id~uuid not null
6~c~vantur_sessions.user_id~uuid not null
6~c~vantur_sessions.mode~text not null
6~c~vantur_sessions.secret_words~text[] not null
6~c~vantur_sessions.attempts~text[] not null
6~c~vantur_sessions.completed_indices~integer[] not null
6~c~vantur_sessions.is_finished~boolean not null
6~c~vantur_sessions.created_at~timestamp with time zone not null
6~c~vantur_sessions.updated_at~timestamp with time zone not null
6~c~vantur_dictionary.id~uuid not null
6~c~vantur_dictionary.word~text not null
6~c~vantur_dictionary.created_at~timestamp with time zone not null
6~c~portuguese_words.word_clean~text not null
6~c~portuguese_words.word_display~text not null
6~o~vantur_sessions.id~bf35f775
6~o~vantur_sessions.secret_words~d545307a
6~o~vantur_sessions.attempts~d545307a
6~o~vantur_sessions.completed_indices~d545307a
6~o~vantur_sessions.is_finished~68934a3e
6~o~vantur_sessions.created_at~97bc592b
6~o~vantur_sessions.updated_at~97bc592b
6~o~vantur_dictionary.id~bf35f775
6~o~vantur_dictionary.created_at~97bc592b
6~f~get_random_vantur_words(integer)~6c0bc276
6~f~get_random_general_words(integer)~25216edd
6~x~get_random_vantur_words(integer)~authenticated,service_role
6~x~get_random_general_words(integer)~authenticated,service_role
6~g~vantur_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
6~g~vantur_dictionary~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
6~g~portuguese_words~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
6~i~idx_vantur_sessions_user~e52203eb
6~s~vantur_sessions.vantur_sessions_mode_check~d2dd4d4c
6~s~vantur_sessions.vantur_sessions_pkey~90276e02
6~s~vantur_sessions.vantur_sessions_user_id_mode_key~f51257ab
6~s~vantur_sessions.vantur_sessions_user_id_fkey~2b5aabff
6~s~vantur_dictionary.vantur_dictionary_pkey~90276e02
6~s~vantur_dictionary.vantur_dictionary_word_key~a8eda2ba
6~s~portuguese_words.portuguese_words_pkey~50baa945
6~p~public.vantur_sessions.vantur_sessions_select~31e1ca63
6~p~public.vantur_sessions.vantur_sessions_insert~b191169f
6~p~public.vantur_sessions.vantur_sessions_update~5d7f8e8b
6~p~public.vantur_dictionary.vantur_dictionary_admin_all~25d0910c
6~p~public.portuguese_words.portuguese_words_admin_all~25d0910c
7~t~vana_quest_questions~
7~t~vana_quest_participants~
7~t~vana_quest_answers~
7~t~vana_quest_sessions~
7~t~vana_quests~
7~r~vana_quest_questions~true
7~r~vana_quest_participants~true
7~r~vana_quest_answers~true
7~r~vana_quest_sessions~true
7~r~vana_quests~true
7~c~vana_quest_questions.id~uuid not null
7~c~vana_quest_questions.vana_quest_id~uuid not null
7~c~vana_quest_questions.question_text~text not null
7~c~vana_quest_questions.option_a~text not null
7~c~vana_quest_questions.option_b~text not null
7~c~vana_quest_questions.option_c~text not null
7~c~vana_quest_questions.option_d~text not null
7~c~vana_quest_questions.correct_option~text not null
7~c~vana_quest_questions.time_seconds~integer not null
7~c~vana_quest_questions.points_multiplier~integer not null
7~c~vana_quest_questions.question_order~integer not null
7~c~vana_quest_questions.created_at~timestamp with time zone not null
7~c~vana_quest_participants.id~uuid not null
7~c~vana_quest_participants.session_id~uuid not null
7~c~vana_quest_participants.user_id~uuid
7~c~vana_quest_participants.guest_name~text
7~c~vana_quest_participants.is_guest~boolean not null
7~c~vana_quest_participants.display_name~text not null
7~c~vana_quest_participants.total_points~numeric(10,3) not null
7~c~vana_quest_participants.correct_answers~integer not null
7~c~vana_quest_participants.current_streak~integer not null
7~c~vana_quest_participants.max_streak~integer not null
7~c~vana_quest_participants.rewards_recipient_id~uuid
7~c~vana_quest_participants.joined_at~timestamp with time zone not null
7~c~vana_quest_answers.id~uuid not null
7~c~vana_quest_answers.session_id~uuid not null
7~c~vana_quest_answers.participant_id~uuid not null
7~c~vana_quest_answers.question_id~uuid not null
7~c~vana_quest_answers.chosen_option~text
7~c~vana_quest_answers.elapsed_ms~integer not null
7~c~vana_quest_answers.is_correct~boolean not null
7~c~vana_quest_answers.speed_points~numeric(10,3) not null
7~c~vana_quest_answers.streak_bonus~numeric(10,3) not null
7~c~vana_quest_answers.final_points~numeric(10,3) not null
7~c~vana_quest_answers.streak_at_answer~integer not null
7~c~vana_quest_answers.answered_at~timestamp with time zone not null
7~c~vana_quest_sessions.id~uuid not null
7~c~vana_quest_sessions.vana_quest_id~uuid not null
7~c~vana_quest_sessions.host_id~uuid not null
7~c~vana_quest_sessions.pin~text not null
7~c~vana_quest_sessions.status~text not null
7~c~vana_quest_sessions.current_question_index~integer not null
7~c~vana_quest_sessions.question_started_at~timestamp with time zone
7~c~vana_quest_sessions.created_at~timestamp with time zone not null
7~c~vana_quest_sessions.ended_at~timestamp with time zone
7~c~vana_quests.id~uuid not null
7~c~vana_quests.title~text not null
7~c~vana_quests.description~text
7~c~vana_quests.created_by~uuid
7~c~vana_quests.created_at~timestamp with time zone not null
7~c~vana_quests.updated_at~timestamp with time zone not null
7~o~vana_quest_answers.answered_at~97bc592b
7~o~vana_quests.id~e1a04616
7~o~vana_quests.created_at~97bc592b
7~o~vana_quests.updated_at~97bc592b
7~o~vana_quest_questions.id~e1a04616
7~o~vana_quest_questions.time_seconds~98f13708
7~o~vana_quest_questions.points_multiplier~c4ca4238
7~o~vana_quest_questions.question_order~cfcd2084
7~o~vana_quest_questions.created_at~97bc592b
7~o~vana_quest_sessions.id~e1a04616
7~o~vana_quest_sessions.status~94199f89
7~o~vana_quest_sessions.current_question_index~1da054f0
7~o~vana_quest_sessions.created_at~97bc592b
7~o~vana_quest_participants.id~e1a04616
7~o~vana_quest_participants.is_guest~68934a3e
7~o~vana_quest_participants.total_points~cfcd2084
7~o~vana_quest_participants.correct_answers~cfcd2084
7~o~vana_quest_participants.current_streak~cfcd2084
7~o~vana_quest_participants.max_streak~cfcd2084
7~o~vana_quest_participants.joined_at~97bc592b
7~o~vana_quest_answers.id~e1a04616
7~o~vana_quest_answers.speed_points~cfcd2084
7~o~vana_quest_answers.streak_bonus~cfcd2084
7~o~vana_quest_answers.final_points~cfcd2084
7~o~vana_quest_answers.streak_at_answer~cfcd2084
7~g~vana_quest_questions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
7~g~vana_quest_participants~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
7~g~vana_quest_answers~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
7~g~vana_quest_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
7~g~vana_quests~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
7~s~vana_quest_questions.vana_quest_questions_correct_option_check~08533b93
7~s~vana_quest_questions.vana_quest_questions_points_multiplier_check~fca166d0
7~s~vana_quest_questions.vana_quest_questions_pkey~90276e02
7~s~vana_quest_questions.vana_quest_questions_vana_quest_id_fkey~f4cefa25
7~s~vana_quest_participants.vana_quest_participants_pkey~90276e02
7~s~vana_quest_participants.vana_quest_participants_session_id_fkey~f6139374
7~s~vana_quest_participants.vana_quest_participants_user_id_fkey~c5765a5c
7~s~vana_quest_participants.vana_quest_participants_rewards_recipient_id_fkey~7c8fee38
7~s~vana_quest_answers.vana_quest_answers_chosen_option_check~8448441e
7~s~vana_quest_answers.vana_quest_answers_pkey~90276e02
7~s~vana_quest_answers.vana_quest_answers_participant_id_question_id_key~d6abfd61
7~s~vana_quest_answers.vana_quest_answers_session_id_fkey~f6139374
7~s~vana_quest_answers.vana_quest_answers_participant_id_fkey~566e0478
7~s~vana_quest_answers.vana_quest_answers_question_id_fkey~3c498542
7~s~vana_quest_sessions.vana_quest_sessions_pkey~90276e02
7~s~vana_quest_sessions.vana_quest_sessions_pin_key~f461ee2d
7~s~vana_quest_sessions.vana_quest_sessions_vana_quest_id_fkey~f4cefa25
7~s~vana_quest_sessions.vana_quest_sessions_host_id_fkey~f2fdeebd
7~s~vana_quests.vana_quests_pkey~90276e02
7~s~vana_quests.vana_quests_created_by_fkey~c4a76d59
7~p~public.vana_quest_sessions.vana_quest_sessions_insert~ab1db75a
7~p~public.vana_quests.vana_quests_select~6d8ccb49
7~p~public.vana_quests.vana_quests_insert~ab1db75a
7~p~public.vana_quests.vana_quests_update~bc38707a
7~p~public.vana_quests.vana_quests_delete~14c093b9
7~p~public.vana_quest_questions.vana_quest_questions_select~6d8ccb49
7~p~public.vana_quest_questions.vana_quest_questions_insert~ab1db75a
7~p~public.vana_quest_questions.vana_quest_questions_update~bc38707a
7~p~public.vana_quest_questions.vana_quest_questions_delete~14c093b9
7~p~public.vana_quest_sessions.vana_quest_sessions_select~6d8ccb49
7~p~public.vana_quest_sessions.vana_quest_sessions_update~bc38707a
7~p~public.vana_quest_sessions.vana_quest_sessions_delete~14c093b9
7~p~public.vana_quest_participants.vana_quest_participants_select~6d8ccb49
7~p~public.vana_quest_participants.vana_quest_participants_insert~969e9314
7~p~public.vana_quest_participants.vana_quest_participants_update~b425befd
7~p~public.vana_quest_answers.vana_quest_answers_select~6d8ccb49
7~p~public.vana_quest_answers.vana_quest_answers_insert~969e9314
7~m~vana_quest_sessions~
7~m~vana_quest_participants~
7~m~vana_quest_answers~
9~c~vana_quest_participants.avatar_url~text
10~s~vana_quest_sessions.vana_quest_sessions_status_check~5e00e6cd
11~c~vana_quest_sessions.points_awarded_at~timestamp with time zone
12~t~vanacamp_night_actions~
12~t~vanacamp_votes~
12~t~vanacamp_messages~
12~t~vanacamp_events~
12~t~vanacamp_players~
12~t~vanacamp_sessions~
12~r~vanacamp_night_actions~true
12~r~vanacamp_votes~true
12~r~vanacamp_messages~true
12~r~vanacamp_events~true
12~r~vanacamp_players~true
12~r~vanacamp_sessions~true
12~c~vanacamp_night_actions.id~uuid not null
12~c~vanacamp_night_actions.session_id~uuid not null
12~c~vanacamp_night_actions.day_number~integer not null
12~c~vanacamp_night_actions.phase~text not null
12~c~vanacamp_night_actions.actor_player_id~uuid not null
12~c~vanacamp_night_actions.target_player_id~uuid not null
12~c~vanacamp_night_actions.result~text
12~c~vanacamp_night_actions.created_at~timestamp with time zone not null
12~c~vanacamp_votes.id~uuid not null
12~c~vanacamp_votes.session_id~uuid not null
12~c~vanacamp_votes.day_number~integer not null
12~c~vanacamp_votes.vote_type~text not null
12~c~vanacamp_votes.voter_player_id~uuid not null
12~c~vanacamp_votes.target_player_id~uuid not null
12~c~vanacamp_votes.created_at~timestamp with time zone not null
12~c~vanacamp_messages.id~uuid not null
12~c~vanacamp_messages.session_id~uuid not null
12~c~vanacamp_messages.channel~text not null
12~c~vanacamp_messages.sender_player_id~uuid not null
12~c~vanacamp_messages.content~text not null
12~c~vanacamp_messages.created_at~timestamp with time zone not null
12~c~vanacamp_events.id~uuid not null
12~c~vanacamp_events.session_id~uuid not null
12~c~vanacamp_events.day_number~integer not null
12~c~vanacamp_events.event_type~text not null
12~c~vanacamp_events.payload~jsonb not null
12~c~vanacamp_events.created_at~timestamp with time zone not null
12~c~vanacamp_players.id~uuid not null
12~c~vanacamp_players.session_id~uuid not null
12~c~vanacamp_players.display_name~text not null
12~c~vanacamp_players.role~text
12~c~vanacamp_players.is_mayor~boolean not null
12~c~vanacamp_players.is_alive~boolean not null
12~c~vanacamp_players.eliminated_on_day~integer
12~c~vanacamp_players.eliminated_by~text
12~c~vanacamp_players.joined_at~timestamp with time zone not null
12~c~vanacamp_players_public.id~uuid
12~c~vanacamp_players_public.session_id~uuid
12~c~vanacamp_players_public.user_id~uuid
12~c~vanacamp_players_public.display_name~text
12~c~vanacamp_players_public.is_mayor~boolean
12~c~vanacamp_players_public.is_alive~boolean
12~c~vanacamp_players_public.eliminated_on_day~integer
12~c~vanacamp_players_public.eliminated_by~text
12~c~vanacamp_players_public.joined_at~timestamp with time zone
12~c~vanacamp_sessions.id~uuid not null
12~c~vanacamp_sessions.host_id~uuid not null
12~c~vanacamp_sessions.code~text not null
12~c~vanacamp_sessions.status~text not null
12~c~vanacamp_sessions.phase_started_at~timestamp with time zone
12~c~vanacamp_sessions.phase_ends_at~timestamp with time zone
12~c~vanacamp_sessions.phase_paused_at~timestamp with time zone
12~c~vanacamp_sessions.day_number~integer not null
12~c~vanacamp_sessions.chat_mode~text not null
12~c~vanacamp_sessions.mayor_mode~text not null
12~c~vanacamp_sessions.role_assignment_mode~text not null
12~c~vanacamp_sessions.config_json~jsonb not null
12~c~vanacamp_sessions.winner_side~text
12~c~vanacamp_sessions.rewards_awarded~boolean not null
12~c~vanacamp_sessions.created_at~timestamp with time zone not null
12~c~vanacamp_sessions.ended_at~timestamp with time zone
12~o~vanacamp_sessions.id~e1a04616
12~o~vanacamp_sessions.status~f1be8d47
12~o~vanacamp_sessions.day_number~cfcd2084
12~o~vanacamp_sessions.chat_mode~345adb51
12~o~vanacamp_sessions.mayor_mode~4e33c292
12~o~vanacamp_sessions.role_assignment_mode~549abff2
12~o~vanacamp_sessions.config_json~d545307a
12~o~vanacamp_sessions.rewards_awarded~68934a3e
12~o~vanacamp_sessions.created_at~97bc592b
12~o~vanacamp_players.id~e1a04616
12~o~vanacamp_players.is_mayor~68934a3e
12~o~vanacamp_players.is_alive~b326b506
12~o~vanacamp_players.joined_at~97bc592b
12~o~vanacamp_night_actions.id~e1a04616
12~o~vanacamp_night_actions.created_at~97bc592b
12~o~vanacamp_votes.id~e1a04616
12~o~vanacamp_votes.created_at~97bc592b
12~o~vanacamp_messages.id~e1a04616
12~o~vanacamp_messages.created_at~97bc592b
12~o~vanacamp_events.id~e1a04616
12~o~vanacamp_events.day_number~cfcd2084
12~o~vanacamp_events.payload~d545307a
12~o~vanacamp_events.created_at~97bc592b
12~f~vanacamp_is_infiltrator(uuid)~305d4557
12~f~vanacamp_get_my_role(uuid)~468eb1d3
12~f~vanacamp_is_host(uuid)~90a07e66
12~f~vanacamp_is_dead_player(uuid)~a236e0e8
12~x~vanacamp_is_infiltrator(uuid)~anon,authenticated,service_role
12~x~vanacamp_get_my_role(uuid)~anon,authenticated,service_role
12~x~vanacamp_is_host(uuid)~anon,authenticated,service_role
12~x~vanacamp_is_dead_player(uuid)~anon,authenticated,service_role
12~g~vanacamp_night_actions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
12~g~vanacamp_votes~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
12~g~vanacamp_messages~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
12~g~vanacamp_events~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
12~g~vanacamp_players~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
12~g~vanacamp_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
12~i~vanacamp_events_session_idx~be79d94b
12~i~vanacamp_sessions_status_idx~33170074
12~i~vanacamp_votes_session_day_idx~58615c0f
12~i~vanacamp_sessions_code_idx~bce30c8b
12~i~vanacamp_night_actions_session_day_idx~d6b04f29
12~i~vanacamp_messages_session_channel_idx~81b93ce2
12~i~vanacamp_players_session_idx~8bf6c755
12~s~vanacamp_night_actions.vanacamp_night_actions_phase_check~9fb74b34
12~s~vanacamp_night_actions.vanacamp_night_actions_pkey~90276e02
12~s~vanacamp_night_actions.vanacamp_night_actions_session_id_day_number_phase_actor_pl_key~8540d2c5
12~s~vanacamp_night_actions.vanacamp_night_actions_session_id_fkey~b35b5c7b
12~s~vanacamp_night_actions.vanacamp_night_actions_actor_player_id_fkey~4f793a1f
12~s~vanacamp_night_actions.vanacamp_night_actions_target_player_id_fkey~29af9b18
12~s~vanacamp_votes.vanacamp_votes_vote_type_check~e03e5c03
12~s~vanacamp_votes.vanacamp_votes_pkey~90276e02
12~s~vanacamp_votes.vanacamp_votes_session_id_day_number_vote_type_voter_player_key~0e1e1ea1
12~s~vanacamp_votes.vanacamp_votes_session_id_fkey~b35b5c7b
12~s~vanacamp_votes.vanacamp_votes_voter_player_id_fkey~f92bfa1e
12~s~vanacamp_votes.vanacamp_votes_target_player_id_fkey~29af9b18
12~s~vanacamp_messages.vanacamp_messages_channel_check~b1153ba3
12~s~vanacamp_messages.vanacamp_messages_pkey~90276e02
12~s~vanacamp_messages.vanacamp_messages_session_id_fkey~b35b5c7b
12~s~vanacamp_messages.vanacamp_messages_sender_player_id_fkey~d69b1f7c
12~s~vanacamp_events.vanacamp_events_pkey~90276e02
12~s~vanacamp_events.vanacamp_events_session_id_fkey~b35b5c7b
12~s~vanacamp_players.vanacamp_players_role_check~584a0ea2
12~s~vanacamp_players.vanacamp_players_eliminated_by_check~9885f223
12~s~vanacamp_players.vanacamp_players_pkey~90276e02
12~s~vanacamp_players.vanacamp_players_session_id_fkey~b35b5c7b
12~s~vanacamp_players.vanacamp_players_user_id_fkey~2b5aabff
12~s~vanacamp_sessions.vanacamp_sessions_status_check~fdf2a80a
12~s~vanacamp_sessions.vanacamp_sessions_chat_mode_check~d5346028
12~s~vanacamp_sessions.vanacamp_sessions_mayor_mode_check~7e4b757b
12~s~vanacamp_sessions.vanacamp_sessions_role_assignment_mode_check~5363f979
12~s~vanacamp_sessions.vanacamp_sessions_winner_side_check~2e844317
12~s~vanacamp_sessions.vanacamp_sessions_pkey~90276e02
12~s~vanacamp_sessions.vanacamp_sessions_code_key~856fb44e
12~s~vanacamp_sessions.vanacamp_sessions_host_id_fkey~f2fdeebd
12~p~public.vanacamp_sessions.vanacamp_sessions_select~04e51bc3
12~p~public.vanacamp_sessions.vanacamp_sessions_insert~9eb85c90
12~p~public.vanacamp_sessions.vanacamp_sessions_update~3b227de2
12~p~public.vanacamp_sessions.vanacamp_sessions_delete~26e3847c
12~p~public.vanacamp_players.vanacamp_players_update_host~92844737
12~p~public.vanacamp_night_actions.vanacamp_night_actions_select_own~37fb84dc
12~p~public.vanacamp_votes.vanacamp_votes_select_all_in_session~0666d198
12~p~public.vanacamp_messages.vanacamp_messages_select_by_channel~88e23b6d
12~p~public.vanacamp_events.vanacamp_events_insert_host~a96d9804
12~m~vanacamp_sessions~
12~m~vanacamp_votes~
12~m~vanacamp_messages~
12~m~vanacamp_events~
13~v~vanacamp_players_public~
13~d~vanacamp_players_public~d891fb20
13~c~vanacamp_players.user_id~uuid
13~c~vanacamp_players.is_bot~boolean not null
13~c~vanacamp_players_public.is_bot~boolean
13~c~vanacamp_sessions.is_test_session~boolean not null
13~o~vanacamp_sessions.is_test_session~68934a3e
13~o~vanacamp_players.is_bot~68934a3e
13~f~vanacamp_check_bot_in_test_session()~109ff732
13~x~vanacamp_check_bot_in_test_session()~anon,authenticated,service_role
13~k~public.vanacamp_players.vanacamp_check_bot_trigger~vanacamp_check_bot_in_test_session:23:O
13~i~vanacamp_players_session_user_unique~260b4903
14~t~surveys~
14~t~survey_options~
14~t~survey_responses~
14~r~surveys~true
14~r~survey_options~true
14~r~survey_responses~true
14~c~surveys.id~uuid not null
14~c~surveys.question~text not null
14~c~surveys.description~text
14~c~surveys.created_by_user_id~uuid
14~c~surveys.deadline~timestamp with time zone not null
14~c~surveys.show_results_live~boolean not null
14~c~surveys.is_definitive~boolean not null
14~c~surveys.finalized_at~timestamp with time zone
14~c~surveys.created_at~timestamp with time zone not null
14~c~survey_options.id~uuid not null
14~c~survey_options.survey_id~uuid not null
14~c~survey_options.label~text not null
14~c~survey_options.xp_reward~integer not null
14~c~survey_options.gold_reward~integer not null
14~c~survey_options.position~integer not null
14~c~survey_responses.id~uuid not null
14~c~survey_responses.survey_id~uuid not null
14~c~survey_responses.user_id~uuid not null
14~c~survey_responses.option_id~uuid not null
14~c~survey_responses.created_at~timestamp with time zone not null
14~o~surveys.id~bf35f775
14~o~surveys.show_results_live~68934a3e
14~o~surveys.is_definitive~b326b506
14~o~surveys.created_at~97bc592b
14~o~survey_options.id~bf35f775
14~o~survey_options.xp_reward~cfcd2084
14~o~survey_options.gold_reward~cfcd2084
14~o~survey_options.position~cfcd2084
14~o~survey_responses.id~bf35f775
14~o~survey_responses.created_at~97bc592b
14~f~award_survey_response_points()~9918df10
14~x~award_survey_response_points()~anon,authenticated,service_role
14~g~surveys~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
14~g~survey_options~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
14~g~survey_responses~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
14~k~public.survey_responses.on_survey_response_insert~award_survey_response_points:5:O
14~i~survey_responses_survey_id_idx~ef6b6f08
14~i~survey_options_survey_id_idx~94d97d12
14~s~surveys.surveys_pkey~90276e02
14~s~surveys.surveys_created_by_user_id_fkey~470a4d4d
14~s~survey_options.survey_options_pkey~90276e02
14~s~survey_options.survey_options_survey_id_fkey~d9fe8cd6
14~s~survey_responses.survey_responses_pkey~90276e02
14~s~survey_responses.survey_responses_survey_id_user_id_key~2fa5ab70
14~s~survey_responses.survey_responses_survey_id_fkey~d9fe8cd6
14~s~survey_responses.survey_responses_user_id_fkey~2b5aabff
14~s~survey_responses.survey_responses_option_id_fkey~f1b84bb5
14~p~public.surveys.Coordinators delete surveys~f3593aa5
14~p~public.surveys.Coordinators update surveys~9096c89a
14~p~public.surveys.Coordinators insert surveys~f5b4c215
14~p~public.survey_options.Coordinators manage options~bf3f3408
14~p~public.survey_responses.View own or post-deadline responses~bb73c653
14~p~public.survey_responses.Coordinators delete responses~f3593aa5
15~t~vanawords_words~
15~t~vanawords_guesses~
15~t~vanawords_turns~
15~t~vanawords_players~
15~t~vanawords_sessions~
15~r~vanawords_words~true
15~r~vanawords_guesses~true
15~r~vanawords_turns~true
15~r~vanawords_players~true
15~r~vanawords_sessions~true
15~c~vanawords_words.id~uuid not null
15~c~vanawords_words.session_id~uuid not null
15~c~vanawords_words.word~text not null
15~c~vanawords_words.team~text not null
15~c~vanawords_words.grid_pos~integer not null
15~c~vanawords_words.is_revealed~boolean not null
15~c~vanawords_words.revealed_at~timestamp with time zone
15~c~vanawords_guesses.id~uuid not null
15~c~vanawords_guesses.session_id~uuid not null
15~c~vanawords_guesses.word_id~uuid not null
15~c~vanawords_guesses.player_id~uuid not null
15~c~vanawords_guesses.created_at~timestamp with time zone not null
15~c~vanawords_turns.id~uuid not null
15~c~vanawords_turns.session_id~uuid not null
15~c~vanawords_turns.team~text not null
15~c~vanawords_turns.hint_word~text
15~c~vanawords_turns.hint_number~integer
15~c~vanawords_turns.words_revealed~jsonb not null
15~c~vanawords_turns.end_reason~text
15~c~vanawords_turns.turn_order~integer not null
15~c~vanawords_turns.created_at~timestamp with time zone not null
15~c~vanawords_players.id~uuid not null
15~c~vanawords_players.session_id~uuid not null
15~c~vanawords_players.user_id~uuid
15~c~vanawords_players.display_name~text not null
15~c~vanawords_players.avatar_url~text
15~c~vanawords_players.section~text
15~c~vanawords_players.team~text
15~c~vanawords_players.is_arauto~boolean not null
15~c~vanawords_players.is_bot~boolean not null
15~c~vanawords_players.joined_at~timestamp with time zone not null
15~c~vanawords_sessions.id~uuid not null
15~c~vanawords_sessions.host_id~uuid not null
15~c~vanawords_sessions.code~text not null
15~c~vanawords_sessions.status~text not null
15~c~vanawords_sessions.current_team~text
15~c~vanawords_sessions.current_phase~text
15~c~vanawords_sessions.current_hint~text
15~c~vanawords_sessions.current_hint_number~integer
15~c~vanawords_sessions.guesses_remaining~integer
15~c~vanawords_sessions.winner_team~text
15~c~vanawords_sessions.win_reason~text
15~c~vanawords_sessions.board_version~integer not null
15~c~vanawords_sessions.is_test_session~boolean not null
15~c~vanawords_sessions.rewards_awarded~boolean not null
15~c~vanawords_sessions.created_at~timestamp with time zone not null
15~c~vanawords_sessions.started_at~timestamp with time zone
15~c~vanawords_sessions.ended_at~timestamp with time zone
15~o~vanawords_sessions.id~e1a04616
15~o~vanawords_sessions.status~f1be8d47
15~o~vanawords_sessions.guesses_remaining~cfcd2084
15~o~vanawords_sessions.board_version~cfcd2084
15~o~vanawords_sessions.is_test_session~68934a3e
15~o~vanawords_sessions.rewards_awarded~68934a3e
15~o~vanawords_sessions.created_at~97bc592b
15~o~vanawords_players.id~e1a04616
15~o~vanawords_players.is_arauto~68934a3e
15~o~vanawords_players.is_bot~68934a3e
15~o~vanawords_players.joined_at~97bc592b
15~o~vanawords_words.id~e1a04616
15~o~vanawords_words.is_revealed~68934a3e
15~o~vanawords_guesses.id~e1a04616
15~o~vanawords_guesses.created_at~97bc592b
15~o~vanawords_turns.id~e1a04616
15~o~vanawords_turns.words_revealed~9613c3fc
15~o~vanawords_turns.created_at~97bc592b
15~f~vanawords_check_bot()~90d53a1d
15~f~get_vanawords_with_teams(uuid)~0fb254bd
15~f~get_vanawords_bot(uuid,uuid)~0e25d2a5
15~x~vanawords_check_bot()~anon,authenticated,service_role
15~x~get_vanawords_with_teams(uuid)~anon,authenticated,service_role
15~x~get_vanawords_bot(uuid,uuid)~anon,authenticated,service_role
15~g~vanawords_words~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
15~g~vanawords_guesses~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
15~g~vanawords_turns~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
15~g~vanawords_players~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
15~g~vanawords_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
15~k~public.vanawords_players.vanawords_bot_check~vanawords_check_bot:23:O
15~i~vanawords_players_session_user_unique~d72323fc
15~s~vanawords_words.vanawords_words_team_check~3bd29814
15~s~vanawords_words.vanawords_words_grid_pos_check~94e8975c
15~s~vanawords_words.vanawords_words_pkey~90276e02
15~s~vanawords_words.vanawords_words_session_id_grid_pos_key~72642fec
15~s~vanawords_words.vanawords_words_session_id_fkey~621e9af2
15~s~vanawords_guesses.vanawords_guesses_pkey~90276e02
15~s~vanawords_guesses.vanawords_guesses_word_id_player_id_key~c174b3d3
15~s~vanawords_guesses.vanawords_guesses_session_id_fkey~621e9af2
15~s~vanawords_guesses.vanawords_guesses_word_id_fkey~085f5625
15~s~vanawords_guesses.vanawords_guesses_player_id_fkey~27be20b9
15~s~vanawords_turns.vanawords_turns_team_check~633f3e7a
15~s~vanawords_turns.vanawords_turns_end_reason_check~86a9de46
15~s~vanawords_turns.vanawords_turns_pkey~90276e02
15~s~vanawords_turns.vanawords_turns_session_id_fkey~621e9af2
15~s~vanawords_players.vanawords_players_team_check~633f3e7a
15~s~vanawords_players.vanawords_players_pkey~90276e02
15~s~vanawords_players.vanawords_players_session_id_fkey~621e9af2
15~s~vanawords_players.vanawords_players_user_id_fkey~2b5aabff
15~s~vanawords_sessions.vanawords_sessions_status_check~2bb12127
15~s~vanawords_sessions.vanawords_sessions_current_team_check~5f47d23d
15~s~vanawords_sessions.vanawords_sessions_current_phase_check~7efc87cd
15~s~vanawords_sessions.vanawords_sessions_winner_team_check~eda22468
15~s~vanawords_sessions.vanawords_sessions_win_reason_check~5702d553
15~s~vanawords_sessions.vanawords_sessions_pkey~90276e02
15~s~vanawords_sessions.vanawords_sessions_code_key~856fb44e
15~s~vanawords_sessions.vanawords_sessions_host_id_fkey~f2fdeebd
15~p~public.vanawords_sessions.vw_sessions_read~04e51bc3
15~p~public.vanawords_sessions.vw_sessions_insert~ba84bc4d
15~p~public.vanawords_sessions.vw_sessions_update~adbd52d4
15~p~public.vanawords_players.vw_players_read~04e51bc3
15~p~public.vanawords_players.vw_players_insert~1e3ac37e
15~p~public.vanawords_players.vw_players_update~e84905a8
15~p~public.vanawords_players.vw_players_delete~b9ffa816
15~p~public.vanawords_words.vw_words_host_read~5bc3ed74
15~p~public.vanawords_words.vw_words_host_insert~06a4845c
15~p~public.vanawords_words.vw_words_host_update~e84905a8
15~p~public.vanawords_guesses.vw_guesses_read~04e51bc3
15~p~public.vanawords_guesses.vw_guesses_insert~5ec473dd
15~p~public.vanawords_guesses.vw_guesses_delete~e3761352
15~p~public.vanawords_turns.vw_turns_read~04e51bc3
15~p~public.vanawords_turns.vw_turns_insert~06a4845c
15~p~public.vanawords_turns.vw_turns_update~e84905a8
15~m~vanawords_sessions~
15~m~vanawords_players~
15~m~vanawords_guesses~
15~m~vanawords_turns~
16~t~vanawords_word_bank~
16~r~vanawords_word_bank~true
16~c~vanawords_word_bank.id~uuid not null
16~c~vanawords_word_bank.word~text not null
16~c~vanawords_word_bank.created_by~uuid
16~c~vanawords_word_bank.created_at~timestamp with time zone not null
16~o~vanawords_word_bank.id~e1a04616
16~o~vanawords_word_bank.created_at~97bc592b
16~g~vanawords_word_bank~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
16~s~vanawords_word_bank.vanawords_word_bank_pkey~90276e02
16~s~vanawords_word_bank.vanawords_word_bank_word_unique~a8eda2ba
16~s~vanawords_word_bank.vanawords_word_bank_created_by_fkey~c4a76d59
16~p~public.vanawords_word_bank.vw_word_bank_read~04e51bc3
16~p~public.vanawords_word_bank.vw_word_bank_insert~e9b71915
16~p~public.vanawords_word_bank.vw_word_bank_delete~1c6e56aa
17~y~vanawords_guesses~f
17~y~vanawords_turns~f
17~y~vanawords_players~f
18~c~surveys.opened_at~timestamp with time zone
18~c~surveys.hide_rewards~boolean not null
18~o~surveys.opened_at~97bc592b
18~o~surveys.hide_rewards~68934a3e
18~f~get_survey_embed(uuid)~a755d97c
18~x~get_survey_embed(uuid)~anon,authenticated,service_role
18~p~public.surveys.View visible surveys~6f763567
18~p~public.survey_options.View options of visible surveys~16878c5c
18~p~public.survey_responses.Vote while open~726ee8ff
18~p~public.survey_responses.Change vote while non-definitive open~148b1dea
19~c~vana_quest_questions.explanation~text
20~c~vana_quest_participants.rewards_skipped~boolean not null
20~o~vana_quest_participants.rewards_skipped~68934a3e
20~p~public.vana_quest_participants.vana_quest_participants_delete~14c093b9
20~y~vana_quest_participants~f
21~c~points_log.event_id~uuid
21~i~idx_points_log_event_id~6c88eebf
22~c~profiles.helper_role~app_role
22~c~profiles.helper_section~app_section
22~f~get_my_real_role()~7b4a8fa8
22~f~get_my_role()~f6056859
22~f~get_my_leadership_section()~79bda866
22~x~get_my_real_role()~anon,authenticated,service_role
22~x~get_my_role()~anon,authenticated,service_role
22~x~get_my_leadership_section()~anon,authenticated,service_role
22~k~public.profiles.trg_protect_role_columns~protect_role_columns:19:O
23~c~events.end_at~timestamp with time zone
25~f~get_vanawords_public(uuid)~c314e6b5~6b3715c1@15
25~x~get_vanawords_public(uuid)~anon,authenticated,service_role
26~c~vanawords_players.swap_requested~boolean not null
26~o~vanawords_players.swap_requested~68934a3e
27~c~vanawords_players.arauto_response~text not null
27~c~vanawords_sessions.arauto_reveal_a~text not null
27~c~vanawords_sessions.arauto_reveal_b~text not null
27~o~vanawords_sessions.arauto_reveal_a~a9c36f4d
27~o~vanawords_sessions.arauto_reveal_b~a9c36f4d
27~o~vanawords_players.arauto_response~d1dfad06
27~s~vanawords_players.vanawords_players_arauto_response_check~f5c7adac
27~s~vanawords_sessions.vanawords_sessions_arauto_reveal_a_check~ed3b6f68
27~s~vanawords_sessions.vanawords_sessions_arauto_reveal_b_check~5b32e9ee
28~p~public.vanawords_sessions.vw_sessions_read_anon~effe01f0
28~p~public.vanawords_players.vw_players_read_anon~effe01f0
28~p~public.vanawords_guesses.vw_guesses_read_anon~effe01f0
29~v~digital_key_stock~
29~t~store_settings~
29~r~store_settings~true
29~d~digital_key_stock~4baaa5db
29~c~digital_key_stock.product_id~uuid
29~c~digital_key_stock.available~integer
29~c~store_products.price~integer not null
29~c~store_products.price_eur~numeric(10,2) not null
29~c~store_products.max_discount_percent~integer not null
29~c~store_settings.id~boolean not null
29~c~store_settings.base_gold_per_euro~numeric not null
29~c~store_settings.reference_total_gold~numeric not null
29~c~store_settings.min_rate_multiplier~numeric not null
29~c~store_settings.max_rate_multiplier~numeric not null
29~c~store_settings.updated_at~timestamp with time zone
29~c~store_purchases.user_id~uuid
29~c~store_purchases.buyer_name~text
29~c~store_purchases.price_eur~numeric(10,2) not null
29~c~store_purchases.discount_eur~numeric(10,2) not null
29~c~store_purchases.amount_due_eur~numeric(10,2) not null
29~c~store_purchases.gold_spent~integer not null
29~c~store_purchases.gold_rate~numeric
29~c~store_purchases.paid_at~timestamp with time zone
29~c~store_purchases.delivered_at~timestamp with time zone
29~o~store_products.price_eur~cfcd2084
29~o~store_products.max_discount_percent~cfcd2084
29~o~store_products.price~cfcd2084
29~o~store_purchases.price_eur~cfcd2084
29~o~store_purchases.discount_eur~cfcd2084
29~o~store_purchases.amount_due_eur~cfcd2084
29~o~store_purchases.gold_spent~cfcd2084
29~o~store_settings.id~b326b506
29~o~store_settings.base_gold_per_euro~f899139d
29~o~store_settings.reference_total_gold~b7a78274
29~o~store_settings.min_rate_multiplier~e4da3b7f
29~o~store_settings.max_rate_multiplier~eccbc87e
29~o~store_settings.updated_at~97bc592b
29~g~digital_key_stock~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
29~g~store_settings~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
29~q~store_products.price_eur~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
29~q~store_products.max_discount_percent~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
29~s~store_products.store_products_price_eur_check~5947c0fc
29~s~store_products.store_products_max_discount_check~37d4116d
29~s~store_settings.store_settings_id_check~ba6abf74
29~s~store_settings.store_settings_base_gold_per_euro_check~2bf878d8
29~s~store_settings.store_settings_reference_total_gold_check~cef00116
29~s~store_settings.store_settings_min_rate_multiplier_check~4a9d790e
29~s~store_settings.store_settings_max_rate_multiplier_check~ec1b9b0e
29~s~store_settings.store_settings_pkey~90276e02
29~s~store_purchases.store_purchases_buyer_check~7ddf5ba8
29~p~public.store_settings.Anyone can read store settings~6d8ccb49
31~t~vana_codigo_sessions~
31~r~vana_codigo_sessions~true
31~c~vana_codigo_sessions.id~uuid not null
31~c~vana_codigo_sessions.user_id~uuid not null
31~c~vana_codigo_sessions.mode~text not null
31~c~vana_codigo_sessions.code_type~text not null
31~c~vana_codigo_sessions.secret_text~text not null
31~c~vana_codigo_sessions.attempts~text[] not null
31~c~vana_codigo_sessions.revealed_indices~integer[] not null
31~c~vana_codigo_sessions.is_finished~boolean not null
31~c~vana_codigo_sessions.is_won~boolean not null
31~c~vana_codigo_sessions.created_at~timestamp with time zone not null
31~c~vana_codigo_sessions.updated_at~timestamp with time zone not null
31~o~vana_codigo_sessions.id~bf35f775
31~o~vana_codigo_sessions.attempts~d545307a
31~o~vana_codigo_sessions.revealed_indices~d545307a
31~o~vana_codigo_sessions.is_finished~68934a3e
31~o~vana_codigo_sessions.is_won~68934a3e
31~o~vana_codigo_sessions.created_at~97bc592b
31~o~vana_codigo_sessions.updated_at~97bc592b
31~f~vana_codigo_day_start()~3f21257a
31~x~vana_codigo_day_start()~anon,authenticated,service_role
31~g~vana_codigo_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
31~i~idx_vana_codigo_sessions_user~e1631800
31~s~vana_codigo_sessions.vana_codigo_sessions_mode_check~5fe81c51
31~s~vana_codigo_sessions.vana_codigo_sessions_code_type_check~fd3e5c0a
31~s~vana_codigo_sessions.vana_codigo_sessions_pkey~90276e02
31~s~vana_codigo_sessions.vana_codigo_sessions_user_id_mode_key~f51257ab
31~s~vana_codigo_sessions.vana_codigo_sessions_user_id_fkey~2b5aabff
31~p~public.vana_codigo_sessions.vana_codigo_sessions_select~31e1ca63
31~p~public.vana_codigo_sessions.vana_codigo_sessions_insert~b191169f
31~p~public.vana_codigo_sessions.vana_codigo_sessions_update~5d7f8e8b
32~t~vanasketch_rounds~
32~t~vanasketch_players~
32~t~vanasketch_strokes~
32~t~vanasketch_guesses~
32~t~vanasketch_sessions~
32~r~vanasketch_rounds~true
32~r~vanasketch_players~true
32~r~vanasketch_strokes~true
32~r~vanasketch_guesses~true
32~r~vanasketch_sessions~true
32~c~vanasketch_rounds.id~uuid not null
32~c~vanasketch_rounds.session_id~uuid not null
32~c~vanasketch_rounds.round_number~integer not null
32~c~vanasketch_rounds.drawer_player_id~uuid not null
32~c~vanasketch_rounds.word_options~jsonb not null
32~c~vanasketch_rounds.word~text
32~c~vanasketch_rounds.end_reason~text
32~c~vanasketch_rounds.started_at~timestamp with time zone
32~c~vanasketch_rounds.ended_at~timestamp with time zone
32~c~vanasketch_rounds.created_at~timestamp with time zone not null
32~c~vanasketch_players.id~uuid not null
32~c~vanasketch_players.session_id~uuid not null
32~c~vanasketch_players.display_name~text not null
32~c~vanasketch_players.avatar_url~text
32~c~vanasketch_players.section~text
32~c~vanasketch_players.score~integer not null
32~c~vanasketch_players.draw_order~integer
32~c~vanasketch_players.joined_at~timestamp with time zone not null
32~c~vanasketch_strokes.id~uuid not null
32~c~vanasketch_strokes.session_id~uuid not null
32~c~vanasketch_strokes.round_number~integer not null
32~c~vanasketch_strokes.seq~integer not null
32~c~vanasketch_strokes.color~text not null
32~c~vanasketch_strokes.size~integer not null
32~c~vanasketch_strokes.points~jsonb not null
32~c~vanasketch_strokes.created_at~timestamp with time zone not null
32~c~vanasketch_guesses.id~uuid not null
32~c~vanasketch_guesses.session_id~uuid not null
32~c~vanasketch_guesses.round_number~integer not null
32~c~vanasketch_guesses.player_id~uuid not null
32~c~vanasketch_guesses.guess_text~text
32~c~vanasketch_guesses.is_correct~boolean not null
32~c~vanasketch_guesses.points~integer not null
32~c~vanasketch_guesses.created_at~timestamp with time zone not null
32~c~vanasketch_sessions.id~uuid not null
32~c~vanasketch_sessions.host_id~uuid not null
32~c~vanasketch_sessions.code~text not null
32~c~vanasketch_sessions.status~text not null
32~c~vanasketch_sessions.phase~text
32~c~vanasketch_sessions.round_number~integer not null
32~c~vanasketch_sessions.total_rounds~integer not null
32~c~vanasketch_sessions.rounds_per_player~integer not null
32~c~vanasketch_sessions.draw_seconds~integer not null
32~c~vanasketch_sessions.drawer_player_id~uuid
32~c~vanasketch_sessions.word_masked~text
32~c~vanasketch_sessions.revealed_word~text
32~c~vanasketch_sessions.round_ends_at~timestamp with time zone
32~c~vanasketch_sessions.canvas_version~integer not null
32~c~vanasketch_sessions.rewards_awarded~boolean not null
32~c~vanasketch_sessions.created_at~timestamp with time zone not null
32~c~vanasketch_sessions.started_at~timestamp with time zone
32~c~vanasketch_sessions.ended_at~timestamp with time zone
32~o~vanasketch_sessions.id~e1a04616
32~o~vanasketch_sessions.status~f1be8d47
32~o~vanasketch_sessions.round_number~cfcd2084
32~o~vanasketch_sessions.total_rounds~cfcd2084
32~o~vanasketch_sessions.rounds_per_player~c4ca4238
32~o~vanasketch_sessions.draw_seconds~8613985e
32~o~vanasketch_sessions.canvas_version~cfcd2084
32~o~vanasketch_sessions.rewards_awarded~68934a3e
32~o~vanasketch_sessions.created_at~97bc592b
32~o~vanasketch_players.id~e1a04616
32~o~vanasketch_players.score~cfcd2084
32~o~vanasketch_players.joined_at~97bc592b
32~o~vanasketch_rounds.id~e1a04616
32~o~vanasketch_rounds.word_options~9613c3fc
32~o~vanasketch_rounds.created_at~97bc592b
32~o~vanasketch_strokes.seq~cfcd2084
32~o~vanasketch_strokes.color~cf643241
32~o~vanasketch_strokes.size~a87ff679
32~o~vanasketch_strokes.points~9613c3fc
32~o~vanasketch_strokes.created_at~97bc592b
32~o~vanasketch_guesses.id~e1a04616
32~o~vanasketch_guesses.is_correct~68934a3e
32~o~vanasketch_guesses.points~cfcd2084
32~o~vanasketch_guesses.created_at~97bc592b
32~g~vanasketch_rounds~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
32~g~vanasketch_players~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
32~g~vanasketch_strokes~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
32~g~vanasketch_guesses~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
32~g~vanasketch_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
32~i~vanasketch_strokes_session_round~2e0c23d9
32~i~vanasketch_guesses_session_round~e4b5d262
32~s~vanasketch_rounds.vanasketch_rounds_end_reason_check~1bb37270
32~s~vanasketch_rounds.vanasketch_rounds_pkey~90276e02
32~s~vanasketch_rounds.vanasketch_rounds_session_id_round_number_key~a2e4ff15
32~s~vanasketch_rounds.vanasketch_rounds_session_id_fkey~d255cc6e
32~s~vanasketch_rounds.vanasketch_rounds_drawer_player_id_fkey~873a5a0b
32~s~vanasketch_players.vanasketch_players_pkey~90276e02
32~s~vanasketch_players.vanasketch_players_session_id_user_id_key~feada189
32~s~vanasketch_players.vanasketch_players_session_id_fkey~d255cc6e
32~s~vanasketch_players.vanasketch_players_user_id_fkey~2b5aabff
32~s~vanasketch_strokes.vanasketch_strokes_pkey~90276e02
32~s~vanasketch_strokes.vanasketch_strokes_session_id_fkey~d255cc6e
32~s~vanasketch_guesses.vanasketch_guesses_pkey~90276e02
32~s~vanasketch_guesses.vanasketch_guesses_session_id_fkey~d255cc6e
32~s~vanasketch_guesses.vanasketch_guesses_player_id_fkey~66ec5296
32~s~vanasketch_sessions.vanasketch_sessions_drawer_fk~f02f522a
32~s~vanasketch_sessions.vanasketch_sessions_status_check~71a2bd83
32~s~vanasketch_sessions.vanasketch_sessions_rounds_per_player_check~ac4aee9b
32~s~vanasketch_sessions.vanasketch_sessions_draw_seconds_check~5f8da188
32~s~vanasketch_sessions.vanasketch_sessions_pkey~90276e02
32~s~vanasketch_sessions.vanasketch_sessions_code_key~856fb44e
32~s~vanasketch_sessions.vanasketch_sessions_host_id_fkey~f2fdeebd
32~p~public.vanasketch_sessions.vs_sessions_read~6d8ccb49
32~p~public.vanasketch_sessions.vs_sessions_insert~ba84bc4d
32~p~public.vanasketch_sessions.vs_sessions_update~adbd52d4
32~p~public.vanasketch_players.vs_players_read~6d8ccb49
32~p~public.vanasketch_players.vs_players_insert~b577b448
32~p~public.vanasketch_players.vs_players_update~076bba5c
32~p~public.vanasketch_players.vs_players_delete~20405ac2
32~p~public.vanasketch_rounds.vs_rounds_host_read~6adb3e5f
32~p~public.vanasketch_strokes.vs_strokes_read~6d8ccb49
32~p~public.vanasketch_strokes.vs_strokes_insert~34ea5e2c
32~p~public.vanasketch_strokes.vs_strokes_delete~dae6b02a
32~p~public.vanasketch_guesses.vs_guesses_read~6d8ccb49
32~m~vanasketch_sessions~
32~m~vanasketch_players~
32~m~vanasketch_strokes~
32~m~vanasketch_guesses~
32~y~vanasketch_players~f
32~y~vanasketch_strokes~f
32~y~vanasketch_guesses~f
33~c~vanasketch_players.user_id~uuid
33~c~vanasketch_players.is_bot~boolean not null
33~c~vanasketch_sessions.is_test_session~boolean not null
33~o~vanasketch_sessions.is_test_session~68934a3e
33~o~vanasketch_players.is_bot~68934a3e
33~f~vanasketch_check_bot()~5d00cf5c
33~f~get_vanasketch_bot(uuid,uuid)~1517f5fb
33~x~vanasketch_check_bot()~anon,authenticated,service_role
33~x~get_vanasketch_bot(uuid,uuid)~anon,authenticated,service_role
33~k~public.vanasketch_players.vanasketch_bot_check~vanasketch_check_bot:23:O
34~t~vanatrilha_questions~
34~t~vanatrilha_daily_runs~
34~t~vanatrilha_station_progress~
34~r~vanatrilha_questions~true
34~r~vanatrilha_daily_runs~true
34~r~vanatrilha_station_progress~true
34~c~vanatrilha_questions.id~uuid not null
34~c~vanatrilha_questions.station~smallint not null
34~c~vanatrilha_questions.category~text not null
34~c~vanatrilha_questions.difficulty~text not null
34~c~vanatrilha_questions.prompt~text not null
34~c~vanatrilha_questions.options~jsonb not null
34~c~vanatrilha_questions.correct_index~smallint not null
34~c~vanatrilha_questions.reference~text
34~c~vanatrilha_questions.explanation~text not null
34~c~vanatrilha_questions.is_active~boolean not null
34~c~vanatrilha_questions.created_by~uuid
34~c~vanatrilha_questions.created_at~timestamp with time zone not null
34~c~vanatrilha_questions.updated_at~timestamp with time zone not null
34~c~vanatrilha_daily_runs.id~uuid not null
34~c~vanatrilha_daily_runs.user_id~uuid not null
34~c~vanatrilha_daily_runs.run_date~date not null
34~c~vanatrilha_daily_runs.station~smallint not null
34~c~vanatrilha_daily_runs.question_ids~uuid[] not null
34~c~vanatrilha_daily_runs.reserve_ids~uuid[] not null
34~c~vanatrilha_daily_runs.current_question_id~uuid
34~c~vanatrilha_daily_runs.bonus_question_id~uuid
34~c~vanatrilha_daily_runs.bonus_pending~boolean not null
34~c~vanatrilha_daily_runs.current_index~smallint not null
34~c~vanatrilha_daily_runs.position~smallint not null
34~c~vanatrilha_daily_runs.lives~smallint not null
34~c~vanatrilha_daily_runs.correct_count~smallint not null
34~c~vanatrilha_daily_runs.mistakes~smallint not null
34~c~vanatrilha_daily_runs.turn~smallint not null
34~c~vanatrilha_daily_runs.immune_next_error~boolean not null
34~c~vanatrilha_daily_runs.bonus_gold~smallint not null
34~c~vanatrilha_daily_runs.answers~jsonb not null
34~c~vanatrilha_daily_runs.status~text not null
34~c~vanatrilha_daily_runs.rewards_awarded~boolean not null
34~c~vanatrilha_daily_runs.started_at~timestamp with time zone not null
34~c~vanatrilha_daily_runs.finished_at~timestamp with time zone
34~c~vanatrilha_station_progress.user_id~uuid not null
34~c~vanatrilha_station_progress.station~smallint not null
34~c~vanatrilha_station_progress.first_completed_at~timestamp with time zone not null
34~o~vanatrilha_questions.created_at~97bc592b
34~o~vanatrilha_questions.id~e1a04616
34~o~vanatrilha_questions.is_active~b326b506
34~o~vanatrilha_questions.updated_at~97bc592b
34~o~vanatrilha_daily_runs.id~e1a04616
34~o~vanatrilha_daily_runs.run_date~61405da7
34~o~vanatrilha_daily_runs.reserve_ids~d545307a
34~o~vanatrilha_daily_runs.bonus_pending~68934a3e
34~o~vanatrilha_daily_runs.current_index~cfcd2084
34~o~vanatrilha_daily_runs.position~cfcd2084
34~o~vanatrilha_daily_runs.lives~eccbc87e
34~o~vanatrilha_daily_runs.correct_count~cfcd2084
34~o~vanatrilha_daily_runs.mistakes~cfcd2084
34~o~vanatrilha_daily_runs.turn~cfcd2084
34~o~vanatrilha_daily_runs.immune_next_error~68934a3e
34~o~vanatrilha_daily_runs.bonus_gold~cfcd2084
34~o~vanatrilha_daily_runs.answers~9613c3fc
34~o~vanatrilha_daily_runs.status~083a8a22
34~o~vanatrilha_daily_runs.rewards_awarded~68934a3e
34~o~vanatrilha_daily_runs.started_at~97bc592b
34~o~vanatrilha_station_progress.first_completed_at~97bc592b
34~f~vanatrilha_touch_updated_at()~361f5ae4
34~f~vanatrilha_station_of_day(date)~2c4e8239
34~f~vanatrilha_daily_questions(date)~751c650b
34~x~vanatrilha_touch_updated_at()~anon,authenticated,service_role
34~x~vanatrilha_station_of_day(date)~anon,authenticated,service_role
34~x~vanatrilha_daily_questions(date)~service_role
34~g~vanatrilha_questions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
34~g~vanatrilha_daily_runs~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
34~g~vanatrilha_station_progress~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
34~k~public.vanatrilha_questions.trg_vanatrilha_questions_updated_at~vanatrilha_touch_updated_at:19:O
34~i~vanatrilha_questions_station_prompt_uidx~36ac021e
34~i~vanatrilha_daily_runs_user_idx~95b3e5ff
34~i~vanatrilha_questions_station_idx~237e366f
34~i~vanatrilha_daily_runs_date_idx~da28d635
34~s~vanatrilha_questions.vanatrilha_questions_station_check~ea365e29
34~s~vanatrilha_questions.vanatrilha_questions_category_check~2daa0ed7
34~s~vanatrilha_questions.vanatrilha_questions_difficulty_check~043bc40e
34~s~vanatrilha_questions.vanatrilha_questions_prompt_check~254182d8
34~s~vanatrilha_questions.vanatrilha_questions_correct_index_check~752f13ef
34~s~vanatrilha_questions.vanatrilha_questions_explanation_check~b335a9f8
34~s~vanatrilha_questions.vanatrilha_questions_options_len~6b581a56
34~s~vanatrilha_questions.vanatrilha_questions_pkey~90276e02
34~s~vanatrilha_questions.vanatrilha_questions_created_by_fkey~c4a76d59
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_station_check~ea365e29
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_current_index_check~956f8f19
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_position_check~c19135b0
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_lives_check~3869bb10
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_status_check~fcd71437
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_pkey~90276e02
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_user_id_run_date_key~6dbc2633
34~s~vanatrilha_daily_runs.vanatrilha_daily_runs_user_id_fkey~2b5aabff
34~s~vanatrilha_station_progress.vanatrilha_station_progress_station_check~ea365e29
34~s~vanatrilha_station_progress.vanatrilha_station_progress_pkey~2d5634b9
34~s~vanatrilha_station_progress.vanatrilha_station_progress_user_id_fkey~2b5aabff
34~p~public.vanatrilha_questions.vanatrilha_questions_select_admin~583d0176
34~p~public.vanatrilha_questions.vanatrilha_questions_write_admin~25d0910c
34~p~public.vanatrilha_daily_runs.vanatrilha_runs_select_own~01feac18
34~p~public.vanatrilha_station_progress.vanatrilha_progress_select_own~01feac18
36~t~section_changes~
36~t~announcement_recipients~
36~r~section_changes~true
36~r~announcements~true
36~r~announcement_recipients~true
36~c~profiles.dismissed_section_suggestion~app_section
36~c~section_changes.id~uuid not null
36~c~section_changes.user_id~uuid not null
36~c~section_changes.from_section~app_section
36~c~section_changes.to_section~app_section not null
36~c~section_changes.changed_by~uuid
36~c~section_changes.reason~text not null
36~c~section_changes.investiture_reset~boolean not null
36~c~section_changes.created_at~timestamp with time zone not null
36~c~announcements.audience~text
36~c~announcements.author_name~text
36~c~announcement_recipients.announcement_id~uuid not null
36~c~announcement_recipients.user_id~uuid not null
36~c~announcement_recipients.read_at~timestamp with time zone
36~c~announcement_recipients.created_at~timestamp with time zone not null
36~o~section_changes.id~bf35f775
36~o~section_changes.reason~58da2bb8
36~o~section_changes.investiture_reset~68934a3e
36~o~section_changes.created_at~97bc592b
36~o~announcement_recipients.created_at~97bc592b
36~f~fill_announcement_recipients()~d1bfe1f4
36~f~is_announcement_recipient(uuid)~47aceea7
36~f~is_announcement_author(uuid)~d49b5fd1
36~f~mark_announcements_read(uuid[])~8d433445
36~f~change_member_section(uuid,text,boolean,boolean)~3a25a65a
36~f~dismiss_section_suggestion(uuid)~0e7fe5e4
36~f~send_announcement(text,text,text,text,uuid[])~89fe1844
36~x~fill_announcement_recipients()~anon,authenticated,service_role
36~x~is_announcement_recipient(uuid)~anon,authenticated,service_role
36~x~is_announcement_author(uuid)~anon,authenticated,service_role
36~x~mark_announcements_read(uuid[])~anon,authenticated,service_role
36~x~change_member_section(uuid,text,boolean,boolean)~anon,authenticated,service_role
36~x~dismiss_section_suggestion(uuid)~anon,authenticated,service_role
36~x~send_announcement(text,text,text,text,uuid[])~anon,authenticated,service_role
36~g~section_changes~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
36~g~announcement_recipients~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
36~k~public.profiles.on_profile_lifecycle~handle_lifecycle_changes:23:O
36~k~public.announcements.on_announcement_created~fill_announcement_recipients:5:O
36~i~idx_announcement_recipients_user~0f963229
36~i~idx_section_changes_user~c96f64cf
36~s~section_changes.section_changes_pkey~90276e02
36~s~section_changes.section_changes_user_id_fkey~2b5aabff
36~s~section_changes.section_changes_changed_by_fkey~401d1f8b
36~s~announcement_recipients.announcement_recipients_pkey~f09419e2
36~s~announcement_recipients.announcement_recipients_announcement_id_fkey~0931180f
36~s~announcement_recipients.announcement_recipients_user_id_fkey~2b5aabff
36~p~public.announcements.Users can view relevant announcements~dbd65355
36~p~public.section_changes.View relevant section changes~f22c75cc
36~p~public.announcements.Leaders can create announcements~3a16b72b
36~p~public.announcement_recipients.View relevant recipients~07ae556e
37~t~points_audit_events~
37~r~points_log~true
37~r~points_audit_events~true
37~c~points_audit_events.id~uuid not null
37~c~points_audit_events.action~text not null
37~c~points_audit_events.log_id~uuid
37~c~points_audit_events.target_user_id~uuid
37~c~points_audit_events.target_name~text
37~c~points_audit_events.performed_by~uuid
37~c~points_audit_events.performed_by_name~text
37~c~points_audit_events.old_xp~integer
37~c~points_audit_events.old_gold~integer
37~c~points_audit_events.new_xp~integer
37~c~points_audit_events.new_gold~integer
37~c~points_audit_events.description~text
37~c~points_audit_events.created_at~timestamp with time zone not null
37~c~points_audit.id~uuid
37~c~points_audit.created_at~timestamp with time zone
37~c~points_audit.target_user_id~uuid
37~c~points_audit.target_name~text
37~c~points_audit.target_avatar~text
37~c~points_audit.target_section~text
37~c~points_audit.target_role~text
37~c~points_audit.awarded_by_user_id~uuid
37~c~points_audit.awarded_by_name~text
37~c~points_audit.awarded_by_role~text
37~c~points_audit.awarded_by_real_role~text
37~c~points_audit.awarded_by_helper_role~text
37~c~points_audit.awarded_by_helper_section~text
37~c~points_audit.amount_xp~integer
37~c~points_audit.amount_gold~integer
37~c~points_audit.description~text
37~c~points_audit.event_id~uuid
37~c~points_audit.is_self~boolean
37~c~points_audit.category~text
37~c~points_audit.is_suspicious~boolean
37~o~points_audit_events.id~bf35f775
37~o~points_audit_events.created_at~97bc592b
37~f~get_profile_section(uuid)~2a462cac
37~f~log_points_log_change()~0d893f54
37~x~get_profile_section(uuid)~anon,authenticated,service_role
37~x~log_points_log_change()~anon,authenticated,service_role
37~g~points_audit_events~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
37~g~points_audit~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
37~k~public.points_log.trg_log_points_log_update~log_points_log_change:17:O
37~k~public.points_log.trg_log_points_log_delete~log_points_log_change:11:O
37~k~public.profiles.trg_protect_point_totals~protect_point_totals:23:O
37~i~idx_points_audit_events_created~9a295528
37~s~points_audit_events.points_audit_events_pkey~90276e02
37~p~public.points_log.Leaders can insert points~00cf64b0
37~p~public.points_log.Coordinators can audit points~27fe2c1e
37~p~public.points_audit_events.Coordinators can view audit events~27fe2c1e
38~f~normalize_role_change()~0cf0c114
38~x~normalize_role_change()~anon,authenticated,service_role
38~k~public.profiles.trg_normalize_role_change~normalize_role_change:19:O
39~t~points_seasons~
39~t~points_season_standings~
39~r~points_seasons~true
39~r~points_season_standings~true
39~c~points_seasons.id~uuid not null
39~c~points_seasons.label~text not null
39~c~points_seasons.reset_xp~boolean not null
39~c~points_seasons.reset_gold~boolean not null
39~c~points_seasons.performed_by~uuid
39~c~points_seasons.performed_by_name~text
39~c~points_seasons.members_count~integer not null
39~c~points_seasons.total_xp_removed~integer not null
39~c~points_seasons.total_gold_removed~integer not null
39~c~points_seasons.created_at~timestamp with time zone not null
39~c~points_season_standings.season_id~uuid not null
39~c~points_season_standings.user_id~uuid not null
39~c~points_season_standings.full_name~text
39~c~points_season_standings.avatar_url~text
39~c~points_season_standings.section~text
39~c~points_season_standings.role~text
39~c~points_season_standings.xp~integer not null
39~c~points_season_standings.gold~integer not null
39~c~points_season_standings.rank~integer
39~o~points_seasons.id~bf35f775
39~o~points_seasons.members_count~cfcd2084
39~o~points_seasons.total_xp_removed~cfcd2084
39~o~points_seasons.total_gold_removed~cfcd2084
39~o~points_seasons.created_at~97bc592b
39~f~reset_all_points(text,boolean,boolean,text)~277cbd60
39~f~points_balances_from_log()~03811917
39~f~preview_points_reset()~3d734d90
39~x~points_balances_from_log()~service_role
39~g~points_seasons~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
39~g~points_season_standings~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
39~s~points_seasons.points_seasons_pkey~90276e02
39~s~points_season_standings.points_season_standings_pkey~3f70e927
39~s~points_season_standings.points_season_standings_season_id_fkey~8d7d4239
39~p~public.points_seasons.Coordinators can view seasons~27fe2c1e
39~p~public.points_season_standings.Coordinators can view season standings~27fe2c1e
40~t~game_settings~
40~r~game_settings~true
40~c~game_settings.game_id~text not null
40~c~game_settings.enabled~boolean not null
40~c~game_settings.allowed_roles~text[] not null
40~c~game_settings.updated_by~uuid
40~c~game_settings.updated_at~timestamp with time zone not null
40~o~game_settings.enabled~b326b506
40~o~game_settings.allowed_roles~b0a51d39
40~o~game_settings.updated_at~97bc592b
40~g~game_settings~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
40~s~game_settings.game_settings_roles_valid~655f3ea1
40~s~game_settings.game_settings_roles_not_empty~b9114c3f
40~s~game_settings.game_settings_pkey~2596569e
40~p~public.game_settings.Anyone can view game settings~6d8ccb49
40~p~public.game_settings.Coordinators can insert game settings~f5b4c215
40~p~public.game_settings.Coordinators can update game settings~85cb9c29
45~t~vanaespada_verses~
45~t~vanaespada_drill_prompts~
45~t~vanaespada_decks~
45~t~vanaespada_deck_rounds~
45~t~vanaespada_session_rounds~
45~t~vanaespada_answers~
45~t~vanaespada_players~
45~t~vanaespada_sessions~
45~r~vanaespada_verses~true
45~r~vanaespada_drill_prompts~true
45~r~vanaespada_decks~true
45~r~vanaespada_deck_rounds~true
45~r~vanaespada_session_rounds~true
45~r~vanaespada_answers~true
45~r~vanaespada_players~true
45~r~vanaespada_sessions~true
45~c~vanaespada_verses.id~uuid not null
45~c~vanaespada_verses.book_id~smallint not null
45~c~vanaespada_verses.chapter~smallint not null
45~c~vanaespada_verses.verse_start~smallint not null
45~c~vanaespada_verses.verse_end~smallint not null
45~c~vanaespada_verses.excerpt~text
45~c~vanaespada_verses.translation~text
45~c~vanaespada_verses.difficulty~text not null
45~c~vanaespada_verses.tags~text[] not null
45~c~vanaespada_verses.active~boolean not null
45~c~vanaespada_verses.created_by~uuid
45~c~vanaespada_verses.created_at~timestamp with time zone not null
45~c~vanaespada_drill_prompts.id~uuid not null
45~c~vanaespada_drill_prompts.verse_id~uuid not null
45~c~vanaespada_drill_prompts.prompt~text not null
45~c~vanaespada_drill_prompts.options~text[] not null
45~c~vanaespada_drill_prompts.correct_index~smallint not null
45~c~vanaespada_drill_prompts.active~boolean not null
45~c~vanaespada_drill_prompts.created_at~timestamp with time zone not null
45~c~vanaespada_decks.id~uuid not null
45~c~vanaespada_decks.title~text not null
45~c~vanaespada_decks.description~text
45~c~vanaespada_decks.created_by~uuid
45~c~vanaespada_decks.created_at~timestamp with time zone not null
45~c~vanaespada_decks.updated_at~timestamp with time zone not null
45~c~vanaespada_deck_rounds.id~uuid not null
45~c~vanaespada_deck_rounds.deck_id~uuid not null
45~c~vanaespada_deck_rounds.position~integer not null
45~c~vanaespada_deck_rounds.kind~text not null
45~c~vanaespada_deck_rounds.verse_id~uuid not null
45~c~vanaespada_deck_rounds.prompt_id~uuid
45~c~vanaespada_deck_rounds.time_seconds~integer
45~c~vanaespada_session_rounds.id~uuid not null
45~c~vanaespada_session_rounds.session_id~uuid not null
45~c~vanaespada_session_rounds.round_index~integer not null
45~c~vanaespada_session_rounds.kind~text not null
45~c~vanaespada_session_rounds.verse_id~uuid
45~c~vanaespada_session_rounds.book_id~smallint not null
45~c~vanaespada_session_rounds.chapter~smallint not null
45~c~vanaespada_session_rounds.verse_start~smallint not null
45~c~vanaespada_session_rounds.verse_end~smallint not null
45~c~vanaespada_session_rounds.excerpt~text
45~c~vanaespada_session_rounds.translation~text
45~c~vanaespada_session_rounds.prompt~text
45~c~vanaespada_session_rounds.options~text[]
45~c~vanaespada_session_rounds.correct_index~smallint
45~c~vanaespada_session_rounds.time_seconds~integer not null
45~c~vanaespada_session_rounds.started_at~timestamp with time zone
45~c~vanaespada_session_rounds.closed_at~timestamp with time zone
45~c~vanaespada_answers.id~uuid not null
45~c~vanaespada_answers.session_id~uuid not null
45~c~vanaespada_answers.round_id~uuid not null
45~c~vanaespada_answers.player_id~uuid not null
45~c~vanaespada_answers.guess_book~smallint
45~c~vanaespada_answers.guess_chapter~smallint
45~c~vanaespada_answers.guess_verse~smallint
45~c~vanaespada_answers.found_at~timestamp with time zone
45~c~vanaespada_answers.chosen_index~smallint
45~c~vanaespada_answers.elapsed_ms~integer
45~c~vanaespada_answers.is_correct~boolean
45~c~vanaespada_answers.points~integer not null
45~c~vanaespada_answers.breakdown~jsonb
45~c~vanaespada_answers.answered_at~timestamp with time zone
45~c~vanaespada_players.id~uuid not null
45~c~vanaespada_players.session_id~uuid not null
45~c~vanaespada_players.user_id~uuid
45~c~vanaespada_players.is_guest~boolean not null
45~c~vanaespada_players.display_name~text not null
45~c~vanaespada_players.avatar_url~text
45~c~vanaespada_players.total_points~integer not null
45~c~vanaespada_players.last_round_points~integer
45~c~vanaespada_players.rewards_recipient_id~uuid
45~c~vanaespada_players.rewards_skipped~boolean not null
45~c~vanaespada_players.joined_at~timestamp with time zone not null
45~c~vanaespada_sessions.id~uuid not null
45~c~vanaespada_sessions.host_id~uuid not null
45~c~vanaespada_sessions.deck_id~uuid
45~c~vanaespada_sessions.pin~text not null
45~c~vanaespada_sessions.status~text not null
45~c~vanaespada_sessions.current_round~integer not null
45~c~vanaespada_sessions.total_rounds~integer not null
45~c~vanaespada_sessions.current_kind~text
45~c~vanaespada_sessions.phase_started_at~timestamp with time zone
45~c~vanaespada_sessions.phase_ends_at~timestamp with time zone
45~c~vanaespada_sessions.answered_count~integer not null
45~c~vanaespada_sessions.found_count~integer not null
45~c~vanaespada_sessions.settings~jsonb not null
45~c~vanaespada_sessions.points_awarded_at~timestamp with time zone
45~c~vanaespada_sessions.created_at~timestamp with time zone not null
45~c~vanaespada_sessions.ended_at~timestamp with time zone
45~o~vanaespada_verses.id~e1a04616
45~o~vanaespada_verses.difficulty~8c2fd241
45~o~vanaespada_verses.tags~d545307a
45~o~vanaespada_verses.active~b326b506
45~o~vanaespada_verses.created_at~97bc592b
45~o~vanaespada_drill_prompts.id~e1a04616
45~o~vanaespada_drill_prompts.active~b326b506
45~o~vanaespada_drill_prompts.created_at~97bc592b
45~o~vanaespada_decks.id~e1a04616
45~o~vanaespada_decks.created_at~97bc592b
45~o~vanaespada_decks.updated_at~97bc592b
45~o~vanaespada_deck_rounds.id~e1a04616
45~o~vanaespada_sessions.id~e1a04616
45~o~vanaespada_sessions.status~f1be8d47
45~o~vanaespada_sessions.current_round~1da054f0
45~o~vanaespada_sessions.total_rounds~cfcd2084
45~o~vanaespada_sessions.answered_count~cfcd2084
45~o~vanaespada_sessions.found_count~cfcd2084
45~o~vanaespada_sessions.settings~01a754a4
45~o~vanaespada_sessions.created_at~97bc592b
45~o~vanaespada_session_rounds.id~e1a04616
45~o~vanaespada_players.id~e1a04616
45~o~vanaespada_players.is_guest~68934a3e
45~o~vanaespada_players.total_points~cfcd2084
45~o~vanaespada_players.rewards_skipped~68934a3e
45~o~vanaespada_players.joined_at~97bc592b
45~o~vanaespada_answers.id~e1a04616
45~o~vanaespada_answers.points~cfcd2084
45~f~vanaespada_open_round(uuid,integer)~0571483d
45~f~vanaespada_begin_round(uuid,integer,boolean)~575d80c8
45~f~vanaespada_close_round(uuid,integer,boolean)~b39565ef
45~f~vanaespada_show_leaderboard(uuid)~9253fe28
45~f~vanaespada_finish_session(uuid)~08a240cc
45~f~vanaespada_sync_answered(uuid,integer)~d457de8c
45~f~get_vanaespada_round_public(uuid)~42bc2b25
45~f~get_vanaespada_reveal(uuid)~c0429b9e
45~f~get_vanaespada_host_answers(uuid)~b535894e
45~x~vanaespada_open_round(uuid,integer)~anon,authenticated,service_role
45~x~vanaespada_begin_round(uuid,integer,boolean)~anon,authenticated,service_role
45~x~vanaespada_close_round(uuid,integer,boolean)~anon,authenticated,service_role
45~x~vanaespada_show_leaderboard(uuid)~anon,authenticated,service_role
45~x~vanaespada_finish_session(uuid)~anon,authenticated,service_role
45~x~vanaespada_sync_answered(uuid,integer)~anon,authenticated,service_role
45~x~get_vanaespada_round_public(uuid)~anon,authenticated,service_role
45~x~get_vanaespada_reveal(uuid)~anon,authenticated,service_role
45~x~get_vanaespada_host_answers(uuid)~anon,authenticated,service_role
45~g~vanaespada_verses~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_drill_prompts~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_decks~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_deck_rounds~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_session_rounds~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_answers~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_players~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~g~vanaespada_sessions~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
45~i~vanaespada_answers_session_idx~de53e445
45~i~vanaespada_deck_rounds_deck_idx~1b6df1e3
45~i~vanaespada_sessions_pin_live~05c3d0d0
45~i~vanaespada_sessions_host_idx~c756dd69
45~i~vanaespada_players_session_idx~a0c2bd3d
45~i~vanaespada_drill_prompts_verse_idx~89cb1fec
45~i~vanaespada_verses_active_idx~a0818d89
45~s~vanaespada_verses.vanaespada_verses_book_id_check~315b82cd
45~s~vanaespada_verses.vanaespada_verses_chapter_check~95713ab1
45~s~vanaespada_verses.vanaespada_verses_verse_start_check~6cf3dc3f
45~s~vanaespada_verses.vanaespada_verses_difficulty_check~f388a4ce
45~s~vanaespada_verses.vanaespada_verse_range~d185eda0
45~s~vanaespada_verses.vanaespada_verses_pkey~90276e02
45~s~vanaespada_verses.vanaespada_verses_created_by_fkey~c4a76d59
45~s~vanaespada_drill_prompts.vanaespada_drill_prompts_options_check~7ff74a32
45~s~vanaespada_drill_prompts.vanaespada_drill_prompts_correct_index_check~752f13ef
45~s~vanaespada_drill_prompts.vanaespada_drill_prompts_pkey~90276e02
45~s~vanaespada_drill_prompts.vanaespada_drill_prompts_verse_id_fkey~4c990132
45~s~vanaespada_decks.vanaespada_decks_created_by_fkey~c4a76d59
45~s~vanaespada_decks.vanaespada_decks_pkey~90276e02
45~s~vanaespada_deck_rounds.vanaespada_deck_rounds_kind_check~57a8cff5
45~s~vanaespada_deck_rounds.vanaespada_drill_needs_prompt~33d3212d
45~s~vanaespada_deck_rounds.vanaespada_deck_rounds_pkey~90276e02
45~s~vanaespada_deck_rounds.vanaespada_deck_rounds_deck_id_fkey~090e9e03
45~s~vanaespada_deck_rounds.vanaespada_deck_rounds_verse_id_fkey~4c990132
45~s~vanaespada_deck_rounds.vanaespada_deck_rounds_prompt_id_fkey~29c3ec7f
45~s~vanaespada_session_rounds.vanaespada_session_rounds_kind_check~57a8cff5
45~s~vanaespada_session_rounds.vanaespada_session_rounds_pkey~90276e02
45~s~vanaespada_session_rounds.vanaespada_session_rounds_session_id_round_index_key~4dad9513
45~s~vanaespada_session_rounds.vanaespada_session_rounds_session_id_fkey~80fc6ef2
45~s~vanaespada_session_rounds.vanaespada_session_rounds_verse_id_fkey~bb7d6cdd
45~s~vanaespada_answers.vanaespada_answers_pkey~90276e02
45~s~vanaespada_answers.vanaespada_answers_round_id_player_id_key~c6893ad3
45~s~vanaespada_answers.vanaespada_answers_session_id_fkey~80fc6ef2
45~s~vanaespada_answers.vanaespada_answers_round_id_fkey~989c18ef
45~s~vanaespada_answers.vanaespada_answers_player_id_fkey~a10bb4b2
45~s~vanaespada_players.vanaespada_players_pkey~90276e02
45~s~vanaespada_players.vanaespada_players_session_id_fkey~80fc6ef2
45~s~vanaespada_players.vanaespada_players_user_id_fkey~c5765a5c
45~s~vanaespada_players.vanaespada_players_rewards_recipient_id_fkey~7c8fee38
45~s~vanaespada_sessions.vanaespada_sessions_status_check~d2330a82
45~s~vanaespada_sessions.vanaespada_sessions_current_kind_check~11a90ab4
45~s~vanaespada_sessions.vanaespada_sessions_pkey~90276e02
45~s~vanaespada_sessions.vanaespada_sessions_host_id_fkey~f2fdeebd
45~s~vanaespada_sessions.vanaespada_sessions_deck_id_fkey~3af06bfe
45~p~public.vanaespada_verses.vanaespada_verses_admin_all~25d0910c
45~p~public.vanaespada_drill_prompts.vanaespada_drill_prompts_admin_all~25d0910c
45~p~public.vanaespada_decks.vanaespada_decks_admin_all~25d0910c
45~p~public.vanaespada_deck_rounds.vanaespada_deck_rounds_admin_all~25d0910c
45~p~public.vanaespada_sessions.vanaespada_sessions_select~0ff2ffde
45~p~public.vanaespada_sessions.vanaespada_sessions_delete~26e3847c
45~p~public.vanaespada_players.vanaespada_players_select~0ff2ffde
45~m~vanaespada_sessions~
45~m~vanaespada_players~
45~y~vanaespada_players~f
48~c~game_settings.points_multiplier~numeric(4,2) not null
48~c~game_settings.multiplier_starts_at~timestamp with time zone
48~c~game_settings.multiplier_ends_at~timestamp with time zone
48~o~game_settings.points_multiplier~c4ca4238
48~f~apply_points_multiplier(integer,numeric)~c9a2d17a
48~f~points_multiplier_label(numeric)~b459a55e
48~x~apply_points_multiplier(integer,numeric)~anon,authenticated,service_role
48~x~points_multiplier_label(numeric)~anon,authenticated,service_role
48~s~game_settings.game_settings_multiplier_range~ee529aa2
49~t~raffle_screens~
49~r~raffle_screens~true
49~c~raffle_screens.host_id~uuid not null
49~c~raffle_screens.state~jsonb not null
49~c~raffle_screens.updated_at~timestamp with time zone not null
49~o~raffle_screens.state~d545307a
49~o~raffle_screens.updated_at~97bc592b
49~g~raffle_screens~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
49~s~raffle_screens.raffle_screens_pkey~13f66d80
49~s~raffle_screens.raffle_screens_host_id_fkey~f2fdeebd
49~p~public.raffle_screens.raffle_screens_own~a994d8ef
49~m~raffle_screens~
50~f~audit_points_overview(timestamp with time zone,timestamp with time zone)~58de06ce
50~x~audit_points_overview(timestamp with time zone,timestamp with time zone)~anon,authenticated,service_role
51~t~event_rsvps~
51~r~event_rsvps~true
51~c~events.rsvp_enabled~boolean not null
51~c~events.rsvp_deadline~timestamp with time zone
51~c~event_rsvps.event_id~uuid not null
51~c~event_rsvps.user_id~uuid not null
51~c~event_rsvps.going~boolean not null
51~c~event_rsvps.created_at~timestamp with time zone not null
51~c~event_rsvps.updated_at~timestamp with time zone not null
51~o~event_rsvps.created_at~97bc592b
51~o~event_rsvps.updated_at~97bc592b
51~o~events.rsvp_enabled~68934a3e
51~f~set_event_rsvp(uuid,boolean)~1dea45f2
51~x~set_event_rsvp(uuid,boolean)~authenticated,service_role
51~g~event_rsvps~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
51~q~events.rsvp_enabled~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
51~q~events.rsvp_deadline~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
51~i~event_rsvps_user_idx~0b929348
51~s~event_rsvps.event_rsvps_pkey~d38ccf6e
51~s~event_rsvps.event_rsvps_event_id_fkey~f0c0f096
51~s~event_rsvps.event_rsvps_user_id_fkey~2b5aabff
51~p~public.event_rsvps.event_rsvps_select~252d440b
52~t~timer_screens~
52~t~trip_plans~
52~r~timer_screens~true
52~r~trip_plans~true
52~c~profiles.gender~text
52~c~timer_screens.host_id~uuid not null
52~c~timer_screens.state~jsonb not null
52~c~timer_screens.updated_at~timestamp with time zone not null
52~c~trip_plans.event_id~uuid not null
52~c~trip_plans.draft~jsonb not null
52~c~trip_plans.published~jsonb
52~c~trip_plans.published_at~timestamp with time zone
52~c~trip_plans.updated_by~uuid
52~c~trip_plans.created_at~timestamp with time zone not null
52~c~trip_plans.updated_at~timestamp with time zone not null
52~o~timer_screens.state~d545307a
52~o~timer_screens.updated_at~97bc592b
52~o~trip_plans.draft~d545307a
52~o~trip_plans.created_at~97bc592b
52~o~trip_plans.updated_at~97bc592b
52~f~protect_gender_column()~e15da67e
52~f~can_manage_trip(uuid)~6b338e77
52~f~get_my_trip_assignments()~cb7326df
52~x~protect_gender_column()~anon,authenticated,service_role
52~x~can_manage_trip(uuid)~anon,authenticated,service_role
52~x~get_my_trip_assignments()~authenticated,service_role
52~g~timer_screens~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
52~g~trip_plans~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
52~k~public.profiles.trg_protect_gender_column~protect_gender_column:19:O
52~s~profiles.profiles_gender_check~c854ccad
52~s~timer_screens.timer_screens_pkey~13f66d80
52~s~timer_screens.timer_screens_host_id_fkey~f2fdeebd
52~s~trip_plans.trip_plans_pkey~ca5abeab
52~s~trip_plans.trip_plans_event_id_fkey~f0c0f096
52~s~trip_plans.trip_plans_updated_by_fkey~28886c3d
52~p~public.timer_screens.timer_screens_own~a994d8ef
52~p~public.trip_plans.trip_plans_leaders~1777375a
52~m~timer_screens~
53~t~team_screens~
53~r~team_screens~true
53~c~team_screens.host_id~uuid not null
53~c~team_screens.state~jsonb not null
53~c~team_screens.updated_at~timestamp with time zone not null
53~o~team_screens.state~d545307a
53~o~team_screens.updated_at~97bc592b
53~g~team_screens~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
53~s~team_screens.team_screens_pkey~13f66d80
53~s~team_screens.team_screens_host_id_fkey~f2fdeebd
53~p~public.team_screens.team_screens_own~a994d8ef
53~m~team_screens~
54~t~club_screens~
54~r~club_screens~true
54~c~club_screens.host_id~uuid not null
54~c~club_screens.state~jsonb not null
54~c~club_screens.updated_at~timestamp with time zone not null
54~o~club_screens.state~d545307a
54~o~club_screens.updated_at~97bc592b
54~g~club_screens~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
54~s~club_screens.club_screens_pkey~13f66d80
54~s~club_screens.club_screens_host_id_fkey~f2fdeebd
54~p~public.club_screens.club_screens_own~a994d8ef
54~m~club_screens~
56~c~store_products.is_preorder~boolean not null
56~c~store_products.preorder_deadline~timestamp with time zone
56~o~store_products.is_preorder~68934a3e
56~q~store_products.is_preorder~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
56~q~store_products.preorder_deadline~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
56~s~store_products.store_products_preorder_physical_check~16ddfbe0
57~c~store_purchases.quantity~integer not null
57~o~store_purchases.quantity~c4ca4238
57~s~store_purchases.store_purchases_quantity_check~d35971d8
58~c~store_purchases.cancel_token~uuid
58~o~store_purchases.cancel_token~e1a04616
59~c~store_products.cost_price~numeric
59~c~store_purchases.volume_discount_percent~numeric not null
59~c~store_purchases.volume_discount_eur~numeric not null
59~o~store_purchases.volume_discount_percent~cfcd2084
59~o~store_purchases.volume_discount_eur~cfcd2084
59~f~store_volume_discount_percent(integer)~1bca29ee
59~x~store_volume_discount_percent(integer)~anon,authenticated,service_role
59~s~store_products.store_products_cost_price_check~f2e3788f
60~t~game_plays~
60~r~game_plays~true
60~c~game_plays.id~uuid not null
60~c~game_plays.game_id~text not null
60~c~game_plays.user_id~uuid not null
60~c~game_plays.mode~text not null
60~c~game_plays.play_date~date not null
60~c~game_plays.started_at~timestamp with time zone not null
60~c~game_plays.last_activity_at~timestamp with time zone not null
60~c~game_plays.finished_at~timestamp with time zone
60~c~game_plays.is_finished~boolean not null
60~c~game_plays.is_won~boolean not null
60~c~game_plays.attempts~integer
60~o~game_plays.id~e1a04616
60~o~game_plays.started_at~97bc592b
60~o~game_plays.last_activity_at~97bc592b
60~o~game_plays.is_finished~68934a3e
60~o~game_plays.is_won~68934a3e
60~f~log_singleplayer_play()~5a5f2b15
60~x~log_singleplayer_play()~anon,authenticated,service_role
60~g~game_plays~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
60~k~public.vantur_sessions.trg_game_plays_vantur~log_singleplayer_play:21:O
60~k~public.vana_codigo_sessions.trg_game_plays_vana_codigo~log_singleplayer_play:21:O
60~k~public.vanatrilha_daily_runs.trg_game_plays_vana_trilha~log_singleplayer_play:21:O
60~i~game_plays_date_idx~42bd4f8d
60~s~game_plays.game_plays_pkey~90276e02
60~s~game_plays.game_plays_game_id_user_id_mode_play_date_key~40e005da
60~s~game_plays.game_plays_user_id_fkey~2b5aabff
60~p~public.game_plays.game_plays_select~a72691e6
61~c~events.location_lat~double precision
61~c~events.location_lng~double precision
61~q~events.location_lat~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
61~q~events.location_lng~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
61~s~events.events_location_coords_check~4548da39
62~t~vana_sentinela_scores~
62~r~vana_sentinela_scores~true
62~c~vana_sentinela_scores.id~uuid not null
62~c~vana_sentinela_scores.pack~text not null
62~c~vana_sentinela_scores.points~integer not null
62~c~vana_sentinela_scores.correct~integer not null
62~c~vana_sentinela_scores.total~integer not null
62~c~vana_sentinela_scores.max_combo~integer not null
62~c~vana_sentinela_scores.duration_ms~integer not null
62~c~vana_sentinela_scores.created_at~timestamp with time zone not null
62~o~vana_sentinela_scores.id~e1a04616
62~o~vana_sentinela_scores.total~9bf31c7f
62~o~vana_sentinela_scores.created_at~97bc592b
62~g~vana_sentinela_scores~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
62~i~idx_vana_sentinela_scores_pack_points~7be6a13e
62~i~idx_vana_sentinela_scores_user_created~a916e652
62~s~vana_sentinela_scores.vana_sentinela_scores_points_check~4fd0643c
62~s~vana_sentinela_scores.vana_sentinela_scores_correct_check~200e3b82
62~s~vana_sentinela_scores.vana_sentinela_scores_max_combo_check~cd610473
62~s~vana_sentinela_scores.vana_sentinela_scores_duration_ms_check~0ae00613
62~s~vana_sentinela_scores.vana_sentinela_scores_pkey~90276e02
62~s~vana_sentinela_scores.vana_sentinela_scores_user_id_fkey~2b5aabff
62~p~public.vana_sentinela_scores.vana_sentinela_scores_select_own~31e1ca63
62~p~public.vana_sentinela_scores.vana_sentinela_scores_select_coord~da1c5cbb
62~p~public.vana_sentinela_scores.vana_sentinela_scores_delete_coord~f3593aa5
63~c~vana_sentinela_scores.user_id~uuid
63~c~vana_sentinela_scores.guest_id~uuid
63~c~vana_sentinela_scores.guest_name~text
63~f~get_vana_sentinela_ranking(text,text,integer,uuid)~2fd37d88
63~x~get_vana_sentinela_ranking(text,text,integer,uuid)~anon,authenticated,service_role
63~i~idx_vana_sentinela_scores_guest_created~85158c01
63~s~vana_sentinela_scores.vana_sentinela_scores_player_chk~978c8515
64~f~log_vana_sentinela_play()~daa693d7
64~x~log_vana_sentinela_play()~anon,authenticated,service_role
64~k~public.vana_sentinela_scores.trg_game_plays_vana_sentinela~log_vana_sentinela_play:5:O
65~c~events.is_online~boolean not null
65~c~events.online_url~text
65~o~events.is_online~68934a3e
65~g~events~anon:DELETE,anon:INSERT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
65~q~events.is_online~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
65~s~events.events_online_url_check~c4ab54d4
67~t~family_account_links~
67~t~family_account_requests~
67~r~family_account_links~true
67~r~family_account_requests~true
67~c~family_account_links.owner_user_id~uuid not null
67~c~family_account_links.associated_user_id~uuid not null
67~c~family_account_links.created_at~timestamp with time zone not null
67~c~family_account_requests.id~uuid not null
67~c~family_account_requests.owner_user_id~uuid not null
67~c~family_account_requests.code~text not null
67~c~family_account_requests.status~text not null
67~c~family_account_requests.expires_at~timestamp with time zone not null
67~c~family_account_requests.created_at~timestamp with time zone not null
67~c~family_account_requests.accepted_at~timestamp with time zone
67~c~family_account_requests.accepted_by_user_id~uuid
67~o~family_account_links.created_at~97bc592b
67~o~family_account_requests.id~bf35f775
67~o~family_account_requests.status~d1dfad06
67~o~family_account_requests.created_at~97bc592b
67~g~family_account_links~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
67~g~family_account_requests~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
67~k~public.family_account_links.enforce_family_account_link_exclusive~enforce_family_account_link_exclusive:7:O
67~i~family_account_requests_one_pending_owner~7f08d5fb
67~s~family_account_links.family_account_links_different_users~eeeb58d9
67~s~family_account_links.family_account_links_pkey~5488a4e5
67~s~family_account_links.family_account_links_associated_unique~1cbb5797
67~s~family_account_links.family_account_links_owner_user_id_fkey~c316104c
67~s~family_account_links.family_account_links_associated_user_id_fkey~776deb82
67~s~family_account_requests.family_account_requests_status_check~3ba3bada
67~s~family_account_requests.family_account_requests_pkey~90276e02
67~s~family_account_requests.family_account_requests_code_key~856fb44e
67~s~family_account_requests.family_account_requests_owner_user_id_fkey~c316104c
67~s~family_account_requests.family_account_requests_accepted_by_user_id_fkey~829ff5d2
68~f~enforce_family_account_link_exclusive()~1000cd88~1675942f@67
68~x~enforce_family_account_link_exclusive()~anon,authenticated,service_role
69~t~event_invites~
69~t~email_opt_outs~
69~r~event_invites~true
69~r~email_opt_outs~true
69~c~event_invites.event_id~uuid not null
69~c~event_invites.user_id~uuid not null
69~c~event_invites.invited_by~uuid
69~c~event_invites.sent_to_family~boolean not null
69~c~event_invites.sent_count~integer not null
69~c~event_invites.sent_at~timestamp with time zone not null
69~c~email_opt_outs.user_id~uuid not null
69~c~email_opt_outs.created_at~timestamp with time zone not null
69~o~event_invites.sent_to_family~68934a3e
69~o~event_invites.sent_count~c4ca4238
69~o~event_invites.sent_at~97bc592b
69~o~email_opt_outs.created_at~97bc592b
69~f~record_event_invite(uuid,uuid,uuid,boolean)~ffaaf533
69~x~record_event_invite(uuid,uuid,uuid,boolean)~service_role
69~g~event_invites~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
69~g~email_opt_outs~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
69~s~event_invites.event_invites_pkey~d38ccf6e
69~s~event_invites.event_invites_event_id_fkey~f0c0f096
69~s~event_invites.event_invites_user_id_fkey~2b5aabff
69~s~event_invites.event_invites_invited_by_fkey~849d0b62
69~s~email_opt_outs.email_opt_outs_pkey~9f59b261
69~s~email_opt_outs.email_opt_outs_user_id_fkey~2b5aabff
69~p~public.event_invites.Leaders can view invites~a72691e6
69~p~public.email_opt_outs.View own or managed opt-outs~252d440b
70~f~vanasketch_add_score(uuid,integer)~da9bf371
70~x~vanasketch_add_score(uuid,integer)~service_role
70~i~vanasketch_guesses_one_correct~22868272
71~t~vanasketch_packs~
71~t~vanasketch_pack_words~
71~r~vanasketch_packs~true
71~r~vanasketch_pack_words~true
71~c~vanasketch_sessions.pack_ids~uuid[] not null
71~c~vanasketch_packs.id~uuid not null
71~c~vanasketch_packs.name~text not null
71~c~vanasketch_packs.emoji~text not null
71~c~vanasketch_packs.description~text
71~c~vanasketch_packs.is_default~boolean not null
71~c~vanasketch_packs.sort_order~integer not null
71~c~vanasketch_packs.created_at~timestamp with time zone not null
71~c~vanasketch_pack_words.id~uuid not null
71~c~vanasketch_pack_words.pack_id~uuid not null
71~c~vanasketch_pack_words.word~text not null
71~c~vanasketch_pack_words.created_at~timestamp with time zone not null
71~o~vanasketch_packs.id~e1a04616
71~o~vanasketch_packs.emoji~888ad851
71~o~vanasketch_packs.is_default~68934a3e
71~o~vanasketch_packs.sort_order~cfcd2084
71~o~vanasketch_packs.created_at~97bc592b
71~o~vanasketch_pack_words.id~e1a04616
71~o~vanasketch_pack_words.created_at~97bc592b
71~o~vanasketch_sessions.pack_ids~d545307a
71~g~vanasketch_packs~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
71~g~vanasketch_pack_words~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
71~i~vanasketch_pack_words_unique~ea3004eb
71~i~vanasketch_packs_name_unique~f0a96b5d
71~s~vanasketch_packs.vanasketch_packs_pkey~90276e02
71~s~vanasketch_pack_words.vanasketch_pack_words_word_check~0665383d
71~s~vanasketch_pack_words.vanasketch_pack_words_pkey~90276e02
71~s~vanasketch_pack_words.vanasketch_pack_words_pack_id_fkey~b8e50411
71~p~public.vanasketch_packs.vs_packs_admin_all~25d0910c
71~p~public.vanasketch_pack_words.vs_pack_words_admin_all~25d0910c
72~t~vanacoro_settings~
72~t~vanacoro_questions~
72~t~vanacoro_answer_rewards~
72~t~vanacoro_answers~
72~r~vanacoro_settings~true
72~r~vanacoro_questions~true
72~r~vanacoro_answer_rewards~true
72~r~vanacoro_answers~true
72~c~game_settings.hidden~boolean not null
72~c~vanacoro_settings.id~smallint not null
72~c~vanacoro_settings.invite_token~text not null
72~c~vanacoro_settings.invite_rotated_at~timestamp with time zone not null
72~c~vanacoro_settings.cadence_days~integer not null
72~c~vanacoro_settings.open_days~integer not null
72~c~vanacoro_settings.turbo~boolean not null
72~c~vanacoro_questions.id~uuid not null
72~c~vanacoro_questions.prompt~text not null
72~c~vanacoro_questions.allow_guests~boolean not null
72~c~vanacoro_questions.opens_at~timestamp with time zone
72~c~vanacoro_questions.closes_at~timestamp with time zone
72~c~vanacoro_questions.review_status~text not null
72~c~vanacoro_questions.ready_at~timestamp with time zone
72~c~vanacoro_questions.used_at~timestamp with time zone
72~c~vanacoro_questions.used_in_session_id~uuid
72~c~vanacoro_questions.push_sent_at~timestamp with time zone
72~c~vanacoro_questions.created_by~uuid
72~c~vanacoro_questions.created_at~timestamp with time zone not null
72~c~vanacoro_answer_rewards.question_id~uuid not null
72~c~vanacoro_answer_rewards.profile_id~uuid not null
72~c~vanacoro_answer_rewards.awarded_at~timestamp with time zone not null
72~c~vanacoro_answers.id~uuid not null
72~c~vanacoro_answers.question_id~uuid not null
72~c~vanacoro_answers.profile_id~uuid
72~c~vanacoro_answers.guest_id~uuid
72~c~vanacoro_answers.respondent_key~uuid
72~c~vanacoro_answers.ip_hash~text
72~c~vanacoro_answers.raw_text~text not null
72~c~vanacoro_answers.normalized_text~text not null
72~c~vanacoro_answers.created_at~timestamp with time zone not null
72~o~game_settings.hidden~68934a3e
72~o~vanacoro_settings.id~c4ca4238
72~o~vanacoro_settings.invite_rotated_at~97bc592b
72~o~vanacoro_settings.cadence_days~8f14e45f
72~o~vanacoro_settings.open_days~8f14e45f
72~o~vanacoro_settings.turbo~68934a3e
72~o~vanacoro_questions.id~e1a04616
72~o~vanacoro_questions.allow_guests~b326b506
72~o~vanacoro_questions.review_status~d1dfad06
72~o~vanacoro_questions.created_at~97bc592b
72~o~vanacoro_answers.id~e1a04616
72~o~vanacoro_answers.respondent_key~7f9b2600
72~o~vanacoro_answers.created_at~97bc592b
72~o~vanacoro_answer_rewards.awarded_at~97bc592b
72~f~award_question_answer_reward(uuid)~8c2660e8
72~f~vanacoro_answers_limit()~b29b13ef
72~x~award_question_answer_reward(uuid)~authenticated,service_role
72~x~vanacoro_answers_limit()~anon,authenticated,service_role
72~g~vanacoro_settings~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
72~g~vanacoro_questions~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
72~g~vanacoro_answer_rewards~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
72~g~vanacoro_answers~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
72~k~public.vanacoro_answers.trg_vanacoro_answers_limit~vanacoro_answers_limit:7:O
72~i~vanacoro_answers_respondent_idx~f6a301a5
72~i~vanacoro_questions_opens_idx~f3d31f11
72~i~vanacoro_answers_question_idx~e37e5e0f
72~i~vanacoro_answers_ip_idx~1c658448
72~s~vanacoro_settings.vanacoro_settings_id_check~c275b456
72~s~vanacoro_settings.vanacoro_settings_cadence_days_check~eb14ac18
72~s~vanacoro_settings.vanacoro_settings_open_days_check~49d039be
72~s~vanacoro_settings.vanacoro_settings_pkey~90276e02
72~s~vanacoro_questions.vanacoro_questions_prompt_check~c9292fd1
72~s~vanacoro_questions.vanacoro_questions_review_status_check~6b12f64a
72~s~vanacoro_questions.vanacoro_questions_dates_valid~569b0510
72~s~vanacoro_questions.vanacoro_questions_pkey~90276e02
72~s~vanacoro_questions.vanacoro_questions_created_by_fkey~c4a76d59
72~s~vanacoro_answer_rewards.vanacoro_answer_rewards_pkey~246741ac
72~s~vanacoro_answer_rewards.vanacoro_answer_rewards_question_id_fkey~22b5bd54
72~s~vanacoro_answer_rewards.vanacoro_answer_rewards_profile_id_fkey~87afe04b
72~s~vanacoro_answers.vanacoro_answers_raw_text_check~45a8433c
72~s~vanacoro_answers.vanacoro_answers_normalized_text_check~87d07430
72~s~vanacoro_answers.vanacoro_answers_one_identity~e9d00520
72~s~vanacoro_answers.vanacoro_answers_pkey~90276e02
72~s~vanacoro_answers.vanacoro_answers_no_repeat~a7b15aaa
72~s~vanacoro_answers.vanacoro_answers_question_id_fkey~22b5bd54
72~s~vanacoro_answers.vanacoro_answers_profile_id_fkey~87afe04b
74~t~vanacoro_groups~
74~t~vanacoro_board_entries~
74~r~vanacoro_groups~true
74~r~vanacoro_board_entries~true
74~c~vanacoro_answers.group_id~uuid
74~c~vanacoro_answers.hidden~boolean not null
74~c~vanacoro_groups.id~uuid not null
74~c~vanacoro_groups.question_id~uuid not null
74~c~vanacoro_groups.label~text not null
74~c~vanacoro_groups.emoji~text
74~c~vanacoro_groups.hidden~boolean not null
74~c~vanacoro_groups.source~text not null
74~c~vanacoro_groups.created_at~timestamp with time zone not null
74~c~vanacoro_board_entries.id~uuid not null
74~c~vanacoro_board_entries.question_id~uuid not null
74~c~vanacoro_board_entries.rank~integer not null
74~c~vanacoro_board_entries.label~text not null
74~c~vanacoro_board_entries.emoji~text
74~c~vanacoro_board_entries.respondents~integer not null
74~c~vanacoro_board_entries.points~integer not null
74~o~vanacoro_groups.id~e1a04616
74~o~vanacoro_groups.hidden~68934a3e
74~o~vanacoro_groups.source~549abff2
74~o~vanacoro_groups.created_at~97bc592b
74~o~vanacoro_answers.hidden~68934a3e
74~o~vanacoro_board_entries.id~e1a04616
74~f~vanacoro_apply_groups(uuid,jsonb,boolean)~2d1ec54b
74~f~vanacoro_freeze_board(uuid,jsonb)~a77955d0
74~f~vanacoro_unfreeze_board(uuid)~847ccfa0
74~f~vanacoro_question_stats()~049a9209~3e430c29@72
74~x~vanacoro_apply_groups(uuid,jsonb,boolean)~service_role
74~x~vanacoro_freeze_board(uuid,jsonb)~service_role
74~x~vanacoro_unfreeze_board(uuid)~service_role
74~x~vanacoro_question_stats()~service_role
74~g~vanacoro_groups~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
74~g~vanacoro_board_entries~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
74~i~vanacoro_answers_group_idx~fd697f8d
74~i~vanacoro_groups_question_idx~eb4694b6
74~s~vanacoro_answers.vanacoro_answers_group_id_fkey~2a1c565d
74~s~vanacoro_groups.vanacoro_groups_label_check~bb70921e
74~s~vanacoro_groups.vanacoro_groups_emoji_check~775e1a94
74~s~vanacoro_groups.vanacoro_groups_source_check~bc349ff5
74~s~vanacoro_groups.vanacoro_groups_pkey~90276e02
74~s~vanacoro_groups.vanacoro_groups_question_id_fkey~22b5bd54
74~s~vanacoro_board_entries.vanacoro_board_entries_question_id_fkey~22b5bd54
74~s~vanacoro_board_entries.vanacoro_board_entries_rank_check~c33f1f21
74~s~vanacoro_board_entries.vanacoro_board_entries_respondents_check~fdeadcfc
74~s~vanacoro_board_entries.vanacoro_board_entries_points_check~d17af240
74~s~vanacoro_board_entries.vanacoro_board_entries_pkey~90276e02
74~s~vanacoro_board_entries.vanacoro_board_entries_rank_unique~fb873ce0
76~t~vanacoro_sessions~
76~t~vanacoro_players~
76~t~vanacoro_rounds~
76~t~vanacoro_reveals~
76~t~vanacoro_round_events~
76~r~vanacoro_sessions~true
76~r~vanacoro_players~true
76~r~vanacoro_rounds~true
76~r~vanacoro_reveals~true
76~r~vanacoro_round_events~true
76~c~vanacoro_sessions.id~uuid not null
76~c~vanacoro_sessions.code~text not null
76~c~vanacoro_sessions.host_id~uuid not null
76~c~vanacoro_sessions.status~text not null
76~c~vanacoro_sessions.phase~text
76~c~vanacoro_sessions.current_round~integer not null
76~c~vanacoro_sessions.total_rounds~integer not null
76~c~vanacoro_sessions.question_ids~uuid[] not null
76~c~vanacoro_sessions.team_a_name~text not null
76~c~vanacoro_sessions.team_b_name~text not null
76~c~vanacoro_sessions.team_a_score~integer not null
76~c~vanacoro_sessions.team_b_score~integer not null
76~c~vanacoro_sessions.control_team~text
76~c~vanacoro_sessions.buzzed_team~text
76~c~vanacoro_sessions.strikes~integer not null
76~c~vanacoro_sessions.strike_seq~integer not null
76~c~vanacoro_sessions.round_pot~integer not null
76~c~vanacoro_sessions.round_winner~text
76~c~vanacoro_sessions.round_banked~integer not null
76~c~vanacoro_sessions.board_version~integer not null
76~c~vanacoro_sessions.is_test_session~boolean not null
76~c~vanacoro_sessions.rewards_awarded_at~timestamp with time zone
76~c~vanacoro_sessions.created_at~timestamp with time zone not null
76~c~vanacoro_sessions.started_at~timestamp with time zone
76~c~vanacoro_sessions.ended_at~timestamp with time zone
76~c~vanacoro_players.id~uuid not null
76~c~vanacoro_players.session_id~uuid not null
76~c~vanacoro_players.profile_id~uuid
76~c~vanacoro_players.guest_name~text
76~c~vanacoro_players.display_name~text not null
76~c~vanacoro_players.avatar_url~text
76~c~vanacoro_players.team~text
76~c~vanacoro_players.is_captain~boolean not null
76~c~vanacoro_players.is_bot~boolean not null
76~c~vanacoro_players.rewards_recipient_id~uuid
76~c~vanacoro_players.rewards_skipped~boolean not null
76~c~vanacoro_players.joined_at~timestamp with time zone not null
76~c~vanacoro_rounds.id~uuid not null
76~c~vanacoro_rounds.session_id~uuid not null
76~c~vanacoro_rounds.question_id~uuid not null
76~c~vanacoro_rounds.round_number~integer not null
76~c~vanacoro_rounds.multiplier~integer not null
76~c~vanacoro_rounds.winner_team~text
76~c~vanacoro_rounds.banked_points~integer not null
76~c~vanacoro_reveals.round_id~uuid not null
76~c~vanacoro_reveals.board_entry_id~uuid not null
76~c~vanacoro_reveals.scored~boolean not null
76~c~vanacoro_reveals.created_at~timestamp with time zone not null
76~c~vanacoro_round_events.id~bigint not null
76~c~vanacoro_round_events.round_id~uuid not null
76~c~vanacoro_round_events.kind~text not null
76~c~vanacoro_round_events.payload~jsonb not null
76~c~vanacoro_round_events.undone~boolean not null
76~c~vanacoro_round_events.created_at~timestamp with time zone not null
76~o~vanacoro_sessions.id~e1a04616
76~o~vanacoro_sessions.status~f1be8d47
76~o~vanacoro_sessions.current_round~cfcd2084
76~o~vanacoro_sessions.total_rounds~cfcd2084
76~o~vanacoro_sessions.question_ids~d545307a
76~o~vanacoro_sessions.team_a_name~34670ae7
76~o~vanacoro_sessions.team_b_name~37947716
76~o~vanacoro_sessions.team_a_score~cfcd2084
76~o~vanacoro_sessions.team_b_score~cfcd2084
76~o~vanacoro_sessions.strikes~cfcd2084
76~o~vanacoro_sessions.strike_seq~cfcd2084
76~o~vanacoro_sessions.round_pot~cfcd2084
76~o~vanacoro_sessions.round_banked~cfcd2084
76~o~vanacoro_sessions.board_version~cfcd2084
76~o~vanacoro_sessions.is_test_session~68934a3e
76~o~vanacoro_sessions.created_at~97bc592b
76~o~vanacoro_players.id~e1a04616
76~o~vanacoro_players.is_captain~68934a3e
76~o~vanacoro_players.is_bot~68934a3e
76~o~vanacoro_players.rewards_skipped~68934a3e
76~o~vanacoro_players.joined_at~97bc592b
76~o~vanacoro_rounds.id~e1a04616
76~o~vanacoro_rounds.multiplier~c4ca4238
76~o~vanacoro_rounds.banked_points~cfcd2084
76~o~vanacoro_reveals.scored~b326b506
76~o~vanacoro_reveals.created_at~97bc592b
76~o~vanacoro_round_events.id~0b4fab66
76~o~vanacoro_round_events.payload~d545307a
76~o~vanacoro_round_events.undone~68934a3e
76~o~vanacoro_round_events.created_at~97bc592b
76~f~vanacoro_bump(uuid)~6cdb27ef
76~x~vanacoro_bump(uuid)~service_role
76~g~vanacoro_sessions~anon:SELECT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
76~g~vanacoro_players~anon:SELECT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
76~g~vanacoro_rounds~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
76~g~vanacoro_reveals~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
76~g~vanacoro_round_events~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
76~i~vanacoro_players_session_idx~07ea4780
76~i~vanacoro_sessions_code_active~10b7257e
76~i~vanacoro_sessions_host_idx~ad097a3d
76~i~vanacoro_round_events_round_idx~a9d5125a
76~i~vanacoro_players_one_per_member~01bbe374
76~s~vanacoro_questions.vanacoro_questions_used_session_fk~b807a1ac
76~s~vanacoro_sessions.vanacoro_sessions_status_check~71a2bd83
76~s~vanacoro_sessions.vanacoro_sessions_phase_check~81cc32bb
76~s~vanacoro_sessions.vanacoro_sessions_team_a_name_check~f3d778c7
76~s~vanacoro_sessions.vanacoro_sessions_team_b_name_check~9e8e9ed8
76~s~vanacoro_sessions.vanacoro_sessions_control_team_check~72dc8b39
76~s~vanacoro_sessions.vanacoro_sessions_buzzed_team_check~b1ce5c11
76~s~vanacoro_sessions.vanacoro_sessions_strikes_check~b3a81b6b
76~s~vanacoro_sessions.vanacoro_sessions_round_winner_check~90860e1f
76~s~vanacoro_sessions.vanacoro_sessions_pkey~90276e02
76~s~vanacoro_sessions.vanacoro_sessions_host_id_fkey~f2fdeebd
76~s~vanacoro_players.vanacoro_players_pkey~90276e02
76~s~vanacoro_players.vanacoro_players_session_id_fkey~e5de855a
76~s~vanacoro_players.vanacoro_players_profile_id_fkey~02d02240
76~s~vanacoro_players.vanacoro_players_rewards_recipient_id_fkey~7c8fee38
76~s~vanacoro_players.vanacoro_players_display_name_check~8e41678e
76~s~vanacoro_players.vanacoro_players_team_check~633f3e7a
76~s~vanacoro_rounds.vanacoro_rounds_winner_team_check~eda22468
76~s~vanacoro_rounds.vanacoro_rounds_pkey~90276e02
76~s~vanacoro_rounds.vanacoro_rounds_number_unique~a2e4ff15
76~s~vanacoro_rounds.vanacoro_rounds_session_id_fkey~e5de855a
76~s~vanacoro_rounds.vanacoro_rounds_question_id_fkey~22b5bd54
76~s~vanacoro_reveals.vanacoro_reveals_pkey~0a261d73
76~s~vanacoro_reveals.vanacoro_reveals_round_id_fkey~b81591bb
76~s~vanacoro_reveals.vanacoro_reveals_board_entry_id_fkey~56c7ad28
76~s~vanacoro_round_events.vanacoro_round_events_kind_check~d2c5c7f6
76~s~vanacoro_round_events.vanacoro_round_events_pkey~90276e02
76~s~vanacoro_round_events.vanacoro_round_events_round_id_fkey~b81591bb
76~p~public.vanacoro_sessions.vanacoro_sessions_read~6d8ccb49
76~p~public.vanacoro_players.vanacoro_players_read~6d8ccb49
76~m~vanacoro_sessions~
76~m~vanacoro_players~
76~y~vanacoro_players~f
77~c~vanacoro_sessions.faceoff_turn~text
77~c~vanacoro_sessions.faceoff_first_team~text
77~c~vanacoro_sessions.faceoff_first_rank~integer
77~f~vanacoro_save_round(uuid,uuid,bigint,jsonb)~0fe2e5d8~a2fc3a3c@76
77~x~vanacoro_save_round(uuid,uuid,bigint,jsonb)~service_role
77~s~vanacoro_sessions.vanacoro_sessions_faceoff_turn_check~6daaa4b3
77~s~vanacoro_sessions.vanacoro_sessions_faceoff_first_team_check~95b4399e
78~t~vanacoro_roster~
78~r~vanacoro_roster~true
78~c~vanacoro_sessions.uses_families~boolean not null
78~c~vanacoro_players.roster_key~text
78~c~vanacoro_roster.session_id~uuid not null
78~c~vanacoro_roster.key~text not null
78~c~vanacoro_roster.team~text not null
78~c~vanacoro_roster.name~text not null
78~c~vanacoro_roster.is_guest~boolean not null
78~o~vanacoro_sessions.uses_families~68934a3e
78~o~vanacoro_roster.is_guest~68934a3e
78~g~vanacoro_roster~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
78~i~vanacoro_players_one_per_roster_key~67058c10
78~s~vanacoro_roster.vanacoro_roster_team_check~633f3e7a
78~s~vanacoro_roster.vanacoro_roster_pkey~561e14e2
78~s~vanacoro_roster.vanacoro_roster_session_id_fkey~e5de855a
79~t~event_guests~
79~r~event_guests~true
79~c~event_attendance.checkin_at~timestamp with time zone
79~c~events.guests_count~integer
79~c~event_guests.id~uuid not null
79~c~event_guests.event_id~uuid not null
79~c~event_guests.name~text not null
79~c~event_guests.secret~uuid not null
79~c~event_guests.ip_hash~text
79~c~event_guests.created_at~timestamp with time zone not null
79~o~event_guests.id~e1a04616
79~o~event_guests.secret~e1a04616
79~o~event_guests.created_at~97bc592b
79~f~cleanup_stale_event_guests()~0cc9549f
79~f~close_event_guests(uuid)~c754fd29
79~f~events_close_guests_on_finish()~a6e345c1
79~x~cleanup_stale_event_guests()~service_role
79~x~close_event_guests(uuid)~service_role
79~x~events_close_guests_on_finish()~anon,authenticated,service_role
79~g~event_guests~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
79~k~public.events.events_close_guests_on_finish~events_close_guests_on_finish:17:O
79~i~event_guests_event_idx~b63b8cb0
79~s~event_guests.event_guests_name_check~99f29445
79~s~event_guests.event_guests_pkey~90276e02
79~s~event_guests.event_guests_event_id_fkey~f0c0f096
80~t~club_families~
80~t~club_family_members~
80~t~club_family_invites~
80~r~club_families~true
80~r~club_family_members~true
80~r~club_family_invites~true
80~c~club_families.id~uuid not null
80~c~club_families.name~text not null
80~c~club_families.created_by~uuid
80~c~club_families.created_at~timestamp with time zone not null
80~c~club_family_members.family_id~uuid not null
80~c~club_family_members.user_id~uuid not null
80~c~club_family_members.kind~text not null
80~c~club_family_members.managed~boolean not null
80~c~club_family_members.added_by~uuid
80~c~club_family_members.created_at~timestamp with time zone not null
80~c~club_family_invites.family_id~uuid not null
80~c~club_family_invites.code~text not null
80~c~club_family_invites.created_by~uuid
80~c~club_family_invites.expires_at~timestamp with time zone not null
80~c~club_family_invites.created_at~timestamp with time zone not null
80~o~club_families.id~e1a04616
80~o~club_families.created_at~97bc592b
80~o~club_family_members.kind~735a587f
80~o~club_family_members.managed~68934a3e
80~o~club_family_members.created_at~97bc592b
80~o~club_family_invites.created_at~97bc592b
80~g~club_families~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
80~g~club_family_members~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
80~g~club_family_invites~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
80~k~public.club_family_members.club_family_members_delete_empty~delete_empty_club_family:9:O
80~i~club_family_members_family_idx~34044d75
80~s~club_families.club_families_name_check~99f29445
80~s~club_families.club_families_pkey~90276e02
80~s~club_families.club_families_created_by_fkey~c4a76d59
80~s~club_family_members.club_family_members_kind_check~7bf41f54
80~s~club_family_members.club_family_members_pkey~b705d20a
80~s~club_family_members.club_family_members_one_family~6d27b1b1
80~s~club_family_members.club_family_members_family_id_fkey~f7dc8370
80~s~club_family_members.club_family_members_user_id_fkey~2b5aabff
80~s~club_family_members.club_family_members_added_by_fkey~735060d9
80~s~club_family_invites.club_family_invites_pkey~6fd90123
80~s~club_family_invites.club_family_invites_code_key~856fb44e
80~s~club_family_invites.club_family_invites_family_id_fkey~f7dc8370
80~s~club_family_invites.club_family_invites_created_by_fkey~c4a76d59
82~c~store_settings.unpaid_expiry_days~integer not null
82~c~store_settings.max_guest_unpaid_orders~integer not null
82~o~store_settings.unpaid_expiry_days~aab32389
82~o~store_settings.max_guest_unpaid_orders~d3d94468
82~f~protect_role_columns()~8c51df75~197ca7ce@1
82~f~finalize_survey(uuid)~7190f48f~2726c1d3@14
82~f~list_club_members_for_assignment()~4bc1175a~ee2ab404@1
82~f~assign_helper(uuid,text,text)~907a9ec9~3479ac09@1
82~f~set_member_invested(uuid,boolean)~776780e9~c89ea8dd@36
82~f~set_event_rsvp_for_member(uuid,uuid,boolean)~91e6cc65~92c646bd@66
82~f~mark_purchase_delivered(uuid)~bf861156~b10e252b@29
82~f~delete_purchase_record(uuid)~67dcb590~0ce328a3@58
82~f~revert_event_points(uuid)~22d8a559~e9862971@1
82~x~protect_role_columns()~anon,authenticated,service_role
82~x~finalize_survey(uuid)~authenticated,service_role
82~x~list_club_members_for_assignment()~authenticated,service_role
82~x~assign_helper(uuid,text,text)~authenticated,service_role
82~x~set_member_invested(uuid,boolean)~authenticated,service_role
82~x~set_event_rsvp_for_member(uuid,uuid,boolean)~authenticated,service_role
82~x~mark_purchase_delivered(uuid)~authenticated,service_role
82~x~delete_purchase_record(uuid)~authenticated,service_role
82~x~revert_event_points(uuid)~authenticated,service_role
82~g~store_products~anon:DELETE,anon:INSERT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
82~s~store_settings.store_settings_max_guest_unpaid_orders_check~50fca6df
82~s~store_settings.store_settings_unpaid_expiry_days_check~3b5bb186
82~p~public.store_settings.Coordinators manage store settings~fdd3e9cc
82~p~public.digital_keys.Only coordinators can manage keys~fdd3e9cc
82~p~public.store_purchases.Coordinators can view all purchases~27fe2c1e
82~p~public.store_products.Coordinators manage products~fdd3e9cc
82~p~public.store_products.Public can view active products~f16b7e20
82~p~storage.objects.Coordinators can upload product images~4806f2bc
82~p~storage.objects.Coordinators can update product images~97937223
82~p~storage.objects.Coordinators can delete product images~81b99698
83~e~payment_method.numerario~
83~e~payment_method.mbway~
83~e~payment_method.transferencia~
83~e~cash_movement_kind.venda~
83~e~cash_movement_kind.reembolso~
83~e~cash_movement_kind.entrada_outra~
83~e~cash_movement_kind.despesa~
83~e~cash_movement_kind.estorno~
83~e~cash_movement_kind.abertura~
83~t~club_cash_movements~
83~r~club_cash_movements~true
83~c~club_cash_movements.id~uuid not null
83~c~club_cash_movements.created_at~timestamp with time zone not null
83~c~club_cash_movements.occurred_on~date not null
83~c~club_cash_movements.kind~cash_movement_kind not null
83~c~club_cash_movements.amount_eur~numeric(10,2) not null
83~c~club_cash_movements.method~payment_method not null
83~c~club_cash_movements.holder_id~uuid not null
83~c~club_cash_movements.purchase_id~uuid
83~c~club_cash_movements.description~text not null
83~c~club_cash_movements.receipt_path~text
83~c~club_cash_movements.created_by~uuid not null
83~c~club_cash_movements.reverses_id~uuid
83~c~cofre_em_mao.holder_id~uuid
83~c~cofre_em_mao.full_name~text
83~c~cofre_em_mao.avatar_url~text
83~c~cofre_em_mao.em_mao_eur~numeric(10,2)
83~c~cofre_em_mao.em_numerario_eur~numeric(10,2)
83~c~cofre_em_mao.na_conta_eur~numeric(10,2)
83~c~cofre_em_mao.ultimo_movimento~timestamp with time zone
83~c~store_purchases.payment_method~payment_method
83~c~store_purchases.received_by~uuid
83~c~store_purchases.payment_ref~text not null
83~o~club_cash_movements.id~e1a04616
83~o~club_cash_movements.created_at~97bc592b
83~o~club_cash_movements.occurred_on~61405da7
83~f~cofre_assert_holder(uuid)~603209e9
83~f~store_purchase_set_payment_ref()~1c5dadac
83~f~cofre_movements_immutable()~b2f990ec
83~f~store_products_keep_paid_history()~7a4039c5
83~x~cofre_assert_holder(uuid)~service_role
83~x~store_purchase_set_payment_ref()~service_role
83~x~cofre_movements_immutable()~service_role
83~x~store_products_keep_paid_history()~service_role
83~g~club_cash_movements~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
83~g~cofre_em_mao~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
83~k~public.store_products.store_products_keep_paid_history~store_products_keep_paid_history:11:O
83~k~public.club_cash_movements.cofre_movements_immutable~cofre_movements_immutable:27:O
83~k~public.store_purchases.store_purchases_payment_ref~store_purchase_set_payment_ref:7:O
83~i~club_cash_movements_purchase_idx~4f9dc3e8
83~i~club_cash_movements_holder_idx~587b7d17
83~i~club_cash_movements_occurred_idx~0207c184
83~s~club_cash_movements.club_cash_movements_amount_eur_check~0063a58d
83~s~club_cash_movements.club_cash_movements_description_check~6abe1414
83~s~club_cash_movements.cofre_estorno_check~3d9b71f4
83~s~club_cash_movements.club_cash_movements_pkey~90276e02
83~s~club_cash_movements.club_cash_movements_reverses_id_key~8aedc3d2
83~s~club_cash_movements.club_cash_movements_holder_id_fkey~192e7d71
83~s~club_cash_movements.club_cash_movements_purchase_id_fkey~52bc57ce
83~s~club_cash_movements.club_cash_movements_created_by_fkey~880ca2a3
83~s~club_cash_movements.club_cash_movements_reverses_id_fkey~21d5a715
83~s~store_purchases.store_purchases_payment_ref_key~3f44fd43
83~s~store_purchases.store_purchases_received_by_fkey~a98a6430
83~p~public.club_cash_movements.Cofre: coordenação real lê~27fe2c1e
83~p~storage.objects.Cofre: coordenação real lê comprovativos~697fece3
83~p~storage.objects.Cofre: coordenação real envia comprovativos~cceb3f7a
84~f~is_hidden_from_ranking(text)~5cd6e74f
84~x~is_hidden_from_ranking(text)~anon,authenticated,service_role
85~f~delete_empty_club_family()~6c0c06e2
85~x~delete_empty_club_family()~service_role
86~t~question_raffle_prizes~
86~r~question_raffle_prizes~true
86~c~question_raffle_prizes.question_id~uuid not null
86~c~question_raffle_prizes.profile_id~uuid not null
86~c~question_raffle_prizes.prize~text not null
86~c~question_raffle_prizes.awarded_by~uuid
86~c~question_raffle_prizes.awarded_at~timestamp with time zone not null
86~o~question_raffle_prizes.awarded_at~97bc592b
86~g~question_raffle_prizes~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
86~s~question_raffle_prizes.question_raffle_prizes_prize_check~e7c3e29f
86~s~question_raffle_prizes.question_raffle_prizes_pkey~246741ac
86~s~question_raffle_prizes.question_raffle_prizes_question_id_fkey~22b5bd54
86~s~question_raffle_prizes.question_raffle_prizes_profile_id_fkey~87afe04b
86~s~question_raffle_prizes.question_raffle_prizes_awarded_by_fkey~179459b8
87~g~vanacamp_players_public~authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
87~p~public.vanacamp_events.vanacamp_events_select~465a7be9
87~p~public.vanacamp_players.vanacamp_players_select_self_or_host~b29a7220
87~p~public.vanacamp_players.vanacamp_players_insert_self~a63f7992
87~p~public.vanacamp_players.vanacamp_players_delete_self_or_host~c269a364
88~t~client_error_logs~
88~r~client_error_logs~true
88~c~client_error_logs.id~uuid not null
88~c~client_error_logs.created_at~timestamp with time zone not null
88~c~client_error_logs.user_id~uuid
88~c~client_error_logs.url~text
88~c~client_error_logs.game~text
88~c~client_error_logs.session_id~text
88~c~client_error_logs.message~text
88~c~client_error_logs.stack~text
88~c~client_error_logs.digest~text
88~c~client_error_logs.user_agent~text
88~o~client_error_logs.id~e1a04616
88~o~client_error_logs.created_at~97bc592b
88~g~client_error_logs~anon:INSERT,authenticated:INSERT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
88~i~client_error_logs_created_idx~2012f423
88~s~client_error_logs.client_error_logs_sizes_check~d8c185a3
88~s~client_error_logs.client_error_logs_pkey~90276e02
88~s~client_error_logs.client_error_logs_user_id_fkey~c5765a5c
88~p~public.client_error_logs.Erros do cliente: coordenação real lê~ef666ecd
88~p~public.client_error_logs.Erros do cliente: qualquer pessoa regista~e512ab68
89~f~get_vanasketch_drawer_info(uuid)~0b4cbfd3
89~x~get_vanasketch_drawer_info(uuid)~anon,authenticated,service_role
89~s~vanasketch_sessions.vanasketch_sessions_phase_check~928916e0
90~c~points_audit_events.reason~text
90~f~audit_delete_movement(uuid,text)~9d049f4e
90~f~audit_edit_movement(uuid,integer,integer,text)~a451a888
90~f~audit_get_editable_movement(uuid,integer,integer)~7254415e
90~x~audit_delete_movement(uuid,text)~authenticated,service_role
90~x~audit_edit_movement(uuid,integer,integer,text)~authenticated,service_role
90~x~audit_get_editable_movement(uuid,integer,integer)~service_role
91~f~get_gold_rate_info()~d266ce27~245b6de0@29
91~f~award_vana_codigo_rewards(uuid,text)~b44070e3~5a4ef8b1@31
91~f~award_vanatrilha_daily_rewards(uuid)~692c2134~874e44a4@34
91~f~award_vantur_rewards(uuid,text)~41daf94c~6c26f798@48
91~f~award_vana_sentinela_rewards(uuid)~0bcff681~911d92b2@62
91~x~get_gold_rate_info()~anon,authenticated,service_role
91~x~award_vana_codigo_rewards(uuid,text)~anon,authenticated,service_role
91~x~award_vanatrilha_daily_rewards(uuid)~authenticated,service_role
91~x~award_vantur_rewards(uuid,text)~authenticated,service_role
91~x~award_vana_sentinela_rewards(uuid)~authenticated,service_role
91~i~idx_points_log_target_created~45312212
92~c~vana_quests.theme~text not null
92~o~vana_quests.theme~c1e6fa8c
92~s~vana_quests.vana_quests_theme_check~f87f86ea
93~t~vanaarca_runs~
93~t~vanaarca_settings~
93~t~vanaarca_weekly_payouts~
93~r~vanaarca_runs~true
93~r~vanaarca_settings~true
93~r~vanaarca_weekly_payouts~true
93~c~vanaarca_runs.id~uuid not null
93~c~vanaarca_runs.user_id~uuid not null
93~c~vanaarca_runs.seed~bigint not null
93~c~vanaarca_runs.status~text not null
93~c~vanaarca_runs.run_date~date not null
93~c~vanaarca_runs.daily_index~integer not null
93~c~vanaarca_runs.started_at~timestamp with time zone not null
93~c~vanaarca_runs.finished_at~timestamp with time zone
93~c~vanaarca_runs.taps~integer[]
93~c~vanaarca_runs.ticks~integer
93~c~vanaarca_runs.pares~integer
93~c~vanaarca_runs.filas~integer
93~c~vanaarca_runs.score~integer
93~c~vanaarca_runs.end_reason~text
93~c~vanaarca_runs.invalid_reason~text
93~c~vanaarca_runs.species~jsonb
93~c~vanaarca_runs.reward_xp~integer not null
93~c~vanaarca_runs.reward_gold~integer not null
93~c~vanaarca_runs.rewards_awarded~boolean not null
93~c~vanaarca_settings.id~smallint not null
93~c~vanaarca_settings.prize_weekday~smallint not null
93~c~vanaarca_settings.prize_time~time without time zone not null
93~c~vanaarca_settings.paid_runs_per_day~integer not null
93~c~vanaarca_settings.reward_low~integer not null
93~c~vanaarca_settings.reward_mid~integer not null
93~c~vanaarca_settings.reward_high~integer not null
93~c~vanaarca_settings.mid_from~integer not null
93~c~vanaarca_settings.high_from~integer not null
93~c~vanaarca_settings.top_prizes~integer[] not null
93~c~vanaarca_settings.family_prize~integer not null
93~c~vanaarca_settings.family_min_members~integer not null
93~c~vanaarca_settings.launched_at~timestamp with time zone not null
93~c~vanaarca_settings.updated_at~timestamp with time zone
93~c~vanaarca_settings.updated_by~uuid
93~c~vanaarca_settings.schedule_changed_at~timestamp with time zone
93~c~vanaarca_weekly_payouts.period_end~timestamp with time zone not null
93~c~vanaarca_weekly_payouts.period_start~timestamp with time zone not null
93~c~vanaarca_weekly_payouts.paid_at~timestamp with time zone not null
93~c~vanaarca_weekly_payouts.paid_by~uuid
93~c~vanaarca_weekly_payouts.results~jsonb not null
93~o~vanaarca_settings.id~c4ca4238
93~o~vanaarca_settings.prize_weekday~cfcd2084
93~o~vanaarca_settings.prize_time~72fb869b
93~o~vanaarca_settings.paid_runs_per_day~eccbc87e
93~o~vanaarca_settings.reward_low~e4da3b7f
93~o~vanaarca_settings.reward_mid~d3d94468
93~o~vanaarca_settings.reward_high~9bf31c7f
93~o~vanaarca_settings.mid_from~d3d94468
93~o~vanaarca_settings.high_from~98f13708
93~o~vanaarca_settings.top_prizes~5337ceb2
93~o~vanaarca_settings.family_prize~c0c7c76d
93~o~vanaarca_settings.family_min_members~c81e728d
93~o~vanaarca_settings.launched_at~97bc592b
93~o~vanaarca_runs.id~e1a04616
93~o~vanaarca_runs.status~083a8a22
93~o~vanaarca_runs.started_at~97bc592b
93~o~vanaarca_runs.reward_xp~cfcd2084
93~o~vanaarca_runs.reward_gold~cfcd2084
93~o~vanaarca_runs.rewards_awarded~68934a3e
93~o~vanaarca_weekly_payouts.paid_at~97bc592b
93~f~vanaarca_open_period()~ea4cfb6f
93~f~vanaarca_period_results(timestamp with time zone,timestamp with time zone)~3594757f
93~f~vanaarca_active_family_members(timestamp with time zone)~a7a6de12
93~f~vanaarca_start_run(uuid,bigint)~444d5bce
93~f~award_vanaarca_run_rewards(uuid)~d4e06097
93~f~vanaarca_next_prize_at(timestamp with time zone,integer,time without time zone)~cddd3876
93~f~vanaarca_process_weekly_payout(uuid)~68d8c88e
93~x~vanaarca_open_period()~authenticated,service_role
93~x~vanaarca_period_results(timestamp with time zone,timestamp with time zone)~service_role
93~x~vanaarca_active_family_members(timestamp with time zone)~service_role
93~x~vanaarca_start_run(uuid,bigint)~service_role
93~x~award_vanaarca_run_rewards(uuid)~authenticated,service_role
93~x~vanaarca_next_prize_at(timestamp with time zone,integer,time without time zone)~anon,authenticated,service_role
93~x~vanaarca_process_weekly_payout(uuid)~service_role
93~g~vanaarca_runs~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
93~g~vanaarca_settings~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
93~g~vanaarca_weekly_payouts~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
93~i~vanaarca_runs_user_date_idx~c8dd95df
93~i~vanaarca_runs_status_finished_idx~ecd50a3d
93~s~vanaarca_runs.vanaarca_runs_seed_check~95af4cc5
93~s~vanaarca_runs.vanaarca_runs_status_check~d67f4259
93~s~vanaarca_runs.vanaarca_runs_end_reason_check~1a84650e
93~s~vanaarca_runs.vanaarca_runs_pkey~90276e02
93~s~vanaarca_runs.vanaarca_runs_user_id_run_date_daily_index_key~1a134bb6
93~s~vanaarca_runs.vanaarca_runs_user_id_fkey~2b5aabff
93~s~vanaarca_settings.vanaarca_settings_prize_weekday_check~0d0b0a97
93~s~vanaarca_settings.vanaarca_settings_id_check~c275b456
93~s~vanaarca_settings.vanaarca_settings_paid_runs_per_day_check~a751d408
93~s~vanaarca_settings.vanaarca_settings_reward_low_check~77c2bfce
93~s~vanaarca_settings.vanaarca_settings_reward_mid_check~746d837a
93~s~vanaarca_settings.vanaarca_settings_reward_high_check~2d299d0c
93~s~vanaarca_settings.vanaarca_settings_mid_from_check~69550e3e
93~s~vanaarca_settings.vanaarca_settings_high_from_check~c3eeafdb
93~s~vanaarca_settings.vanaarca_settings_family_prize_check~85d7bbdd
93~s~vanaarca_settings.vanaarca_settings_family_min_members_check~0d23692f
93~s~vanaarca_settings.vanaarca_settings_pkey~90276e02
93~s~vanaarca_settings.vanaarca_settings_updated_by_fkey~28886c3d
93~s~vanaarca_weekly_payouts.vanaarca_weekly_payouts_pkey~2f5cd80e
93~s~vanaarca_weekly_payouts.vanaarca_weekly_payouts_paid_by_fkey~727e9c84
93~p~public.vanaarca_runs.vanaarca_runs_select_own~f8fc13d9
93~p~public.vanaarca_settings.vanaarca_settings_select~b2c9c9df
94~c~game_plays.points_total~integer
94~f~log_vana_arca_play()~2e23aa96
94~x~log_vana_arca_play()~anon,authenticated,service_role
94~k~public.vanaarca_runs.trg_game_plays_vana_arca~log_vana_arca_play:17:O
94~s~game_plays.game_plays_game_id_check~312f9ef3
95~f~list_unconfirmed_accounts()~c63f4230
95~f~unconfirmed_account_ttl()~85ba8fb5
95~f~handle_new_user()~d4b65220
95~f~delete_expired_unconfirmed_accounts()~67642f8f
95~x~list_unconfirmed_accounts()~service_role
95~x~unconfirmed_account_ttl()~anon,authenticated,service_role
95~x~handle_new_user()~service_role
95~x~delete_expired_unconfirmed_accounts()~service_role
95~k~auth.users.on_auth_user_confirmed~handle_new_user:17:O
95~k~auth.users.on_auth_user_created~handle_new_user:5:O
96~t~ranking_season_history~
96~t~ranking_season_settings~
96~t~ranking_seasons~
96~r~ranking_season_history~true
96~r~ranking_season_settings~true
96~r~ranking_seasons~true
96~c~profiles.season_xp~integer not null
96~c~leaderboard.season_xp~integer
96~c~ranking_season_history.year~integer not null
96~c~ranking_season_history.user_id~uuid not null
96~c~ranking_season_history.full_name~text
96~c~ranking_season_history.avatar_url~text
96~c~ranking_season_history.role~text not null
96~c~ranking_season_history.section~text
96~c~ranking_season_history.season_xp~integer not null
96~c~ranking_season_history.gold~integer not null
96~c~ranking_season_history.score~integer not null
96~c~ranking_season_history.rank_global~integer not null
96~c~ranking_season_history.rank_xp~integer not null
96~c~ranking_season_history.snapshot_at~timestamp with time zone not null
96~c~ranking_season_settings.id~smallint not null
96~c~ranking_season_settings.current_year~integer not null
96~c~ranking_season_settings.season_started_at~timestamp with time zone
96~c~ranking_season_settings.next_reset_at~timestamp with time zone not null
96~c~ranking_season_settings.updated_at~timestamp with time zone
96~c~ranking_season_settings.updated_by~uuid
96~c~ranking_seasons.year~integer not null
96~c~ranking_seasons.started_at~timestamp with time zone
96~c~ranking_seasons.ended_at~timestamp with time zone not null
96~c~ranking_seasons.closed_at~timestamp with time zone not null
96~c~ranking_seasons.closed_by~uuid
96~c~ranking_seasons.manual~boolean not null
96~c~ranking_seasons.members_count~integer not null
96~c~ranking_seasons.highlights~jsonb not null
96~o~ranking_season_settings.id~c4ca4238
96~o~ranking_seasons.closed_at~97bc592b
96~o~ranking_seasons.manual~68934a3e
96~o~ranking_seasons.members_count~cfcd2084
96~o~ranking_seasons.highlights~d545307a
96~o~ranking_season_history.snapshot_at~97bc592b
96~o~profiles.season_xp~cfcd2084
96~f~ranking_season_start()~55c82208
96~f~ranking_process_season_reset()~b45231b1
96~f~ranking_person_json(uuid)~a449b35b
96~f~ranking_set_next_reset(timestamp with time zone)~8c9bfaff
96~f~ranking_close_season_now(integer,text)~cfc14028
96~f~ranking_season_retrospective(integer)~56490562
96~x~reset_all_points(text,boolean,boolean,text)~service_role
96~x~preview_points_reset()~service_role
96~x~ranking_season_start()~anon,authenticated,service_role
96~x~ranking_process_season_reset()~service_role
96~x~ranking_person_json(uuid)~service_role
96~x~ranking_set_next_reset(timestamp with time zone)~authenticated,service_role
96~x~ranking_close_season_now(integer,text)~authenticated,service_role
96~x~ranking_season_retrospective(integer)~authenticated,service_role
96~g~ranking_season_history~anon:SELECT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
96~g~ranking_season_settings~anon:SELECT,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
96~g~ranking_seasons~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
96~q~ranking_seasons.year~anon:SELECT,authenticated:SELECT
96~q~ranking_seasons.started_at~anon:SELECT,authenticated:SELECT
96~q~ranking_seasons.ended_at~anon:SELECT,authenticated:SELECT
96~q~ranking_seasons.closed_at~anon:SELECT,authenticated:SELECT
96~q~ranking_seasons.manual~anon:SELECT,authenticated:SELECT
96~q~ranking_seasons.members_count~anon:SELECT,authenticated:SELECT
96~i~idx_ranking_season_history_year_rank~2f7b37c4
96~s~ranking_season_history.ranking_season_history_pkey~cd1fb51e
96~s~ranking_season_history.ranking_season_history_year_fkey~afd6d7a7
96~s~ranking_season_settings.ranking_season_settings_id_check~c275b456
96~s~ranking_season_settings.ranking_season_settings_pkey~90276e02
96~s~ranking_season_settings.ranking_season_settings_updated_by_fkey~28886c3d
96~s~ranking_seasons.ranking_seasons_pkey~2ecda01b
96~p~public.ranking_season_settings.ranking_season_settings_select~6d8ccb49
96~p~public.ranking_seasons.ranking_seasons_select~6d8ccb49
96~p~public.ranking_season_history.ranking_season_history_select~6d8ccb49
97~v~leaderboard~
97~d~leaderboard~bda404a4
97~c~profiles.season_gold~integer not null
97~c~leaderboard.season_gold~integer
97~c~ranking_season_history.season_gold~integer not null
97~o~profiles.season_gold~cfcd2084
97~o~ranking_season_history.season_gold~cfcd2084
97~f~update_profile_totals()~015ecd2b~848749eb@1,e1064c0f@96
97~f~get_leaderboard_at_date(timestamp with time zone)~b5945b40~1b0d13f3@54,6323453e@84,e3c57473@96
97~f~ranking_season_highlights(timestamp with time zone,timestamp with time zone)~3dc5e316~dafe3742@96
97~f~protect_point_totals()~faeb5852~e7a33a32@37,15487643@96
97~f~ranking_season_standings(timestamp with time zone,timestamp with time zone)~d3dc20f4~789f1506@96
97~f~ranking_close_season_internal(integer,timestamp with time zone,uuid,boolean)~e9e8f2f4~8ecb9b2b@96
97~f~ranking_preview_season()~7996b1d8~3d98e603@96
97~f~audit_points_mismatches()~925cf7d8~00d43a1a@37,32fd3cf9@96
97~f~audit_fix_totals()~6151cc58~9277118e@37,9fe9131a@96
97~x~update_profile_totals()~anon,authenticated,service_role
97~x~get_leaderboard_at_date(timestamp with time zone)~anon,authenticated,service_role
97~x~ranking_season_highlights(timestamp with time zone,timestamp with time zone)~service_role
97~x~protect_point_totals()~anon,authenticated,service_role
97~x~ranking_season_standings(timestamp with time zone,timestamp with time zone)~service_role
97~x~ranking_close_season_internal(integer,timestamp with time zone,uuid,boolean)~service_role
97~x~ranking_preview_season()~authenticated,service_role
97~x~audit_points_mismatches()~authenticated,service_role
97~x~audit_fix_totals()~authenticated,service_role
98~e~cash_movement_kind.passagem_saida~
98~e~cash_movement_kind.passagem_entrada~
98~e~cash_movement_kind.pagamento_fornecedor~
98~e~cash_movement_kind.sobra_fornecedor~
98~t~cofre_transfers~
98~v~cofre_em_mao~
98~r~cofre_transfers~true
98~d~cofre_em_mao~81d2e3f7
98~c~store_products.preorder_owner_id~uuid
98~c~store_products.ordered_at~timestamp with time zone
98~c~store_products.ordered_by~uuid
98~c~store_products.supplier_paid_eur~numeric(10,2)
98~c~club_cash_movements.pool~text not null
98~c~club_cash_movements.product_id~uuid
98~c~club_cash_movements.transfer_id~uuid
98~c~cofre_transfers.id~uuid not null
98~c~cofre_transfers.created_at~timestamp with time zone not null
98~c~cofre_transfers.created_by~uuid not null
98~c~cofre_transfers.from_holder~uuid not null
98~c~cofre_transfers.from_method~payment_method not null
98~c~cofre_transfers.to_holder~uuid not null
98~c~cofre_transfers.to_method~payment_method not null
98~c~cofre_transfers.amount_eur~numeric(10,2) not null
98~c~cofre_transfers.pool~text not null
98~c~cofre_transfers.product_id~uuid
98~c~cofre_transfers.note~text
98~c~cofre_transfers.status~text not null
98~c~cofre_transfers.resolved_at~timestamp with time zone
98~c~cofre_transfers.resolved_by~uuid
98~c~cofre_em_mao.para_fornecedor_eur~numeric(10,2)
98~o~club_cash_movements.pool~26d3d82b
98~o~cofre_transfers.id~e1a04616
98~o~cofre_transfers.created_at~97bc592b
98~o~cofre_transfers.pool~26d3d82b
98~o~cofre_transfers.status~9c1c076a
98~f~store_products_preorder_guard()~2170485f
98~f~cofre_balance(uuid,payment_method,text,uuid)~f0e593d1
98~f~cofre_record_sale(uuid,uuid,payment_method,date,text)~e14ac781
98~f~cofre_transfer_available(uuid,payment_method,text,uuid,uuid)~0e52789f
98~f~cofre_apply_transfer(uuid)~c723275a
98~f~get_store_product_costs()~fada1a9f~6e15e9a4@82
98~f~store_preorder_mark_ordered(uuid,numeric,payment_method)~5a483276
98~f~store_preorder_undo_ordered(uuid,text)~a58dd129
98~f~cofre_transfer_create(uuid,numeric,payment_method,payment_method,uuid,text,uuid,text)~1d5b0442
98~f~cofre_transfer_confirm(uuid)~2e872839
98~f~cofre_transfer_cancel(uuid)~efc1a429
98~f~refund_purchase(uuid,payment_method)~e6bbe921~dd680e95@83
98~f~set_purchase_receiver(uuid,uuid,payment_method,boolean)~6a2c4faf~1dcfbd1a@83
98~x~store_products_preorder_guard()~service_role
98~x~cofre_balance(uuid,payment_method,text,uuid)~service_role
98~x~cofre_record_sale(uuid,uuid,payment_method,date,text)~service_role
98~x~cofre_transfer_available(uuid,payment_method,text,uuid,uuid)~service_role
98~x~cofre_apply_transfer(uuid)~service_role
98~x~get_store_product_costs()~authenticated,service_role
98~x~store_preorder_mark_ordered(uuid,numeric,payment_method)~authenticated,service_role
98~x~store_preorder_undo_ordered(uuid,text)~authenticated,service_role
98~x~cofre_transfer_create(uuid,numeric,payment_method,payment_method,uuid,text,uuid,text)~authenticated,service_role
98~x~cofre_transfer_confirm(uuid)~authenticated,service_role
98~x~cofre_transfer_cancel(uuid)~authenticated,service_role
98~x~refund_purchase(uuid,payment_method)~authenticated,service_role
98~x~set_purchase_receiver(uuid,uuid,payment_method,boolean)~authenticated,service_role
98~g~cofre_transfers~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
98~q~store_products.ordered_at~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
98~k~public.store_products.store_products_preorder_guard~store_products_preorder_guard:23:O
98~i~club_cash_movements_product_idx~3bba5e23
98~i~cofre_transfers_status_idx~37722590
98~s~store_products.store_products_preorder_owner_id_fkey~b983444b
98~s~store_products.store_products_ordered_by_fkey~aafa8c51
98~s~club_cash_movements.club_cash_movements_product_id_fkey~03aab946
98~s~club_cash_movements.cofre_pool_check~0b904b88
98~s~club_cash_movements.cofre_supplier_kind_check~d2dd999b
98~s~club_cash_movements.club_cash_movements_transfer_id_fkey~44edbde2
98~s~cofre_transfers.cofre_transfers_pkey~90276e02
98~s~cofre_transfers.cofre_transfers_created_by_fkey~880ca2a3
98~s~cofre_transfers.cofre_transfers_from_holder_fkey~49d5c3da
98~s~cofre_transfers.cofre_transfers_to_holder_fkey~33e0c333
98~s~cofre_transfers.cofre_transfers_change_check~3a156b18
98~s~cofre_transfers.cofre_transfers_amount_eur_check~0063a58d
98~s~cofre_transfers.cofre_transfers_note_check~8c9efb97
98~s~cofre_transfers.cofre_transfers_pool_check~0b904b88
98~s~cofre_transfers.cofre_transfers_status_check~be8f0f1c
98~s~cofre_transfers.cofre_transfers_product_id_fkey~03aab946
98~s~cofre_transfers.cofre_transfers_resolved_by_fkey~97fb2ecf
98~p~public.cofre_transfers.Cofre: coordenação real lê passagens~27fe2c1e
99~t~club_mandates~
99~r~club_mandates~true
99~c~club_mandates.id~uuid not null
99~c~club_mandates.profile_id~uuid
99~c~club_mandates.person_name~text not null
99~c~club_mandates.title~text not null
99~c~club_mandates.starts_on~date not null
99~c~club_mandates.ends_on~date
99~c~club_mandates.created_by~uuid
99~c~club_mandates.created_at~timestamp with time zone not null
99~o~club_mandates.id~e1a04616
99~o~club_mandates.created_by~9871d3a2
99~o~club_mandates.created_at~97bc592b
99~g~club_mandates~authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
99~i~club_mandates_period_idx~81bd5cb5
99~s~club_mandates.club_mandates_person_name_check~6578984f
99~s~club_mandates.club_mandates_title_check~2fab5103
99~s~club_mandates.club_mandates_dates_check~b0187d81
99~s~club_mandates.club_mandates_pkey~90276e02
99~s~club_mandates.club_mandates_profile_id_fkey~02d02240
99~s~club_mandates.club_mandates_created_by_fkey~c4a76d59
99~p~public.club_mandates.Cofre: coordenação real lê mandatos~27fe2c1e
99~p~public.club_mandates.Cofre: coordenação real cria mandatos~cff33f41
99~p~public.club_mandates.Cofre: coordenação real altera mandatos~d1189821
99~p~public.club_mandates.Cofre: coordenação real apaga mandatos~7e5eb89b
100~t~club_role_changes~
100~r~club_role_changes~true
100~c~club_role_changes.id~uuid not null
100~c~club_role_changes.profile_id~uuid not null
100~c~club_role_changes.effective_on~date not null
100~c~club_role_changes.new_role~app_role not null
100~c~club_role_changes.new_leadership_section~app_section
100~c~club_role_changes.new_title~text
100~c~club_role_changes.status~text not null
100~c~club_role_changes.error~text
100~c~club_role_changes.new_mandate_id~uuid
100~c~club_role_changes.created_by~uuid
100~c~club_role_changes.created_at~timestamp with time zone not null
100~c~club_role_changes.done_at~timestamp with time zone
100~o~club_role_changes.id~e1a04616
100~o~club_role_changes.status~9c1c076a
100~o~club_role_changes.created_at~97bc592b
100~f~club_process_role_changes()~a0042e87
100~f~club_role_change_apply(uuid)~cca7891b
100~f~club_role_change_create(uuid,date,app_role,app_section,text)~159fa9fa
100~f~club_role_change_cancel(uuid)~ca55819a
100~x~club_process_role_changes()~service_role
100~x~club_role_change_apply(uuid)~service_role
100~x~club_role_change_create(uuid,date,app_role,app_section,text)~authenticated,service_role
100~x~club_role_change_cancel(uuid)~authenticated,service_role
100~g~club_role_changes~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
100~i~club_role_changes_due_idx~dc9c9bfe
100~i~club_role_changes_one_pending~35d28593
100~s~club_role_changes.club_role_changes_new_title_check~0d994043
100~s~club_role_changes.club_role_changes_status_check~7dd35f31
100~s~club_role_changes.club_role_changes_leadership_check~0bca4b94
100~s~club_role_changes.club_role_changes_title_check~85da09bf
100~s~club_role_changes.club_role_changes_pkey~90276e02
100~s~club_role_changes.club_role_changes_profile_id_fkey~87afe04b
100~s~club_role_changes.club_role_changes_new_mandate_id_fkey~33952268
100~s~club_role_changes.club_role_changes_created_by_fkey~c4a76d59
100~p~public.club_role_changes.Coordenação real lê mudanças de cargo~27fe2c1e
101~e~cash_movement_kind.quota~
101~e~cash_movement_kind.donativo~
101~e~cash_movement_kind.juros~
101~t~quota_settings~
101~t~quota_plans~
101~t~quota_periods~
101~t~quota_exemptions~
101~t~quota_payments~
101~t~quota_charges~
101~r~quota_settings~true
101~r~quota_plans~true
101~r~quota_periods~true
101~r~quota_exemptions~true
101~r~quota_payments~true
101~r~quota_charges~true
101~c~club_cash_movements.quota_payment_id~uuid
101~c~quota_settings.id~boolean not null
101~c~quota_settings.enabled~boolean not null
101~c~quota_settings.updated_at~timestamp with time zone not null
101~c~quota_settings.updated_by~uuid
101~c~quota_plans.id~uuid not null
101~c~quota_plans.starts_on~date not null
101~c~quota_plans.ends_on~date
101~c~quota_plans.periodicity~text not null
101~c~quota_plans.amount_eur~numeric(10,2) not null
101~c~quota_plans.due_day~smallint not null
101~c~quota_plans.skip_months~smallint[] not null
101~c~quota_plans.created_by~uuid
101~c~quota_plans.created_at~timestamp with time zone not null
101~c~quota_periods.id~uuid not null
101~c~quota_periods.plan_id~uuid not null
101~c~quota_periods.periodicity~text not null
101~c~quota_periods.starts_on~date not null
101~c~quota_periods.ends_on~date not null
101~c~quota_periods.due_on~date not null
101~c~quota_periods.amount_eur~numeric(10,2) not null
101~c~quota_periods.forgiven_at~timestamp with time zone
101~c~quota_periods.forgiven_by~uuid
101~c~quota_periods.forgiven_reason~text
101~c~quota_periods.created_at~timestamp with time zone not null
101~c~quota_exemptions.user_id~uuid not null
101~c~quota_exemptions.reason~text
101~c~quota_exemptions.created_by~uuid
101~c~quota_exemptions.created_at~timestamp with time zone not null
101~c~quota_payments.id~uuid not null
101~c~quota_payments.created_at~timestamp with time zone not null
101~c~quota_payments.declared_by~uuid
101~c~quota_payments.status~text not null
101~c~quota_payments.method~payment_method not null
101~c~quota_payments.received_by~uuid not null
101~c~quota_payments.amount_eur~numeric(10,2) not null
101~c~quota_payments.extra_eur~numeric(10,2) not null
101~c~quota_payments.paid_on~date not null
101~c~quota_payments.charge_ids~uuid[] not null
101~c~quota_payments.note~text
101~c~quota_payments.resolved_at~timestamp with time zone
101~c~quota_payments.resolved_by~uuid
101~c~quota_payments.resolved_reason~text
101~c~quota_charges.id~uuid not null
101~c~quota_charges.amount_eur~numeric(10,2) not null
101~c~quota_charges.payment_id~uuid
101~c~quota_charges.forgiven_at~timestamp with time zone
101~c~quota_charges.forgiven_by~uuid
101~c~quota_charges.forgiven_reason~text
101~c~quota_charges.forgiven_with_period~boolean not null
101~c~quota_charges.created_at~timestamp with time zone not null
101~c~store_purchases.extra_eur~numeric(10,2) not null
101~o~quota_settings.id~b326b506
101~o~quota_settings.enabled~68934a3e
101~o~quota_settings.updated_at~97bc592b
101~o~quota_plans.id~e1a04616
101~o~quota_plans.due_day~c9f0f895
101~o~quota_plans.skip_months~d545307a
101~o~quota_plans.created_at~97bc592b
101~o~quota_periods.id~e1a04616
101~o~quota_periods.created_at~97bc592b
101~o~quota_exemptions.created_at~97bc592b
101~o~quota_payments.id~e1a04616
101~o~quota_payments.created_at~97bc592b
101~o~quota_payments.status~37fe5d2e
101~o~quota_payments.extra_eur~cfcd2084
101~o~quota_payments.paid_on~61405da7
101~o~quota_charges.id~e1a04616
101~o~quota_charges.forgiven_with_period~68934a3e
101~o~quota_charges.created_at~97bc592b
101~o~store_purchases.extra_eur~cfcd2084
101~f~quota_period_label(date,date,text)~952dc73d
101~f~quota_period_end(date,text)~26ef1ebd
101~f~quota_plan_starts(uuid,date)~28436fde
101~f~quota_is_payer(uuid)~e3ec1f4e
101~f~quota_open_period(uuid,date)~434b5d73
101~f~cofre_register(cash_movement_kind,numeric,payment_method,text,uuid,date,text)~eaa8fa94~d1ef95d4@83
101~f~quota_add_charges(uuid)~6332c5f1
101~f~quota_future_starts()~efc4867a
101~f~quota_can_act_for(uuid)~dcac3887
101~f~cofre_record_purchase_extra(uuid,numeric,uuid,payment_method,date)~46c1d0a9
101~f~quota_sync()~70f22235
101~f~quota_cancel_declaration(uuid)~198aee88
101~f~cofre_reclassify(uuid,cash_movement_kind,uuid,text)~6189ac97
101~f~quota_save_settings(boolean,text,numeric,integer,integer[],date)~671919fe
101~f~quota_record_payment(uuid[],payment_method,uuid,numeric,date,jsonb)~809ee2b6
101~f~quota_confirm_payment(uuid,payment_method,uuid,numeric)~2f7f0745
101~f~quota_reject_payment(uuid,text)~6486c830
101~f~quota_forgive(uuid[],text)~ad0f178b
101~f~quota_unforgive(uuid[])~0677549d
101~f~quota_forgive_period(uuid,text)~a055c47d
101~f~quota_unforgive_period(uuid)~9107004c
101~f~cofre_reverse(uuid,text)~0fa54a16~c3b227bd@83,31ffa304@98
101~f~mark_purchase_paid(uuid,boolean,payment_method,uuid,numeric)~5f611129
101~f~store_purchase_add_extra(uuid,numeric,uuid,payment_method,date)~4a1ed3d1
101~f~correct_purchase_payment(uuid,uuid,payment_method,text)~be10114e~ea0e938c@83,110597ec@98
101~x~quota_period_label(date,date,text)~authenticated,service_role
101~x~quota_period_end(date,text)~authenticated,service_role
101~x~quota_plan_starts(uuid,date)~service_role
101~x~quota_is_payer(uuid)~service_role
101~x~quota_open_period(uuid,date)~service_role
101~x~cofre_register(cash_movement_kind,numeric,payment_method,text,uuid,date,text)~authenticated,service_role
101~x~quota_add_charges(uuid)~service_role
101~x~quota_future_starts()~service_role
101~x~quota_can_act_for(uuid)~service_role
101~x~cofre_record_purchase_extra(uuid,numeric,uuid,payment_method,date)~service_role
101~x~quota_sync()~service_role
101~x~quota_cancel_declaration(uuid)~authenticated,service_role
101~x~cofre_reclassify(uuid,cash_movement_kind,uuid,text)~authenticated,service_role
101~x~quota_save_settings(boolean,text,numeric,integer,integer[],date)~authenticated,service_role
101~x~quota_record_payment(uuid[],payment_method,uuid,numeric,date,jsonb)~authenticated,service_role
101~x~quota_confirm_payment(uuid,payment_method,uuid,numeric)~authenticated,service_role
101~x~quota_reject_payment(uuid,text)~authenticated,service_role
101~x~quota_forgive(uuid[],text)~authenticated,service_role
101~x~quota_unforgive(uuid[])~authenticated,service_role
101~x~quota_forgive_period(uuid,text)~authenticated,service_role
101~x~quota_unforgive_period(uuid)~authenticated,service_role
101~x~cofre_reverse(uuid,text)~authenticated,service_role
101~x~mark_purchase_paid(uuid,boolean,payment_method,uuid,numeric)~authenticated,service_role
101~x~store_purchase_add_extra(uuid,numeric,uuid,payment_method,date)~authenticated,service_role
101~x~correct_purchase_payment(uuid,uuid,payment_method,text)~authenticated,service_role
101~g~quota_settings~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
101~g~quota_plans~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
101~g~quota_periods~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
101~g~quota_exemptions~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
101~g~quota_payments~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
101~g~quota_charges~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
101~i~quota_payments_status_idx~7815fc01
101~i~quota_plans_one_open~b02bc253
101~i~quota_charges_payment_idx~6ce9f7bc
101~i~quota_charges_user_idx~8b0d73ef
101~i~club_cash_movements_quota_payment_idx~aea72587
101~s~club_cash_movements.club_cash_movements_quota_payment_id_fkey~8384a01a
101~s~club_cash_movements.cofre_purchase_kind_check~1547db5e
101~s~quota_settings.quota_settings_updated_by_fkey~28886c3d
101~s~quota_settings.quota_settings_id_check~ba6abf74
101~s~quota_settings.quota_settings_pkey~90276e02
101~s~quota_plans.quota_plans_starts_on_check~5c48d927
101~s~quota_plans.quota_plans_check~b0187d81
101~s~quota_plans.quota_plans_periodicity_check~a42a9e86
101~s~quota_plans.quota_plans_amount_eur_check~9ac039e8
101~s~quota_plans.quota_plans_due_day_check~d0cc808f
101~s~quota_plans.quota_plans_skip_check~c60b0f93
101~s~quota_plans.quota_plans_pkey~90276e02
101~s~quota_plans.quota_plans_created_by_fkey~c4a76d59
101~s~quota_periods.quota_periods_periodicity_check~a42a9e86
101~s~quota_periods.quota_periods_check~a0474a3e
101~s~quota_periods.quota_periods_amount_eur_check~0063a58d
101~s~quota_periods.quota_periods_forgiven_reason_check~c6949ce6
101~s~quota_periods.quota_periods_pkey~90276e02
101~s~quota_periods.quota_periods_starts_on_key~f39bdf2e
101~s~quota_periods.quota_periods_plan_id_fkey~fdcc0640
101~s~quota_periods.quota_periods_forgiven_by_fkey~f946bdbb
101~s~quota_exemptions.quota_exemptions_reason_check~6e2c9e6c
101~s~quota_exemptions.quota_exemptions_pkey~9f59b261
101~s~quota_exemptions.quota_exemptions_user_id_fkey~2b5aabff
101~s~quota_exemptions.quota_exemptions_created_by_fkey~c4a76d59
101~s~quota_payments.quota_payments_status_check~2b59b9d2
101~s~quota_payments.quota_payments_amount_eur_check~0063a58d
101~s~quota_payments.quota_payments_extra_eur_check~915c4d07
101~s~quota_payments.quota_payments_note_check~8c9efb97
101~s~quota_payments.quota_payments_resolved_reason_check~3347ceee
101~s~quota_payments.quota_payments_pkey~90276e02
101~s~quota_payments.quota_payments_declared_by_fkey~a5c436ce
101~s~quota_payments.quota_payments_received_by_fkey~d54ae46d
101~s~quota_payments.quota_payments_resolved_by_fkey~911a1282
101~s~quota_charges.quota_charges_amount_eur_check~0063a58d
101~s~quota_charges.quota_charges_forgiven_reason_check~c6949ce6
101~s~quota_charges.quota_charges_paid_or_forgiven~db763a8a
101~s~quota_charges.quota_charges_pkey~90276e02
101~s~quota_charges.quota_charges_one_per_period~5844b16d
101~s~quota_charges.quota_charges_period_id_fkey~82632093
101~s~quota_charges.quota_charges_user_id_fkey~2b5aabff
101~s~quota_charges.quota_charges_payment_id_fkey~1336e07f
101~s~quota_charges.quota_charges_forgiven_by_fkey~f946bdbb
101~s~store_purchases.store_purchases_extra_check~915c4d07
101~p~public.quota_settings.Quotas: membros leem as definições~b2c9c9df
101~p~public.quota_plans.Quotas: membros leem os planos~b2c9c9df
101~p~public.quota_periods.Quotas: membros leem os períodos~b2c9c9df
101~p~public.quota_exemptions.Quotas: coordenação real lê os isentos~27fe2c1e
101~p~public.quota_payments.Quotas: coordenação real lê os pagamentos~27fe2c1e
101~p~public.quota_charges.Quotas: coordenação real lê as quotas~27fe2c1e
102~e~cash_movement_kind.contribuicao~
102~t~event_fee_exemptions~
102~r~event_fee_exemptions~true
102~c~events.fee_eur~numeric(10,2)
102~c~quota_settings.event_fees_enabled~boolean not null
102~c~quota_settings.event_fee_default_eur~numeric(10,2) not null
102~c~event_fee_exemptions.user_id~uuid not null
102~c~event_fee_exemptions.reason~text
102~c~event_fee_exemptions.created_by~uuid
102~c~event_fee_exemptions.created_at~timestamp with time zone not null
102~c~quota_charges.period_id~uuid
102~c~quota_charges.event_id~uuid
102~o~quota_settings.event_fees_enabled~68934a3e
102~o~quota_settings.event_fee_default_eur~c4ca4238
102~o~event_fee_exemptions.created_at~97bc592b
102~f~quota_event_attendance_changed()~3de4560d
102~f~quota_is_event_payer(uuid)~ff148c20
102~f~quota_save_event_settings(boolean,numeric)~9e10f88b
102~f~quota_set_exempt(uuid,boolean,text,boolean)~fbdfbba4~02130faa@101
102~x~quota_event_attendance_changed()~service_role
102~x~quota_is_event_payer(uuid)~service_role
102~x~quota_save_event_settings(boolean,numeric)~authenticated,service_role
102~x~quota_set_exempt(uuid,boolean,text,boolean)~authenticated,service_role
102~g~event_fee_exemptions~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
102~k~public.event_attendance.quota_event_attendance_changed~quota_event_attendance_changed:29:O
102~k~public.events.quota_event_keep_paid~quota_event_keep_paid:11:O
102~i~quota_charges_one_per_event~77e2586a
102~s~events.events_fee_check~b250b7a0
102~s~quota_settings.quota_settings_event_fee_check~4ae1a8fa
102~s~event_fee_exemptions.event_fee_exemptions_reason_check~6e2c9e6c
102~s~event_fee_exemptions.event_fee_exemptions_pkey~9f59b261
102~s~event_fee_exemptions.event_fee_exemptions_user_id_fkey~2b5aabff
102~s~event_fee_exemptions.event_fee_exemptions_created_by_fkey~c4a76d59
102~s~quota_charges.quota_charges_event_id_fkey~f0c0f096
102~s~quota_charges.quota_charges_source_check~73ab4d35
102~p~public.event_fee_exemptions.Contribuições: coordenação real lê os isentos~27fe2c1e
103~e~cash_movement_kind.inscricao~
103~c~events.price_eur~numeric(10,2)
103~c~quota_charges.user_id~uuid
103~c~quota_charges.kind~text not null
103~c~quota_charges.guest_name~text
103~c~quota_charges.refunded_at~timestamp with time zone
103~c~quota_charges.refunded_by~uuid
103~c~quota_charges.refund_reason~text
103~f~quota_charges_default_kind()~105a6f6e
103~f~quota_event_mode_guard()~a226fa7b
103~f~quota_event_keep_paid()~b02edc27~935fa503@102
103~f~quota_my_overview()~cb3041ad~977a7289@101,1857cfa6@102
103~f~quota_sync_event_charges(uuid)~4019143b~19ae08fd@102
103~f~quota_event_rsvp_changed()~3de4560d
103~f~quota_event_fee_changed()~0a5018f7~0704fb5e@102
103~f~quota_collect_charges(uuid[],jsonb,boolean)~7e74db43~2d5b27d3@101,7826f7d3@102
103~f~quota_payment_label(uuid)~cdca3551~af6555d8@101,a1426bc4@102
103~f~quota_record_movements(uuid)~f0ebc29e~56a48817@101,d4a30b53@102
103~f~quota_last_rejected(uuid,text)~273e72f1
103~f~quota_reverse_payment(uuid,text)~bbb6795b~68617598@101,2671c5dc@102
103~f~quota_declare_payment(uuid[],payment_method,uuid,jsonb,text)~cabfbabe~fc1f4a77@101,b2e2d5ac@102
103~f~quota_set_event_exempt(uuid,boolean,text,boolean)~53cecac4~7ec678da@102
103~f~quota_register_guest(uuid,text,payment_method,uuid,numeric,date)~6a7dcc7b
103~f~quota_refund_charge(uuid,payment_method,text)~bfecbe04
103~f~event_unpaid_registrations(uuid)~b1f73028
103~f~cofre_sign(cash_movement_kind,cash_movement_kind)~004c134b~3ceca501@83,b03a1c49@98,24229b98@101,046f72c0@102
103~x~quota_charges_default_kind()~service_role
103~x~quota_event_mode_guard()~service_role
103~x~quota_event_keep_paid()~service_role
103~x~quota_my_overview()~authenticated,service_role
103~x~quota_sync_event_charges(uuid)~service_role
103~x~quota_event_rsvp_changed()~service_role
103~x~quota_event_fee_changed()~service_role
103~x~quota_collect_charges(uuid[],jsonb,boolean)~service_role
103~x~quota_payment_label(uuid)~service_role
103~x~quota_record_movements(uuid)~service_role
103~x~quota_last_rejected(uuid,text)~service_role
103~x~quota_reverse_payment(uuid,text)~authenticated,service_role
103~x~quota_declare_payment(uuid[],payment_method,uuid,jsonb,text)~authenticated,service_role
103~x~quota_set_event_exempt(uuid,boolean,text,boolean)~authenticated,service_role
103~x~quota_register_guest(uuid,text,payment_method,uuid,numeric,date)~authenticated,service_role
103~x~quota_refund_charge(uuid,payment_method,text)~authenticated,service_role
103~x~event_unpaid_registrations(uuid)~authenticated,service_role
103~x~cofre_sign(cash_movement_kind,cash_movement_kind)~authenticated,service_role
103~k~public.events.quota_event_mode_guard~quota_event_mode_guard:19:O
103~k~public.events.quota_event_fee_changed~quota_event_fee_changed:21:O
103~k~public.event_rsvps.quota_event_rsvp_changed~quota_event_rsvp_changed:29:O
103~k~public.quota_charges.quota_charges_default_kind~quota_charges_default_kind:7:O
103~s~events.events_price_check~85047c8a
103~s~events.events_money_mode_check~c500ba38
103~s~club_cash_movements.cofre_quota_kind_check~923126b2
103~s~quota_charges.quota_charges_refunded_by_fkey~3958bc2e
103~s~quota_charges.quota_charges_kind_check~f950df9b
103~s~quota_charges.quota_charges_guest_check~c1bd979f
103~s~quota_charges.quota_charges_refund_check~815f69f2
104~t~game_point_campaigns~
104~r~game_point_campaigns~true
104~c~game_point_campaigns.id~uuid not null
104~c~game_point_campaigns.game_id~text not null
104~c~game_point_campaigns.multiplier~numeric(4,2) not null
104~c~game_point_campaigns.starts_at~timestamp with time zone not null
104~c~game_point_campaigns.ends_at~timestamp with time zone not null
104~c~game_point_campaigns.created_by~uuid
104~c~game_point_campaigns.created_at~timestamp with time zone not null
104~o~game_point_campaigns.id~e1a04616
104~o~game_point_campaigns.created_at~97bc592b
104~f~game_points_multiplier(text)~dbe3deae~c3dc65aa@48
104~x~game_points_multiplier(text)~anon,authenticated,service_role
104~g~game_point_campaigns~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
104~i~game_point_campaigns_game_ends_idx~b795be11
104~s~game_point_campaigns.game_point_campaigns_multiplier_range~8e392728
104~s~game_point_campaigns.game_point_campaigns_window~62c3b74c
104~s~game_point_campaigns.game_point_campaigns_pkey~90276e02
104~s~game_point_campaigns.game_point_campaigns_created_by_fkey~c4a76d59
104~p~public.game_point_campaigns.Anyone can view point campaigns~6d8ccb49
104~p~public.game_point_campaigns.Coordinators can insert point campaigns~f5b4c215
104~p~public.game_point_campaigns.Coordinators can update point campaigns~85cb9c29
104~p~public.game_point_campaigns.Coordinators can delete point campaigns~f3593aa5
105~c~events.ja_event_id~text
105~c~events.ja_url~text
105~i~events_ja_event_id_key~a9970c28
105~s~events.events_ja_event_id_check~d51e658a
105~s~events.events_ja_url_check~e4b90b30
106~t~game_endless_settings~
106~t~endless_stats~
106~t~endless_plays~
106~t~vantur_endless_rounds~
106~t~vana_codigo_endless_rounds~
106~t~vanatrilha_endless_rounds~
106~r~game_endless_settings~true
106~r~endless_stats~true
106~r~endless_plays~true
106~r~vantur_endless_rounds~true
106~r~vana_codigo_endless_rounds~true
106~r~vanatrilha_endless_rounds~true
106~c~game_endless_settings.game_id~text not null
106~c~game_endless_settings.enabled~boolean not null
106~c~game_endless_settings.xp_per_win~integer not null
106~c~game_endless_settings.daily_cap_xp~integer not null
106~c~game_endless_settings.updated_by~uuid
106~c~game_endless_settings.updated_at~timestamp with time zone not null
106~c~endless_stats.user_id~uuid not null
106~c~endless_stats.game_id~text not null
106~c~endless_stats.current_streak~integer not null
106~c~endless_stats.best_streak~integer not null
106~c~endless_stats.rounds~integer not null
106~c~endless_stats.wins~integer not null
106~c~endless_stats.updated_at~timestamp with time zone not null
106~c~endless_plays.game_id~text not null
106~c~endless_plays.user_id~uuid not null
106~c~endless_plays.play_date~date not null
106~c~endless_plays.rounds~integer not null
106~c~endless_plays.wins~integer not null
106~c~endless_plays.attempts_won~integer not null
106~c~endless_plays.best_streak~integer not null
106~c~endless_plays.xp~integer not null
106~c~endless_plays.hit_cap~boolean not null
106~c~endless_plays.first_at~timestamp with time zone not null
106~c~endless_plays.last_at~timestamp with time zone not null
106~c~vantur_endless_rounds.id~uuid not null
106~c~vantur_endless_rounds.user_id~uuid not null
106~c~vantur_endless_rounds.secret_word~text not null
106~c~vantur_endless_rounds.attempts~text[] not null
106~c~vantur_endless_rounds.status~text not null
106~c~vantur_endless_rounds.rewarded~boolean not null
106~c~vantur_endless_rounds.reward_xp~integer not null
106~c~vantur_endless_rounds.created_at~timestamp with time zone not null
106~c~vantur_endless_rounds.finished_at~timestamp with time zone
106~c~vana_codigo_endless_rounds.id~uuid not null
106~c~vana_codigo_endless_rounds.user_id~uuid not null
106~c~vana_codigo_endless_rounds.secret_text~text not null
106~c~vana_codigo_endless_rounds.code_type~text not null
106~c~vana_codigo_endless_rounds.attempts~text[] not null
106~c~vana_codigo_endless_rounds.revealed_indices~integer[] not null
106~c~vana_codigo_endless_rounds.status~text not null
106~c~vana_codigo_endless_rounds.rewarded~boolean not null
106~c~vana_codigo_endless_rounds.reward_xp~integer not null
106~c~vana_codigo_endless_rounds.created_at~timestamp with time zone not null
106~c~vana_codigo_endless_rounds.finished_at~timestamp with time zone
106~c~vanatrilha_endless_rounds.id~uuid not null
106~c~vanatrilha_endless_rounds.user_id~uuid not null
106~c~vanatrilha_endless_rounds.question_id~uuid not null
106~c~vanatrilha_endless_rounds.option_order~smallint[] not null
106~c~vanatrilha_endless_rounds.chosen_index~smallint
106~c~vanatrilha_endless_rounds.status~text not null
106~c~vanatrilha_endless_rounds.rewarded~boolean not null
106~c~vanatrilha_endless_rounds.reward_xp~integer not null
106~c~vanatrilha_endless_rounds.created_at~timestamp with time zone not null
106~c~vanatrilha_endless_rounds.finished_at~timestamp with time zone
106~o~game_endless_settings.enabled~b326b506
106~o~game_endless_settings.xp_per_win~c4ca4238
106~o~game_endless_settings.daily_cap_xp~d3d94468
106~o~game_endless_settings.updated_at~97bc592b
106~o~endless_stats.current_streak~cfcd2084
106~o~endless_stats.best_streak~cfcd2084
106~o~endless_stats.rounds~cfcd2084
106~o~endless_stats.wins~cfcd2084
106~o~endless_stats.updated_at~97bc592b
106~o~endless_plays.rounds~cfcd2084
106~o~endless_plays.wins~cfcd2084
106~o~endless_plays.attempts_won~cfcd2084
106~o~endless_plays.best_streak~cfcd2084
106~o~endless_plays.xp~cfcd2084
106~o~endless_plays.hit_cap~68934a3e
106~o~endless_plays.first_at~97bc592b
106~o~endless_plays.last_at~97bc592b
106~o~vantur_endless_rounds.id~e1a04616
106~o~vantur_endless_rounds.attempts~d545307a
106~o~vantur_endless_rounds.status~083a8a22
106~o~vantur_endless_rounds.rewarded~68934a3e
106~o~vantur_endless_rounds.reward_xp~cfcd2084
106~o~vantur_endless_rounds.created_at~97bc592b
106~o~vana_codigo_endless_rounds.id~e1a04616
106~o~vana_codigo_endless_rounds.attempts~d545307a
106~o~vana_codigo_endless_rounds.revealed_indices~d545307a
106~o~vana_codigo_endless_rounds.status~083a8a22
106~o~vana_codigo_endless_rounds.rewarded~68934a3e
106~o~vana_codigo_endless_rounds.reward_xp~cfcd2084
106~o~vana_codigo_endless_rounds.created_at~97bc592b
106~o~vanatrilha_endless_rounds.id~e1a04616
106~o~vanatrilha_endless_rounds.status~083a8a22
106~o~vanatrilha_endless_rounds.rewarded~68934a3e
106~o~vanatrilha_endless_rounds.reward_xp~cfcd2084
106~o~vanatrilha_endless_rounds.created_at~97bc592b
106~f~cleanup_endless_rounds()~fd52b918
106~f~endless_round_finished()~b07c494d
106~f~endless_day_start()~3f21257a
106~f~award_endless_win(text,uuid)~6db4c921
106~x~cleanup_endless_rounds()~service_role
106~x~endless_round_finished()~anon,authenticated,service_role
106~x~endless_day_start()~anon,authenticated,service_role
106~x~award_endless_win(text,uuid)~authenticated,service_role
106~g~game_endless_settings~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
106~g~endless_stats~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
106~g~endless_plays~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
106~g~vantur_endless_rounds~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
106~g~vana_codigo_endless_rounds~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
106~g~vanatrilha_endless_rounds~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
106~k~public.vantur_endless_rounds.trg_vantur_endless_finished~endless_round_finished:17:O
106~k~public.vana_codigo_endless_rounds.trg_vana_codigo_endless_finished~endless_round_finished:17:O
106~k~public.vanatrilha_endless_rounds.trg_vanatrilha_endless_finished~endless_round_finished:17:O
106~i~vantur_endless_rounds_user_idx~e8271927
106~i~vanatrilha_endless_rounds_one_playing~ad0c5ff2
106~i~vana_codigo_endless_rounds_user_idx~f079649a
106~i~vanatrilha_endless_rounds_user_idx~8941397d
106~i~endless_plays_date_idx~a3972a10
106~i~vantur_endless_rounds_one_playing~20adc7d3
106~i~vana_codigo_endless_rounds_one_playing~3cfb053e
106~s~game_endless_settings.game_endless_settings_game_id_check~1685227d
106~s~game_endless_settings.game_endless_settings_xp_per_win_check~552aa119
106~s~game_endless_settings.game_endless_settings_daily_cap_xp_check~4653bec6
106~s~game_endless_settings.game_endless_settings_pkey~2596569e
106~s~endless_stats.endless_stats_current_streak_check~229a94b5
106~s~endless_stats.endless_stats_best_streak_check~89c29e24
106~s~endless_stats.endless_stats_rounds_check~c3708cbc
106~s~endless_stats.endless_stats_wins_check~b97897a8
106~s~endless_stats.endless_stats_pkey~fd9e2644
106~s~endless_stats.endless_stats_user_id_fkey~2b5aabff
106~s~endless_plays.endless_plays_pkey~b192fd9d
106~s~endless_plays.endless_plays_user_id_fkey~2b5aabff
106~s~vantur_endless_rounds.vantur_endless_rounds_status_check~e4f80ec5
106~s~vantur_endless_rounds.vantur_endless_attempts_max~c3161aa1
106~s~vantur_endless_rounds.vantur_endless_rounds_pkey~90276e02
106~s~vantur_endless_rounds.vantur_endless_rounds_user_id_fkey~2b5aabff
106~s~vana_codigo_endless_rounds.vana_codigo_endless_rounds_pkey~90276e02
106~s~vana_codigo_endless_rounds.vana_codigo_endless_rounds_user_id_fkey~2b5aabff
106~s~vana_codigo_endless_rounds.vana_codigo_endless_rounds_secret_text_check~c6d3fa12
106~s~vana_codigo_endless_rounds.vana_codigo_endless_rounds_code_type_check~fd3e5c0a
106~s~vana_codigo_endless_rounds.vana_codigo_endless_rounds_status_check~e4f80ec5
106~s~vana_codigo_endless_rounds.vana_codigo_endless_attempts_max~436d55c0
106~s~vanatrilha_endless_rounds.vanatrilha_endless_rounds_option_order_check~fafa2a58
106~s~vanatrilha_endless_rounds.vanatrilha_endless_rounds_chosen_index_check~1d19c398
106~s~vanatrilha_endless_rounds.vanatrilha_endless_rounds_status_check~e4f80ec5
106~s~vanatrilha_endless_rounds.vanatrilha_endless_rounds_pkey~90276e02
106~s~vanatrilha_endless_rounds.vanatrilha_endless_rounds_user_id_fkey~2b5aabff
106~s~vanatrilha_endless_rounds.vanatrilha_endless_rounds_question_id_fkey~623e6221
106~p~public.game_endless_settings.Anyone can view endless settings~6d8ccb49
106~p~public.game_endless_settings.Coordinators can insert endless settings~f5b4c215
106~p~public.game_endless_settings.Coordinators can update endless settings~85cb9c29
106~p~public.endless_stats.Users view own endless stats~31e1ca63
106~p~public.endless_plays.endless_plays_select~a72691e6
106~p~public.vantur_endless_rounds.Users view own endless rounds~31e1ca63
106~p~public.vana_codigo_endless_rounds.Users view own codigo endless rounds~31e1ca63
106~p~public.vanatrilha_endless_rounds.Users view own trilha endless rounds~31e1ca63
108~t~store_gift_recipients~
108~r~store_gift_recipients~true
108~c~store_gift_recipients.id~uuid not null
108~c~store_gift_recipients.purchase_id~uuid not null
108~c~store_gift_recipients.recipient_id~uuid
108~c~store_gift_recipients.assigned_at~timestamp with time zone not null
108~c~store_gift_recipients.assigned_by~uuid
108~c~store_gift_recipients.delivered_at~timestamp with time zone
108~c~store_gift_recipients.delivered_by~uuid
108~c~store_purchases.is_gift~boolean not null
108~c~store_purchases.gift_show_name~boolean not null
108~c~store_purchases.gift_delivered~integer not null
108~o~store_purchases.is_gift~68934a3e
108~o~store_purchases.gift_show_name~68934a3e
108~o~store_purchases.gift_delivered~cfcd2084
108~o~store_gift_recipients.id~e1a04616
108~o~store_gift_recipients.assigned_at~97bc592b
108~f~get_guest_purchases(uuid[])~cfdd2e25~ebf24ad1@58,9fb2f897@83
108~f~cofre_purchase_label(uuid)~ba292ffa~202731ba@83
108~f~cancel_my_purchase(uuid,uuid)~dd0b1dc6~4cc8e7b8@58,7f211474@82
108~f~store_purchase_gift_guard()~6f5e4ee4
108~f~store_gift_refresh(uuid)~4c7e3043
108~f~store_gift_unassign(uuid,uuid)~78388c56
108~f~store_gift_assign(uuid,uuid[],boolean)~eb300d06
108~f~store_gift_deliver(uuid,uuid[])~5f45e843
108~f~store_gift_undo_delivery(uuid,uuid)~589975c7
108~f~get_my_received_gifts()~48f21afa
108~f~cofre_store_summary(date,date)~4834f732~013bbbb9@83
108~x~get_guest_purchases(uuid[])~anon,authenticated,service_role
108~x~cofre_purchase_label(uuid)~service_role
108~x~cancel_my_purchase(uuid,uuid)~anon,authenticated,service_role
108~x~store_purchase_gift_guard()~service_role
108~x~store_gift_refresh(uuid)~service_role
108~x~store_gift_unassign(uuid,uuid)~authenticated,service_role
108~x~store_gift_assign(uuid,uuid[],boolean)~authenticated,service_role
108~x~store_gift_deliver(uuid,uuid[])~authenticated,service_role
108~x~store_gift_undo_delivery(uuid,uuid)~authenticated,service_role
108~x~get_my_received_gifts()~authenticated,service_role
108~x~cofre_store_summary(date,date)~authenticated,service_role
108~g~store_gift_recipients~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
108~k~public.store_purchases.store_purchases_gift_guard~store_purchase_gift_guard:19:O
108~i~store_gift_recipients_recipient_idx~25c58dc0
108~i~store_gift_recipients_purchase_idx~3c61aa51
108~s~store_gift_recipients.store_gift_recipients_recipient_id_fkey~e0e82394
108~s~store_gift_recipients.store_gift_recipients_assigned_by_fkey~1ae0a911
108~s~store_gift_recipients.store_gift_recipients_delivered_by_fkey~512a5a00
108~s~store_gift_recipients.store_gift_recipients_pkey~90276e02
108~s~store_gift_recipients.store_gift_recipients_purchase_id_fkey~e94d5c01
108~s~store_purchases.store_purchases_gift_check~d3e6365a
108~p~public.store_gift_recipients.Ofertas: coordenação real lê~27fe2c1e
109~t~app_local_devices~
109~t~app_local_activation_codes~
109~r~app_local_devices~true
109~r~app_local_activation_codes~true
109~c~app_local_devices.id~uuid not null
109~c~app_local_devices.name~text not null
109~c~app_local_devices.public_key~text not null
109~c~app_local_devices.activated_by~uuid
109~c~app_local_devices.created_at~timestamp with time zone not null
109~c~app_local_devices.last_sync_at~timestamp with time zone
109~c~app_local_devices.expires_at~timestamp with time zone not null
109~c~app_local_devices.revoked_at~timestamp with time zone
109~c~app_local_devices.revoked_by~uuid
109~c~app_local_devices.app_version~text
109~c~app_local_activation_codes.code~text not null
109~c~app_local_activation_codes.device_public_key~text not null
109~c~app_local_activation_codes.device_name~text not null
109~c~app_local_activation_codes.app_version~text
109~c~app_local_activation_codes.status~text not null
109~c~app_local_activation_codes.device_id~uuid
109~c~app_local_activation_codes.approved_by~uuid
109~c~app_local_activation_codes.created_at~timestamp with time zone not null
109~c~app_local_activation_codes.expires_at~timestamp with time zone not null
109~o~app_local_devices.id~e1a04616
109~o~app_local_devices.created_at~97bc592b
109~o~app_local_activation_codes.status~d1dfad06
109~o~app_local_activation_codes.created_at~97bc592b
109~g~app_local_devices~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
109~g~app_local_activation_codes~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
109~i~app_local_activation_codes_pending_idx~1155025e
109~s~app_local_devices.app_local_devices_name_check~fab984b0
109~s~app_local_devices.app_local_devices_pkey~90276e02
109~s~app_local_devices.app_local_devices_public_key_key~2b64a4f4
109~s~app_local_devices.app_local_devices_activated_by_fkey~1b86c030
109~s~app_local_devices.app_local_devices_revoked_by_fkey~b09e3909
109~s~app_local_activation_codes.app_local_activation_codes_code_check~22789929
109~s~app_local_activation_codes.app_local_activation_codes_device_name_check~a306f117
109~s~app_local_activation_codes.app_local_activation_codes_status_check~74c36131
109~s~app_local_activation_codes.app_local_activation_codes_pkey~064a8217
109~s~app_local_activation_codes.app_local_activation_codes_device_id_fkey~464620e7
109~s~app_local_activation_codes.app_local_activation_codes_approved_by_fkey~5a9a1485
109~p~public.app_local_devices.Vana Local: coordenação real lê os PCs~27fe2c1e
109~p~public.app_local_activation_codes.Vana Local: coordenação real lê os códigos~27fe2c1e
110~t~app_local_batches~
110~t~app_local_unassigned~
110~r~app_local_batches~true
110~r~app_local_unassigned~true
110~c~vana_quest_sessions.source~text not null
110~c~vana_quest_sessions.local_device_id~uuid
110~c~vanacamp_sessions.source~text not null
110~c~vanacamp_sessions.local_device_id~uuid
110~c~vanawords_sessions.source~text not null
110~c~vanawords_sessions.local_device_id~uuid
110~c~vanasketch_sessions.source~text not null
110~c~vanasketch_sessions.local_device_id~uuid
110~c~vanaespada_sessions.source~text not null
110~c~vanaespada_sessions.local_device_id~uuid
110~c~app_local_batches.id~uuid not null
110~c~app_local_batches.game_id~text not null
110~c~app_local_batches.device_id~uuid
110~c~app_local_batches.played_at~timestamp with time zone not null
110~c~app_local_batches.payload~jsonb not null
110~c~app_local_batches.signature~text not null
110~c~app_local_batches.status~text not null
110~c~app_local_batches.reason~text
110~c~app_local_batches.created_at~timestamp with time zone not null
110~c~app_local_unassigned.id~uuid not null
110~c~app_local_unassigned.batch_id~uuid not null
110~c~app_local_unassigned.game_id~text not null
110~c~app_local_unassigned.guest_name~text not null
110~c~app_local_unassigned.xp~integer not null
110~c~app_local_unassigned.gold~integer not null
110~c~app_local_unassigned.played_at~timestamp with time zone not null
110~c~app_local_unassigned.description~text not null
110~c~app_local_unassigned.suggested_user_id~uuid
110~c~app_local_unassigned.status~text not null
110~c~app_local_unassigned.assigned_to~uuid
110~c~app_local_unassigned.resolved_by~uuid
110~c~app_local_unassigned.resolved_at~timestamp with time zone
110~c~app_local_unassigned.created_at~timestamp with time zone not null
110~o~vana_quest_sessions.source~e6d01c88
110~o~vanacamp_sessions.source~e6d01c88
110~o~vanaespada_sessions.source~e6d01c88
110~o~vanasketch_sessions.source~e6d01c88
110~o~vanawords_sessions.source~e6d01c88
110~o~app_local_batches.created_at~97bc592b
110~o~app_local_unassigned.id~e1a04616
110~o~app_local_unassigned.status~d1dfad06
110~o~app_local_unassigned.created_at~97bc592b
110~f~app_local_assign_unassigned(uuid,uuid,uuid)~bf39053d
110~f~app_local_apply_vana_quest(jsonb)~a39931b1
110~x~app_local_assign_unassigned(uuid,uuid,uuid)~service_role
110~x~app_local_apply_vana_quest(jsonb)~service_role
110~g~app_local_batches~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
110~g~app_local_unassigned~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
110~i~app_local_batches_rejected_idx~c7c63baf
110~i~app_local_unassigned_pending_idx~db94f579
110~s~vana_quest_sessions.vana_quest_sessions_local_device_id_fkey~97a9ce16
110~s~vanacamp_sessions.vanacamp_sessions_local_device_id_fkey~97a9ce16
110~s~vanawords_sessions.vanawords_sessions_local_device_id_fkey~97a9ce16
110~s~vanasketch_sessions.vanasketch_sessions_local_device_id_fkey~97a9ce16
110~s~vanaespada_sessions.vanaespada_sessions_local_device_id_fkey~97a9ce16
110~s~app_local_batches.app_local_batches_status_check~7d5b7eb8
110~s~app_local_batches.app_local_batches_pkey~90276e02
110~s~app_local_batches.app_local_batches_device_id_fkey~5c11f348
110~s~app_local_unassigned.app_local_unassigned_xp_check~efa609f5
110~s~app_local_unassigned.app_local_unassigned_gold_check~72c56444
110~s~app_local_unassigned.app_local_unassigned_status_check~de1fc86b
110~s~app_local_unassigned.app_local_unassigned_pkey~90276e02
110~s~app_local_unassigned.app_local_unassigned_batch_id_fkey~f555d556
110~s~app_local_unassigned.app_local_unassigned_suggested_user_id_fkey~db13b1f1
110~s~app_local_unassigned.app_local_unassigned_assigned_to_fkey~78d86fa7
110~s~app_local_unassigned.app_local_unassigned_resolved_by_fkey~911a1282
110~p~public.app_local_batches.Vana Local: coordenação real lê os lotes~27fe2c1e
110~p~public.app_local_unassigned.Vana Local: coordenação real lê os pontos por atribuir~27fe2c1e
111~f~app_local_apply_vana_camp(jsonb)~f9c43805
111~x~app_local_apply_vana_camp(jsonb)~service_role
112~f~app_local_apply_vana_espada(jsonb)~7cdba115
112~x~app_local_apply_vana_espada(jsonb)~service_role
113~f~app_local_apply_vana_words(jsonb)~649a4b35
113~x~app_local_apply_vana_words(jsonb)~service_role
114~t~app_local_account_links~
114~t~app_local_link_codes~
114~r~app_local_account_links~true
114~r~app_local_link_codes~true
114~c~app_local_account_links.id~uuid not null
114~c~app_local_account_links.user_id~uuid not null
114~c~app_local_account_links.device_name~text not null
114~c~app_local_account_links.public_key~text not null
114~c~app_local_account_links.app_version~text
114~c~app_local_account_links.created_at~timestamp with time zone not null
114~c~app_local_account_links.last_seen_at~timestamp with time zone
114~c~app_local_account_links.revoked_at~timestamp with time zone
114~c~app_local_link_codes.code~text not null
114~c~app_local_link_codes.device_public_key~text not null
114~c~app_local_link_codes.device_name~text not null
114~c~app_local_link_codes.app_version~text
114~c~app_local_link_codes.status~text not null
114~c~app_local_link_codes.link_id~uuid
114~c~app_local_link_codes.user_id~uuid
114~c~app_local_link_codes.created_at~timestamp with time zone not null
114~c~app_local_link_codes.expires_at~timestamp with time zone not null
114~o~app_local_account_links.id~e1a04616
114~o~app_local_account_links.created_at~97bc592b
114~o~app_local_link_codes.status~d1dfad06
114~o~app_local_link_codes.created_at~97bc592b
114~g~app_local_account_links~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
114~g~app_local_link_codes~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
114~i~app_local_account_links_user_idx~727d9beb
114~i~app_local_link_codes_pending_idx~9c7af332
114~s~app_local_account_links.app_local_account_links_device_name_check~a306f117
114~s~app_local_account_links.app_local_account_links_pkey~90276e02
114~s~app_local_account_links.app_local_account_links_public_key_key~2b64a4f4
114~s~app_local_account_links.app_local_account_links_user_id_fkey~2b5aabff
114~s~app_local_link_codes.app_local_link_codes_code_check~22789929
114~s~app_local_link_codes.app_local_link_codes_device_name_check~a306f117
114~s~app_local_link_codes.app_local_link_codes_status_check~74c36131
114~s~app_local_link_codes.app_local_link_codes_pkey~064a8217
114~s~app_local_link_codes.app_local_link_codes_link_id_fkey~22173b28
114~s~app_local_link_codes.app_local_link_codes_user_id_fkey~2b5aabff
114~p~public.app_local_account_links.Vana Local: cada membro lê as suas ligações~3c7423ea
115~t~vana_quest_suggestions~
115~r~vana_quest_suggestions~true
115~c~vana_quests.shared_with_community~boolean not null
115~c~vana_quests.shared_at~timestamp with time zone
115~c~vana_quest_suggestions.id~uuid not null
115~c~vana_quest_suggestions.author_id~uuid not null
115~c~vana_quest_suggestions.title~text not null
115~c~vana_quest_suggestions.description~text
115~c~vana_quest_suggestions.theme~text not null
115~c~vana_quest_suggestions.questions~jsonb not null
115~c~vana_quest_suggestions.source~text not null
115~c~vana_quest_suggestions.link_id~uuid
115~c~vana_quest_suggestions.status~text not null
115~c~vana_quest_suggestions.review_note~text
115~c~vana_quest_suggestions.reviewed_by~uuid
115~c~vana_quest_suggestions.reviewed_at~timestamp with time zone
115~c~vana_quest_suggestions.xp_awarded~integer
115~c~vana_quest_suggestions.quest_id~uuid
115~c~vana_quest_suggestions.created_at~timestamp with time zone not null
115~o~vana_quests.shared_with_community~68934a3e
115~o~vana_quest_suggestions.id~e1a04616
115~o~vana_quest_suggestions.theme~c1e6fa8c
115~o~vana_quest_suggestions.source~e6d01c88
115~o~vana_quest_suggestions.status~d1dfad06
115~o~vana_quest_suggestions.created_at~97bc592b
115~f~approve_vana_quest_suggestion(uuid,uuid,integer)~42271655
115~x~approve_vana_quest_suggestion(uuid,uuid,integer)~service_role
115~g~vana_quest_suggestions~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
115~i~vana_quest_suggestions_author_idx~8d1bfee3
115~i~vana_quest_suggestions_pending_idx~c113bb3e
115~s~vana_quest_suggestions.vana_quest_suggestions_title_check~23d4f628
115~s~vana_quest_suggestions.vana_quest_suggestions_description_check~f0a4b927
115~s~vana_quest_suggestions.vana_quest_suggestions_theme_check~f87f86ea
115~s~vana_quest_suggestions.vana_quest_suggestions_questions_check~c2ac1022
115~s~vana_quest_suggestions.vana_quest_suggestions_source_check~89c4c350
115~s~vana_quest_suggestions.vana_quest_suggestions_status_check~3add77b9
115~s~vana_quest_suggestions.vana_quest_suggestions_review_note_check~0f4d4fe3
115~s~vana_quest_suggestions.vana_quest_suggestions_xp_awarded_check~08e0733b
115~s~vana_quest_suggestions.vana_quest_suggestions_pkey~90276e02
115~s~vana_quest_suggestions.vana_quest_suggestions_author_id_fkey~e7005b1e
115~s~vana_quest_suggestions.vana_quest_suggestions_link_id_fkey~9fd84f71
115~s~vana_quest_suggestions.vana_quest_suggestions_reviewed_by_fkey~3bf0b5fe
115~s~vana_quest_suggestions.vana_quest_suggestions_quest_id_fkey~0c9a85ec
115~p~public.vana_quest_suggestions.Sugestões: a Gestão do VanaQuest vê todas~95a5b003
115~p~public.vana_quest_suggestions.Sugestões: o autor vê as suas~9f5dad19
116~e~app_section.lideres~
116~f~handle_lifecycle_changes()~7f9c0f9f~fa8c69dc@1,bb321f1a@36
116~f~list_section_suggestions()~e08dd641~59df245d@36
116~f~section_label(text)~c0ecfe7c~4039b92b@36
116~f~section_rank(text)~00425a71~f88e830a@36
116~f~apply_age_sections(uuid[],boolean,boolean)~a01c1b48~1dab20e7@36
116~x~handle_lifecycle_changes()~anon,authenticated,service_role
116~x~list_section_suggestions()~anon,authenticated,service_role
116~x~section_label(text)~anon,authenticated,service_role
116~x~section_rank(text)~anon,authenticated,service_role
116~x~apply_age_sections(uuid[],boolean,boolean)~anon,authenticated,service_role
117~t~hub_settings~
117~t~hub_tokens~
117~t~hub_optout~
117~r~hub_settings~true
117~r~hub_tokens~true
117~r~hub_optout~true
117~c~hub_settings.id~boolean not null
117~c~hub_settings.club_name~text not null
117~c~hub_settings.updated_at~timestamp with time zone not null
117~c~hub_settings.enviar_fotos~boolean not null
117~c~hub_tokens.id~uuid not null
117~c~hub_tokens.token_hash~text not null
117~c~hub_tokens.created_at~timestamp with time zone not null
117~c~hub_tokens.created_by~uuid
117~c~hub_tokens.last_used_at~timestamp with time zone
117~c~hub_tokens.revoked_at~timestamp with time zone
117~c~hub_optout.user_id~uuid not null
117~c~hub_optout.created_at~timestamp with time zone not null
117~o~hub_tokens.id~e1a04616
117~o~hub_tokens.created_at~97bc592b
117~o~hub_settings.id~b326b506
117~o~hub_settings.updated_at~97bc592b
117~o~hub_settings.enviar_fotos~68934a3e
117~o~hub_optout.created_at~97bc592b
117~f~hub_nome_curto(text)~b3984a4b
117~f~hub_is_real_coordinator()~89c7b669
117~f~hub_revogar_token()~22de74a7
117~f~hub_gerar_token()~f06afafe
117~f~hub_estado()~122032c2
117~f~hub_definir_nome(text)~06950f53
117~f~hub_definir_fotos(boolean)~61c0bd11
117~x~hub_nome_curto(text)~anon,authenticated,service_role
117~x~hub_is_real_coordinator()~authenticated,service_role
117~x~hub_revogar_token()~authenticated,service_role
117~x~hub_gerar_token()~authenticated,service_role
117~x~hub_estado()~authenticated,service_role
117~x~hub_definir_nome(text)~authenticated,service_role
117~x~hub_definir_fotos(boolean)~authenticated,service_role
117~g~hub_settings~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
117~g~hub_tokens~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
117~g~hub_optout~anon:DELETE,anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:DELETE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
117~s~hub_settings.hub_settings_pkey~90276e02
117~s~hub_settings.hub_settings_id_check~ba6abf74
117~s~hub_tokens.hub_tokens_pkey~90276e02
117~s~hub_tokens.hub_tokens_token_hash_key~3791900e
117~s~hub_tokens.hub_tokens_created_by_fkey~c4a76d59
117~s~hub_optout.hub_optout_pkey~9f59b261
117~s~hub_optout.hub_optout_user_id_fkey~2b5aabff
117~p~public.hub_optout.hub_optout_select_own~31e1ca63
117~p~public.hub_optout.hub_optout_insert_own~b191169f
117~p~public.hub_optout.hub_optout_delete_own~a5192f6a
118~c~store_products.hub_visible~boolean not null
118~c~hub_settings.loja_ativa~boolean not null
118~c~hub_settings.loja_max_abertas~integer not null
118~c~store_purchases.hub_reserva_id~uuid
118~c~store_purchases.hub_clube~text
118~c~store_purchases.hub_estado~text
118~c~store_purchases.hub_nota~text
118~c~store_purchases.hub_motivo~text
118~c~store_purchases.hub_decidido_em~timestamp with time zone
118~c~store_purchases.hub_decidido_por~uuid
118~o~hub_settings.loja_ativa~68934a3e
118~o~hub_settings.loja_max_abertas~98f13708
118~o~store_products.hub_visible~68934a3e
118~f~store_product_hub_publico()~3dcb5fe5
118~f~process_purchase(uuid,numeric,text,integer,boolean,boolean)~19d7dbd2~9e6cd0f6@108
118~f~store_purchase_hub_guard()~20418ec4
118~f~loja_nacional(text)~3c5cf93b
118~f~hub_reservar(text,uuid,uuid,integer,text,text,text)~12594bd5
118~f~hub_cancelar_reserva(text,uuid)~d8c49092
118~f~hub_reservas_estado(text,uuid[])~9e1636da
118~f~hub_loja_decidir(uuid,boolean,text)~a0047d9f
118~f~hub_definir_loja(boolean,integer)~d3297ca4
118~f~hub_reserva_chave(text,uuid)~09f3e764
118~f~hub_loja_estado()~ca6df504
118~f~expire_unpaid_store_orders()~5ddc3d63~73dd19f0@82
118~x~store_product_hub_publico()~service_role
118~x~process_purchase(uuid,numeric,text,integer,boolean,boolean)~anon,authenticated,service_role
118~x~store_purchase_hub_guard()~service_role
118~x~loja_nacional(text)~anon,authenticated,service_role
118~x~hub_reservar(text,uuid,uuid,integer,text,text,text)~anon,authenticated,service_role
118~x~hub_cancelar_reserva(text,uuid)~anon,authenticated,service_role
118~x~hub_reservas_estado(text,uuid[])~anon,authenticated,service_role
118~x~hub_loja_decidir(uuid,boolean,text)~authenticated,service_role
118~x~hub_definir_loja(boolean,integer)~authenticated,service_role
118~x~hub_reserva_chave(text,uuid)~anon,authenticated,service_role
118~x~hub_loja_estado()~authenticated,service_role
118~x~expire_unpaid_store_orders()~service_role
118~q~store_products.hub_visible~anon:INSERT,anon:SELECT,anon:UPDATE,authenticated:INSERT,authenticated:SELECT,authenticated:UPDATE
118~k~public.store_products.store_products_hub_publico~store_product_hub_publico:23:O
118~k~public.store_purchases.store_purchases_hub_guard~store_purchase_hub_guard:19:O
118~i~store_purchases_hub_reserva_id_key~f84e37e0
118~s~hub_settings.hub_settings_loja_max_abertas_check~842f6ead
118~s~store_purchases.store_purchases_hub_decidido_por_fkey~285deebd
118~s~store_purchases.store_purchases_hub_estado_check~57112dcc
119~t~hub_lotes_pontos~
119~c~hub_lotes_pontos.id~uuid not null
119~c~hub_lotes_pontos.jogo~text not null
119~c~hub_lotes_pontos.evento~text not null
119~c~hub_lotes_pontos.percentagem~integer not null
119~c~hub_lotes_pontos.jogado_em~timestamp with time zone not null
119~c~hub_lotes_pontos.recebido_em~timestamp with time zone not null
119~c~hub_lotes_pontos.conteudo~jsonb not null
119~c~hub_lotes_pontos.aplicados~integer not null
119~c~hub_lotes_pontos.ignorados~jsonb not null
119~o~hub_lotes_pontos.recebido_em~97bc592b
119~o~hub_lotes_pontos.aplicados~cfcd2084
119~o~hub_lotes_pontos.ignorados~9613c3fc
119~g~hub_lotes_pontos~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
119~s~hub_lotes_pontos.hub_lotes_pontos_percentagem_check~3e59c7e8
119~s~hub_lotes_pontos.hub_lotes_pontos_pkey~90276e02
120~t~hub_perguntas~
120~r~hub_perguntas~true
120~c~hub_perguntas.question_id~uuid not null
120~c~hub_perguntas.emprestada_em~timestamp with time zone not null
120~c~hub_perguntas.emprestada_por~uuid
120~c~hub_perguntas.reservada_em~timestamp with time zone
120~c~hub_perguntas.evento_id~uuid
120~c~hub_perguntas.evento_nome~text
120~c~hub_perguntas.jogada_em~timestamp with time zone
120~o~hub_perguntas.emprestada_em~97bc592b
120~f~hub_pergunta_reservada(uuid)~cc26d9a4
120~f~hub_perguntas_prontas(text)~03b66c6b
120~f~hub_reservar_perguntas(text,uuid[],uuid,text)~935e2329
120~f~hub_libertar_perguntas(text,uuid[],uuid)~c6989288
120~f~hub_perguntas_jogadas(text,uuid[],uuid)~0fcbd761
120~f~hub_perguntas_guarda()~2037c8ca
120~f~hub_pergunta_disponivel(uuid)~012f26a7
120~f~hub_pergunta_pessoas(uuid)~328a7b86
120~f~hub_perguntas_guarda_ronda()~f6d59254
120~x~hub_pergunta_reservada(uuid)~service_role
120~x~hub_perguntas_prontas(text)~anon,authenticated,service_role
120~x~hub_reservar_perguntas(text,uuid[],uuid,text)~anon,authenticated,service_role
120~x~hub_libertar_perguntas(text,uuid[],uuid)~anon,authenticated,service_role
120~x~hub_perguntas_jogadas(text,uuid[],uuid)~anon,authenticated,service_role
120~x~hub_perguntas_guarda()~service_role
120~x~hub_pergunta_disponivel(uuid)~service_role
120~x~hub_pergunta_pessoas(uuid)~service_role
120~x~hub_perguntas_guarda_ronda()~service_role
120~g~hub_perguntas~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
120~k~public.vanacoro_questions.hub_perguntas_guarda~hub_perguntas_guarda:27:O
120~k~public.vanacoro_rounds.hub_perguntas_guarda_ronda~hub_perguntas_guarda_ronda:7:O
120~s~hub_perguntas.hub_perguntas_reserva~5481c1c3
120~s~hub_perguntas.hub_perguntas_jogada~b1c432ad
120~s~hub_perguntas.hub_perguntas_pkey~c6d1ee4c
120~s~hub_perguntas.hub_perguntas_question_id_fkey~22b5bd54
120~s~hub_perguntas.hub_perguntas_emprestada_por_fkey~d1addc29
121~r~hub_lotes_pontos~true
121~f~ranking_game_label(text)~0e8cfa9c~63e2a034@96
121~f~app_local_points_description(text,timestamp with time zone)~bbb2879f
121~f~hub_receber_pontos(text,jsonb)~e928c6b6~60285d6e@119
121~x~ranking_game_label(text)~anon,authenticated,service_role
121~x~app_local_points_description(text,timestamp with time zone)~anon,authenticated,service_role
121~x~hub_receber_pontos(text,jsonb)~anon,authenticated,service_role
121~i~hub_lotes_pontos_recebido_idx~8ba40072
121~p~public.hub_lotes_pontos.Hub: coordenação real lê os lotes de pontos~7097eab2
122~e~app_role.antigo~
122~t~hub_transferencias~
122~r~hub_transferencias~true
122~c~hub_transferencias.id~uuid not null
122~c~hub_transferencias.sentido~text not null
122~c~hub_transferencias.user_id~uuid
122~c~hub_transferencias.nome~text not null
122~c~hub_transferencias.classe~text
122~c~hub_transferencias.outro_clube~text not null
122~c~hub_transferencias.outro_site~text
122~c~hub_transferencias.estado~text not null
122~c~hub_transferencias.valores~jsonb
122~c~hub_transferencias.fora_ranking~boolean not null
122~c~hub_transferencias.conta_confirmada~boolean not null
122~c~hub_transferencias.motivo~text
122~c~hub_transferencias.decidido_em~timestamp with time zone
122~c~hub_transferencias.decidido_por~uuid
122~c~hub_transferencias.concluido_em~timestamp with time zone
122~c~hub_transferencias.linhas~uuid[] not null
122~c~hub_transferencias.resposta~jsonb
122~c~hub_transferencias.cargo_anterior~text
122~c~hub_transferencias.classe_lideranca_anterior~text
122~c~hub_transferencias.reaberta~boolean not null
122~c~hub_transferencias.criado_em~timestamp with time zone not null
122~o~hub_transferencias.estado~088934e7
122~o~hub_transferencias.fora_ranking~68934a3e
122~o~hub_transferencias.conta_confirmada~68934a3e
122~o~hub_transferencias.linhas~d545307a
122~o~hub_transferencias.reaberta~68934a3e
122~o~hub_transferencias.criado_em~97bc592b
122~f~transfer_gold(uuid,integer,text)~0f802f9d~59c53daf@1
122~f~resolve_announcement_recipients(uuid,text,text,uuid)~e899f712~55aaad7f@36
122~f~ranking_nacional(text)~0785aa3c~b38d4714@117,c92bf27e@121
122~f~hub_transferencia_aberta(uuid)~8d305401
122~f~hub_transferencia_sair(text,uuid,jsonb)~5f9f127a
122~f~hub_transferencia_pedir(text,uuid,uuid,text,text)~3b81f6a7
122~f~hub_transferencia_resumo(text,uuid)~8ab25340
122~f~hub_transferencia_coeficientes(jsonb)~2401c5c9
122~f~hub_transferencia_propor(text,uuid,jsonb)~4d3e1e30
122~f~hub_transferencia_ligar(text,uuid,uuid)~9a61e436
122~f~hub_transferencia_entrar(text,uuid,jsonb)~88648f2b
122~f~hub_transferencia_converter(integer,numeric,numeric)~748c933d
122~f~hub_transferencia_passa_limite(jsonb,jsonb)~91e54bb1
122~f~hub_transferencia_cancelar(text,uuid,text)~e7183261
122~f~hub_transferencia_desfazer(text,uuid)~44825287
122~f~hub_transferencia_guarda_cargo()~ede5e3b3
122~f~hub_transferencia_confirmar_conta(uuid,boolean)~85d88103
122~f~hub_transferencia_ignora_pontos()~aac12eb0
122~f~hub_transferencia_minha()~31384da0
122~f~hub_transferencia_epoca_pronta(boolean)~fa75804c
122~f~hub_transferencia_epoca()~2ff9b42c
122~f~hub_transferencia_saldo(uuid)~6b568436
122~f~hub_transferencia_valores(jsonb)~6c35d757
122~x~transfer_gold(uuid,integer,text)~anon,authenticated,service_role
122~x~resolve_announcement_recipients(uuid,text,text,uuid)~anon,authenticated,service_role
122~x~ranking_nacional(text)~anon,authenticated,service_role
122~x~hub_transferencia_aberta(uuid)~service_role
122~x~hub_transferencia_sair(text,uuid,jsonb)~anon,authenticated,service_role
122~x~hub_transferencia_pedir(text,uuid,uuid,text,text)~anon,authenticated,service_role
122~x~hub_transferencia_resumo(text,uuid)~anon,authenticated,service_role
122~x~hub_transferencia_coeficientes(jsonb)~service_role
122~x~hub_transferencia_propor(text,uuid,jsonb)~anon,authenticated,service_role
122~x~hub_transferencia_ligar(text,uuid,uuid)~anon,authenticated,service_role
122~x~hub_transferencia_entrar(text,uuid,jsonb)~anon,authenticated,service_role
122~x~hub_transferencia_converter(integer,numeric,numeric)~service_role
122~x~hub_transferencia_passa_limite(jsonb,jsonb)~service_role
122~x~hub_transferencia_cancelar(text,uuid,text)~anon,authenticated,service_role
122~x~hub_transferencia_desfazer(text,uuid)~anon,authenticated,service_role
122~x~hub_transferencia_guarda_cargo()~service_role
122~x~hub_transferencia_confirmar_conta(uuid,boolean)~authenticated,service_role
122~x~hub_transferencia_ignora_pontos()~service_role
122~x~hub_transferencia_minha()~authenticated,service_role
122~x~hub_transferencia_epoca_pronta(boolean)~service_role
122~x~hub_transferencia_epoca()~service_role
122~x~hub_transferencia_saldo(uuid)~service_role
122~x~hub_transferencia_valores(jsonb)~service_role
122~g~hub_transferencias~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
122~k~public.points_log.trg_hub_transferencia_ignora_pontos~hub_transferencia_ignora_pontos:7:O
122~k~public.profiles.trg_hub_transferencia_guarda_cargo~hub_transferencia_guarda_cargo:19:O
122~i~hub_transferencias_user_idx~428ea598
122~i~hub_transferencias_saida_aberta_uq~c30b8ae0
122~s~hub_transferencias.hub_transferencias_sentido_check~4b198995
122~s~hub_transferencias.hub_transferencias_outro_site_check~deb1c7bf
122~s~hub_transferencias.hub_transferencias_estado_check~72a69b9a
122~s~hub_transferencias.hub_transferencias_motivo_check~66b6d835
122~s~hub_transferencias.hub_transferencias_pkey~90276e02
122~s~hub_transferencias.hub_transferencias_user_id_fkey~c5765a5c
122~s~hub_transferencias.hub_transferencias_decidido_por_fkey~91f9d36f
122~p~public.hub_transferencias.Hub: coordenação real lê as mudanças de clube~7097eab2
123~c~hub_transferencias.grupo~uuid
123~c~hub_transferencias.papel~text
123~c~hub_transferencias.pedido_por~uuid
123~c~hub_transferencias.familia~jsonb
123~f~hub_transferencia_cancelar_grupo(text,uuid,text)~7dfbd5a5
123~f~hub_transferencia_linhas(uuid,text)~ddb7616b
123~f~hub_transferencia_familia(text,uuid)~2a258571
123~f~hub_transferencias_estado(text,uuid[])~dace0eb6~bce1e808@122
123~f~hub_transferencia_desfazer_grupo(text,uuid)~fb4642e2
123~f~hub_transferencia_pedir_grupo(text,uuid,uuid,jsonb,text,text)~7f605d95
123~f~hub_transferencia_resumo_grupo(text,uuid)~77eaa93e
123~f~hub_transferencia_repor_familia(uuid,jsonb)~b6a74c76
123~f~hub_transferencia_sair_grupo(text,uuid,jsonb)~6a9487de
123~f~hub_transferencia_propor_grupo(text,uuid,jsonb)~28c56927
123~f~hub_transferencia_ligar_grupo(text,uuid,uuid,jsonb)~1fc57339
123~f~hub_transferencia_sem_adulto(uuid,uuid[])~417516cb
123~f~hub_transferencia_pronta(text,uuid)~590e0e44
123~f~hub_transferencia_entrar_grupo(text,uuid,jsonb)~3bb83696
123~f~hub_transferencia_decidir(uuid,boolean,text,boolean)~a002dcad~be2785c1@122
123~f~hub_transferencias_painel()~11337025~0f81c2f3@122
123~f~hub_transferencia_nome_longo(text)~1ad1f4e1
123~f~hub_transferencia_familia_guardada(uuid)~5b4c6914
123~f~hub_transferencia_criancas(uuid)~2e87c11f
123~f~hub_transferencia_pendencias(uuid)~99cdf1d7~61f0e7f0@122
123~x~hub_transferencia_cancelar_grupo(text,uuid,text)~anon,authenticated,service_role
123~x~hub_transferencia_linhas(uuid,text)~service_role
123~x~hub_transferencia_familia(text,uuid)~anon,authenticated,service_role
123~x~hub_transferencias_estado(text,uuid[])~anon,authenticated,service_role
123~x~hub_transferencia_desfazer_grupo(text,uuid)~anon,authenticated,service_role
123~x~hub_transferencia_pedir_grupo(text,uuid,uuid,jsonb,text,text)~anon,authenticated,service_role
123~x~hub_transferencia_resumo_grupo(text,uuid)~anon,authenticated,service_role
123~x~hub_transferencia_repor_familia(uuid,jsonb)~service_role
123~x~hub_transferencia_sair_grupo(text,uuid,jsonb)~anon,authenticated,service_role
123~x~hub_transferencia_propor_grupo(text,uuid,jsonb)~anon,authenticated,service_role
123~x~hub_transferencia_ligar_grupo(text,uuid,uuid,jsonb)~anon,authenticated,service_role
123~x~hub_transferencia_sem_adulto(uuid,uuid[])~service_role
123~x~hub_transferencia_pronta(text,uuid)~anon,authenticated,service_role
123~x~hub_transferencia_entrar_grupo(text,uuid,jsonb)~anon,authenticated,service_role
123~x~hub_transferencia_decidir(uuid,boolean,text,boolean)~authenticated,service_role
123~x~hub_transferencias_painel()~authenticated,service_role
123~x~hub_transferencia_nome_longo(text)~service_role
123~x~hub_transferencia_familia_guardada(uuid)~service_role
123~x~hub_transferencia_criancas(uuid)~service_role
123~x~hub_transferencia_pendencias(uuid)~service_role
123~i~hub_transferencias_grupo_idx~c51d33ff
123~s~hub_transferencias.hub_transferencias_papel_check~1ee4314e
123~s~hub_transferencias.hub_transferencias_pedido_por_fkey~fe656cdd
124~v~points_audit~
124~d~points_audit~81e9e7e7
124~f~app_local_points_date(timestamp with time zone)~c4e30620
124~f~hub_token_valido(text)~cc627968
124~x~app_local_points_date(timestamp with time zone)~anon,authenticated,service_role
124~x~hub_token_valido(text)~service_role
124~t~hub_premios_recebidos~
124~r~hub_premios_recebidos~true
124~c~hub_premios_recebidos.id~uuid not null
124~c~hub_premios_recebidos.tipo~text not null
124~c~hub_premios_recebidos.evento~text not null
124~c~hub_premios_recebidos.motivo~text not null
124~c~hub_premios_recebidos.xp~integer not null
124~c~hub_premios_recebidos.dado_em~timestamp with time zone not null
124~c~hub_premios_recebidos.recebido_em~timestamp with time zone not null
124~c~hub_premios_recebidos.conteudo~jsonb not null
124~c~hub_premios_recebidos.aplicados~integer not null
124~c~hub_premios_recebidos.ignorados~jsonb not null
124~o~hub_premios_recebidos.recebido_em~97bc592b
124~o~hub_premios_recebidos.aplicados~cfcd2084
124~o~hub_premios_recebidos.ignorados~9613c3fc
124~f~hub_receber_premio(text,jsonb)~6154df80
124~x~hub_receber_premio(text,jsonb)~anon,authenticated,service_role
124~g~hub_premios_recebidos~authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
124~i~hub_premios_recebidos_recebido_idx~db1d97f6
124~s~hub_premios_recebidos.hub_premios_recebidos_tipo_check~3c1040f5
124~s~hub_premios_recebidos.hub_premios_recebidos_xp_check~413c7e04
124~s~hub_premios_recebidos.hub_premios_recebidos_pkey~90276e02
124~p~public.hub_premios_recebidos.Hub: coordenação real lê os prémios recebidos~7097eab2
125~t~parent_account_requests~
125~r~parent_account_requests~true
125~c~parent_account_requests.user_id~uuid not null
125~c~parent_account_requests.quota_exempt~boolean not null
125~c~parent_account_requests.requested_by~uuid
125~c~parent_account_requests.created_at~timestamp with time zone not null
125~o~parent_account_requests.quota_exempt~b326b506
125~o~parent_account_requests.created_at~97bc592b
125~g~parent_account_requests~service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE
125~s~parent_account_requests.parent_account_requests_pkey~9f59b261
125~s~parent_account_requests.parent_account_requests_user_id_fkey~2b5aabff
125~s~parent_account_requests.parent_account_requests_requested_by_fkey~e9325a77$dados$, chr(13), ''), '\n') l;
$vbd$;

-- O que uma migração tirou e não pode continuar na base.
CREATE OR REPLACE FUNCTION pg_temp.vbd_removido() RETURNS TABLE (i int, k text, n text)
LANGUAGE sql IMMUTABLE AS $vbd$
  SELECT * FROM (VALUES
    (13, 'restricao', 'vanacamp_players.vanacamp_players_session_id_user_id_key'),
    (29, 'funcao', 'process_purchase(uuid)'),
    (37, 'politica', 'public.points_log.Authenticated users can insert points'),
    (57, 'funcao', 'process_purchase(uuid,numeric,text)'),
    (68, 'restricao', 'family_account_links.family_account_links_owner_unique'),
    (82, 'politica', 'public.store_purchases.Coordinators can update purchases'),
    (83, 'funcao', 'mark_purchase_paid(uuid,boolean)'),
    (83, 'funcao', 'refund_purchase(uuid)'),
    (87, 'politica', 'public.vanacamp_night_actions.vanacamp_night_actions_insert_own'),
    (87, 'politica', 'public.vanacamp_votes.vanacamp_votes_insert_own'),
    (87, 'politica', 'public.vanacamp_messages.vanacamp_messages_insert_own'),
    (98, 'funcao', 'cofre_balance(uuid,payment_method)'),
    (101, 'funcao', 'mark_purchase_paid(uuid,boolean,payment_method,uuid)'),
    (108, 'funcao', 'process_purchase(uuid,numeric,text,integer)')
  ) v (i, k, n);
$vbd$;

-- 3. COMPARAÇÃO E SAÚDE ----------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.verificar_bd()
RETURNS TABLE (estado text, area text, detalhe text, o_que_fazer text)
LANGUAGE plpgsql AS $vbd$
DECLARE
  v_erros int := 0;
  v_avisos int := 0;
  v_ficheiros text[] := '{}';
  v_linhas jsonb[] := '{}';
  v_n bigint;
  v_m bigint;
  v_txt text;
  v_quando timestamptz;
  r record;
  c record;
  v_nome constant jsonb := '{"enum":"valor","tabela":"tabela","vista":"vista","rls":"RLS da tabela","vistadef":"conteúdo da vista","coluna":"coluna","omissao":"valor por omissão de","funcao":"função","exec":"permissões da função","grant":"permissões da tabela","colgrant":"permissões da coluna","trigger":"trigger","indice":"índice","restricao":"restrição","politica":"política","realtime":"Realtime da tabela","replica":"REPLICA IDENTITY de","dados":"dados:"}';
BEGIN
  -- 3.1 Migrações -----------------------------------------------------------------
  FOR r IN
    WITH atu AS MATERIALIZED (SELECT * FROM pg_temp.vbd_atual()),
    esp AS MATERIALIZED (SELECT * FROM pg_temp.vbd_esperado()),
    dif AS (
      SELECT e.i, e.k, e.n,
             CASE WHEN a.n IS NULL THEN 'falta'
                  WHEN e.k IN ('exec', 'grant', 'colgrant') THEN
                    CASE WHEN EXISTS (SELECT 1 FROM unnest(string_to_array(a.s, ',')) x WHERE x <> 'ninguém' AND x NOT LIKE 'service_role%' AND x <> ALL (string_to_array(e.s, ','))) THEN 'permissões a mais'
                         WHEN EXISTS (SELECT 1 FROM unnest(string_to_array(e.s, ',')) x WHERE x <> 'ninguém' AND x <> ALL (string_to_array(a.s, ','))) THEN 'permissões em falta'
                    END
                  WHEN a.s = e.s THEN NULL
                  WHEN e.k = 'rls' THEN 'está desligada'
                  WHEN e.k = 'funcao' AND e.antigas <> '' THEN
                    COALESCE('versão antiga, de ' || (SELECT f.ficheiro FROM unnest(string_to_array(e.antigas, ',')) x JOIN pg_temp.vbd_ficheiros() f ON f.i = split_part(x, '@', 2)::int
                                                       WHERE split_part(x, '@', 1) = a.s ORDER BY f.i DESC LIMIT 1), 'diferente do repositório')
                  ELSE 'diferente do repositório'
             END AS problema
        FROM esp e LEFT JOIN atu a ON a.k = e.k AND a.n = e.n
    ),
    maus AS (
      SELECT d.i, d.k, d.n, d.problema,
             -- Só escrita ou desempenho: aviso. O resto pode partir o site ou expor dados: erro.
             (d.k IN ('omissao', 'indice') OR (d.k = 'coluna' AND d.problema <> 'falta')) AS leve
        FROM dif d
       WHERE d.problema IS NOT NULL
         -- Se falta a tabela ou a função, não vale a pena listar o que vive dentro dela.
         AND NOT (d.k NOT IN ('tabela', 'vista', 'enum', 'funcao', 'exec', 'trigger', 'politica')
                  AND EXISTS (SELECT 1 FROM dif t WHERE t.k IN ('tabela', 'vista') AND t.problema = 'falta' AND t.n = split_part(d.n, '.', 1)))
         AND NOT (d.k IN ('trigger', 'politica') AND EXISTS (SELECT 1 FROM dif t WHERE t.k = 'tabela' AND t.problema = 'falta' AND split_part(d.n, '.', 1) = 'public' AND t.n = split_part(d.n, '.', 2)))
         AND NOT (d.k = 'exec' AND EXISTS (SELECT 1 FROM dif t WHERE t.k = 'funcao' AND t.problema = 'falta' AND t.n = d.n))
         -- A mesma regra com outro nome (bases antigas) serve.
         AND NOT (d.k = 'restricao' AND d.problema = 'falta' AND EXISTS (
               SELECT 1 FROM atu a JOIN esp e ON e.k = 'restricao' AND e.n = d.n
                WHERE a.k = 'restricao' AND a.s = e.s AND split_part(a.n, '.', 1) = split_part(d.n, '.', 1)))
      UNION ALL
      SELECT x.i, x.k, x.n, 'devia ter sido removida', false
        FROM pg_temp.vbd_removido() x JOIN atu a ON a.k = x.k AND a.n = x.n
    ),
    totais AS (
      SELECT e.i, count(*) AS total, count(a.n) AS presentes FROM esp e LEFT JOIN atu a ON a.k = e.k AND a.n = e.n AND a.s = e.s GROUP BY e.i
    )
    SELECT f.i, f.ficheiro, f.conselho, m.leve, count(*) AS n_maus,
           COALESCE(max(t.total), 0) AS total, COALESCE(max(t.presentes), 0) AS presentes,
           bool_or(m.problema = 'diferente do repositório' AND m.k NOT IN ('exec', 'grant', 'colgrant')) AS desconhecido,
           bool_and(m.k IN ('exec', 'grant', 'colgrant')) AS so_permissoes,
           (array_agg((v_nome ->> m.k) || ' ' || m.n || ' (' || m.problema || ')'
                      ORDER BY array_position(ARRAY['tabela', 'vista', 'coluna', 'funcao', 'politica', 'rls'], m.k), m.n))[1:8] AS exemplos
      FROM maus m JOIN pg_temp.vbd_ficheiros() f ON f.i = m.i LEFT JOIN totais t ON t.i = m.i
     GROUP BY f.i, f.ficheiro, f.conselho, m.leve
     ORDER BY m.leve, f.i
  LOOP
    v_txt := array_to_string(r.exemplos, ' · ') || CASE WHEN r.n_maus > 8 THEN format(' · e mais %s', r.n_maus - 8) ELSE '' END;
    IF r.leve THEN
      v_avisos := v_avisos + 1;
      v_linhas := v_linhas || jsonb_build_array('⚠️ DIFERENÇA LEVE', r.ficheiro, v_txt, 'Não parte o site. Pode ser escrita antiga; mostra esta linha antes de mexer.');
    ELSE
      v_erros := v_erros + 1;
      v_ficheiros := v_ficheiros || r.ficheiro;
      v_linhas := v_linhas || jsonb_build_array(
        CASE WHEN r.presentes = 0 THEN '❌ NÃO FOI CORRIDA' WHEN r.presentes * 2 < r.total THEN '❌ QUASE TUDO EM FALTA' ELSE '❌ INCOMPLETA OU DESATUALIZADA' END,
        r.ficheiro, format('%s de %s certos. ', r.presentes, r.total) || v_txt,
        CASE WHEN r.desconhecido THEN 'Se já correste uma migração mais nova do que este verificador, é isso: NÃO repitas este ficheiro, gera o verificador de novo. Se não: ' ELSE '' END ||
        CASE WHEN r.so_permissoes THEN 'São só permissões. Mostra esta linha para se fazer a correção: voltar a correr o ficheiro pode não as repor.'
             WHEN r.conselho = 'S' THEN 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'
             WHEN r.conselho = 'N' THEN 'NÃO voltes a correr este ficheiro numa base em uso: repõe versões antigas ou mexe em dados. Mostra esta linha para se fazer uma correção à parte.'
             ELSE 'Corre este ficheiro e a seguir, por esta ordem: ' || (SELECT string_agg(f.ficheiro, ' → ' ORDER BY o.ord)
                    FROM unnest(string_to_array(r.conselho, ',')::int[]) WITH ORDINALITY o(id, ord) JOIN pg_temp.vbd_ficheiros() f ON f.i = o.id) END);
    END IF;
  END LOOP;

  -- 3.2 Migrações que só mexem em dados ---------------------------------------------
  FOR c IN SELECT * FROM (VALUES
    ('supabase-vantur-mais-palavras.sql', true, $q$SELECT count(*) FROM regexp_matches('ABRAMABRASABREMABRESABRIAABRISABRIUACABAACABEACABOACATAACATEACHAIACHAMACHASACHEIACHESACHOUACODEACOESACUDAACUDIACUDOADIAIADIAMADIASADIEIADIEMADIESADIOUADORAADOREADOROAFAGAAFIAIAFIAMAFIASAFIEIAFIEMAFIESAFINAAFINEAFINOAFIOUAGIAMAGIASAGIDAAGIDOAGIRAAGITAAGITEAJAISAJUDEAJUDOALEGAALEGOALHOSALIAIALIAMALIEIALIEMALIESALIOUALMASALTASALUDIALUDOALUGAALUGOAMAISAMARAAMAVAAMEISAMUAIAMUAMAMUASAMUEIAMUEMAMUESAMUOUANDAIANDAMANDEIANDEMANDESANDOUANEISANJOSANOESANOTAANOTEAPAGOAPELAAPELEAPOIAAPOIEAPURAAPUREARCAIARCAMARCASARCOSARCOUARDAMARDASARDEIARDEMARDESARDEUARDIAARDISAREASARFAIARFAMARFASARFEIARFEMARFESARFOUARMAIARMAMARMASARMEIARMEMARMESARMOUASNOSASSAMASSASASSEIASSEMASSESASSOUATACOATAISATARAATAVAATEISATIRAATIREATIROATUAIATUAMATUASATUEIATUEMATUESATUNSATUOUAULASAVISAAVISEAZUISBABAIBABAMBABASBABEIBABEMBABESBABOUBACOSBAFOSBAGOSBAIASBAILOBAIXEBALASBANAMBANASBANEMBANESBANIABANISBANIUBARESBASESBASTEBATAMBATASBATEIBATEMBATESBATEUBATIABEBAMBEBASBEBEIBEBEMBEBEUBEBIABECOSBEIJEBELASBELOSBENZABENZEBENZIBENZOBERREBICASBICOSBIFESBISAIBISAMBISASBISEIBISEMBISESBISOUBODESBOIAIBOIAMBOIASBOIEIBOIEMBOIESBOIOUBOLOSBOMBEBONESBORDEBORREBOTAIBOTAMBOTASBOTEIBOTEMBOTESBOTOSBOTOUBRIGOBUCOSBUFAIBUFAMBUFASBUFEIBUFEMBUFESBUFOUBULESBUSCOCABEMCABESCABIACABOSCACAICACAMCACASCACEICACEMCACESCACOSCACOUCAFESCAIAMCAIASCAIBOCAIRACAJUSCALAICALAMCALASCALEICALEMCALESCALOSCALOUCAMASCANISCANOSCANSACANSECAPAICAPAMCAPASCAPEICAPEMCAPESCAPOSCAPOUCARASCAROSCARPECARPICASAICASAMCASASCASEICASEMCASESCASOSCASOUCATAICATAMCATASCATEICATEMCATESCATOUCAVAICAVAMCAVASCAVEICAVEMCAVESCAVOUCEDAMCEDASCEDEICEDEMCEDESCEDEUCEDIACEGAICEGAMCEGASCEGOSCEGOUCEGUECELASCENASCEPOSCERASCESSACESSECESSOCHAMECHAOSCHEGOCHIAICHIAMCHIASCHIEICHIEMCHIESCHIOUCHORECHOVACHOVECHOVICHOVOCHUPECHUPOCINESCINGECINGICINJACINJOCISMECISMOCITAICITAMCITASCITEICITEMCITESCITOUCIVISCLAMECLAMOCLICACLICOCOBRICOCAICOCAMCOCASCOCEICOCEMCOCESCOCOSCOCOUCOLAICOLAMCOLASCOLEICOLEMCOLESCOLHECOLHICOLHOCOLOSCOLOUCOMAMCOMASCOMEICOMEMCOMEUCOMIACONESCONTECOPIECORAICORAMCORASCOREICOREMCOROSCOROUCORRICOSAMCOSASCOSEICOSEMCOSESCOSEUCOSIACOSPECOUBECOVASCOVISCOXASCOXOSCOZAMCOZASCOZEICOZEMCOZESCOZEUCOZIACRAVACRAVECREEMCREIACREIOCRIAICRIAMCRIASCRIEICRIEMCRIESCRIOUCRIVECUBASCUBOSCUBRACUBROCUCOSCUIDACUIDECUJASCUJOSCULPECULPOCUMESCURAICURAMCURASCUREICUREMCURESCUROUCURSACURSECURTECURTICURVECUSPACUSPICUSTEDADASDAMOSDANAIDANAMDANASDANCEDANCODANDODANEIDANEMDANOSDANOUDARAODARASDAREIDARIADATAIDATAMDATASDATEIDATEMDATESDATOUDAVAMDAVASDEDOSDEITEDEITODEIXEDEIXODELESDEMOSDERAMDEREMDERESDESCADESCEDESCIDESCODESPEDESPIDEVAMDEVASDEVEIDEVEMDEVESDEVEUDEVIADICASDIGAMDIGASDIRAODIRASDIREIDIRIADISPADISPODISSEDITAIDITAMDITASDITEIDITEMDITESDITOSDITOUDIZEMDIZESDIZIADOADADOAISDOARADOAVADOCASDOCESDOEISDOMAIDOMAMDOMASDOMEIDOMEMDOMESDOMOUDONASDONOSDOPAIDOPAMDOPASDOPEIDOPEMDOPESDOPOUDORMEDORMIDOSAIDOSAMDOSASDOSEIDOSEMDOSESDOSOUDOTAIDOTAMDOTASDOTEIDOTEMDOTESDOTOUDOURADOUREDOURODRENADRENEDROGODUMASDUNASDURAIDURAMDURASDUREIDUREMDURESDURMADURMODUROSDUROUECOAIECOAMECOASECOEIECOEMECOESECOOUECRASEIXOSELEVAELEVEELEVOELMOSEMITAEMITEEMITIEMITOENJOAENJOEENTRAENTROENVIAENVIEERGAMERGASERGUEERGUIERRAIERRAMERRASERREIERREMERRESERROSERROUESPIEESPIOESSASESTAOESTASESTESEUROSEVITAEVITEEVITOEXALAEXALEEXALOEXIGEEXIGIEXIJAEXIJOFACAMFACASFADASFADOSFALAIFALAMFALASFALEIFALEMFALESFALHEFALOUFAMASFARASFAREIFARIAFAROSFASESFATOSFAVASFAZEMFAZESFAZIAFECHEFEDAMFEDASFEDEIFEDEMFEDESFEDEUFEDIAFEIASFEIOSFENOSFERASFEREMFERESFERIUFERVAFERVEFERVIFETOSFIAISFIARAFIAVAFICAIFICAMFICASFICOUFIGOSFILASFILMAFILMOFINASFINDEFINGEFINGIFINJAFINJOFINOSFINTEFIRAMFIRASFIRMOFITAIFITAMFITASFITEIFITEMFITESFITOUFIXAIFIXAMFIXASFIXEIFIXEMFIXESFIXOSFIXOUFIZERFOCAIFOCAMFOCASFOCOSFOCOUFOGEMFOGESFOMOSFONESFOQUEFORAMFORASFORCEFORCOFOREMFORESFORMEFORMOFORREFOSSEFOTOSFOZESFRIASFRIOSFRITEFUGIAFUGISFUGIUFUJAMFUJASFUMAIFUMAMFUMASFUMEIFUMEMFUMESFUMOUFUNDEFUNDIFUNISFURAIFURAMFURASFUREIFUREMFURESFUROSFUROUFURTEFUSOSFUZISGABAIGABAMGABASGABEIGABEMGABESGABOUGADOSGAFESGAGASGAIOSGALASGALOSGAMAIGAMASGAMEIGAMEMGAMESGAMOUGANAMGANASGANEMGANHAGANHEGANIAGANISGANIUGARESGASTAGASTEGATASGATOSGAZESGELAIGELAMGELASGELEIGELEMGELESGELOSGELOUGEMAMGEMASGEMEIGEMEMGEMESGEMEUGEMIAGENESGERAIGERAMGERASGEREIGERESGERIAGERIUGEROUGIRAIGIRAMGIRASGIREIGIREMGIRESGIROSGIROUGIZESGOLASGOLOSGOMASGORAIGORAMGORASGOREIGOREMGORESGOROUGOSTAGOSTEGOTASGOZAIGOZAMGOZASGOZEIGOZEMGOZESGOZOSGOZOUGRAMEGRAMOGRAOSGRAVAGRAVOGRITEGRUASGRUDAGRUDOGUIAIGUIAMGUIASGUIEIGUIEMGUIESGUIOUGULASGURUSHAJAMHAJASHAVIAHEMOSHERASHERDAHERDEHERDOHINOSHONREHONROHOUVEIAMOSILHASILUDAILUDEILUDIILUDOIMITAIMITEIMITOINCHEINCHOIOGASIRIAMIRIASIRMASISCASISOLAISOLEISOLOITENSJACASJADESJANTOJATOSJEJUAJEJUEJEJUOJIPESJOGAIJOGAMJOGASJOGOSJOGOUJUDOSJUNTEJURAIJURAMJURASJUREIJUREMJURESJUROSJUROUJUTASLACOSLACRALACROLADOSLAGOSLAMASLAMBELAMBILAMBOLAPASLARESLASCOLATAMLATASLATEMLATESLATIALATISLATIULAVAILAVAMLAVASLAVEILAVEMLAVESLAVOULAVRELAVROLEGAILEGAMLEGASLEGOULEGUELEIAMLEIASLEMASLEMESLEMOSLENDOLEOESLERAMLERAOLERASLEREILERESLESAILESAMLESASLESEILESEMLESESLESOULESSELEVAILEVAMLEVASLEVEILEVEMLEVOULIDAILIDAMLIDASLIDEILIDEMLIDESLIDOSLIDOULIGAILIGAMLIGASLIGOULIGUELIMAILIMAMLIMASLIMEILIMEMLIMESLIMOSLIMOULIMPELIRASLISASLISOSLIXAILIXAMLIXASLIXEILIXEMLIXESLIXOSLIXOULOBASLOBOSLOJASLONASLOTAILOTAMLOTASLOTEILOTEMLOTESLOTOULOUVALOUVELOUVOLUCRALUCRELUMESLUTAILUTAMLUTASLUTEILUTEMLUTESLUTOULUXOSLUZESMACASMACOSMAGOSMALASMALHEMAMAIMAMAMMAMASMAMEIMAMEMMAMESMAMOUMANASMANCAMANDEMANOSMAPASMARESMASCOMATAIMATAMMATASMATEIMATEMMATESMATOSMATOUMECAMMEDEMMEDESMEDIUMEDREMEDROMEIGAMEIOSMELAIMELAMMELASMELEIMELEMMELESMELOUMENTIMENUSMESASMESESMETAMMETASMETEIMETEMMETESMETEUMETIAMEXAMMEXASMEXEIMEXEMMEXESMEXEUMEXIAMIJAIMIJAMMIJASMIJEIMIJEMMIJESMIJOUMIMAIMIMAMMIMASMIMEIMIMEMMIMESMIMOSMIMOUMINAIMINAMMINASMINEIMINEMMINESMINOUMINTAMINTOMIRAIMIRAMMIRASMIREIMIREMMIRESMIROUMITOSMOCASMOCOSMODASMODOSMOFAIMOFAMMOFASMOFEIMOFEMMOFESMOFOUMOLASMOLDAMOLDOMOLESMONOSMONTOMORAIMORAMMORASMORDAMORDEMORDIMORDOMOREIMOREMMORESMOROUMORREMORRIMOTESMOTOSMOVAMMOVASMOVEIMOVEMMOVESMOVEUMOVIAMUDAIMUDAMMUDASMUDEIMUDEMMUDESMUDOSMUDOUMUGESMUGIAMUGISMUGIUMUJAMMUJASMULASMUNAMMUNASMUNEMMUNESMUNIAMUNISMUNIUMUROSMUSASNABOSNACOSNADAINADAMNADASNADEINADEMNADESNADOUNARRANARRENARRONASCANASCENASCINASCONATASNAVESNEGAINEGAMNEGASNEGOUNEGUENETASNEVAINEVAMNEVASNEVEINEVEMNEVESNEVOUNEXOSNINAININAMNINASNINEININEMNINESNINOUNOJOSNORASNOTAINOTAMNOTASNOTEINOTEMNOTESNOTOUNOVASNOZESNUBLANUBLENUBLONUCASNULASNULOSNUTRANUTRENUTRINUTROOBRAIOBRAMOBRASOBREIOBREMOBRESOBROUOCUPAOCUPEOCUPOODEIAODEIEODEIOODIEIODIOUOLHAIOLHAMOLHASOLHEIOLHEMOLHESOLHOUOMITAOMITEOMITIOMITOONCASONDASOPEREOPEROOPTAIOPTAMOPTASOPTEIOPTEMOPTESOPTOUORADOORAISORARAORAVAORCAIORCAMORCASORCEIORCEMORCESORCOUOREISORFASORLASORNAIORNAMORNASORNEIORNEMORNESORNOUOUCAMOUCASOUROSOUSAIOUSAMOUSASOUSEIOUSEMOUSESOUSOUOUTRAOUVEMOUVESOUVIAOUVISOUVIUPACOSPAGAIPAGAMPAGASPAGOUPAGUEPAIRAPAIREPALASPALPAPALPEPANOSPAPAMPAPASPAPEIPAPEMPAPESPAPOSPAPOUPARAIPARAMPARASPAREIPAREMPARESPAROUPARTIPASTEPATASPAZESPECAIPECAMPECASPECOUPEDEMPEDESPEDIAPEDISPEDIUPEGAIPEGAMPEGOUPEGUEPELASPELESPELOSPENAIPENAMPENASPENDAPENDEPENDIPENDOPENEIPENEMPENESPENOUPENSAPENSEPEOESPEQUEPERASPERCOPERDEPERDIPERUSPESAIPESAMPESASPESCOPESEIPESEMPESESPESOSPESOUPICAIPICAMPICOSPICOUPIFAIPIFAMPIFASPIFEIPIFEMPIFESPIFOUPINOSPINTEPIOESPIPASPIRAMPIRASPIREIPIREMPIROUPISAIPISAMPISASPISEIPISEMPISESPISOUPLANEPNEUSPOCOSPODAIPODAMPODASPODEIPODEMPODESPODIAPODOUPOLOSPOMOSPONHAPONHOPORASPOREIPORIAPOROSPOSAIPOSAMPOSASPOSEIPOSEMPOSESPOSOUPOSSAPOSSOPOTESPOUPEPOUPOPOUSEPOVOSPREZAPREZEPREZOPRIVOPROVEPUDERPULAIPULAMPULASPULEIPULEMPULESPULOSPULOUPUMASPUNAMPUNASPUNEMPUNESPUNIAPUNISPUNIUPURASPURESPUROSPUSERPUXAIPUXAMPUXASPUXEIPUXEMPUXESPUXOUQUAISQUERORABOSRACASRACHERACHORAIASRAIOSRALAIRALAMRALASRALEIRALEMRALESRALOURAMASRAPAIRAPAMRAPASRAPEIRAPEMRAPESRAPOURARASRAROSRASGARASOSRASPORATOSREAISRECUEREDESREGAIREGAMREGASREGEIREGEMREGESREGEUREGOUREGUEREINAREINEREJAMREJASREMAIREMAMREMASREMEIREMEMREMESREMOSREMOURENDERENDIRENDORESESRETASREZAIREZAMREZASREZEIREZEMREZESREZOURICASRICOSRIDESRIFAIRIFAMRIFASRIFEIRIFEMRIFESRIFOURIMAIRIMAMRIMEIRIMEMRIMESRIMOSRIMOURINDORIPASRIRAMRIRAORIRASRIREIRIRIARISSERODAIRODAMRODASRODEIRODEMRODESRODOSRODOUROGAIROGAMROGASROGOUROGUEROLAIROLAMROLASROLEIROLEMROLESROLOSROLOUROMASROMPAROMPEROMPIROMPORONDEROSASROTASROUBAROUBEROXASROXOSRUBRARUDESRUFAIRUFAMRUFASRUFEIRUFEMRUFESRUFOURUGASRUGEMRUGESRUGIARUGISRUGIURUJAMRUJASRUMAIRUMAMRUMASRUMEIRUMEMRUMESRUMOSRUMOUSABEMSABESSACAMSACASSACOSSACOUSAGASSAIAMSAIBASALASSALTASALTESANAISANAMSANASSANEISANEMSANESSANOUSAPOSSARAISARAMSARASSAREISAREMSARESSAROUSAUDASAUDOSECAISECAMSECASSECOUSEDASSEDESSEGUESEGUISEJAMSEJASSELAISELAMSELASSELEISELEMSELESSELOSSELOUSENDOSENISSENTASENTESENTISENTOSEQUESERASSEREISERESSERIASERRESERVESERVISETASSIGAMSIGASSINOSSINTASINTOSIRVASIRVOSOAISSOARASOAVASOBEMSOBESSOCAISOCAMSOCASSOCOUSODASSOEISSOFASSOFRISOFROSOLASSOLTESOMAISOMAMSOMASSOMEISOMEMSOMESSOMOSSOMOUSONDESONDOSONHASONHESOPASSOPRASOPRESOROSSORVESORVISOUBESOVAISOVAMSOVASSOVEISOVEMSOVESSOVOUSUADASUAISSUARASUAVASUBAMSUBASSUBIASUBISSUBIUSUCOSSUEISSUGAISUGAMSUGASSUGOUSUGUESUJAISUJAMSUJASSUJEISUJEMSUJESSUJOSSUJOUSULCASUMOSSURGESURGISURJASURJOTABUSTACASTACOSTALASTAPAITAPAMTAPASTAPEITAPEMTAPESTAPOUTARASTARDATAXAITAXAMTAXASTAXEITAXEMTAXESTAXOUTECAMTECASTECEITECEMTECESTECEUTECIATEIASTEIMETEIMOTELASTEMAMTEMASTEMEITEMEMTEMESTEMEUTEMIATEMOSTENDETENDITENDOTENHATENHOTERAOTERASTEREITERIATETOSTEZESTINAMTINASTINEMTINESTINGETINGITINIATINISTINIUTINJATINJOTIPOSTIRAITIRAMTIRASTIREITIREMTIRESTIROSTIROUTIVERTOCAITOCAMTOCASTOCOSTOCOUTODASTOJOSTOLASTOLOSTOMAITOMAMTOMASTOMBETOMEITOMEMTOMESTOMOSTOMOUTOPAITOPAMTOPASTOPEITOPEMTOPESTOPOUTORASTORCITORNETOROSTORROTOSSITRAEMTRAGATRAIATRAIOTRAISTRAIUTRAJATRATATRATETREMETREMITREMOTREPETREPOTRINATRINETRIOSTROTATROTOTUBOSTUFOSTUNASTURVATURVETUSSATUSSOUIVAIUIVAMUIVASUIVEIUIVEMUIVESUIVOUUNAISUNHAIUNHAMUNHEIUNHEMUNHESUNHOUUNIAMUNIASUNIDAUNIRAUNTAIUNTAMUNTASUNTEIUNTEMUNTESUNTOUURDAMURDASURDEMURDESURDIAURDISURDIUURGEMURGESURGIAURGISURGIUURJAMURJASURNASURRAIURRAMURRASURREIURREMURRESURROUURSASURSOSUSADAUSAISUSARAUSAVAUSEISUTEISVACASVADESVADIEVAGAIVAGAMVAGASVAGOSVAGOUVAGUEVAIAIVAIAMVAIASVAIEIVAIEMVAIESVAIOUVALASVALEMVALESVALHAVALHOVALSEVALSOVAMOSVARAIVARAMVARASVAREIVAREMVARESVAROUVARRAVARREVARRIVARROVASOSVAZAIVAZAMVAZASVAZEIVAZEMVAZESVAZOUVEDAIVEDAMVEDASVEDEIVEDEMVEDESVEDOUVEIASVEIOSVEJAMVEJASVELAIVELAMVELASVELEIVELEMVELESVELOUVEMOSVENCAVENCEVENCIVENCOVENDEVENDIVENDOVENHAVENHOVENTEVEREIVERGOVERIAVERTAVERTEVERTIVERTOVESTIVETAIVETAMVETASVETEIVETEMVETESVETOSVETOUVEXAIVEXAMVEXASVEXEIVEXEMVEXESVEXOUVEZESVIAJAVIAJEVIAJOVIBRAVIBREVIBROVIDASVIGASVIGIEVIGIOVILASVIMESVIMOSVINGAVINGOVIRAIVIRAMVIRAOVIRASVIREIVIREMVIRESVIRIAVIROUVISAIVISAMVISASVISEIVISEMVISESVISOUVISSEVISTEVIVAMVIVASVIVEIVIVEMVIVESVIVEUVIVIAVIVOSVOADOVOAISVOARAVOAVAVOCESVOEISVOGAIVOGAMVOGASVOGOUVOGUEVOSSAVOTAIVOTAMVOTASVOTEIVOTEMVOTESVOTOSVOTOUVOZESXALESZANGOZARPAZARPEZARPOZELAIZELAMZELASZELEIZELEMZELESZELOSZELOUZERAIZERAMZERASZEREIZEREMZERESZEROSZEROUZOADOZOAISZOARAZOAVAZOEISZOMBAZOMBEZOMBOZONASZUMBEZUNAMZUNASZUNEMZUNESZUNIAZUNISZUNIU', '.{5}', 'g') p WHERE NOT EXISTS (SELECT 1 FROM public.portuguese_words w WHERE w.word_clean = p[1])$q$, 'Faltam %s das 2172 palavras do VANTUR.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-migration-game-settings.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vantur','vana-quest','vana-words','vana-trilha']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vantur, vana-quest, vana-words, vana-trilha.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-migration-game-settings-vana-camp.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-camp']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-camp.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-migration-game-settings-vana-sketch.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-sketch']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-sketch.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-migration-game-settings-vana-codigo.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-codigo']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-codigo.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-migration-game-settings-vana-espada.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-espada']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-espada.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-setup-vana-sentinela.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-sentinela']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-sentinela.', 'Abre Gestão → Jogos e grava a disponibilidade do jogo, ou mostra esta linha.'),
    ('supabase-setup-vana-arca.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-arca']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-arca.', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-setup-vana-coro.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vana-coro']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_settings s WHERE s.game_id = g)$q$, 'Falta a linha de %s jogo(s) em game_settings: vana-coro.', 'Abre Gestão → Jogos e grava a disponibilidade do jogo, ou mostra esta linha.'),
    ('supabase-migration-store-v2-euros.sql', true, $q$SELECT 1 - LEAST(count(*), 1) FROM public.store_settings$q$, 'A tabela store_settings está sem a linha das definições (%s em falta).', 'Mostra esta linha: basta inserir a linha das definições.'),
    ('supabase-migration-ranking-seasons.sql', true, $q$SELECT 1 - LEAST(count(*), 1) FROM public.ranking_season_settings$q$, 'A tabela ranking_season_settings está sem a linha das definições (%s em falta).', 'Mostra esta linha: basta inserir a linha das definições.'),
    ('supabase-migration-hub-nacional.sql', true, $q$SELECT 1 - LEAST(count(*), 1) FROM public.hub_settings$q$, 'A tabela hub_settings está sem a linha das definições (%s em falta).', 'Mostra esta linha: basta inserir a linha das definições.'),
    ('supabase-migration-cofre-quotas.sql', true, $q$SELECT 1 - LEAST(count(*), 1) FROM public.quota_settings$q$, 'A tabela quota_settings está sem a linha das definições (%s em falta).', 'Mostra esta linha: basta inserir a linha das definições.'),
    ('supabase-setup-vana-arca.sql', true, $q$SELECT 1 - LEAST(count(*), 1) FROM public.vanaarca_settings$q$, 'A tabela vanaarca_settings está sem a linha das definições (%s em falta).', 'Mostra esta linha: basta inserir a linha das definições.'),
    ('supabase-setup-vana-coro.sql', true, $q$SELECT 1 - LEAST(count(*), 1) FROM public.vanacoro_settings$q$, 'A tabela vanacoro_settings está sem a linha das definições (%s em falta).', 'Mostra esta linha: basta inserir a linha das definições.'),
    ('supabase-migration-modo-infinito.sql', true, $q$SELECT count(*) FROM unnest(ARRAY['vantur','vana-codigo','vana-trilha']) g WHERE NOT EXISTS (SELECT 1 FROM public.game_endless_settings s WHERE s.game_id = g)$q$, 'Faltam as definições do modo Infinito de %s jogo(s).', 'Corre este ficheiro. Podes corrê-lo sozinho, sem desfazer nada.'),
    ('supabase-seed-vana-trilha-questions.sql', false, $q$SELECT GREATEST(0, 105 - count(*)) FROM public.vanatrilha_questions$q$, 'Há menos %s perguntas do VanaTrilha do que as 105 iniciais.', 'Normal se as apagaste na Gestão. Se não, corre este ficheiro.'),
    ('supabase-seed-vana-espada.sql', false, $q$SELECT GREATEST(0, 43 - count(*)) FROM public.vanaespada_verses$q$, 'Há menos %s versículos do VanaEspada do que as 43 iniciais.', 'Normal se as apagaste na Gestão. Se não, corre este ficheiro.'),
    ('supabase-seed-vana-coro-perguntas.sql', false, $q$SELECT GREATEST(0, 44 - count(*)) FROM public.vanacoro_questions$q$, 'Há menos %s perguntas do VanaCoro do que as 44 iniciais.', 'Normal se as apagaste na Gestão. Se não, corre este ficheiro.'),
    ('supabase-migration-vana-sketch-packs.sql', false, $q$SELECT GREATEST(0, 246 - count(*)) FROM public.vanasketch_pack_words$q$, 'Há menos %s palavras do VanaSketch do que as 246 iniciais.', 'Normal se as apagaste na Gestão.'),
    ('supabase-migration-vana-espada-acf-fix.sql', false, $q$SELECT count(*) FROM (VALUES (1,1,27,'70a86475'),(20,22,6,'4bc8f1fc'),(23,40,31,'b2ef8a88'),(24,29,11,'b038924e'),(33,6,8,'b87817f5'),(40,28,19,'c97d2043'),(44,1,8,'8c42af59'),(44,2,4,'5d904f5e'),(45,12,2,'c9369747'),(46,13,4,'4c5efc7c'),(55,3,16,'6aaf3a8f'),(58,11,1,'7cb1970e'),(19,133,1,'b0c378d3'),(43,14,6,'67a6ca76'),(48,5,22,'0ba02c4a'),(51,3,23,'851498b2'),(5,6,5,'4bbbd34b'),(6,1,9,'e4539d8a'),(9,17,45,'a8ef57fb'),(21,12,1,'1441434e'),(27,6,22,'534a038e')) x (b, c, v, h) JOIN public.vanaespada_verses t ON t.book_id = x.b AND t.chapter = x.c AND t.verse_start = x.v WHERE left(md5(coalesce(t.excerpt, '')), 8) <> x.h$q$, '%s versículos do VanaEspada não têm o texto corrigido (ACF).', 'Normal se os editaste. Se não, corre este ficheiro (é seguro).')
  ) v (ficheiro, erro, consulta, texto, fazer)
  LOOP
    BEGIN
      EXECUTE c.consulta INTO v_n;
      IF v_n > 0 THEN
        IF c.erro THEN v_erros := v_erros + 1; v_ficheiros := v_ficheiros || c.ficheiro; ELSE v_avisos := v_avisos + 1; END IF;
        v_linhas := v_linhas || jsonb_build_array(CASE WHEN c.erro THEN '❌ DADOS EM FALTA' ELSE '⚠️ DADOS' END, c.ficheiro, format(c.texto, v_n), c.fazer);
      END IF;
    EXCEPTION WHEN undefined_table OR undefined_column THEN NULL; -- a tabela em falta já aparece acima
    END;
  END LOOP;

  -- 3.3 Saúde: cada consulta conta o que está mal (0 = bem) ----------------------------
  FOR c IN SELECT * FROM (VALUES
    ('XP e Gold dos perfis', true, $q$SELECT count(*) FROM public.profiles p CROSS JOIN LATERAL (SELECT COALESCE(sum(amount_xp), 0) x, COALESCE(sum(amount_gold), 0) g, COALESCE(sum(amount_xp) FILTER (WHERE created_at >= public.ranking_season_start()), 0) sx, COALESCE(sum(amount_gold) FILTER (WHERE created_at >= public.ranking_season_start()), 0) sg FROM public.points_log WHERE target_user_id = p.id) s WHERE p.total_xp IS DISTINCT FROM s.x OR p.current_gold IS DISTINCT FROM s.g OR p.season_xp IS DISTINCT FROM s.sx OR p.season_gold IS DISTINCT FROM s.sg$q$, 'Os totais de todos os perfis batem com o histórico de pontos.', '%s perfis têm totais diferentes do histórico de pontos.', 'Gestão → Auditoria → corrigir totais.'),
    ('Saldos de Gold', false, $q$SELECT count(*) FROM public.profiles WHERE current_gold < 0$q$, 'Ninguém tem o Gold negativo.', '%s perfis têm o Gold negativo.', 'Vê na Auditoria o que o deixou assim.'),
    ('Época do ranking', true, $q$SELECT count(*) FROM public.ranking_season_settings WHERE next_reset_at < now() - interval '15 minutes' OR next_reset_at > now() + interval '13 months'$q$, 'A época está aberta e o próximo fecho está bem marcado.', 'O fecho da época já devia ter acontecido, ou está marcado para longe demais.', 'Vê a tarefa ranking-season-reset, mais abaixo, e Gestão → Auditoria.'),
    ('Contas e perfis', true, $q$SELECT count(*) FROM auth.users u WHERE u.email_confirmed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)$q$, 'Todas as contas confirmadas têm perfil.', '%s contas confirmadas não têm perfil.', 'O trigger que cria perfis falhou. Mostra esta linha.'),
    ('Contas por confirmar', false, $q$SELECT count(*) FROM auth.users WHERE email_confirmed_at IS NULL AND last_sign_in_at IS NULL AND email IS NOT NULL AND COALESCE(raw_app_meta_data->>'provider', 'email') = 'email' AND COALESCE(confirmation_sent_at, created_at) < now() - interval '2 hours'$q$, 'Não há contas por confirmar com o link expirado.', '%s contas por confirmar já deviam ter sido apagadas.', 'Apagam-se ao abrir Gestão → Membros.'),
    ('Coordenação', true, $q$SELECT CASE WHEN EXISTS (SELECT 1 FROM public.profiles WHERE role::text = 'coordenador') THEN 0 ELSE 1 END$q$, 'Há pelo menos um coordenador.', 'Não há nenhum coordenador (%s problema).', 'Ver a secção 5.2 do supabase-schema-completo.sql.'),
    ('Mudanças de cargo', true, $q$SELECT count(*) FROM public.club_role_changes WHERE status = 'falhou' OR (status = 'pendente' AND effective_on < (now() AT TIME ZONE 'Europe/Lisbon')::date)$q$, 'Não há mudanças de cargo atrasadas nem falhadas.', '%s mudanças de cargo falharam ou estão atrasadas.', 'Gestão → Membros → mudanças marcadas.'),
    ('Criação de perfis', true, $q$SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND cmd IN ('INSERT', 'ALL')$q$, 'Ninguém pode criar o próprio perfil com o cargo que quiser.', '%s políticas deixam uma conta sem perfil criar o próprio perfil já como coordenador.', 'Em Abrantes: corre o supabase-corrigir-abrantes.sql. Noutro clube, mostra esta linha.'),
    ('Tabelas sem proteção', true, $q$SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity$q$, 'Todas as tabelas têm RLS ligada.', '%s tabelas estão sem RLS: qualquer pessoa pode lê-las.', 'Database → Tables mostra quais são. Resolve já.'),
    ('Índices e restrições', false, $q$SELECT (SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisvalid) + (SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND NOT convalidated)$q$, 'Todos válidos.', '%s índices ou restrições por validar.', 'Mostra esta linha.'),
    ('Imagens e comprovativos', true, $q$SELECT count(*) FROM (VALUES ('imagens', true), ('cofre-comprovativos', false)) b (id, publico) WHERE NOT EXISTS (SELECT 1 FROM storage.buckets s WHERE s.id = b.id AND s.public = b.publico)$q$, 'Os dois buckets existem e o dos comprovativos é privado.', '%s buckets em falta ou com o acesso errado (o cofre-comprovativos tem de ser privado).', 'Storage → Buckets.'),
    ('Notificações push', false, $q$SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE t.tgrelid = 'public.announcements'::regclass AND (p.proname = 'http_request' OR p.prosrc LIKE '%/send-push%') AND t.tgenabled <> 'D') THEN 0 ELSE 1 END$q$, 'O webhook dos comunicados está ligado.', 'Falta o webhook que envia as notificações dos comunicados (%s em falta).', 'Database → Webhooks: tabela announcements, INSERT, função send-push.'),
    ('Hub Nacional', false, $q$SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.hub_tokens WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM public.hub_tokens WHERE revoked_at IS NULL AND last_used_at > now() - interval '3 days') THEN 0 ELSE 1 END$q$, 'Ligação em dia (ou o clube não está ligado).', 'Há token, mas o hub não o usa há mais de 3 dias (%s aviso).', 'Gestão → Hub Nacional.'),
    ('Erros nos ecrãs', false, $q$SELECT count(*) FROM public.client_error_logs WHERE created_at > now() - interval '7 days'$q$, 'Nenhum erro registado nos últimos 7 dias.', '%s erros registados nos últimos 7 dias.', 'SELECT * FROM public.client_error_logs ORDER BY created_at DESC LIMIT 20;'),
    ('Espaço ocupado', false, $q$SELECT CASE WHEN pg_database_size(current_database()) > 400 * 1024 * 1024 THEN pg_database_size(current_database()) / 1024 / 1024 ELSE 0 END$q$, 'Menos de 400 MB (o plano gratuito tem 500 MB).', 'A base já ocupa %s MB (o plano gratuito tem 500 MB).', 'Database → Reports mostra as tabelas maiores.')
  ) v (area, erro, consulta, bem, mal, fazer)
  LOOP
    BEGIN
      EXECUTE c.consulta INTO v_n;
      IF COALESCE(v_n, 0) = 0 THEN
        v_linhas := v_linhas || jsonb_build_array('✅', c.area, c.bem, '');
      ELSE
        IF c.erro THEN v_erros := v_erros + 1; ELSE v_avisos := v_avisos + 1; END IF;
        v_linhas := v_linhas || jsonb_build_array(CASE WHEN c.erro THEN '❌ PROBLEMA' ELSE '⚠️ VER' END, c.area, format(c.mal, v_n), c.fazer);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_avisos := v_avisos + 1;
      v_linhas := v_linhas || jsonb_build_array('⚠️ NÃO VERIFICADO', c.area, SQLERRM, 'Resolve primeiro as migrações em falta e volta a correr o verificador.');
    END;
  END LOOP;

  -- 3.4 Tarefas automáticas (pg_cron) ----------------------------------------------------
  IF to_regclass('cron.job') IS NULL OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    v_avisos := v_avisos + 1;
    v_linhas := v_linhas || jsonb_build_array('⚠️ VER', 'Tarefas automáticas', 'A extensão pg_cron está desligada: nada corre sozinho (fecho da época, mudanças de cargo, quotas, prémios do VanaArca).',
      'Database → Extensions → pg_cron, e depois corre outra vez os ficheiros que criam as tarefas.');
  ELSE
    FOR c IN SELECT * FROM (VALUES
      ('auth-delete-unconfirmed-accounts', '*/10 * * * *', 'SELECT public.delete_expired_unconfirmed_accounts();', 'supabase-migration-unconfirmed-accounts.sql'),
      ('club-role-changes', '5 * * * *', 'SELECT public.club_process_role_changes();', 'supabase-migration-mudancas-cargo.sql'),
      ('endless-rounds-cleanup', '15 4 * * *', 'SELECT public.cleanup_endless_rounds();', 'supabase-migration-modo-infinito.sql'),
      ('quotas-sync', '10 * * * *', 'SELECT public.quota_sync();', 'supabase-migration-cofre-quotas.sql'),
      ('ranking-season-reset', '*/5 * * * *', 'SELECT public.ranking_process_season_reset();', 'supabase-migration-ranking-seasons.sql'),
      ('store-expire-unpaid-orders', '17 3 * * *', 'SELECT public.expire_unpaid_store_orders();', 'supabase-migration-store-security-fix.sql'),
      ('vanaarca-weekly-payout', '*/5 * * * *', 'SELECT public.vanaarca_process_weekly_payout();', 'supabase-setup-vana-arca.sql')
    ) v (nome, hora, comando, ficheiro)
    LOOP
      BEGIN
        EXECUTE 'SELECT CASE WHEN NOT active THEN ''está desligada'' WHEN regexp_replace(command, ''[\s;]'', '''', ''g'') <> regexp_replace($2, ''[\s;]'', '''', ''g'') THEN ''chama outra coisa: '' || command WHEN schedule <> $3 THEN ''corre a outra hora: '' || schedule ELSE ''bem'' END FROM cron.job WHERE jobname = $1 ORDER BY jobid DESC LIMIT 1'
          INTO v_txt USING c.nome, c.comando, c.hora;
        IF v_txt IS DISTINCT FROM 'bem' THEN
          v_avisos := v_avisos + 1;
          v_linhas := v_linhas || jsonb_build_array('⚠️ VER', 'Tarefa ' || c.nome, COALESCE(v_txt, 'Não existe.'), format('Para a criar, corre só isto: SELECT cron.schedule(%L, %L, %L);', c.nome, c.hora, c.comando));
          CONTINUE;
        END IF;
        EXECUTE 'SELECT count(*) FILTER (WHERE d.status = ''failed''), count(*), max(d.start_time), (array_agg(left(d.return_message, 200) ORDER BY d.start_time DESC) FILTER (WHERE d.status = ''failed''))[1]
                   FROM cron.job_run_details d JOIN cron.job j USING (jobid) WHERE j.jobname = $1 AND d.start_time > now() - interval ''3 days''' INTO v_n, v_m, v_quando, v_txt USING c.nome;
        IF v_n > 0 THEN
          v_erros := v_erros + 1;
          v_linhas := v_linhas || jsonb_build_array('❌ PROBLEMA', 'Tarefa ' || c.nome, format('Falhou %s de %s vezes nos últimos 3 dias. Último erro: %s', v_n, v_m, v_txt), 'Mostra esta linha para se ver a causa.');
        ELSIF v_m = 0 THEN
          v_avisos := v_avisos + 1;
          v_linhas := v_linhas || jsonb_build_array('⚠️ VER', 'Tarefa ' || c.nome, 'Está marcada, mas não correu nos últimos 3 dias.', 'Normal se foi criada há pouco. Se não, vê Integrations → Cron.');
        ELSE
          v_linhas := v_linhas || jsonb_build_array('✅', 'Tarefa ' || c.nome, format('Correu %s vezes em 3 dias, sem falhas. Última: %s.', v_m, to_char(v_quando AT TIME ZONE 'Europe/Lisbon', 'DD/MM HH24:MI')), '');
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_avisos := v_avisos + 1;
        v_linhas := v_linhas || jsonb_build_array('⚠️ NÃO VERIFICADO', 'Tarefa ' || c.nome, SQLERRM, '');
      END;
    END LOOP;
  END IF;

  -- 3.5 O que existe na base e o repositório não conhece -----------------------------------
  SELECT count(*), string_agg((v_nome ->> a.k) || ' ' || a.n, ' · ' ORDER BY a.k, a.n) INTO v_n, v_txt
    FROM pg_temp.vbd_atual() a
   WHERE a.k IN ('tabela', 'vista', 'funcao', 'politica', 'trigger')
     AND NOT EXISTS (SELECT 1 FROM pg_temp.vbd_esperado() e WHERE e.k = a.k AND e.n = a.n)
     AND NOT EXISTS (SELECT 1 FROM pg_temp.vbd_removido() x WHERE x.k = a.k AND x.n = a.n)
     -- O webhook das notificações push cria-se à mão no painel.
     AND NOT (a.k = 'trigger' AND a.n LIKE 'public.announcements.%' AND a.s LIKE 'http_request:%');
  IF v_n > 0 THEN
    v_avisos := v_avisos + 1;
    v_linhas := v_linhas || jsonb_build_array('⚠️ VER', 'Fora do repositório', format('%s: %s', v_n, left(v_txt, 1500)), 'Criado à mão ou sobra antiga. Não apagues sem confirmar: as políticas a mais podem dar acesso a dados.');
  END IF;

  -- 3.6 Resultado -----------------------------------------------------------------------------
  SELECT count(*) INTO v_m FROM pg_temp.vbd_ficheiros() f WHERE f.ficheiro <> ALL (v_ficheiros);
  RETURN QUERY SELECT
    CASE WHEN v_erros > 0 THEN '❌ HÁ COISAS A RESOLVER' WHEN v_avisos > 0 THEN '✅ SEM ERROS, COM AVISOS' ELSE '✅ TUDO CERTO' END,
    'RESUMO'::text,
    format('%s de %s ficheiros sem problemas · %s erros · %s avisos', v_m, (SELECT count(*) FROM pg_temp.vbd_ficheiros()), v_erros, v_avisos),
    CASE WHEN v_erros > 0 THEN 'Resolve as linhas ❌ de cima para baixo e volta a correr este verificador.' ELSE '' END;
  RETURN QUERY SELECT l ->> 0, l ->> 1, l ->> 2, l ->> 3
    FROM unnest(v_linhas) WITH ORDINALITY x(l, ord)
   ORDER BY CASE left(l ->> 0, 1) WHEN '❌' THEN 1 WHEN '✅' THEN 3 ELSE 2 END, ord;
  RETURN QUERY SELECT 'ℹ️'::text, 'Não se confirmam sozinhas'::text, '-vana-quest-v2 · -store-product-images · -levels-revert · -leaderboard-dirigentes · -event-rsvp-leader-response · -audit-vanasketch · -audit-pergunta-semana'::text,
    'Tudo o que traziam foi substituído por ficheiros mais recentes, que estão verificados acima.'::text;
END;
$vbd$;

SELECT * FROM pg_temp.verificar_bd();
