// Sugestões de VanaQuests e quests partilhadas com a comunidade (Fase 6 do Vana Local).
// Usa a service role: quem chama já validou a sessão ou a assinatura da app; aqui
// valida-se sempre o perfil (investidura / cargo real) antes de escrever.

import { createServiceClient } from '@/utils/supabase/service'
import {
  SUGGESTION_MAX_PENDING,
  clampSuggestionXp,
  sanitizeSuggestedQuest,
  suggestionRefusal,
  type SuggestedQuest,
} from '@/utils/vana-quest-suggestions'

type Fail = { error: string; status: number }

export interface SuggestionRow {
  id: string
  author_id: string
  title: string
  description: string | null
  theme: string
  questions: SuggestedQuest['questions']
  source: 'site' | 'app'
  status: 'pending' | 'approved' | 'rejected'
  review_note: string | null
  xp_awarded: number | null
  quest_id: string | null
  created_at: string
  reviewed_at: string | null
}

export interface PendingSuggestion extends SuggestionRow {
  author_name: string | null
}

/** Guarda uma sugestão nova (da página do site ou da app). */
export async function createSuggestion(
  authorId: string,
  input: unknown,
  source: 'site' | 'app',
  linkId: string | null = null,
): Promise<{ id: string; title: string } | Fail> {
  const db = createServiceClient()
  const { data: profile } = await db.from('profiles').select('role, is_invested').eq('id', authorId).maybeSingle()
  const refusal = suggestionRefusal(profile)
  if (refusal) return { error: refusal, status: 403 }

  let quest: SuggestedQuest
  try {
    quest = sanitizeSuggestedQuest(input)
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Sugestão inválida.', status: 400 }
  }

  const { count, error: countError } = await db
    .from('vana_quest_suggestions')
    .select('id', { count: 'exact', head: true })
    .eq('author_id', authorId)
    .eq('status', 'pending')
  if (countError) return { error: 'As sugestões ainda não estão ativas no site.', status: 503 } // migração por correr
  if ((count ?? 0) >= SUGGESTION_MAX_PENDING) {
    return { error: `Já tens ${SUGGESTION_MAX_PENDING} sugestões à espera de revisão. Espera que a Gestão as veja.`, status: 429 }
  }

  const { data, error } = await db
    .from('vana_quest_suggestions')
    .insert({ author_id: authorId, ...quest, source, link_id: linkId })
    .select('id')
    .single()
  if (error || !data) return { error: 'Não foi possível guardar a sugestão.', status: 500 }
  return { id: data.id, title: quest.title }
}

/** As sugestões de um membro (para a página "Sugerir"). */
export async function listMySuggestions(authorId: string): Promise<SuggestionRow[]> {
  const { data } = await createServiceClient()
    .from('vana_quest_suggestions')
    .select('*')
    .eq('author_id', authorId)
    .order('created_at', { ascending: false })
    .limit(30)
  return (data ?? []) as SuggestionRow[]
}

/** As sugestões por rever (Gestão do VanaQuest). */
export async function listPendingSuggestions(): Promise<PendingSuggestion[]> {
  const db = createServiceClient()
  const { data } = await db
    .from('vana_quest_suggestions')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
  const rows = (data ?? []) as SuggestionRow[]
  const ids = [...new Set(rows.map((r) => r.author_id))]
  const names = new Map<string, string | null>()
  if (ids.length) {
    const { data: ps } = await db.from('profiles').select('id, full_name').in('id', ids)
    for (const p of ps ?? []) names.set(p.id, p.full_name)
  }
  return rows.map((r) => ({ ...r, author_name: names.get(r.author_id) ?? null }))
}

/** Aprova: quest oficial + XP + aviso (função SQL, uma só vez). Quem chama já confirmou o cargo real. */
export async function approveSuggestion(id: string, reviewerId: string, xpInput: unknown): Promise<{ questId: string } | Fail> {
  const xp = clampSuggestionXp(xpInput)
  const { data, error } = await createServiceClient().rpc('approve_vana_quest_suggestion', { p_id: id, p_reviewer: reviewerId, p_xp: xp })
  if (error) {
    console.error('VanaQuest: erro a aprovar sugestão', error)
    return { error: 'Não foi possível aprovar.', status: 500 }
  }
  if (!data) return { error: 'Esta sugestão já foi revista.', status: 409 }
  return { questId: data as string }
}

export async function rejectSuggestion(id: string, reviewerId: string, noteInput: unknown): Promise<{ ok: true } | Fail> {
  const note = typeof noteInput === 'string' ? noteInput.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
  const db = createServiceClient()
  const { data } = await db
    .from('vana_quest_suggestions')
    .update({ status: 'rejected', reviewed_by: reviewerId, reviewed_at: new Date().toISOString(), review_note: note || null })
    .eq('id', id)
    .eq('status', 'pending')
    .select('author_id, title')
    .maybeSingle()
  if (!data) return { error: 'Esta sugestão já foi revista.', status: 409 }
  await db.from('announcements').insert({
    title: 'Sobre a tua sugestão de VanaQuest',
    message: `«${data.title}» não foi aprovada desta vez.${note ? ` Nota: ${note}` : ''} Podes corrigir e enviar outra vez.`,
    target_user_id: data.author_id,
    audience: 'member',
  })
  return { ok: true }
}

/** Partilha (ou deixa de partilhar) uma quest com a comunidade. Quem chama já confirmou o cargo real. */
export async function setQuestShared(questId: string, shared: boolean): Promise<{ ok: true } | Fail> {
  const { data, error } = await createServiceClient()
    .from('vana_quests')
    .update({ shared_with_community: shared, shared_at: shared ? new Date().toISOString() : null })
    .eq('id', questId)
    .select('id')
    .maybeSingle()
  if (error) return { error: 'A partilha ainda não está ativa no site (falta a migração).', status: 503 }
  if (!data) return { error: 'Quest não encontrada.', status: 404 }
  return { ok: true }
}

export interface SharedQuest {
  id: string
  title: string
  description: string | null
  theme: string
  questions: (SuggestedQuest['questions'][number] & { id: string; question_order: number })[]
}

/** As quests partilhadas com a comunidade, com as perguntas (para a app, só com a conta ligada). */
export async function listSharedQuests(): Promise<SharedQuest[]> {
  const { data } = await createServiceClient()
    .from('vana_quests')
    .select('id, title, description, theme, vana_quest_questions(id, question_text, option_a, option_b, option_c, option_d, correct_option, explanation, time_seconds, points_multiplier, question_order)')
    .eq('shared_with_community', true)
    .order('shared_at', { ascending: false })
  type Row = Omit<SharedQuest, 'questions'> & { vana_quest_questions: SharedQuest['questions'] | null }
  return ((data ?? []) as Row[])
    .map(({ vana_quest_questions, ...q }) => ({
      ...q,
      questions: [...(vana_quest_questions ?? [])].sort((a, b) => a.question_order - b.question_order),
    }))
    .filter((q) => q.questions.length > 0)
}
