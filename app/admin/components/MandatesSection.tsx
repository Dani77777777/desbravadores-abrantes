'use client'

// Membros → Coordenação: mandatos (pessoa, função, desde, até). O relatório do
// Cofre imprime as assinaturas de quem estava em funções no período.
// Só coordenação real (a RLS de club_mandates também o garante).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Landmark, Pencil, PenLine, Plus, Trash2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MANDATE_TITLES, compareMandates, isActiveOn, mandateRangeLabel, type ClubMandate } from '@/lib/cofre-mandates'

export interface MandatePerson {
  id: string
  full_name: string | null
  role: string
}

const OTHER = '__outro__'
const SELECT_CLASS = 'h-10 w-full rounded-md border border-input bg-white px-3 text-sm font-medium shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'

function Header() {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-stone-700 text-white shadow-sm">
        <Landmark className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <h3 className="text-lg font-extrabold leading-tight text-blue-950">Coordenação</h3>
        <p className="mt-0.5 text-xs text-stone-500">
          Quem está em que função e desde quando. O relatório do Cofre imprime as assinaturas de quem estava em funções no período.
        </p>
      </div>
    </div>
  )
}

export function MandatesSection({ mandates, people, today }: {
  /** null = a migração supabase-migration-cofre-mandatos.sql ainda não foi corrida. */
  mandates: ClubMandate[] | null
  people: MandatePerson[]
  today: string
}) {
  const supabase = createClient()
  const router = useRouter()
  const [editing, setEditing] = useState<ClubMandate | 'new' | null>(null)
  const [showPast, setShowPast] = useState(false)

  if (mandates === null) {
    return (
      <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <Header />
        <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
          Os mandatos ainda não estão na base de dados. Corre <code>supabase-migration-cofre-mandatos.sql</code> no SQL Editor do Supabase.
        </p>
      </section>
    )
  }

  const sorted = [...mandates].sort(compareMandates)
  const current = sorted.filter(m => isActiveOn(m, today) || m.starts_on > today)
  const past = sorted.filter(m => !current.includes(m)).sort((a, b) => (b.ends_on ?? '').localeCompare(a.ends_on ?? ''))

  const remove = async (m: ClubMandate) => {
    if (!confirm(`Apagar o mandato de ${m.person_name} (${m.title})? Usa só para enganos: quem deixou a função deve ficar com a data de fim.`)) return
    const { error } = await supabase.from('club_mandates').delete().eq('id', m.id)
    if (error) return toast.error(error.message || 'Não foi possível apagar.')
    toast.success('Mandato apagado.')
    router.refresh()
  }

  const row = (m: ClubMandate) => (
    <li key={m.id} className="flex items-center gap-3 rounded-2xl bg-stone-50 px-3 py-2.5 ring-1 ring-inset ring-stone-200">
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-blue-950">{m.person_name}</p>
        <p className="text-[11px] text-stone-500">
          <span className="font-bold text-stone-700">{m.title}</span> · {mandateRangeLabel(m)}
          {m.starts_on > today && <span className="ml-1 font-bold text-blue-700">(ainda não começou)</span>}
        </p>
      </div>
      <button type="button" onClick={() => setEditing(m)} className="rounded-full p-2 text-stone-400 hover:bg-blue-50 hover:text-blue-700" title="Editar" aria-label={`Editar mandato de ${m.person_name}`}>
        <Pencil className="h-4 w-4" />
      </button>
      <button type="button" onClick={() => remove(m)} className="rounded-full p-2 text-stone-400 hover:bg-red-50 hover:text-red-600" title="Apagar" aria-label={`Apagar mandato de ${m.person_name}`}>
        <Trash2 className="h-4 w-4" />
      </button>
    </li>
  )

  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><Header /></div>
        <Button size="sm" variant="outline" className="h-9 gap-1.5" onClick={() => setEditing('new')}>
          <Plus className="h-4 w-4" /> Adicionar
        </Button>
      </div>

      {current.length === 0 ? (
        <p className="rounded-2xl bg-blue-50 p-4 text-sm text-blue-950 ring-1 ring-inset ring-blue-200">
          <PenLine className="mr-1.5 inline h-4 w-4 text-blue-700" />
          Ainda ninguém está registado em funções. Sem mandatos, o relatório imprime linhas em branco para as assinaturas.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">{current.map(row)}</ul>
      )}

      {past.length > 0 && (
        <div className="mt-4">
          <button type="button" onClick={() => setShowPast(v => !v)} className="text-xs font-bold text-stone-500 hover:text-blue-700">
            {showPast ? 'Esconder' : 'Ver'} mandatos anteriores ({past.length})
          </button>
          {showPast && <ul className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">{past.map(row)}</ul>}
        </div>
      )}

      {editing && (
        <MandateDialog
          key={editing === 'new' ? 'new' : editing.id}
          mandate={editing === 'new' ? null : editing}
          people={people}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

function MandateDialog({ mandate, people, today, onClose }: {
  mandate: ClubMandate | null
  people: MandatePerson[]
  today: string
  onClose: () => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const sortedPeople = [...people].sort((a, b) =>
    Number(b.role === 'coordenador') - Number(a.role === 'coordenador') || (a.full_name || '').localeCompare(b.full_name || '', 'pt'))

  const knownPerson = mandate?.profile_id && people.some(p => p.id === mandate.profile_id) ? mandate.profile_id : null
  const [personId, setPersonId] = useState<string>(mandate ? (knownPerson ?? OTHER) : '')
  const [otherName, setOtherName] = useState(mandate && !knownPerson ? mandate.person_name : '')
  const knownTitle = mandate && (MANDATE_TITLES as readonly string[]).includes(mandate.title) ? mandate.title : null
  const [title, setTitle] = useState<string>(mandate ? (knownTitle ?? OTHER) : '')
  const [otherTitle, setOtherTitle] = useState(mandate && !knownTitle ? mandate.title : '')
  const [startsOn, setStartsOn] = useState(mandate?.starts_on ?? today)
  const [endsOn, setEndsOn] = useState(mandate?.ends_on ?? '')
  const [saving, setSaving] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const person = personId === OTHER ? null : people.find(p => p.id === personId)
    const personName = (personId === OTHER ? otherName : person?.full_name || '').trim()
    const finalTitle = (title === OTHER ? otherTitle : title).trim()
    if (!personName) return toast.error('Escolhe a pessoa.')
    if (!finalTitle) return toast.error('Escolhe a função.')
    if (!startsOn) return toast.error('Indica desde quando.')
    if (endsOn && endsOn < startsOn) return toast.error('O fim não pode ser antes do início.')

    setSaving(true)
    const values = {
      profile_id: person?.id ?? null,
      person_name: personName,
      title: finalTitle,
      starts_on: startsOn,
      ends_on: endsOn || null,
    }
    const { error } = mandate
      ? await supabase.from('club_mandates').update(values).eq('id', mandate.id)
      : await supabase.from('club_mandates').insert(values)
    setSaving(false)
    if (error) return toast.error(error.message || 'Não foi possível guardar.')
    toast.success(mandate ? 'Mandato atualizado.' : 'Mandato adicionado.')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>{mandate ? 'Editar mandato' : 'Novo mandato'}</DialogTitle>
            <DialogDescription>
              O relatório do Cofre imprime uma linha de assinatura para cada pessoa que estava em funções no período.
              Quando alguém deixa a função, preenche a data de fim em vez de apagar.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="mandate-person">Pessoa</Label>
            <select id="mandate-person" value={personId} onChange={e => setPersonId(e.target.value)} className={SELECT_CLASS}>
              <option value="" disabled>Escolhe…</option>
              {sortedPeople.map(p => (
                <option key={p.id} value={p.id}>{p.full_name || 'Sem nome'}{p.role === 'coordenador' ? '' : ' (dirigente)'}</option>
              ))}
              <option value={OTHER}>Outra pessoa (escrever o nome)</option>
            </select>
            {personId === OTHER && (
              <Input aria-label="Nome" placeholder="Nome completo" maxLength={120} value={otherName} onChange={e => setOtherName(e.target.value)} />
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mandate-title">Função</Label>
            <select id="mandate-title" value={title} onChange={e => setTitle(e.target.value)} className={SELECT_CLASS}>
              <option value="" disabled>Escolhe…</option>
              {MANDATE_TITLES.map(t => <option key={t} value={t}>{t}</option>)}
              <option value={OTHER}>Outro</option>
            </select>
            {title === OTHER && (
              <Input aria-label="Função" placeholder="Ex.: Conselheiro" maxLength={60} value={otherTitle} onChange={e => setOtherTitle(e.target.value)} />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="mandate-from">Desde</Label>
              <Input id="mandate-from" type="date" value={startsOn} onChange={e => setStartsOn(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mandate-to">Até <span className="font-normal text-stone-400">(vazio = em funções)</span></Label>
              <Input id="mandate-to" type="date" value={endsOn} min={startsOn || undefined} onChange={e => setEndsOn(e.target.value)} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving} className="bg-blue-950 hover:bg-blue-900">
              {saving ? 'A guardar...' : 'Guardar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
