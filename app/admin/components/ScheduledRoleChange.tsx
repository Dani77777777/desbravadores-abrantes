'use client'

// Membros → Gerir → Cargo: mudança de cargo marcada para um dia (club_role_changes).
// Nesse dia o cargo muda sozinho e, se for o caso, as funções na coordenação
// terminam na véspera e a função nova começa. Só a coordenação real (RLS + RPC).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, CalendarClock, X } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SECTION_LABELS } from '@/utils/permissions'
import { inGender } from '@/utils/role-labels'
import { ROLE_LABELS } from './member-constants'
import { formatDay } from '@/lib/cofre'
import { MANDATE_TITLES, roleChangeTarget, type ClubRoleChange } from '@/lib/cofre-mandates'

const OTHER = '__outro__'
const KEEP = ''
const LABEL = 'text-[10px] uppercase font-bold text-slate-500 tracking-wider'
const SELECT = 'h-9 w-full rounded-md border border-input bg-white px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function ScheduledRoleChange({ member, gender, change, today }: {
  member: { id: string; full_name: string | null; role: string }
  /** Sexo do perfil, para mostrar os cargos no género da pessoa. */
  gender: string | null
  /** Mudança pendente ou que falhou; undefined = nenhuma; null = migração por correr. */
  change: ClubRoleChange | null | undefined
  today: string
}) {
  const supabase = createClient()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  if (change === null) {
    return (
      <div className="space-y-1.5 border-t pt-3">
        <p className={LABEL}>Mudança marcada</p>
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-inset ring-amber-200">
          Corre <code>supabase-migration-mudancas-cargo.sql</code> no Supabase para marcar mudanças de cargo.
        </p>
      </div>
    )
  }

  const cancel = async (c: ClubRoleChange) => {
    if (c.status === 'pendente' && !confirm('Cancelar esta mudança marcada?')) return
    setBusy(true)
    const { error } = await supabase.rpc('club_role_change_cancel', { p_id: c.id })
    setBusy(false)
    if (error) return toast.error(error.message || 'Não foi possível cancelar.')
    toast.success(c.status === 'pendente' ? 'Mudança cancelada.' : 'Arrumado.')
    router.refresh()
  }

  const target = change ? roleChangeTarget(change, ROLE_LABELS, SECTION_LABELS, gender) : ''

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className={LABEL}>Mudança marcada</p>
        {!change && !open && (
          <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline">
            <CalendarClock className="h-3.5 w-3.5" /> Marcar para outro dia
          </button>
        )}
      </div>

      {change?.status === 'pendente' && (
        <div className="flex items-start gap-2 rounded-lg bg-blue-50 px-3 py-2.5 text-sm text-blue-950 ring-1 ring-inset ring-blue-200">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
          <p className="min-w-0 flex-1">
            A <b>{formatDay(change.effective_on)}</b> passa a <b>{target}</b>.
            {change.new_role !== 'coordenador' && member.role === 'coordenador' && <span className="block text-xs text-blue-900/70">As funções na coordenação terminam na véspera.</span>}
            {change.new_title && <span className="block text-xs text-blue-900/70">As funções atuais terminam na véspera.</span>}
          </p>
          <button type="button" onClick={() => cancel(change)} disabled={busy} className="rounded-full p-1 text-blue-700/60 hover:bg-blue-100 hover:text-blue-900" title="Cancelar" aria-label="Cancelar mudança marcada">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {change?.status === 'falhou' && (
        <div className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-900 ring-1 ring-inset ring-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="min-w-0 flex-1">
            A mudança para <b>{target}</b> marcada para {formatDay(change.effective_on)} não foi feita: {change.error || 'erro desconhecido'}
          </p>
          <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => cancel(change)} disabled={busy}>Arrumar</Button>
        </div>
      )}

      {!change && !open && (
        <p className="text-xs text-slate-500">Para mudar o cargo sozinho num dia futuro (ex.: a partir de 1 de janeiro).</p>
      )}

      {!change && open && <RoleChangeForm member={member} gender={gender} today={today} onDone={() => setOpen(false)} />}
    </div>
  )
}

function RoleChangeForm({ member, gender, today, onDone }: {
  member: { id: string; role: string }
  gender: string | null
  today: string
  onDone: () => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const tomorrow = addDays(today, 1)
  const [day, setDay] = useState(tomorrow)
  const [role, setRole] = useState(member.role === 'coordenador' ? 'dirigente' : 'coordenador')
  const [leadership, setLeadership] = useState('none')
  const [title, setTitle] = useState(KEEP)
  const [otherTitle, setOtherTitle] = useState('')
  const [saving, setSaving] = useState(false)

  const isCoord = member.role === 'coordenador'
  const finalTitle = role === 'coordenador' ? (title === OTHER ? otherTitle.trim() : title) : ''

  const save = async () => {
    if (!day || day < tomorrow) return toast.error('Escolhe um dia a partir de amanhã. Para hoje, usa "Guardar cargo".')
    if (title === OTHER && role === 'coordenador' && !otherTitle.trim()) return toast.error('Escreve a função.')
    setSaving(true)
    const { error } = await supabase.rpc('club_role_change_create', {
      p_profile_id: member.id,
      p_effective_on: day,
      p_new_role: role,
      p_new_leadership_section: role === 'dirigente' && leadership !== 'none' ? leadership : null,
      p_new_title: finalTitle || null,
    })
    setSaving(false)
    if (error) return toast.error(error.message || 'Não foi possível marcar.')
    toast.success(`Mudança marcada para ${formatDay(day)}.`)
    onDone()
    router.refresh()
  }

  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>A partir de</span>
          <Input type="date" value={day} min={tomorrow} onChange={e => setDay(e.target.value)} className="h-9 bg-white" />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Passa a</span>
          <select value={role} onChange={e => setRole(e.target.value)} className={SELECT}>
            {Object.entries(ROLE_LABELS).map(([val, label]) => <option key={val} value={val}>{inGender(label, gender)}</option>)}
          </select>
        </label>
      </div>

      {role === 'dirigente' && (
        <label className="block space-y-1">
          <span className={LABEL}>Responsável pela classe</span>
          <select value={leadership} onChange={e => setLeadership(e.target.value)} className={SELECT}>
            <option value="none">Nenhuma</option>
            {Object.entries(SECTION_LABELS).map(([val, label]) => <option key={val} value={val}>{label}</option>)}
          </select>
        </label>
      )}

      {role === 'coordenador' && (
        <label className="block space-y-1">
          <span className={LABEL}>Função na coordenação</span>
          <select value={title} onChange={e => setTitle(e.target.value)} className={SELECT}>
            <option value={KEEP}>{isCoord ? 'Manter a função atual' : 'Sem função (adiciona-se depois)'}</option>
            {MANDATE_TITLES.map(t => <option key={t} value={t}>{inGender(t, gender)}</option>)}
            <option value={OTHER}>Outro</option>
          </select>
          {title === OTHER && (
            <Input aria-label="Outra função" placeholder="Escreve a função" maxLength={60} value={otherTitle} onChange={e => setOtherTitle(e.target.value)} className="h-9 bg-white" />
          )}
        </label>
      )}

      <p className="text-[11px] text-slate-500">
        {role !== 'coordenador' && isCoord
          ? `Nesse dia deixa de ser ${gender === 'f' ? 'coordenadora' : 'coordenador'} e as funções na coordenação terminam na véspera.`
          : finalTitle
            ? `Nesse dia ${isCoord ? 'as funções atuais terminam e ' : ''}começa a função de ${inGender(finalTitle, gender)}.`
            : 'O cargo muda sozinho nesse dia.'}
      </p>

      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onDone} disabled={saving}>Cancelar</Button>
        <Button type="button" size="sm" onClick={save} disabled={saving} className="bg-blue-800 hover:bg-blue-900">
          {saving ? 'A marcar...' : 'Marcar mudança'}
        </Button>
      </div>
    </div>
  )
}
