// Registo central dos jogos do site + regras de disponibilidade.
//
// Usado pelo Centro de Jogos, pela landing page, pelo painel de gestão (aba "Jogos")
// e pelo middleware. Não importar nada de React/servidor aqui: o middleware também
// usa este ficheiro. Para adicionar um jogo novo basta acrescentar uma entrada a GAMES.
//
// NÃO MUDAR os `id` nem os `href`: o id está gravado na base de dados (game_settings, game_plays,
// campanhas de pontos) e o href em links e QR codes já partilhados. Título, descrição, imagem e
// cor podem mudar à vontade. Para esconder um jogo usa-se Gestão → Jogos, não se apaga daqui.
//
// A disponibilidade vive na tabela `game_settings` (supabase-migration-game-settings.sql).
// Um jogo sem linha na tabela (ou se a tabela ainda não existir) conta como ativo para todos,
// salvo se a entrada em GAMES tiver `defaultAccess` (jogos-surpresa que nascem escondidos).
//
// Para cada visitante, um jogo está num de três estados:
//   • available   → aparece e pode jogar
//   • unavailable → aparece como "Indisponível" e não entra
//   • hidden      → nem aparece (surpresas); o link direto dá 404

import type { SupabaseClient } from "@supabase/supabase-js";

export const GAME_ROLES = ["desbravador", "dirigente", "coordenador"] as const;
export type GameRole = (typeof GAME_ROLES)[number];

export const GAME_ROLE_LABELS: Record<GameRole, string> = {
  desbravador: "Desbravadores",
  dirigente: "Dirigentes",
  coordenador: "Coordenação",
};

export interface GameDefinition {
  id: string;
  title: string;
  description: string;
  image: string;
  /** Página do jogo; tudo o que estiver debaixo deste caminho respeita a disponibilidade. */
  href: string;
  /** Para onde mandar quem não tem sessão iniciada (jogos que exigem conta). */
  loginHref: string;
  /** Página de gestão do jogo; ausente nos jogos que não têm nada a gerir. */
  adminHref?: string;
  /** Gradiente Tailwind do cartão. */
  color: string;
  /** true → jogar precisa de login; false → convidados sem conta também jogam. */
  requiresAuth: boolean;
  /** A página de gestão só aparece à coordenação. */
  adminCoordOnly: boolean;
  /**
   * true → o jogador ganha os pontos sozinho, na sua própria partida.
   * São estes que podem ter multiplicador de pontos (ver `PointCampaign`):
   * nos jogos ao vivo quem paga é o anfitrião, no fim da sessão.
   */
  singlePlayer: boolean;
  /** Mostra a etiqueta "Novo" no Centro de Jogos e na página inicial. */
  isNew?: boolean;
  /**
   * Acesso enquanto o jogo não tem linha em `game_settings` (ex.: código já em
   * produção antes de alguém correr o SQL). Por omissão, aberto a todos.
   */
  defaultAccess?: Pick<GameSetting, "allowed_roles" | "hidden">;
}

export const GAMES: GameDefinition[] = [
  {
    id: "vantur",
    title: "VANTUR",
    description:
      "O clássico jogo de adivinhar palavras bíblicas. Solo, Mix ou Plex!",
    image: "/images/vantur.png",
    href: "/jogos/vantur",
    loginHref: "/login?next=/jogos/vantur",
    adminHref: "/admin/vantur",
    color: "from-amber-400 to-orange-600",
    requiresAuth: true,
    adminCoordOnly: true,
    singlePlayer: true,
  },
  {
    id: "vana-quest",
    title: "VanaQuest",
    description:
      "Quiz em tempo real ao estilo Kahoot! Responde rápido, acumula pontos e sobe ao pódio.",
    image: "/images/VanaQuest.png",
    href: "/jogos/vana-quest",
    loginHref: "/jogos/vana-quest",
    adminHref: "/admin/vana-quest",
    color: "from-blue-700 via-blue-900 to-yellow-500",
    requiresAuth: false,
    // Os dirigentes também gerem as quests e revêem as sugestões dos membros (a visibilidade do jogo continua só da coordenação).
    adminCoordOnly: false,
    singlePlayer: false,
  },
  {
    id: "vana-words",
    title: "VanaWords",
    description:
      "Jogo de palavras secretas ao estilo Codenames! Guia a tua equipa com dicas e descobre as palavras certas.",
    image: "/images/VanaWords.png",
    href: "/jogos/vana-words",
    loginHref: "/login?next=/jogos/vana-words",
    adminHref: "/admin/vana-words",
    color: "from-emerald-600 via-teal-700 to-indigo-800",
    requiresAuth: true,
    adminCoordOnly: false,
    singlePlayer: false,
  },
  {
    id: "vana-trilha",
    title: "VanaTrilha",
    description:
      "A Rota da Promessa. Desafio bíblico diário: do Egito à Terra Prometida.",
    image: "/images/VanaTrilha.png",
    href: "/jogos/vana-trilha",
    loginHref: "/login?next=/jogos/vana-trilha",
    adminHref: "/admin/vana-trilha",
    color: "from-amber-500 via-orange-600 to-yellow-500",
    requiresAuth: true,
    adminCoordOnly: false,
    singlePlayer: true,
  },
  {
    id: "vana-camp",
    title: "VanaCamp: Infiltrados",
    description:
      "Jogo de dedução e aventura do clube. Descobre quem sabota o acampamento antes que seja tarde.",
    image: "/images/VanaCamp.png",
    href: "/jogos/vana-camp",
    loginHref: "/login?next=/jogos/vana-camp",
    adminHref: "/admin/vana-camp",
    color: "from-stone-900 via-amber-900 to-orange-600",
    requiresAuth: true,
    adminCoordOnly: true,
    singlePlayer: false,
  },
  {
    id: "vana-espada",
    title: "VanaEspada",
    description:
      "Onde está este versículo? Saca a tua Bíblia e sê o mais rápido do JA!",
    image: "/images/VanaEspada.jpeg",
    href: "/jogos/vana-espada",
    loginHref: "/jogos/vana-espada",
    adminHref: "/admin/vana-espada",
    color: "from-slate-800 via-sky-800 to-amber-400",
    requiresAuth: false,
    adminCoordOnly: false,
    singlePlayer: false,
  },
  {
    id: "vana-sketch",
    title: "VanaSketch",
    description:
      "Pictionary bíblico! Um desenha no telemóvel, o desenho aparece no projetor e os outros adivinham.",
    image: "/images/VanaSketch.png",
    href: "/jogos/vana-sketch",
    loginHref: "/login?next=/jogos/vana-sketch",
    adminHref: "/admin/vana-sketch",
    color: "from-pink-500 via-rose-600 to-indigo-800",
    requiresAuth: true,
    adminCoordOnly: false,
    singlePlayer: false,
    isNew: true,
  },
  {
    id: "vana-codigo",
    title: "VanaCódigo",
    description:
      "Desafio diário de decifração! Morse, Semáforo e Cifras — o código muda todos os dias.",
    image: "/images/VanaCodigo.png",
    href: "/jogos/vana-codigo",
    loginHref: "/login?next=/jogos/vana-codigo",
    adminHref: "/admin/vana-codigo",
    color: "from-emerald-500 via-emerald-700 to-slate-800",
    requiresAuth: true,
    adminCoordOnly: false,
    singlePlayer: true,
  },
  {
    id: "vana-sentinela",
    title: "VanaSentinela",
    description:
      "Verdade ou Distorção? Arrasta as cartas e mostra que estiveste atento à pregação!",
    image: "/images/VanaSentinela.jpeg",
    href: "/jogos/vana-sentinela",
    loginHref: "/jogos/vana-sentinela",
    color: "from-emerald-500 via-indigo-800 to-orange-500",
    requiresAuth: false,
    adminCoordOnly: false,
    singlePlayer: true,
  },
  {
    id: "vana-arca",
    title: "VanaArca",
    description:
      "Carrega a arca dois a dois sem a deixar virar! Joga as vezes que quiseres.",
    image: "/images/VanaArca.jpeg",
    href: "/jogos/vana-arca",
    loginHref: "/login?next=/jogos/vana-arca",
    adminHref: "/admin/vana-arca",
    color: "from-sky-600 via-blue-800 to-amber-500",
    requiresAuth: true,
    adminCoordOnly: true,
    singlePlayer: true,
    isNew: true,
    // Até correr o SQL: escondido e só para a liderança (igual à linha que o SQL cria).
    defaultAccess: { allowed_roles: ["dirigente", "coordenador"], hidden: true },
  },
  {
    id: "vana-coro",
    title: "VanaCoro",
    description:
      "O que é que o JA disse? Adivinha as respostas mais populares e ganha pela tua equipa!",
    image: "/images/VanaCoro.png",
    href: "/jogos/vana-coro",
    loginHref: "/jogos/vana-coro",
    adminHref: "/admin/vana-coro",
    color: "from-fuchsia-600 via-purple-800 to-amber-400",
    requiresAuth: false,
    adminCoordOnly: true,
    singlePlayer: false,
    isNew: true,
    // Surpresa para o JA: escondido e só para a coordenação até ao dia do jogo.
    defaultAccess: { allowed_roles: ["coordenador"], hidden: true },
  },
];

// ─── Grupos do Centro de Jogos e da landing ──────────────────────────────────
// "Ao vivo" = jogos com projetor em que o anfitrião conduz e todos jogam juntos;
// "A solo" = cada um joga no seu telemóvel, quando quiser. Coincide com
// `singlePlayer`, por isso um jogo novo entra sozinho no grupo certo.

export type GameMode = "ao-vivo" | "a-solo";

export interface GameModeInfo {
  id: GameMode;
  title: string;
  /** Frase curta: como se joga. */
  description: string;
  /** Etiquetas do "o que é preciso" (ex.: "Projetor", "Em grupo"). */
  tags: string[];
}

export const GAME_MODES: readonly GameModeInfo[] = [
  {
    id: "ao-vivo",
    title: "Ao vivo",
    description:
      "Jogam-se todos juntos nas atividades do clube: o jogo aparece no projetor e cada um responde no seu telemóvel.",
    tags: ["Em grupo", "Projetor + telemóveis", "Com um dirigente"],
  },
  {
    id: "a-solo",
    title: "A solo",
    description:
      "Joga sozinho no teu telemóvel, quando quiseres, e ganha XP e Gold sem precisar de mais ninguém.",
    tags: ["Sozinho", "No telemóvel", "Quando quiseres"],
  },
];

export function gameMode(game: Pick<GameDefinition, "singlePlayer">): GameMode {
  return game.singlePlayer ? "a-solo" : "ao-vivo";
}

/** Os jogos agrupados por modo, pela ordem de GAME_MODES (grupos vazios ficam de fora). */
export function groupGamesByMode<T extends Pick<GameDefinition, "singlePlayer">>(
  games: readonly T[],
): { mode: GameModeInfo; games: T[] }[] {
  return GAME_MODES.map((mode) => ({
    mode,
    games: games.filter((g) => gameMode(g) === mode.id),
  })).filter((group) => group.games.length > 0);
}

export function getGame(id: string): GameDefinition | undefined {
  return GAMES.find((g) => g.id === id);
}

/** Jogo a que pertence um caminho (ex.: /jogos/vana-words/abc/control → VanaWords). */
export function findGameByPath(pathname: string): GameDefinition | undefined {
  return GAMES.find(
    (g) => pathname === g.href || pathname.startsWith(`${g.href}/`),
  );
}

/**
 * Ecrãs de projetor (/present) são públicos por natureza: só existem para sessões
 * criadas por quem pôde entrar no jogo. Por isso só são bloqueados quando o jogo
 * está desativado — a restrição por cargos não se aplica a eles.
 */
export function isSpectatorPath(pathname: string): boolean {
  return /\/present(\/|$)/.test(pathname);
}

export interface GameSetting {
  game_id: string;
  enabled: boolean;
  allowed_roles: GameRole[];
  /** Esconder o jogo (em vez de o mostrar como indisponível) a quem não pode jogar. */
  hidden: boolean;
}

/**
 * Campanha de pontos multiplicados (só jogos singleplayer), em game_point_campaigns.
 * Podem estar várias em fila no mesmo jogo; se se sobrepuserem, vale a maior.
 */
export interface PointCampaign {
  id: string;
  game_id: string;
  multiplier: number;
  starts_at: string;
  ends_at: string;
}

/** Valores aceites no painel — passos redondos, fáceis de explicar ao clube. */
export const POINTS_MULTIPLIERS = [1, 1.5, 2, 3, 5, 10] as const;
export const MAX_POINTS_MULTIPLIER = 10;

/** "2" ou "1,5" (vírgula, como se escreve em português). */
export function formatMultiplier(multiplier: number): string {
  return Number.isInteger(multiplier)
    ? String(multiplier)
    : String(multiplier).replace(".", ",");
}

export type MultiplierState = "off" | "scheduled" | "active";

export interface MultiplierStatus {
  state: MultiplierState;
  /** O que multiplica os pontos AGORA (1 quando não há campanha a decorrer). */
  multiplier: number;
  /** O valor da campanha mostrada (a que decorre ou, se nenhuma, a próxima). */
  configured: number;
  startsAt: Date | null;
  endsAt: Date | null;
  /** A campanha que vale agora (a maior, se houver várias sobrepostas). */
  current: PointCampaign | null;
  /** As que ainda não começaram, por ordem de início. */
  upcoming: PointCampaign[];
}

/** Ordena por início (e, no empate, por fim). */
function byStart(a: PointCampaign, b: PointCampaign): number {
  return (
    new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime() ||
    new Date(a.ends_at).getTime() - new Date(b.ends_at).getTime()
  );
}

export function multiplierStatus(
  campaigns: PointCampaign[] | null | undefined,
  now: Date = new Date(),
): MultiplierStatus {
  const t = now.getTime();
  const list = (campaigns ?? []).filter(
    (c) => c.multiplier > 1 && new Date(c.ends_at).getTime() > t,
  );
  const live = list.filter((c) => new Date(c.starts_at).getTime() <= t);
  const upcoming = list.filter((c) => new Date(c.starts_at).getTime() > t).sort(byStart);

  // Sobrepostas: vale a maior; no empate, a que dura mais.
  const current =
    live.sort(
      (a, b) =>
        b.multiplier - a.multiplier ||
        new Date(b.ends_at).getTime() - new Date(a.ends_at).getTime(),
    )[0] ?? null;

  if (current) {
    return {
      state: "active",
      multiplier: current.multiplier,
      configured: current.multiplier,
      startsAt: new Date(current.starts_at),
      endsAt: new Date(current.ends_at),
      current,
      upcoming,
    };
  }
  const next = upcoming[0];
  if (next) {
    return {
      state: "scheduled",
      multiplier: 1,
      configured: next.multiplier,
      startsAt: new Date(next.starts_at),
      endsAt: new Date(next.ends_at),
      current: null,
      upcoming,
    };
  }
  return {
    state: "off",
    multiplier: 1,
    configured: 1,
    startsAt: null,
    endsAt: null,
    current: null,
    upcoming,
  };
}

/** O que multiplica os pontos deste jogo agora mesmo (1 = normal). */
export function activeMultiplier(
  campaigns: PointCampaign[] | null | undefined,
  now: Date = new Date(),
): number {
  return multiplierStatus(campaigns, now).multiplier;
}

/** Linha da BD → campanha (numeric chega como string). */
export function normalizePointCampaign(row: Record<string, unknown>): PointCampaign | null {
  const multiplier = Number(row.multiplier);
  if (!row.id || !row.game_id || !row.starts_at || !row.ends_at) return null;
  if (!Number.isFinite(multiplier) || multiplier <= 1) return null;
  return {
    id: String(row.id),
    game_id: String(row.game_id),
    multiplier: Math.min(MAX_POINTS_MULTIPLIER, multiplier),
    starts_at: String(row.starts_at),
    ends_at: String(row.ends_at),
  };
}

/**
 * Campanhas que ainda não acabaram, por jogo e por ordem de início.
 * Tabela em falta (migração por correr) → nenhuma.
 */
export async function fetchPointCampaigns(
  supabase: SupabaseClient,
  gameId?: string,
): Promise<Record<string, PointCampaign[]>> {
  let query = supabase
    .from("game_point_campaigns")
    .select("id, game_id, multiplier, starts_at, ends_at")
    .gt("ends_at", new Date().toISOString())
    .order("starts_at");
  if (gameId) query = query.eq("game_id", gameId);
  const { data, error } = await query;
  const map: Record<string, PointCampaign[]> = {};
  if (error || !data) return map;
  for (const row of data as Record<string, unknown>[]) {
    const c = normalizePointCampaign(row);
    if (!c) continue;
    (map[c.game_id] ??= []).push(c);
  }
  return map;
}

/**
 * Valida a janela de uma campanha antes de a guardar. Sem data de início (ou
 * com uma que já passou, ex.: formulário aberto há muito) arranca agora.
 */
export function resolveMultiplierWindow(
  startsAtInput: string | null | undefined,
  endsAtInput: string | null | undefined,
  now: Date = new Date(),
): { startsAt: Date; endsAt: Date } | { error: string } {
  const startsAt = startsAtInput ? new Date(startsAtInput) : now;
  if (Number.isNaN(startsAt.getTime())) return { error: "Data de início inválida." };
  if (!endsAtInput) return { error: "Escolhe até quando dura a campanha." };
  const endsAt = new Date(endsAtInput);
  if (Number.isNaN(endsAt.getTime())) return { error: "Data de fim inválida." };
  const start = startsAt > now ? startsAt : now;
  if (endsAt <= now) return { error: "A data de fim já passou." };
  if (endsAt <= start) return { error: "A campanha tem de acabar depois de começar." };
  return { startsAt: start, endsAt };
}

export function defaultGameSetting(gameId: string): GameSetting {
  const access = getGame(gameId)?.defaultAccess;
  return {
    game_id: gameId,
    enabled: true,
    allowed_roles: access ? [...access.allowed_roles] : [...GAME_ROLES],
    hidden: access?.hidden ?? false,
  };
}

/** Mapa jogo → definição, com o valor por defeito para jogos sem linha na BD. */
export function buildGameSettingsMap(
  rows: Partial<GameSetting>[] | null | undefined,
): Record<string, GameSetting> {
  const map: Record<string, GameSetting> = {};
  for (const game of GAMES) map[game.id] = defaultGameSetting(game.id);
  for (const row of rows ?? []) {
    if (!row.game_id) continue;
    map[row.game_id] = normalizeGameSetting(row.game_id, row);
  }
  return map;
}

// `select('*')`: se faltar uma coluna nova (migração por correr), o resto da configuração continua a valer.
export async function fetchGameSettings(
  supabase: SupabaseClient,
): Promise<Record<string, GameSetting>> {
  const { data } = await supabase.from("game_settings").select("*");
  return buildGameSettingsMap(data as Partial<GameSetting>[] | null);
}

export async function fetchGameSetting(
  supabase: SupabaseClient,
  gameId: string,
): Promise<GameSetting> {
  const { data } = await supabase
    .from("game_settings")
    .select("*")
    .eq("game_id", gameId)
    .maybeSingle();
  return normalizeGameSetting(gameId, data as Partial<GameSetting> | null);
}

export function normalizeGameSetting(
  gameId: string,
  row: Partial<GameSetting> | null | undefined,
): GameSetting {
  if (!row) return defaultGameSetting(gameId);
  const roles = (row.allowed_roles ?? []).filter((r): r is GameRole =>
    (GAME_ROLES as readonly string[]).includes(r),
  );
  return {
    game_id: gameId,
    enabled: row.enabled !== false,
    allowed_roles: roles,
    hidden: row.hidden === true,
  };
}

/**
 * Público a que alguém pertence para efeitos de disponibilidade.
 * Usa o cargo EFETIVO (ajudantes contam como o cargo que ajudam).
 * Membros sem cargo de liderança e visitantes sem conta contam como desbravadores.
 */
export function gameAudienceOf(role: string | null | undefined): GameRole {
  return role === "dirigente" || role === "coordenador" ? role : "desbravador";
}

export function canAccessGame(
  setting: GameSetting | null | undefined,
  role: string | null | undefined,
): boolean {
  if (!setting) return true;
  if (!setting.enabled) return false;
  return setting.allowed_roles.includes(gameAudienceOf(role));
}

export function isOpenToEveryone(
  setting: Pick<GameSetting, "enabled" | "allowed_roles">,
): boolean {
  return (
    setting.enabled &&
    GAME_ROLES.every((r) => setting.allowed_roles.includes(r))
  );
}

export type GameVisibility = "available" | "unavailable" | "hidden";

/** Estado do jogo para um cargo (null = visitante sem conta). */
export function gameVisibilityFor(
  setting: GameSetting | null | undefined,
  role: string | null | undefined,
): GameVisibility {
  if (canAccessGame(setting, role)) return "available";
  return setting?.hidden ? "hidden" : "unavailable";
}

export type GameAvailabilityTone = "green" | "amber" | "red";

/**
 * Resumo legível da configuração, ex.: "Só liderança", "Desativado".
 * `hidden` só é true quando há alguém de quem o jogo está escondido.
 */
export function gameAvailabilitySummary(setting: GameSetting): {
  label: string;
  tone: GameAvailabilityTone;
  hidden: boolean;
} {
  if (!setting.enabled || setting.allowed_roles.length === 0) {
    return { label: "Desativado", tone: "red", hidden: setting.hidden };
  }
  if (isOpenToEveryone(setting))
    return { label: "Disponível para todos", tone: "green", hidden: false };

  const has = (r: GameRole) => setting.allowed_roles.includes(r);
  if (!has("desbravador") && has("dirigente") && has("coordenador")) {
    return { label: "Só liderança", tone: "amber", hidden: setting.hidden };
  }

  const names = GAME_ROLES.filter(has).map((r) => GAME_ROLE_LABELS[r]);
  const label =
    names.length === 1 ? `Só ${names[0].toLowerCase()}` : names.join(" e ");
  return { label, tone: "amber", hidden: setting.hidden };
}
