'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { MonitorSmartphone, ShieldOff } from 'lucide-react'
import { revokeAppLocalDevice } from '@/lib/actions/app-local'
import { DEVICE_STATUS_LABELS, deviceStatus, type DeviceStatus } from '@/utils/app-local'
import type { DeviceListItem } from '@/lib/app-local/server'

const STATUS_COLORS: Record<DeviceStatus, string> = {
  active: 'bg-green-100 text-green-700',
  expired: 'bg-amber-100 text-amber-800',
  revoked: 'bg-gray-100 text-gray-500',
}

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' }) : '—'
}

/** Gestão → Vana Local: os PCs com a app ativada para o modo Oficial. Só coordenação real. */
export function VanaLocalPanel({ devices }: { devices: DeviceListItem[] | null }) {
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
