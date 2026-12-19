// Formatos trocados com a app Vana Local (repositório vana-local).
// Mudar um destes formatos obriga a subir APP_LOCAL_API_VERSION (utils/app-local.ts).

import type { AppLocalGame } from '@/utils/app-local'

/** GET /api/app-local/info */
export interface AppLocalInfo {
  app: 'vana-local'
  apiVersion: number
  versaoMinimaApp: string
  clube: { id: string; nome: string }
  /** Chave pública Ed25519 do site (32 bytes em base64). */
  chavePublica: string
}

/** POST /api/app-local/ativacao/pedir (corpo) */
export interface AppLocalActivationRequest {
  chavePublica: string
  nomeDispositivo: string
  appVersion?: string
}

/** POST /api/app-local/ativacao/pedir (resposta) */
export interface AppLocalActivationCode {
  codigo: string // "QX7-M4P"
  expiraEm: string
  urlAtivacao: string
}

/** GET /api/app-local/ativacao/estado?codigo= */
export type AppLocalActivationState =
  | { estado: 'pending'; expiraEm: string }
  | { estado: 'approved'; dispositivoId: string }
  | { estado: 'rejected' | 'expired' | 'unknown' }

export interface PacoteQuest {
  id: string
  title: string
  description: string | null
  theme: string
  questions: {
    id: string
    question_text: string
    option_a: string
    option_b: string
    option_c: string
    option_d: string
    correct_option: string
    explanation: string | null
    time_seconds: number
    points_multiplier: number
    question_order: number
  }[]
}

/** Um versículo do VanaEspada no pacote (as colunas de vanaespada_verses que o jogo usa). */
export interface PacoteVerse {
  id: string
  book_id: number
  chapter: number
  verse_start: number
  verse_end: number
  excerpt: string
  translation: string | null
  difficulty: 'easy' | 'medium' | 'hard'
}

/** Pacote oficial: só o que os jogos precisam. Vai assinado (`{ dados, assinatura }`). */
export interface PacoteOficial {
  versao: 1
  apiVersion: number
  clube: { id: string; nome: string; logoDataUrl: string | null; cores?: Record<string, string> }
  /** Miniaturas 96×96 em webp. */
  membros: { id: string; nome: string; avatarDataUrl: string | null }[]
  /** Jogos ligados no site (Gestão → Jogos). */
  jogosAtivos: AppLocalGame[]
  /** game_settings de cada jogo da app. */
  definicoes: Record<string, unknown>
  conteudo: {
    'vana-quest': PacoteQuest[]
    /** Versículos ativos com excerto (os únicos que servem no "Onde Está?"). */
    'vana-espada': PacoteVerse[]
    // Fase 5: packs do VanaSketch (adiado).
    'vana-sketch': unknown[]
    /** O banco de palavras do VanaWords (com menos de 25, a app usa a lista que vem com o jogo). */
    'vana-words': string[]
  }
  epoca: { inicio: string | null; proximoReset: string | null }
  ativacao: {
    dispositivoId: string
    coordenadorId: string | null
    coordenadorNome: string | null
    emitidoEm: string
    expiraEm: string
  }
  geradoEm: string
}

/** Corpo assinado do pedido do pacote (dentro de `dados`). */
export interface PedidoPacote {
  tipo: 'pacote'
  dispositivoId: string
  emitidoEm: string
  appVersion?: string
}
