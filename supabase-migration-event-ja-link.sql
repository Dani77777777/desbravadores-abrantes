-- ============================================
-- MIGRAÇÃO: Eventos do clube ligados a eventos da Juventude Adventista
-- ============================================
-- Um evento do clube pode ficar ligado a um evento da agenda da JA
-- (juventudeadventista.pt), por exemplo o Youth GAiN. No Painel:
--   • o evento da JA deixa de aparecer em duplicado (fica só o do clube, com o selo JA);
--   • o botão «Inscrever no site da JA» abre o site da JA e, quando a pessoa volta,
--     pergunta «Vais?» — a resposta é o RSVP normal (event_rsvps / set_event_rsvp),
--     que alimenta as presenças, as Tendas e boleias e o Formador de equipas.
--
-- • ja_event_id: id do evento na agenda da JA, prefixado (ex.: 'ja-358').
--   Se a JA tirar o evento e o puser com outro número, liga-se outra vez na Gestão
--   (as respostas ficam, porque estão no evento do clube).
-- • ja_url: link de inscrição. Vem da agenda, mas pode ser colado à mão (também
--   serve para inscrições noutros sítios, ex. um formulário). Se o evento ainda
--   estiver na agenda, o Painel usa o link atual da agenda.
--
-- Corre este ficheiro no SQL Editor do Supabase. É idempotente.
-- As colunas novas NÃO ficam visíveis ao anon (ver supabase-migration-event-online.sql),
-- e a página inicial pública não precisa delas.
-- ============================================

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS ja_event_id text;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS ja_url text;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_ja_event_id_check;
ALTER TABLE public.events ADD CONSTRAINT events_ja_event_id_check CHECK (
  ja_event_id IS NULL OR ja_event_id ~ '^ja-\d+$'
);

-- Só links http(s)
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_ja_url_check;
ALTER TABLE public.events ADD CONSTRAINT events_ja_url_check CHECK (
  ja_url IS NULL OR (ja_url ~* '^https?://\S+$' AND length(ja_url) <= 2000)
);

-- Cada evento da JA só pode estar ligado a um evento do clube (sem duplicados).
CREATE UNIQUE INDEX IF NOT EXISTS events_ja_event_id_key
  ON public.events (ja_event_id) WHERE ja_event_id IS NOT NULL;
