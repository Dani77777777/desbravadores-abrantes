'use server'

import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'
import type { SupabaseClient } from '@supabase/supabase-js'
import { revalidatePath } from 'next/cache'
import { calcPoints, calcSessionRewards, introDurationMs, QUEST_INTRO_MS } from '@/utils/vana-quest'
import { gameUnavailableError } from '@/utils/game-access'
import { generatePin } from '@/utils/pin'
import { normalizeVanaQuestThemeId } from '@/components/vana-quest/themes'

// ── Admin: VanaQuest management ────────────────────────────────────

export async function createVanaQuest(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Não autorizado')

  const title = ((formData.get('title') as string) || '').trim()
  if (!title) throw new Error('O título não pode ficar vazio')

  const { data, error } = await supabase.from('vana_quests').insert({
    title,
    description: ((formData.get('description') as string) || '').trim() || null,
    // Tema desconhecido ou vazio → 'normal' (a lista de temas válidos está no registo central)
    theme: normalizeVanaQuestThemeId(formData.get('theme')),
    created_by: user.id,
  }).select().single()

  if (error) throw new Error(error.message)
  revalidatePath('/admin/vana-quest')
  return data
}

export async function updateVanaQuest(id: string, formData: FormData) {
  const title = ((formData.get('title') as string) || '').trim()
  if (!title) throw new Error('O título não pode ficar vazio')

  const supabase = await createClient()
  const { error } = await supabase.from('vana_quests').update({
    title,
    description: ((formData.get('description') as string) || '').trim() || null,
    // Só muda o tema se o formulário o enviar
    ...(formData.has('theme') ? { theme: normalizeVanaQuestThemeId(formData.get('theme')) } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', id)

  if (error) throw new Error(error.message)
  revalidatePath('/admin/vana-quest')
  revalidatePath(`/admin/vana-quest/${id}`)
}

/** Copia um VanaQuest com todas as perguntas. Devolve o id da cópia. */
export async function duplicateVanaQuest(id: string): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Não autorizado')

  const { data: original } = await supabase.from('vana_quests').select('title, description, theme').eq('id', id).single()
  if (!original) throw new Error('VanaQuest não encontrado')

  const { data: copy, error } = await supabase.from('vana_quests').insert({
    title: `${original.title} (cópia)`,
    description: original.description,
    theme: normalizeVanaQuestThemeId(original.theme),
    created_by: user.id,
  }).select('id').single()
  if (error || !copy) throw new Error(error?.message || 'Não foi possível duplicar')

  const { data: questions } = await supabase
    .from('vana_quest_questions')
    .select('question_text, option_a, option_b, option_c, option_d, correct_option, explanation, time_seconds, points_multiplier, question_order')
    .eq('vana_quest_id', id)
    .order('question_order')

  if (questions && questions.length > 0) {
    const { error: qError } = await supabase
      .from('vana_quest_questions')
      .insert(questions.map((q) => ({ ...q, vana_quest_id: copy.id })))
    if (qError) {
      // Não deixar uma cópia vazia para trás
      await supabase.from('vana_quests').delete().eq('id', copy.id)
      throw new Error(qError.message)
    }
  }

  revalidatePath('/admin/vana-quest')
  return copy.id
}

export async function deleteVanaQuest(id: string) {
  const supabase = await createClient()
  const { error } = await supabase.from('vana_quests').delete().eq('id', id)
  if (error) throw new Error(error.message)
  revalidatePath('/admin/vana-quest')
}

// ── Admin: Question management ─────────────────────────────────────

export async function addQuestion(vanaQuestId: string, formData: FormData) {
  const supabase = await createClient()

  const { data: existing } = await supabase
    .from('vana_quest_questions')
    .select('question_order')
    .eq('vana_quest_id', vanaQuestId)
    .order('question_order', { ascending: false })
    .limit(1)
    .single()

  const nextOrder = (existing?.question_order ?? -1) + 1

  const { error } = await supabase.from('vana_quest_questions').insert({
    vana_quest_id: vanaQuestId,
    question_text: formData.get('question_text') as string,
    option_a: formData.get('option_a') as string,
    option_b: formData.get('option_b') as string,
    option_c: formData.get('option_c') as string,
    option_d: formData.get('option_d') as string,
    correct_option: formData.get('correct_option') as string,
    explanation: ((formData.get('explanation') as string) || '').trim() || null,
    time_seconds: parseInt(formData.get('time_seconds') as string) || 20,
    points_multiplier: parseInt(formData.get('points_multiplier') as string) || 1,
    question_order: nextOrder,
  })

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/vana-quest/${vanaQuestId}`)
}

export async function updateQuestion(questionId: string, vanaQuestId: string, formData: FormData) {
  const supabase = await createClient()

  const { error } = await supabase.from('vana_quest_questions').update({
    question_text: formData.get('question_text') as string,
    option_a: formData.get('option_a') as string,
    option_b: formData.get('option_b') as string,
    option_c: formData.get('option_c') as string,
    option_d: formData.get('option_d') as string,
    correct_option: formData.get('correct_option') as string,
    explanation: ((formData.get('explanation') as string) || '').trim() || null,
    time_seconds: parseInt(formData.get('time_seconds') as string) || 20,
    points_multiplier: parseInt(formData.get('points_multiplier') as string) || 1,
  }).eq('id', questionId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin/vana-quest/${vanaQuestId}`)
}

export async function deleteQuestion(questionId: string, vanaQuestId: string) {
  const supabase = await createClient()
  const { error } = await supabase.from('vana_quest_questions').delete().eq('id', questionId)
  if (error) throw new Error(error.message)
  revalidatePath(`/admin/vana-quest/${vanaQuestId}`)
}

export async function reorderQuestions(
  vanaQuestId: string,
  orderedIds: string[]
) {
  const supabase = await createClient()
  await Promise.all(
    orderedIds.map((id, index) =>
      supabase.from('vana_quest_questions').update({ question_order: index }).eq('id', id)
    )
  )
  revalidatePath(`/admin/vana-quest/${vanaQuestId}`)
}

// ── Session management ─────────────────────────────────────────────

export async function startSession(vanaQuestId: string): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Não autorizado')

  // Generate unique PIN
  let pin = generatePin()
  let attempts = 0
  while (attempts < 10) {
    const { data: existing } = await supabase
      .from('vana_quest_sessions')
      .select('id')
      .eq('pin', pin)
      .eq('status', 'waiting')
      .single()
    if (!existing) break
    pin = generatePin()
    attempts++
  }

  const { data, error } = await supabase.from('vana_quest_sessions').insert({
    vana_quest_id: vanaQuestId,
    host_id: user.id,
    pin,
    status: 'waiting',
    current_question_index: -1,
  }).select().single()

  if (error) throw new Error(error.message)
  return data.id
}

export async function joinSession(
  pin: string,
  guestName: string | null,
  userId: string | null,
  clientAvatarUrl?: string | null
): Promise<{ participantId: string; sessionId: string; questTitle: string } | { error: string }> {
  const unavailable = await gameUnavailableError('vana-quest')
  if (unavailable) return { error: unavailable }

  const supabase = createServiceClient()

  const { data: session, error: sessionError } = await supabase
    .from('vana_quest_sessions')
    .select('id, status, vana_quests(title)')
    .eq('pin', pin)
    .in('status', ['waiting'])
    .single()

  if (sessionError || !session) {
    return { error: 'PIN inválido ou sessão não encontrada.' }
  }

  const displayName = guestName || 'Jogador'
  const isGuest = !userId

  // Avatar: prioriza o que o cliente passa (tem acesso a profile.avatar_url + user_metadata.avatar_url),
  // senão tenta buscar do profile (fallback para chamadas server-side antigas)
  let avatarUrl: string | null = clientAvatarUrl ?? null
  if (userId) {
    if (!avatarUrl) {
      const { data: prof } = await supabase
        .from('profiles')
        .select('avatar_url')
        .eq('id', userId)
        .single()
      avatarUrl = prof?.avatar_url || null
    }

    const { data: existing } = await supabase
      .from('vana_quest_participants')
      .select('id, avatar_url')
      .eq('session_id', session.id)
      .eq('user_id', userId)
      .single()

    if (existing) {
      // Backfill the avatar if missing (covers participants who joined before this fix)
      if (!existing.avatar_url && avatarUrl) {
        await supabase.from('vana_quest_participants').update({ avatar_url: avatarUrl }).eq('id', existing.id)
      }
      return {
        participantId: existing.id,
        sessionId: session.id,
        questTitle: (session.vana_quests as any)?.title || 'VanaQuest',
      }
    }
  }

  const { data: participant, error: pError } = await supabase
    .from('vana_quest_participants')
    .insert({
      session_id: session.id,
      user_id: userId || null,
      guest_name: isGuest ? displayName : null,
      is_guest: isGuest,
      display_name: displayName,
      avatar_url: avatarUrl,
    })
    .select()
    .single()

  if (pError) return { error: 'Erro ao entrar na sessão.' }

  return {
    participantId: participant.id,
    sessionId: session.id,
    questTitle: (session.vana_quests as any)?.title || 'VanaQuest',
  }
}

/**
 * Apaga uma sessão e tudo o que está associado (participants, answers).
 * Só admins. ON DELETE CASCADE trata do resto.
 */
export async function deleteSession(sessionId: string): Promise<void> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Não autorizado')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!profile || (profile.role !== 'coordenador' && profile.role !== 'dirigente')) {
    throw new Error('Sem permissões')
  }

  const { error } = await supabase
    .from('vana_quest_sessions')
    .delete()
    .eq('id', sessionId)

  if (error) throw new Error(error.message)
  revalidatePath('/admin/vana-quest')
}

type SessionRow = Record<string, unknown>
// Cliente com sessão (anfitrião) ou de serviço (projetor) — os dois servem.
type Db = SupabaseClient

interface StageSession {
  id: string
  status: string
  current_question_index: number
  question_started_at: string | null
}

interface StageQuestion {
  id: string
  question_text: string
  points_multiplier: number
  time_seconds: number
}

/** Margem para diferenças de relógio entre os pedidos do servidor (ms). */
const AUTO_ADVANCE_TOLERANCE_MS = 300

/**
 * Próximo estado da sessão. `question_started_at` marca o início de CADA fase com
 * tempo (intro do quiz, intro da pergunta, pergunta ativa): os clientes só o leem na
 * pergunta ativa, e o servidor usa-o para validar os avanços automáticos (autoAdvance).
 */
function computeNextPatch(session: StageSession, totalQuestions: number): Record<string, string | number | null> | null {
  const nowIso = new Date().toISOString()
  const nextIndex = session.current_question_index + 1
  switch (session.status) {
    case 'waiting':
      if (totalQuestions === 0) return { status: 'finished', ended_at: nowIso }
      // Ecrã de boas-vindas (uma vez antes da 1.ª pergunta)
      return { status: 'quest_intro', question_started_at: nowIso }
    case 'quest_intro':
      return { status: 'question_intro', current_question_index: 0, question_started_at: nowIso }
    case 'question_intro':
      return { status: 'question_active', question_started_at: nowIso }
    case 'question_active':
      return { status: 'question_results' }
    case 'question_results':
      return session.current_question_index >= totalQuestions - 1
        ? { status: 'finished', ended_at: nowIso }
        : { status: 'question_leaderboard' }
    case 'question_leaderboard':
      if (nextIndex >= totalQuestions) return { status: 'finished', ended_at: nowIso }
      return { status: 'question_intro', current_question_index: nextIndex, question_started_at: nowIso }
  }
  return null
}

/**
 * A pergunta acabou: recalcula streak/max_streak/correct_answers de cada participante a
 * partir do histórico de respostas (fonte única de verdade). Só escreve nas linhas que
 * mudaram — normalmente só quem não respondeu (perde a streak) — em vez de uma escrita
 * por jogador, o que atrasava a passagem para os resultados.
 */
async function recalcParticipantStats(
  db: Db,
  sessionId: string,
  questions: StageQuestion[],
  upToIndex: number
) {
  const [{ data: allAnswers }, { data: allParticipants }] = await Promise.all([
    db.from('vana_quest_answers').select('participant_id, question_id, is_correct').eq('session_id', sessionId),
    db.from('vana_quest_participants').select('id, current_streak, max_streak, correct_answers').eq('session_id', sessionId),
  ])

  const byParticipant = new Map<string, Map<string, boolean>>()
  for (const a of (allAnswers || []) as { participant_id: string; question_id: string; is_correct: boolean }[]) {
    if (!byParticipant.has(a.participant_id)) byParticipant.set(a.participant_id, new Map())
    byParticipant.get(a.participant_id)!.set(a.question_id, a.is_correct)
  }

  type StatsRow = { id: string; current_streak: number; max_streak: number; correct_answers: number }
  const updates = ((allParticipants || []) as StatsRow[]).flatMap((p) => {
    const answered = byParticipant.get(p.id) ?? new Map<string, boolean>()
    let streak = 0
    let max = 0
    let correct = 0
    for (let i = 0; i <= upToIndex; i++) {
      const q = questions[i]
      if (!q) continue
      if (answered.get(q.id) === true) {
        streak += 1
        correct += 1
        if (streak > max) max = streak
      } else {
        // errada ou sem resposta → quebra streak
        streak = 0
      }
    }
    if (p.current_streak === streak && p.max_streak === max && p.correct_answers === correct) return []
    return [{ id: p.id, current_streak: streak, max_streak: max, correct_answers: correct }]
  })

  await Promise.all(
    updates.map((u) =>
      db.from('vana_quest_participants')
        .update({ current_streak: u.current_streak, max_streak: u.max_streak, correct_answers: u.correct_answers })
        .eq('id', u.id)
    )
  )
}

async function readSessionRow(db: Db, sessionId: string): Promise<SessionRow | null> {
  const { data } = await db.from('vana_quest_sessions').select('*').eq('id', sessionId).maybeSingle()
  return data ?? null
}

/**
 * Avança UMA fase, de forma condicional: o UPDATE só se aplica se a sessão ainda estiver
 * no estado que foi lido. Se o anfitrião, o "já responderam todos" e o projetor pedirem
 * o mesmo avanço ao mesmo tempo, ganha o primeiro e os outros não fazem nada (antes, um
 * pedido repetido podia saltar uma fase inteira). Devolve sempre a linha atual.
 */
async function advanceSession(db: Db, session: StageSession, questions: StageQuestion[]): Promise<SessionRow | null> {
  const patch = computeNextPatch(session, questions.length)
  if (!patch) return readSessionRow(db, session.id)

  if (session.status === 'question_active') {
    await recalcParticipantStats(db, session.id, questions, session.current_question_index)
  }

  const { data, error } = await db
    .from('vana_quest_sessions')
    .update(patch)
    .eq('id', session.id)
    .eq('status', session.status)
    .eq('current_question_index', session.current_question_index)
    .select('*')
    .maybeSingle()

  if (error) throw new Error(error.message)
  // Sem linha = outro pedido avançou primeiro → devolve o estado atual.
  return data ?? readSessionRow(db, session.id)
}

async function loadStageContext(db: Db, sessionId: string) {
  const { data: session } = await db
    .from('vana_quest_sessions')
    .select('id, status, current_question_index, question_started_at, vana_quest_id')
    .eq('id', sessionId)
    .maybeSingle()
  if (!session) return null

  const { data: questions } = await db
    .from('vana_quest_questions')
    .select('id, question_text, points_multiplier, time_seconds')
    .eq('vana_quest_id', session.vana_quest_id)
    .order('question_order')

  return { session: session as StageSession, questions: (questions || []) as StageQuestion[] }
}

/**
 * Máquina de estados do jogo ao vivo (anfitrião).
 * waiting → quest_intro → question_intro → question_active → question_results → question_leaderboard → (next intro) | finished
 *
 * `expected` = o estado que o anfitrião está a ver. Se a sessão já estiver noutro
 * (ecrã atrasado, toque duplo, avanço automático ao mesmo tempo), não avança: devolve
 * o estado atual para o painel se atualizar.
 */
export async function nextStage(
  sessionId: string,
  expected?: { status: string; index: number }
): Promise<SessionRow | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Não autorizado')

  const ctx = await loadStageContext(supabase, sessionId)
  if (!ctx) throw new Error('Sessão não encontrada')

  if (expected && (ctx.session.status !== expected.status || ctx.session.current_question_index !== expected.index)) {
    return readSessionRow(supabase, sessionId)
  }

  return advanceSession(supabase, ctx.session, ctx.questions)
}

/**
 * Avanço automático de reserva, chamado pelo projetor (que não tem sessão iniciada).
 * Só faz os avanços que acontecem sozinhos com o tempo — intro do quiz, intro da
 * pergunta e fim do tempo da pergunta — e SÓ quando o tempo já passou, medido pelo
 * relógio do servidor. Assim, se o telemóvel do anfitrião bloquear ou perder a rede,
 * o jogo não fica parado. Os avanços manuais continuam a ser só do anfitrião.
 */
export async function autoAdvance(
  sessionId: string,
  expected: { status: string; index: number }
): Promise<{ ok: boolean; row?: SessionRow | null }> {
  const db = createServiceClient()
  const ctx = await loadStageContext(db, sessionId)
  if (!ctx) return { ok: false }
  const { session, questions } = ctx

  if (session.status !== expected.status || session.current_question_index !== expected.index) {
    return { ok: true, row: await readSessionRow(db, sessionId) }
  }

  const startedMs = session.question_started_at ? Date.parse(session.question_started_at) : NaN
  // Sessões começadas antes desta versão não têm a hora de início das intros.
  if (!Number.isFinite(startedMs)) return { ok: false }

  const q = questions[session.current_question_index]
  let durationMs: number
  switch (session.status) {
    case 'quest_intro':
      durationMs = QUEST_INTRO_MS
      break
    case 'question_intro':
      if (!q) return { ok: false }
      durationMs = introDurationMs(q)
      break
    case 'question_active':
      if (!q) return { ok: false }
      durationMs = q.time_seconds * 1000
      break
    default:
      return { ok: false }
  }

  if (Date.now() < startedMs + durationMs - AUTO_ADVANCE_TOLERANCE_MS) return { ok: false }

  return { ok: true, row: await advanceSession(db, session, questions) }
}

// Keep the old name for backwards compat
export const advanceQuestion = nextStage

export async function submitAnswer(
  participantId: string,
  sessionId: string,
  questionId: string,
  chosenOption: string,
  elapsedMs: number
): Promise<{ ok: boolean; isCorrect?: boolean; finalPoints?: number; alreadyAnswered?: boolean; error?: string }> {
  const supabase = createServiceClient()

  // Lê tudo em PARALELO (uma só ida à BD em vez de duas): resposta já existente,
  // sessão, pergunta e participante. Sob carga isto reduz a latência e a janela em
  // que uma resposta válida é rejeitada por a pergunta já ter fechado.
  // Idempotência: se já existe resposta, devolve-a tal como está. Isto cobre cliques
  // duplos E retries do cliente após um timeout de rede (a 1ª chamada pode ter chegado
  // a registar mesmo que a resposta se tenha perdido a caminho do telemóvel).
  const [{ data: existing }, { data: session }, { data: question }, { data: participant }] = await Promise.all([
    supabase.from('vana_quest_answers').select('is_correct, final_points')
      .eq('participant_id', participantId).eq('question_id', questionId).maybeSingle(),
    supabase.from('vana_quest_sessions').select('status').eq('id', sessionId).single(),
    supabase.from('vana_quest_questions').select('correct_option, time_seconds, points_multiplier').eq('id', questionId).single(),
    supabase.from('vana_quest_participants').select('current_streak, total_points, correct_answers, max_streak').eq('id', participantId).single(),
  ])

  if (existing) {
    return { ok: false, alreadyAnswered: true, isCorrect: existing.is_correct, finalPoints: Number(existing.final_points) }
  }

  if (session?.status !== 'question_active') {
    return { ok: false, error: 'A pergunta já não está activa.' }
  }
  if (!question) return { ok: false, error: 'Pergunta não encontrada.' }
  if (!participant) return { ok: false, error: 'Participante não encontrado.' }

  const isCorrect = chosenOption === question.correct_option
  const currentStreak = participant?.current_streak || 0
  const newStreak = isCorrect ? currentStreak + 1 : 0

  const { speedPoints, streakBonus, finalPoints } = isCorrect
    ? calcPoints(question.time_seconds, elapsedMs, question.points_multiplier, newStreak)
    : { speedPoints: 0, streakBonus: 0, finalPoints: 0 }

  const { error: insertError } = await supabase.from('vana_quest_answers').insert({
    session_id: sessionId,
    participant_id: participantId,
    question_id: questionId,
    chosen_option: chosenOption,
    elapsed_ms: elapsedMs,
    is_correct: isCorrect,
    speed_points: speedPoints,
    streak_bonus: streakBonus,
    final_points: finalPoints,
    streak_at_answer: isCorrect ? newStreak : currentStreak,
  })

  if (insertError) {
    // Corrida: outra submissão do mesmo participante entrou primeiro e violou a
    // constraint única (participant_id, question_id). Trata como já respondido em vez
    // de contar os pontos uma segunda vez.
    const { data: dup } = await supabase
      .from('vana_quest_answers')
      .select('is_correct, final_points')
      .eq('participant_id', participantId)
      .eq('question_id', questionId)
      .maybeSingle()
    if (dup) {
      return { ok: false, alreadyAnswered: true, isCorrect: dup.is_correct, finalPoints: Number(dup.final_points) }
    }
    return { ok: false, error: 'Erro ao registar a resposta.' }
  }

  const prevCorrect = participant?.correct_answers ?? 0
  const prevMax = participant?.max_streak ?? 0

  await supabase.from('vana_quest_participants').update({
    total_points: (participant?.total_points || 0) + finalPoints,
    correct_answers: isCorrect ? prevCorrect + 1 : prevCorrect,
    current_streak: newStreak,
    max_streak: Math.max(newStreak, prevMax),
  }).eq('id', participantId)

  return { ok: true, isCorrect, finalPoints }
}

export async function setRewardsRecipient(
  participantId: string,
  recipientId: string
): Promise<void> {
  const supabase = createServiceClient()
  await supabase
    .from('vana_quest_participants')
    .update({ rewards_recipient_id: recipientId, rewards_skipped: false })
    .eq('id', participantId)
    .eq('is_guest', true)
}

/**
 * Convidado decide NÃO dar os prémios a ninguém — fica registado na BD
 * para que o host saiba (realtime) que este convidado já decidiu.
 */
export async function skipRewards(participantId: string): Promise<void> {
  const supabase = createServiceClient()
  await supabase
    .from('vana_quest_participants')
    .update({ rewards_recipient_id: null, rewards_skipped: true })
    .eq('id', participantId)
    .eq('is_guest', true)
}

/**
 * Remove um participante que saiu da SALA DE ESPERA (fechou o separador / saiu antes
 * de o jogo começar). Guardado por `status === 'waiting'` para NUNCA apagar jogadores
 * a meio do jogo (que podiam só estar a recarregar a página ou com a rede a falhar).
 * Chamado pelo host quando a presença do jogador cai e não regressa dentro do período
 * de tolerância — evita "jogadores mortos" na lista quando o jogo arranca.
 */
export async function leaveSession(
  participantId: string,
  sessionId: string
): Promise<{ ok: boolean }> {
  const authed = await createClient()
  const { data: { user } } = await authed.auth.getUser()
  if (!user) return { ok: false }

  const service = createServiceClient()

  const { data: session } = await service
    .from('vana_quest_sessions')
    .select('status, host_id')
    .eq('id', sessionId)
    .single()

  // Nunca apaga a meio do jogo — só na sala de espera.
  if (!session || session.status !== 'waiting') return { ok: false }

  // Só o host da sessão (ou um admin) pode remover jogadores da sala — evita que um
  // convidado mal-intencionado expulse outros através desta action.
  if (session.host_id !== user.id) {
    const { data: profile } = await service
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()
    if (!profile || (profile.role !== 'coordenador' && profile.role !== 'dirigente')) {
      return { ok: false }
    }
  }

  await service
    .from('vana_quest_participants')
    .delete()
    .eq('id', participantId)
    .eq('session_id', sessionId)

  return { ok: true }
}

/**
 * Expulsar um participante da sessão (host only). Apaga o participante e,
 * por CASCADE, as respostas associadas. Usado para remover convidados a
 * fazer lixo (nomes inapropriados, etc.).
 */
export async function kickParticipant(
  participantId: string,
  sessionId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Não autorizado' }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!profile || (profile.role !== 'coordenador' && profile.role !== 'dirigente')) {
    return { ok: false, error: 'Sem permissões' }
  }

  const service = createServiceClient()
  const { error } = await service
    .from('vana_quest_participants')
    .delete()
    .eq('id', participantId)
    .eq('session_id', sessionId)

  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

/**
 * XP/Gold awards são baseados nos pontos totais ganhos no jogo.
 * Arredondamento half-up: 15.5 → 16, 15.4 → 15
 * Gold = round(total_points), XP = gold * 2 — com limite por sessão
 * (150 gold / 300 XP): se o melhor jogador ultrapassar, recebe o máximo
 * e os restantes são escalados na mesma proporção (ver calcSessionRewards).
 *
 * Protecção: se já foi atribuído antes (points_awarded_at != null), não duplica.
 */
export async function awardSessionPoints(sessionId: string): Promise<{ ok: boolean; alreadyAwarded?: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Não autorizado')

  const service = createServiceClient()

  // Verificar se já foi atribuído
  const { data: sessionCheck } = await service
    .from('vana_quest_sessions')
    .select('points_awarded_at')
    .eq('id', sessionId)
    .single()

  if (sessionCheck?.points_awarded_at) {
    return { ok: false, alreadyAwarded: true, error: 'Os prémios já foram atribuídos a esta sessão.' }
  }

  const { data: participants } = await service
    .from('vana_quest_participants')
    .select('*')
    .eq('session_id', sessionId)

  if (!participants) return { ok: true }

  // O melhor jogador define a escala: se ultrapassar o limite, todos os
  // prémios são reduzidos na mesma proporção (fica com exatamente o máximo).
  const topPoints = Math.max(0, ...participants.map((p) => Number(p.total_points) || 0))

  for (const p of participants) {
    const totalPoints = Number(p.total_points) || 0
    if (totalPoints <= 0) continue

    const targetUserId = p.is_guest ? p.rewards_recipient_id : p.user_id
    if (!targetUserId) continue

    const { gold, xp } = calcSessionRewards(totalPoints, topPoints)

    if (gold > 0 || xp > 0) {
      await service.from('points_log').insert({
        target_user_id: targetUserId,
        awarded_by_user_id: user.id,
        amount_xp: xp,
        amount_gold: gold,
        description: `VanaQuest — ${totalPoints.toFixed(3)} pts${p.is_guest ? ` (doado por ${p.display_name})` : ''}`,
      })
    }
  }

  // Marcar sessão como já atribuída
  await service
    .from('vana_quest_sessions')
    .update({ points_awarded_at: new Date().toISOString() })
    .eq('id', sessionId)

  return { ok: true }
}
