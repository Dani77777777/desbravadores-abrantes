'use client'

import { useCallback, useEffect, useRef } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from '@/utils/supabase/client'
import { sessionStageRank } from '@/utils/vana-quest'

/**
 * Mantém o estado da sessão VanaQuest sincronizado de forma rápida e resiliente.
 *
 * Caminhos, do mais rápido para o mais lento:
 *   1. Broadcast `vq-live-<id>` — quem muda a fase (anfitrião, ou o projetor como
 *      reserva) envia a linha nova da sessão logo a seguir, via `publish()`. Chega aos
 *      telemóveis em ~100–200 ms, sem passar pelo Postgres Changes.
 *   2. Postgres Changes (opcional) — UPDATE na linha da sessão. Mais lento sob carga:
 *      o Realtime verifica as permissões de CADA subscritor em cada mudança, numa só
 *      fila. Por isso os jogadores (muitos) desligam-no; anfitrião e projetor mantêm-no.
 *   3. Polling — rede de segurança; relê a sessão a cada `pollMs`.
 *   4. Refetch ao (re)subscrever, ao voltar ao separador e ao recuperar a rede.
 *
 * Ordem: o jogo só anda para a frente, por isso uma linha com fase anterior à que já
 * se mostra (ex.: um polling que partiu antes da mudança e chegou depois) é ignorada.
 * Sem isto, o ecrã podia voltar ao "Prepara-te…" depois de já mostrar as opções.
 *
 * O canal depende APENAS de `sessionId`: nunca é recriado a meio do jogo.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- linha da BD, cada ecrã tipa a sua
type SessionRow = Record<string, any>

export function useLiveSession(
  sessionId: string,
  onSession: (row: SessionRow) => void,
  opts: { paused?: boolean; pollMs?: number; postgresChanges?: boolean } = {}
) {
  const { paused = false, pollMs = 2500, postgresChanges = true } = opts
  const cbRef = useRef(onSession)
  useEffect(() => { cbRef.current = onSession })
  const rankRef = useRef(-1)
  const channelRef = useRef<RealtimeChannel | null>(null)

  /** Aplica uma linha da sessão se não for mais antiga do que a que já se mostra. */
  const apply = useCallback((row: SessionRow | null | undefined) => {
    if (!row || row.id !== sessionId) return
    const rank = sessionStageRank(row)
    if (rank < rankRef.current) return
    rankRef.current = rank
    cbRef.current(row)
  }, [sessionId])

  /** Aplica já aqui e avisa os outros ecrãs pelo broadcast (quem mudou a fase chama isto). */
  const publish = useCallback((row: SessionRow | null | undefined) => {
    if (!row) return
    apply(row)
    const ch = channelRef.current ?? createClient().channel(`vq-live-${sessionId}`)
    // httpSend (REST) em vez do websocket: funciona mesmo com o socket meio morto
    // (comum no iPhone ao voltar de segundo plano). Se falhar, o polling cobre.
    ch.httpSend('session', { row }).catch(() => {})
  }, [apply, sessionId])

  // Broadcast + Postgres Changes + refetch em (re)conexão / foco / online.
  useEffect(() => {
    if (!sessionId) return
    const supabase = createClient()
    let cancelled = false

    const fetchNow = async () => {
      const { data } = await supabase
        .from('vana_quest_sessions')
        .select('*, vana_quests(title)')
        .eq('id', sessionId)
        .single()
      if (!cancelled) apply(data)
    }

    let channel = supabase
      .channel(`vq-live-${sessionId}`)
      .on('broadcast', { event: 'session' }, ({ payload }) => {
        if (!cancelled) apply(payload?.row)
      })
    if (postgresChanges) {
      channel = channel.on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'vana_quest_sessions', filter: `id=eq.${sessionId}` },
        (p) => { if (!cancelled) apply(p.new) }
      )
    }
    channel.subscribe((status) => {
      // Ao (re)subscrever, relê para apanhar qualquer transição perdida enquanto esteve desligado.
      if (status === 'SUBSCRIBED' && !cancelled) fetchNow()
    })
    channelRef.current = channel

    const onVisible = () => { if (document.visibilityState === 'visible') fetchNow() }
    const onOnline = () => fetchNow()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)

    return () => {
      cancelled = true
      channelRef.current = null
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      supabase.removeChannel(channel)
    }
  }, [sessionId, postgresChanges, apply])

  // Polling — rede de segurança independente do realtime.
  useEffect(() => {
    if (!sessionId || paused) return
    const supabase = createClient()
    let cancelled = false

    const fetchNow = async () => {
      const { data } = await supabase
        .from('vana_quest_sessions')
        .select('*, vana_quests(title)')
        .eq('id', sessionId)
        .single()
      if (!cancelled) apply(data)
    }

    const t = setInterval(fetchNow, pollMs)
    return () => { cancelled = true; clearInterval(t) }
  }, [sessionId, paused, pollMs, apply])

  return { publish, apply }
}
