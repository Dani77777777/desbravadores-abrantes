'use client'

// Membros → Gerir → Cargo: função na coordenação (Diretor, Vice-Diretor, Secretário, Tesoureiro) com
// datas, guardada como mandato em club_mandates. O relatório do Cofre imprime
// as assinaturas de quem estava em funções no período.
// Só para coordenadores (não dirigentes) e só a coordenação real gere (RLS).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { inGender } from '@/utils/role-labels'
import { MANDATE_TITLES, compareMandates, isActiveOn, mandateRangeLabel, type ClubMandate } from '@/lib/cofre-mandates'

const OTHER = '__outro__'
const LABEL = 'text-[10px] uppercase font-bold text-slate-500 tracking-wider'

export function MemberMandates({ member, gender, mandates, today }: {
  member: { id: string; full_name: string | null; role: string }
  /** Sexo do perfil: as funções guardam-se no masculino e mostram-se no género da pessoa. */
  gender: string | null
  /** Mandatos deste membro; null = migração supabase-migration-cofre-mandatos.sql por correr. */
  mandates: ClubMandate[] | null
  today: string
}) {
  const supabase = createClient()
  const router = useRouter()
  const [editing, setEditing] = useState<ClubMandate | 'new' | null>(null)

  if (mandates === null) {
    return (
      <div className="space-y-1.5 border-t pt-3">
        <p className={LABEL}>Função na coordenação</p>
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-inset ring-amber-200">
          Corre <code>supabase-migration-cofre-mandatos.sql</code> no Supabase para guardar as funções.
        </p>
      </div>
    )
  }

  const sorted = [...mandates].sort((a, b) => Number(isActiveOn(b, today)) - Number(isActiveOn(a, today)) || compareMandates(a, b))

  const remove = async (m: ClubMandate) => {
    if (!confirm(`Apagar "${inGender(m.title, gender)}" (${mandateRangeLabel(m)})? Usa só para enganos: quando alguém deixa a função, põe a data de fim.`)) return
    const { error } = await supabase.from('club_mandates').delete().eq('id', m.id)
    if (error) return toast.error(error.message || 'Não foi possível apagar.')
    toast.success('Função apagada.')
    router.refresh()
  }

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className={LABEL}>Função na coordenação</p>
        {member.role === 'coordenador' && editing === null && (
          <button type="button" onClick={() => setEditing('new')} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline">
            <Plus className="h-3.5 w-3.5" /> Adicionar função
          </button>
        )}
      </div>

      {sorted.length === 0 && editing === null && (
        <p className="text-xs text-slate-500">Sem função registada. É o que aparece por baixo da assinatura no relatório do Cofre.</p>
      )}

      <ul className="space-y-1.5">
        {sorted.map(m => editing !== 'new' && editing?.id === m.id ? (
          <li key={m.id}><MandateForm member={member} gender={gender} mandate={m} today={today} onDone={() => setEditing(null)} /></li>
        ) : (
          <li key={m.id} className={`flex items-center gap-2 rounded-lg px-3 py-2 ring-1 ring-inset ${isActiveOn(m, today) ? 'bg-white ring-slate-200' : 'bg-slate-50 ring-slate-100 text-slate-500'}`}>
            <div className="min-w-0 flex-1 text-sm">
              <span className="font-bold">{inGender(m.title, gender)}</span>
              <span className="ml-1.5 text-xs text-slate-500">{mandateRangeLabel(m)}</span>
            </div>
            <button type="button" onClick={() => setEditing(m)} className="rounded-full p-1.5 text-slate-400 hover:bg-blue-50 hover:text-blue-700" title="Editar" aria-label={`Editar ${inGender(m.title, gender)}`}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => remove(m)} className="rounded-full p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Apagar" aria-label={`Apagar ${inGender(m.title, gender)}`}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>

      {editing === 'new' && <MandateForm member={member} gender={gender} mandate={null} today={today} onDone={() => setEditing(null)} />}
    </div>
  )
}

function MandateForm({ member, gender, mandate, today, onDone }: {
  member: { id: string; full_name: string | null }
  gender: string | null
  mandate: ClubMandate | null
  today: string
  onDone: () => void
}) {
  const supabase = createClient()
  const router = useRouter()
  // Uma função fora da lista (incluindo as antigas) edita-se em "Outro".
  const knownTitle = mandate && (MANDATE_TITLES as readonly string[]).includes(mandate.title) ? mandate.title : null
  const [title, setTitle] = useState<string>(mandate ? (knownTitle ?? OTHER) : '')
  const [otherTitle, setOtherTitle] = useState(mandate && !knownTitle ? mandate.title : '')
  const [startsOn, setStartsOn] = useState(mandate?.starts_on ?? today)
  const [endsOn, setEndsOn] = useState(mandate?.ends_on ?? '')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    const finalTitle = (title === OTHER ? otherTitle : title).trim()
    if (!finalTitle) return toast.error('Escolhe a função.')
    if (!startsOn) return toast.error('Indica desde quando.')
    if (endsOn && endsOn < startsOn) return toast.error('O fim não pode ser antes do início.')
    const values = {
      profile_id: member.id,
      person_name: (member.full_name || '').trim() || 'Sem nome',
      title: finalTitle,
      starts_on: startsOn,
      ends_on: endsOn || null,
    }
    setSaving(true)
    const { error } = mandate
      ? await supabase.from('club_mandates').update(values).eq('id', mandate.id)
      : await supabase.from('club_mandates').insert(values)
    setSaving(false)
    if (error) return toast.error(error.message || 'Não foi possível guardar.')
    toast.success(mandate ? 'Função atualizada.' : 'Função adicionada.')
    onDone()
    router.refresh()
  }

  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
      <select
        aria-label="Função"
        value={title}
        onChange={e => setTitle(e.target.value)}
        className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <option value="" disabled>Escolhe a função…</option>
        {MANDATE_TITLES.map(t => <option key={t} value={t}>{inGender(t, gender)}</option>)}
        <option value={OTHER}>Outro</option>
      </select>
      {title === OTHER && (
        <Input aria-label="Outra função" placeholder="Escreve a função" maxLength={60} value={otherTitle} onChange={e => setOtherTitle(e.target.value)} className="h-9 bg-white" />
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>Desde</span>
          <Input type="date" value={startsOn} onChange={e => setStartsOn(e.target.value)} className="h-9 bg-white" />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Até <span className="normal-case font-normal">(vazio = em funções)</span></span>
          <Input type="date" value={endsOn} min={startsOn || undefined} onChange={e => setEndsOn(e.target.value)} className="h-9 bg-white" />
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onDone} disabled={saving}>Cancelar</Button>
        <Button type="button" size="sm" onClick={save} disabled={saving} className="bg-blue-800 hover:bg-blue-900">
          {saving ? 'A guardar...' : 'Guardar função'}
        </Button>
      </div>
    </div>
  )
}
