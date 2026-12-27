'use client'

import { useState } from 'react'
import { Tent, Trash2 } from 'lucide-react'
import { CLUBE } from '@/clube.config'
import { SECTION_LABELS } from '@/utils/permissions'
import { DeleteMemberDialog } from './DeleteMemberDialog'

export type FormerMember = { id: string; full_name: string | null; section: string | null; role: string; clube: string | null; saiu_em: string | null }

/** Contas arquivadas de quem mudou de clube pelo hub. Não contam como membros; reabrem se a pessoa voltar. */
export function FormerMembers({ members }: { members: FormerMember[] }) {
  const [target, setTarget] = useState<FormerMember | null>(null)
  if (members.length === 0) return null

  return (
    <details className="rounded-2xl bg-white ring-1 ring-inset ring-stone-200">
      <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm font-bold text-blue-950">
        <Tent className="h-4 w-4 shrink-0" /> Mudaram de clube ({members.length})
      </summary>
      <ul className="divide-y border-t">
        {members.map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-blue-950">{m.full_name || 'Sem nome'}</p>
              <p className="break-words text-xs text-stone-500">
                {[
                  m.section ? SECTION_LABELS[m.section] ?? m.section : null,
                  m.clube ? `foi para ${m.clube}` : null,
                  m.saiu_em ? new Date(m.saiu_em).toLocaleDateString('pt-PT', { timeZone: CLUBE.fuso }) : null,
                ].filter(Boolean).join(' · ')}
              </p>
            </div>
            <button onClick={() => setTarget(m)} aria-label={`Apagar a conta de ${m.full_name || 'este membro'}`} title="Apagar a conta"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-red-600 hover:bg-red-50">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <DeleteMemberDialog member={target} members={[]} open={!!target} onOpenChange={(open) => !open && setTarget(null)} />
    </details>
  )
}
