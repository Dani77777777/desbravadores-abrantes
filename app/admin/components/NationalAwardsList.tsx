import { Award } from 'lucide-react'
import { CLUBE } from '@/clube.config'

/** Um prémio nacional recebido do hub (supabase-migration-hub-premios.sql). */
export type HubPremio = {
  id: string
  tipo: 'individual' | 'clube'
  evento: string
  motivo: string
  /** XP a cada pessoa. */
  xp: number
  dado_em: string
  recebido_em: string
  /** A quem o hub o enviou, incluindo quem ficou de fora. */
  membros: { id: string; nome?: string | null }[] | null
  aplicados: number
  ignorados: { id: string; nome: string | null; motivo: string }[]
}

const fmt = (iso: string) => new Date(iso).toLocaleString('pt-PT', { timeZone: CLUBE.fuso, dateStyle: 'short', timeStyle: 'short' })

/** Gestão → Hub Nacional: prémios dados num encontro nacional (null = migração por correr). Só leitura. */
export function NationalAwardsList({ premios }: { premios: HubPremio[] | null }) {
  if (!premios) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold flex items-center gap-2"><Award className="w-4 h-4" /> Prémios nacionais</p>
        <p className="mt-1">Para o clube receber os prémios dos encontros nacionais, corre <code>supabase-migration-hub-premios.sql</code> no SQL Editor do Supabase deste clube.</p>
      </div>
    )
  }
  return (
    <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-3">
      <div>
        <h3 className="flex items-center gap-2 font-bold text-gray-900"><Award className="w-4 h-4" /> Prémios nacionais recebidos</h3>
        <p className="mt-1 text-sm text-gray-600">
          XP dado por mérito num encontro com vários clubes. O valor é igual para todos os clubes e não passa pela percentagem do
          líder. Um engano corrige-se na Auditoria.
        </p>
      </div>
      {premios.length === 0 ? (
        <p className="text-sm text-gray-500">Ainda não chegaram prémios nacionais.</p>
      ) : (
        <ul className="divide-y">
          {premios.map((p) => {
            const fora = new Set(p.ignorados.map((i) => i.id.toLowerCase()))
            const nomes = (p.membros ?? []).filter((m) => !fora.has(m.id.toLowerCase())).map((m) => m.nome || 'Sem nome')
            return (
              <li key={p.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 break-words text-sm font-semibold text-gray-900">{p.motivo}</p>
                  <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-800">+{p.xp} XP{p.tipo === 'clube' && ' cada'}</span>
                </div>
                <p className="mt-0.5 break-words text-xs text-gray-500">
                  {p.evento} · {p.tipo === 'clube' ? 'prémio do clube' : 'prémio individual'} · dado a {fmt(p.dado_em)} · recebido a {fmt(p.recebido_em)}
                </p>
                {nomes.length > 0 && (
                  <p className="mt-1 break-words text-xs text-gray-700">
                    <strong>{p.aplicados === 1 ? 'Recebeu' : `Receberam (${p.aplicados})`}:</strong> {nomes.join(', ')}
                  </p>
                )}
                {p.ignorados.length > 0 && (
                  <ul className="mt-2 space-y-0.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {p.ignorados.map((i) => (
                      <li key={i.id}><strong>{i.nome ?? 'Sem nome'}</strong> não recebeu: {i.motivo}</li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {premios.length === 50 && <p className="text-xs text-gray-500">Só aparecem os últimos 50.</p>}
    </div>
  )
}
