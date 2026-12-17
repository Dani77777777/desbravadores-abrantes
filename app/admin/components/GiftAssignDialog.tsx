'use client'

// Escolher quem recebe uma compra para oferecer (store_gift_assign): "Só atribuir"
// deixa a entrega para depois; "Atribuir e entregar" faz logo os dois passos.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, Gift, Minus, Plus, Search } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

export interface GiftMember {
  id: string
  full_name: string | null
  avatar_url?: string | null
  section?: string | null
  role?: string | null
}

interface Props {
  order: { id: string; user_id: string | null; payment_ref?: string | null; store_products?: { name?: string | null } | null }
  giverName: string
  /** Unidades ainda sem ninguém escolhido. */
  left: number
  members: GiftMember[]
  sectionLabels: Record<string, string>
  onClose: () => void
}

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function GiftAssignDialog({ order, giverName, left, members, sectionLabels, onClose }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<Record<string, number>>({})
  const [saving, setSaving] = useState<'assign' | 'deliver' | null>(null)

  const picked = Object.values(chosen).reduce((a, b) => a + b, 0)
  const free = left - picked

  // Só desbravadores, e nunca quem ofereceu (o servidor valida o mesmo).
  const candidates = useMemo(() => {
    const term = normalize(search.trim())
    return members
      .filter(m => m.role === 'desbravador' && m.id !== order.user_id && m.full_name)
      .filter(m => !term || normalize(m.full_name!).includes(term))
      .sort((a, b) => a.full_name!.localeCompare(b.full_name!, 'pt'))
  }, [members, order.user_id, search])

  const setCount = (id: string, count: number) =>
    setChosen(prev => {
      const next = { ...prev }
      if (count <= 0) delete next[id]
      else next[id] = count
      return next
    })

  const toggle = (id: string) => {
    if (chosen[id]) return setCount(id, 0)
    // Com uma só unidade, escolher outra pessoa troca a escolha.
    if (left === 1) return setChosen({ [id]: 1 })
    if (free > 0) setCount(id, 1)
  }

  const submit = async (deliver: boolean) => {
    setSaving(deliver ? 'deliver' : 'assign')
    const { error } = await supabase.rpc('store_gift_assign', {
      p_purchase_id: order.id,
      p_recipient_ids: Object.entries(chosen).flatMap(([id, count]) => Array<string>(count).fill(id)),
      p_deliver: deliver,
    })
    if (error) {
      toast.error(error.message || 'Não foi possível atribuir a oferta.')
      setSaving(null)
      return
    }
    toast.success(deliver ? 'Oferta atribuída e entregue!' : 'Oferta atribuída. Falta entregar.')
    onClose()
    router.refresh()
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="flex max-h-[92vh] flex-col overflow-hidden sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-pink-600" /> Quem recebe?
          </DialogTitle>
          <DialogDescription>
            {order.store_products?.name || 'Artigo'}, oferta de {giverName}.{' '}
            {left > 1 ? `Faltam atribuir ${left} unidades.` : 'Falta atribuir 1 unidade.'}
          </DialogDescription>
        </DialogHeader>

        <div className="relative shrink-0">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Procurar desbravador" aria-label="Procurar desbravador" className="h-10 pl-9" />
        </div>

        <ul className="-mx-1 min-h-32 flex-1 space-y-1 overflow-y-auto px-1">
          {candidates.map(m => {
            const count = chosen[m.id] || 0
            return (
              <li key={m.id} className={`flex items-center gap-2 rounded-xl border pr-2 ${count ? 'border-pink-300 bg-pink-50' : 'border-transparent hover:bg-gray-50'}`}>
                <button
                  type="button"
                  aria-pressed={count > 0}
                  onClick={() => toggle(m.id)}
                  disabled={!!saving || (!count && free <= 0 && left > 1)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-2 text-left disabled:opacity-40"
                >
                  <Avatar className="h-9 w-9 shrink-0">
                    <AvatarImage src={m.avatar_url || undefined} alt="" className="object-cover" />
                    <AvatarFallback className="bg-pink-100 font-bold uppercase text-pink-700">{m.full_name!.charAt(0)}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-gray-900">{m.full_name}</span>
                    <span className="block text-[11px] text-gray-500">{sectionLabels[m.section || ''] || m.section}</span>
                  </span>
                  {count > 0 && left === 1 && <Check className="h-5 w-5 shrink-0 text-pink-600" />}
                </button>
                {count > 0 && left > 1 && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" aria-label={`Menos uma para ${m.full_name}`} disabled={!!saving} onClick={() => setCount(m.id, count - 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-pink-700 ring-1 ring-inset ring-pink-200">
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-5 text-center text-sm font-black tabular-nums text-pink-800">{count}</span>
                    <button type="button" aria-label={`Mais uma para ${m.full_name}`} disabled={!!saving || free <= 0} onClick={() => setCount(m.id, count + 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-pink-700 ring-1 ring-inset ring-pink-200 disabled:opacity-40">
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </li>
            )
          })}
          {candidates.length === 0 && <li className="py-8 text-center text-sm text-gray-400">Nenhum desbravador encontrado.</li>}
        </ul>

        {left > 1 && (
          <p className="shrink-0 text-center text-xs font-bold text-gray-500">
            {picked} de {left} escolhidas{picked > 0 && free > 0 && '. As outras podem ficar para depois.'}
          </p>
        )}
        <DialogFooter className="shrink-0 gap-2 sm:justify-stretch">
          <Button type="button" variant="outline" className="flex-1" disabled={!picked || !!saving} onClick={() => submit(false)}>
            {saving === 'assign' ? 'A guardar...' : 'Só atribuir'}
          </Button>
          <Button type="button" className="flex-1 gap-1.5 bg-pink-600 hover:bg-pink-700" disabled={!picked || !!saving} onClick={() => submit(true)}>
            <Check className="h-4 w-4" /> {saving === 'deliver' ? 'A guardar...' : 'Atribuir e entregar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
