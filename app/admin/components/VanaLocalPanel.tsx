'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { MonitorSmartphone, ShieldOff, Gift, Ban, AlertTriangle } from 'lucide-react'
import { assignAppLocalPoints, discardAppLocalPoints, revokeAppLocalDevice } from '@/lib/actions/app-local'
import type { RejectedBatch, UnassignedItem } from '@/lib/app-local/results'
import { DEVICE_STATUS_LABELS, deviceStatus, type DeviceStatus } from '@/utils/app-local'
import type { DeviceListItem } from '@/lib/app-local/server'
import { CLUBE } from '@/clube.config'

const STATUS_COLORS: Record<DeviceStatus, string> = {
  active: 'bg-green-100 text-green-700',
  expired: 'bg-amber-100 text-amber-800',
  revoked: 'bg-gray-100 text-gray-500',
}

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleString('pt-PT', { timeZone: CLUBE.fuso, dateStyle: 'short', timeStyle: 'short' }) : '—'
}

/** Pontos de um convidado que não escolheu a quem doar: atribuir a um membro ou descartar. */
function UnassignedRow({ item, members }: { item: UnassignedItem; members: { id: string; full_name: string }[] }) {
  const router = useRouter()
  const [userId, setUserId] = useState(item.suggested_user_id ?? '')
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      try {
        const res = await fn()
        if (res.ok) { toast.success(ok); router.refresh() } else toast.error(res.error ?? 'Erro')
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro') }
    })
  return (
    <div className="bg-white rounded-2xl border shadow-sm p-4 flex flex-wrap items-center gap-3">
      <div className="flex-1 min-w-[14rem]">
        <p className="font-semibold text-gray-900">{item.guest_name} <span className="text-xs font-normal text-gray-500">(convidado)</span></p>
        <p className="text-xs text-gray-500">{item.gold} Gold + {item.xp} XP · {item.description} · jogado a {fmt(item.played_at)}</p>
        {item.suggested_name && <p className="text-xs text-blue-700 mt-0.5">Sugestão: {item.suggested_name}</p>}
      </div>
      <select value={userId} onChange={(e) => setUserId(e.target.value)} className="border rounded-xl px-3 py-2 text-sm max-w-[14rem]">
        <option value="">Escolher membro…</option>
        {members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
      </select>
      <button
        disabled={pending || !userId}
        onClick={() => run(() => assignAppLocalPoints(item.id, userId), 'Pontos atribuídos.')}
        className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white disabled:opacity-50"
      >
        <Gift className="w-4 h-4" /> Atribuir
      </button>
      <button
        disabled={pending}
        onClick={() => { if (confirm(`Descartar os pontos de ${item.guest_name}? Ninguém os recebe.`)) run(() => discardAppLocalPoints(item.id), 'Descartado.') }}
        className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-100"
      >
        <Ban className="w-4 h-4" /> Descartar
      </button>
    </div>
  )
}

/** Gestão → Vana Local: os PCs com a app ativada para o modo Oficial. Só coordenação real. */
export function VanaLocalPanel({
  devices,
  unassigned = [],
  rejected = [],
  members = [],
}: {
  devices: DeviceListItem[] | null
  unassigned?: UnassignedItem[] | null
  rejected?: RejectedBatch[] | null
  members?: { id: string; full_name: string }[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)
  const now = Date.now()

  if (devices === null) {
    return (
      <div className="rounded-2xl bg-amber-50 p-5 text-amber-900 ring-1 ring-inset ring-amber-200">
        Falta correr <code>supabase-migration-app-local.sql</code> no Supabase.
      </div>
    )
  }

  function revoke(d: DeviceListItem) {
    if (!confirm(`Revogar "${d.name}"?\n\nEsse PC deixa de receber o conteúdo oficial e de enviar pontos. Para voltar a usá-lo é preciso ativá-lo outra vez.`)) return
    setBusyId(d.id)
    start(async () => {
      try {
        const res = await revokeAppLocalDevice(d.id)
        if (res.ok) {
          toast.success('PC revogado.')
          router.refresh()
        } else toast.error(res.error ?? 'Erro')
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Erro')
      } finally {
        setBusyId(null)
      }
    })
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-1">
        <h2 className="font-bold text-gray-900 flex items-center gap-2"><MonitorSmartphone className="w-5 h-5 text-blue-600" /> Vana Local</h2>
        <p className="text-sm text-gray-500">
          PCs onde a app dos jogos ao vivo está ativada para o modo Oficial. A ativação dura 30 dias sem internet e renova-se sempre que o PC descarrega o conteúdo.
          Para ativar um PC novo, abre na app &laquo;Ativar modo Oficial&raquo; e confirma o código aqui no site.
        </p>
      </div>

      {unassigned === null && (
        <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
          Para receber os pontos dos jogos sem internet falta correr <code>supabase-migration-app-local-resultados.sql</code>.
        </div>
      )}

      {unassigned && unassigned.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-bold text-gray-900 flex items-center gap-2"><Gift className="w-4 h-4 text-amber-600" /> Por atribuir ({unassigned.length})</h3>
          <p className="text-xs text-gray-500">Convidados que não escolheram a quem doar os pontos. Ao atribuir, os pontos contam na data do jogo (ou hoje, se a época desse dia já fechou).</p>
          {unassigned.map((u) => <UnassignedRow key={u.id} item={u} members={members} />)}
        </div>
      )}

      {rejected && rejected.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-bold text-gray-900 flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-red-600" /> Lotes rejeitados</h3>
          {rejected.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-red-100 p-4 text-sm">
              <p className="font-semibold text-red-700">{r.reason ?? 'Rejeitado'}</p>
              <p className="text-xs text-gray-500 mt-0.5">{r.game_id} · jogado a {fmt(r.played_at)} · {r.players} jogador{r.players !== 1 ? 'es' : ''} · {r.device_name ?? 'PC desconhecido'} · recebido a {fmt(r.created_at)}</p>
              <p className="text-[11px] text-gray-400 font-mono mt-0.5">{r.id}</p>
            </div>
          ))}
        </div>
      )}

      <h3 className="font-bold text-gray-900">PCs</h3>
      {devices.length === 0 ? (
        <p className="text-sm text-gray-500 bg-white rounded-2xl border p-6 text-center">Ainda não há nenhum PC ativado.</p>
      ) : (
        <div className="space-y-2">
          {devices.map((d) => {
            const status = deviceStatus(d, now)
            return (
              <div key={d.id} className="bg-white rounded-2xl border shadow-sm p-4 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[14rem]">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-gray-900">{d.name}</p>
                    <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${STATUS_COLORS[status]}`}>{DEVICE_STATUS_LABELS[status]}</span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Ativado por {d.activated_by_name ?? '—'} em {fmt(d.created_at)} · app {d.app_version ?? '?'}
                  </p>
                  <p className="text-xs text-gray-500">
                    Último contacto: {fmt(d.last_sync_at)} · {status === 'revoked' ? `revogado em ${fmt(d.revoked_at)}` : `expira em ${fmt(d.expires_at)}`}
                  </p>
                </div>
                {status !== 'revoked' && (
                  <button
                    onClick={() => revoke(d)}
                    disabled={pending && busyId === d.id}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    <ShieldOff className="w-4 h-4" /> Revogar
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
