// App Vana Local (fase 3): receber e aplicar os jogos oficiais feitos sem internet.
//
// Pedido: `{ dados, assinatura }`, em que `dados` = { tipo: 'resultados', dispositivoId,
// appVersion, lote } e a assinatura é da chave do PC. Não há verificação de hora (o lote
// pode ter sido assinado há dias, sem net): repetir um lote não faz mal, porque o id do
// lote é único — o mesmo lote enviado 3 vezes conta uma vez.

import { createServiceClient } from '@/utils/supabase/service'
import { APP_LOCAL_MIN_APP_VERSION, compareVersions, isPackMember, sanitizeAppVersion } from '@/utils/app-local'
import { recomputeVanaQuestBatch, suggestMember, type Member, type VanaQuestBatch } from '@/utils/app-local-vana-quest'
import { recomputeVanaCampBatch, type VanaCampBatch } from '@/utils/app-local-vana-camp'
import { recomputeVanaEspadaBatch, type DbVerse, type VanaEspadaBatch } from '@/utils/app-local-vana-espada'
import { recomputeVanaWordsBatch, type VanaWordsBatch } from '@/utils/app-local-vana-words'
import { verifyDeviceSignature } from './signing'

type Fail = { error: string; status: number; estado?: 'rejeitado' }
export type ResultsReply = { estado: 'aplicado' | 'ja-aplicado' } | Fail

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function handleResultsRequest(body: unknown, nowMs = Date.now()): Promise<ResultsReply> {
  const b = body as { dados?: unknown; assinatura?: unknown } | null
  if (!b || typeof b.dados !== 'string' || typeof b.assinatura !== 'string' || b.dados.length > 2_000_000) {
    return { error: 'Pedido inválido.', status: 400 }
  }
  let dados: { tipo?: string; dispositivoId?: string; appVersion?: string; lote?: VanaQuestBatch }
  try { dados = JSON.parse(b.dados) } catch { return { error: 'Pedido inválido.', status: 400 } }
  if (dados?.tipo !== 'resultados' || !UUID.test(dados.dispositivoId ?? '') || !dados.lote) return { error: 'Pedido inválido.', status: 400 }

  const appVersion = sanitizeAppVersion(dados.appVersion)
  if (!appVersion || compareVersions(appVersion, APP_LOCAL_MIN_APP_VERSION) < 0) {
    return { error: `Atualiza a app (versão mínima ${APP_LOCAL_MIN_APP_VERSION}).`, status: 426 }
  }

  const db = createServiceClient()
  const { data: device } = await db.from('app_local_devices').select('id, public_key, activated_by, revoked_at, expires_at').eq('id', dados.dispositivoId).maybeSingle()
  if (!device || !verifyDeviceSignature(device.public_key, b.dados, b.assinatura)) return { error: 'PC desconhecido.', status: 401 }
  if (device.revoked_at) return { error: 'Este PC foi revogado pela coordenação.', status: 403 }
  if (Date.parse(device.expires_at) <= nowMs) return { error: 'A ativação expirou. A app tem de sincronizar primeiro.', status: 403 }

  const lote = dados.lote
  if (!UUID.test(lote.local_session_id ?? '')) return { error: 'Lote inválido.', status: 400 }

  // Já recebido? Aplicado → sucesso (a app limpa a fila); rejeitado → o mesmo motivo.
  const { data: existing } = await db.from('app_local_batches').select('status, reason').eq('id', lote.local_session_id).maybeSingle()
  if (existing?.status === 'applied') return { estado: 'ja-aplicado' }
  if (existing?.status === 'rejected') return { error: existing.reason ?? 'Lote rejeitado.', status: 422, estado: 'rejeitado' }

  const reject = async (reason: string): Promise<Fail> => {
    await db.from('app_local_batches').insert({
      id: lote.local_session_id,
      game_id: String(lote.game_id ?? '?').slice(0, 40),
      device_id: device.id,
      played_at: Number.isFinite(Date.parse(lote.played_at)) ? lote.played_at : new Date(nowMs).toISOString(),
      payload: lote,
      signature: b.assinatura,
      status: 'rejected',
      reason,
    })
    return { error: reason, status: 422, estado: 'rejeitado' }
  }

  if (!['vana-quest', 'vana-camp', 'vana-espada', 'vana-words'].includes(String(lote.game_id))) return reject('Este jogo ainda não envia pontos para o site.')
  // A sessão fica em nome de quem ativou o PC (o "anfitrião" no histórico e no points_log).
  if (!device.activated_by) return reject('O coordenador que ativou este PC já não existe. Ativa o PC outra vez.')

  type P = { id: string; full_name: string | null; role: string | null }
  const toMembers = (rows: P[] | null) => new Map(((rows ?? []) as P[]).filter(isPackMember).map((p) => [p.id, { id: p.id, full_name: p.full_name ?? '' } as Member]))

  if (lote.game_id === 'vana-espada') {
    // VanaEspada: membros e convidados (como o VanaQuest); referências certas da BD.
    const esp = lote as unknown as VanaEspadaBatch
    const verseIds = [...new Set((esp.actions?.[0]?.rounds ?? []).map((r) => r.verse_id).filter((x): x is string => typeof x === 'string' && UUID.test(x)))]
    const espIds = [...new Set(
      (esp.participants ?? []).flatMap((p) => [p.user_id, p.rewards_recipient_id]).filter((x): x is string => typeof x === 'string' && UUID.test(x)),
    )]
    const [{ data: verseRows }, { data: espProfiles }, { data: allProfiles }] = await Promise.all([
      verseIds.length ? db.from('vanaespada_verses').select('id, book_id, chapter, verse_start, verse_end, excerpt, translation').in('id', verseIds) : Promise.resolve({ data: [] }),
      espIds.length ? db.from('profiles').select('id, full_name, role').in('id', espIds) : Promise.resolve({ data: [] }),
      // Para sugerir membros aos convidados sem destinatário
      db.from('profiles').select('id, full_name, role').in('role', ['desbravador', 'dirigente', 'coordenador']),
    ])
    const verses = new Map(((verseRows ?? []) as DbVerse[]).map((v) => [v.id, v]))
    const re = recomputeVanaEspadaBatch(esp, verses, toMembers(espProfiles as P[] | null), nowMs)
    if (!re.ok) return reject(re.reason)
    const allMembers = [...toMembers(allProfiles as P[] | null).values()]
    const { data: appliedEsp, error: espError } = await db.rpc('app_local_apply_vana_espada', {
      p: {
        batch: { id: lote.local_session_id, device_id: device.id, played_at: lote.played_at, payload: lote, signature: b.assinatura },
        session: { ...re.data.session, host_id: device.activated_by },
        rounds: re.data.rounds,
        players: re.data.players,
        answers: re.data.answers,
        points: re.data.points,
        // Sugestões entre todos os membros, não só os que jogaram.
        unassigned: re.data.unassigned.map((x) => ({ ...x, suggested_user_id: suggestMember(x.guest_name, allMembers) })),
      },
    })
    if (espError) {
      console.error('Vana Local: erro a aplicar lote do VanaEspada', espError)
      return { error: 'Não foi possível guardar os pontos. Tenta mais tarde.', status: 500 }
    }
    return { estado: appliedEsp === 'already' ? 'ja-aplicado' : 'aplicado' }
  }

  if (lote.game_id === 'vana-words') {
    // VanaWords: só membros. O site volta a jogar o jogo turno a turno antes de dar pontos.
    const vw = lote as unknown as VanaWordsBatch
    const vwIds = [...new Set(
      (vw.actions?.[0]?.players ?? []).map((p) => p.user_id).filter((x): x is string => typeof x === 'string' && UUID.test(x)),
    )]
    const { data: vwProfiles } = vwIds.length ? await db.from('profiles').select('id, full_name, role').in('id', vwIds) : { data: [] }
    const rw = recomputeVanaWordsBatch(vw, toMembers(vwProfiles as P[] | null), nowMs)
    if (!rw.ok) return reject(rw.reason)
    const { data: appliedWords, error: wordsError } = await db.rpc('app_local_apply_vana_words', {
      p: {
        batch: { id: lote.local_session_id, device_id: device.id, played_at: lote.played_at, payload: lote, signature: b.assinatura },
        session: { ...rw.data.session, host_id: device.activated_by },
        players: rw.data.players,
        words: rw.data.words,
        turns: rw.data.turns,
        points: rw.data.points,
      },
    })
    if (wordsError) {
      console.error('Vana Local: erro a aplicar lote do VanaWords', wordsError)
      return { error: 'Não foi possível guardar os pontos. Tenta mais tarde.', status: 500 }
    }
    return { estado: appliedWords === 'already' ? 'ja-aplicado' : 'aplicado' }
  }

  if (lote.game_id === 'vana-camp') {
    // VanaCamp: só membros. O site volta a jogar o jogo antes de dar pontos.
    const camp = lote as unknown as VanaCampBatch
    const campIds = [...new Set(
      (camp.actions?.[0]?.players ?? []).map((p) => p.user_id).filter((x): x is string => typeof x === 'string' && UUID.test(x)),
    )]
    const { data: campProfiles } = campIds.length ? await db.from('profiles').select('id, full_name, role').in('id', campIds) : { data: [] }
    const rc = recomputeVanaCampBatch(camp, toMembers(campProfiles as P[] | null), nowMs)
    if (!rc.ok) return reject(rc.reason)
    const { data: appliedCamp, error: campError } = await db.rpc('app_local_apply_vana_camp', {
      p: {
        batch: { id: lote.local_session_id, device_id: device.id, played_at: lote.played_at, payload: lote, signature: b.assinatura },
        session: { ...rc.data.session, host_id: device.activated_by },
        players: rc.data.players,
        night_actions: rc.data.night_actions,
        votes: rc.data.votes,
        events: rc.data.events,
        points: rc.data.points,
      },
    })
    if (campError) {
      console.error('Vana Local: erro a aplicar lote do VanaCamp', campError)
      return { error: 'Não foi possível guardar os pontos. Tenta mais tarde.', status: 500 }
    }
    return { estado: appliedCamp === 'already' ? 'ja-aplicado' : 'aplicado' }
  }

  const questId = Array.isArray(lote.content_ids) ? lote.content_ids[0] : null
  if (typeof questId !== 'string' || !UUID.test(questId)) return reject('Quest inválida.')

  // Membros válidos (as regras do pacote) para quem jogou e para quem recebeu doações
  const ids = [...new Set(
    (lote.participants ?? []).flatMap((p) => [p.user_id, p.rewards_recipient_id]).filter((x): x is string => typeof x === 'string' && UUID.test(x)),
  )]
  const [{ data: questions }, { data: profiles }, { data: packProfiles }] = await Promise.all([
    db.from('vana_quest_questions').select('id, correct_option, time_seconds, points_multiplier, question_order').eq('vana_quest_id', questId),
    ids.length ? db.from('profiles').select('id, full_name, role').in('id', ids) : Promise.resolve({ data: [] }),
    // Para sugerir membros aos convidados sem destinatário
    db.from('profiles').select('id, full_name, role').in('role', ['desbravador', 'dirigente', 'coordenador']),
  ])
  const players = toMembers(profiles as P[] | null)
  const allMembers = toMembers(packProfiles as P[] | null)

  const r = recomputeVanaQuestBatch(lote, questions ?? [], players, nowMs)
  if (!r.ok) return reject(r.reason)
  // Sugestões para "Por atribuir": entre todos os membros, não só os que jogaram.
  const unassigned = r.data.unassigned.map((x) => ({ ...x, suggested_user_id: suggestMember(x.guest_name, [...allMembers.values()]) }))

  const { data: applied, error } = await db.rpc('app_local_apply_vana_quest', {
    p: {
      batch: { id: lote.local_session_id, device_id: device.id, played_at: lote.played_at, payload: lote, signature: b.assinatura },
      session: {
        id: lote.local_session_id,
        vana_quest_id: questId,
        host_id: device.activated_by,
        pin: 'local',
        current_question_index: r.data.lastQuestionIndex,
        ended_at: lote.played_at,
      },
      participants: r.data.participants,
      answers: r.data.answers,
      points: r.data.points,
      unassigned,
    },
  })
  if (error) {
    console.error('Vana Local: erro a aplicar lote', error)
    return { error: 'Não foi possível guardar os pontos. Tenta mais tarde.', status: 500 }
  }
  return { estado: applied === 'already' ? 'ja-aplicado' : 'aplicado' }
}

// ── Gestão ───────────────────────────────────────────────────────────

export interface UnassignedItem {
  id: string
  guest_name: string
  xp: number
  gold: number
  played_at: string
  description: string
  suggested_user_id: string | null
  suggested_name: string | null
}

export interface RejectedBatch {
  id: string
  game_id: string
  played_at: string
  reason: string | null
  created_at: string
  device_name: string | null
  players: number
}

export async function listUnassigned(): Promise<UnassignedItem[] | null> {
  const db = createServiceClient()
  const { data, error } = await db.from('app_local_unassigned').select('*').eq('status', 'pending').order('created_at')
  if (error) return null
  const ids = [...new Set((data ?? []).map((d) => d.suggested_user_id).filter(Boolean))] as string[]
  const names = new Map<string, string | null>()
  if (ids.length) for (const p of (await db.from('profiles').select('id, full_name').in('id', ids)).data ?? []) names.set(p.id, p.full_name)
  return (data ?? []).map((d) => ({ ...d, suggested_name: d.suggested_user_id ? names.get(d.suggested_user_id) ?? null : null }))
}

export async function listRejectedBatches(): Promise<RejectedBatch[] | null> {
  const db = createServiceClient()
  const { data, error } = await db.from('app_local_batches').select('id, game_id, played_at, reason, created_at, device_id, payload').eq('status', 'rejected').order('created_at', { ascending: false }).limit(50)
  if (error) return null
  const devIds = [...new Set((data ?? []).map((d) => d.device_id).filter(Boolean))] as string[]
  const devs = new Map<string, string>()
  if (devIds.length) for (const d of (await db.from('app_local_devices').select('id, name').in('id', devIds)).data ?? []) devs.set(d.id, d.name)
  return (data ?? []).map((d) => ({
    id: d.id,
    game_id: d.game_id,
    played_at: d.played_at,
    reason: d.reason,
    created_at: d.created_at,
    device_name: d.device_id ? devs.get(d.device_id) ?? null : null,
    players: Array.isArray((d.payload as { participants?: unknown[] })?.participants) ? (d.payload as { participants: unknown[] }).participants.length : 0,
  }))
}

/** Membros a quem se podem atribuir pontos (as regras do pacote). */
export async function listAssignableMembers(): Promise<{ id: string; full_name: string }[]> {
  const { data } = await createServiceClient().from('profiles').select('id, full_name, role').in('role', ['desbravador', 'dirigente', 'coordenador']).order('full_name')
  return ((data ?? []) as { id: string; full_name: string | null; role: string | null }[]).filter(isPackMember).map((p) => ({ id: p.id, full_name: p.full_name ?? '' }))
}

/** Quem chama já confirmou que é coordenador real. */
export async function assignUnassigned(id: string, userId: string, coordinatorId: string): Promise<{ ok: true } | Fail> {
  const db = createServiceClient()
  const { data: prof } = await db.from('profiles').select('id, full_name, role').eq('id', userId).maybeSingle()
  if (!prof || !isPackMember(prof)) return { error: 'Escolhe um membro do clube.', status: 400 }
  const { data, error } = await db.rpc('app_local_assign_unassigned', { p_id: id, p_user: userId, p_by: coordinatorId })
  if (error) return { error: 'Não foi possível atribuir.', status: 500 }
  if (data !== true) return { error: 'Estes pontos já foram tratados.', status: 409 }
  return { ok: true }
}

export async function discardUnassigned(id: string, coordinatorId: string): Promise<{ ok: true } | Fail> {
  const { error } = await createServiceClient()
    .from('app_local_unassigned')
    .update({ status: 'discarded', resolved_by: coordinatorId, resolved_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'pending')
  return error ? { error: 'Não foi possível descartar.', status: 500 } : { ok: true }
}
