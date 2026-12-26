// =============================================================================
// DADOS DO CLUBE — o primeiro ficheiro a mudar ao montar o site para outro clube
// =============================================================================
//
// Tudo o que é próprio do clube e aparece no site vem daqui: nome, terra, contactos,
// endereço, fuso horário, mapa, imagens e o texto «O nosso clube» da página principal.
// Muda-se aqui e muda em todo o lado.
//
// Há ficheiros que não conseguem ler este (SQL, emails, manifest.json, sw.js, clubes.json).
// Mudam-se à mão, e o teste `clube.config.test.ts` diz quais ficaram por mudar:
//     bun test clube.config.test.ts
//
// Dois avisos para procurar no código (Ctrl+Shift+F):
//     CLUBE NOVO:  → muda-se ao montar o site para outro clube
//     NÃO MUDAR:   → parece simples de mudar, mas parte alguma coisa (o comentário diz o quê)
//
// Guia completo, passo a passo: NOVO-CLUBE.md
//
// NÃO MUDAR: nunca pôr aqui palavras-passe nem chaves. Este ficheiro vai para o browser de
// quem visita o site. Os segredos ficam no .env.local e na Vercel (ver .env.example).

// ── CLUBE NOVO: a terra ──────────────────────────────────────────────────────
// Estão separadas por causa da preposição: «de Abrantes», mas «do Porto» e «no Porto».

/** Nome completo da terra. */
const TERRA = 'Abrantes'
/** Nome para sítios com pouco espaço (barra de navegação, login). Ex.: «Angra» em vez de «Angra do Heroísmo». */
const TERRA_CURTA = 'Abrantes'
const DE_TERRA = 'de Abrantes'
const EM_TERRA = 'em Abrantes'

// ── CLUBE NOVO: o endereço ───────────────────────────────────────────────────
/** Endereço público do site, com https:// e sem barra no fim. O mesmo de NEXT_PUBLIC_SITE_URL. */
const SITE_URL = 'https://desbravadores-abrantes.vercel.app'

export const CLUBE = {
  // ── CLUBE NOVO: identificação ──────────────────────────────────────────────
  /**
   * Identificador do clube na app Vana Local: minúsculas, sem espaços nem acentos.
   * NÃO MUDAR depois de haver PCs ativados na app: é por ele que ela reconhece o clube.
   */
  id: 'abrantes',

  // Estes nomes formam-se sozinhos a partir da terra; normalmente não é preciso mexer.
  terra: TERRA,
  terraCurta: TERRA_CURTA,
  deTerra: DE_TERRA,
  emTerra: EM_TERRA,
  /** «Desbravadores de Abrantes» */
  nome: `Desbravadores ${DE_TERRA}`,
  /** «Clube de Desbravadores de Abrantes» */
  nomeCompleto: `Clube de Desbravadores ${DE_TERRA}`,
  /** «Desbravadores Abrantes», para sítios com pouco espaço. */
  nomeCurto: `Desbravadores ${TERRA_CURTA}`,
  /** «DBV Abrantes», para o telemóvel. */
  sigla: `DBV ${TERRA_CURTA}`,

  siteUrl: SITE_URL,
  /** O endereço sem https://, como aparece escrito nas imagens de partilha. */
  siteHost: SITE_URL.replace(/^https?:\/\//, ''),
  /** CLUBE NOVO: código da Google Search Console. É de cada site; '' se não houver. */
  googleVerification: 'SZS_Lo-vdaAFESv_G192-3wDUL5nAM3lQGeTp90EChE',

  // ── CLUBE NOVO: contactos públicos ─────────────────────────────────────────
  // Aparecem em /contacts. A morada, o email e o Instagram vão também para o mapa do Hub
  // Nacional (/api/hub/clube), que apanha a mudança na sincronização seguinte (até 1 hora).
  // Têm de estar todos preenchidos. Se o clube não tiver, por exemplo, YouTube, apaga-se o
  // cartão dele em app/contacts/page.tsx.
  contactos: {
    /** Morada da sede, onde o clube se reúne. */
    morada: 'Av. Defensores de Chaves 23, Abrantes',
    email: 'direcao.desbravadores.abrantes@gmail.com',
    instagram: 'https://www.instagram.com/desbravadores.abrantes/',
    youtube: 'https://www.youtube.com/@DesbravadoresdeAbrantes',
    whatsapp: 'https://chat.whatsapp.com/IfZxTuAswraCibvmg6PApu',
  },

  // ── CLUBE NOVO: mapa ───────────────────────────────────────────────────────
  /** Onde o mapa abre ao criar um evento (no Google Maps: botão direito → copiar coordenadas). */
  centroDoMapa: { lat: 39.4636, lng: -8.1975 },

  // ── CLUBE NOVO: fuso horário ───────────────────────────────────────────────
  /**
   * 'Europe/Lisbon' no continente e na Madeira, 'Atlantic/Azores' nos Açores.
   *
   * NÃO MUDAR só aqui: a base de dados tem o mesmo fuso escrito nas funções dela
   * (supabase-schema-completo.sql). Se forem diferentes, os prémios diários, o ranking e o
   * Cofre passam a contar dias diferentes no site e na base de dados. Muda-se nos dois
   * ANTES de criar a base de dados (NOVO-CLUBE.md, ponto 2.3).
   *
   * As funções com «lisbon» no nome usam este fuso, seja qual for.
   */
  fuso: 'Europe/Lisbon',

  // ── CLUBE NOVO: perfis de criança ──────────────────────────────────────────
  /**
   * Domínio dos emails internos das crianças sem email próprio (não recebem nada).
   *
   * NÃO MUDAR depois de existir o primeiro perfil de criança: é por este domínio que o site
   * sabe que o email é falso, e os perfis antigos deixavam de ser reconhecidos. Tem de
   * acabar em «.invalid», para nunca ser um endereço verdadeiro.
   */
  dominioPerfisCrianca: 'family.desbravadores-abrantes.invalid',

  // ── CLUBE NOVO: imagens (em public/) ───────────────────────────────────────
  // O mais simples é trocar os ficheiros e manter os nomes.
  imagens: {
    /** Logo com fundo transparente: barra de navegação, login, projetores e imagens de partilha. */
    logo: '/images/Logo Desbravadores.png',
    /** Foto do grupo: página principal e login. */
    fotoGrupo: '/images/desbravadores todos 2.jpg',
    /** Quadrada: ícone do separador e logo nos jogos da app Vana Local. Está também em public/manifest.json. */
    icone: '/images/perfil.jpg',
  },

  // ── CLUBE NOVO: «O nosso clube», na página principal ───────────────────────
  landing: {
    frase: 'Aqui em Abrantes não somos só um clube. Somos uma família que cresce junta, no coração de Portugal.',
    /** Dois parágrafos, lado a lado no computador. */
    historia: [
      'O clube nasceu da vontade de dar aos jovens da região um espaço seguro e cheio de estímulo para crescerem no corpo, na mente e no espírito.',
      'As reuniões são cheias de energia: treinamos para acampamentos, descobrimos a natureza do Ribatejo e preparamo-nos para ser cidadãos exemplares e servos de Deus.',
    ],
  },
} as const
