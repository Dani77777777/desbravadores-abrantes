'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, PartyPopper, Search } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { toSmallDataUrl } from '@/components/share/imagem'
import { shortDisplayName } from '@/utils/display-name'
import { SECTION_LABELS } from '@/utils/permissions'
import { CLUBE } from '@/clube.config'
import type { Foto, Pessoa } from './desenhos'
import { FESTIVIDADES, assinaturaDoClube, type FestividadeId } from './epoca'
import { Gerador, Opcoes, ROTULO } from './Gerador'
import { iniciais } from './iniciais'

export interface MembroDoMosaico {
  id: string
  full_name: string
  avatar_url: string | null
  section: string | null
  role: string | null
}

/** Os ajudantes contam como membros: só o cargo a sério dá destaque. */
const DESTAQUE: Record<string, Pessoa['destaque']> = { coordenador: 'coordenacao', dirigente: 'dirigente' }
const CARGO: Record<string, string> = { coordenador: 'Coordenação', dirigente: 'Dirigente' }

/** Quantas fotos se descarregam ao mesmo tempo. */
const EM_PARALELO = 6

const semAcentos = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')

/** Imagem do clube: as fotos de perfil à volta do logo e do título. Só para a coordenação. */
export function FestividadesClient({ membros, inicial, anos }: { membros: MembroDoMosaico[]; inicial: FestividadeId; anos: Record<FestividadeId, number> }) {
  const [id, setId] = useState<FestividadeId>(inicial)
  const [marcados, setMarcados] = useState(() => new Set(membros.filter((m) => m.avatar_url).map((m) => m.id)))
  const [pesquisa, setPesquisa] = useState('')
  const [classe, setClasse] = useState('')
  // Data URL de cada foto; '' = falhou (ficam as iniciais).
  const [fotos, setFotos] = useState<Record<string, string>>({})
  const [tentativa, setTentativa] = useState(0)

  // Carrega-as todas de uma vez, já encolhidas: marcar e desmarcar pessoas fica imediato.
  useEffect(() => {
    let cancelado = false
    const fila = membros.filter((m) => m.avatar_url)
    const trabalhar = async () => {
      for (let m = fila.shift(); m && !cancelado; m = fila.shift()) {
        const src = await toSmallDataUrl(m.avatar_url!, 330, 'image/jpeg').catch(() => '')
        const { id: membroId } = m
        if (!cancelado) setFotos((prev) => (prev[membroId] ? prev : { ...prev, [membroId]: src }))
      }
    }
    for (let i = 0; i < EM_PARALELO; i++) trabalhar()
    return () => { cancelado = true }
  }, [membros, tentativa])

  const festividade = FESTIVIDADES.find((f) => f.id === id)!
  const ano = anos[id]

  const escolhidos = useMemo(() => membros.filter((m) => marcados.has(m.id)), [membros, marcados])
  const pronto = escolhidos.every((m) => !m.avatar_url || fotos[m.id] !== undefined)
  const falhadas = escolhidos.filter((m) => m.avatar_url && fotos[m.id] === '')
  const foto: Foto = escolhidos.length
    ? { tipo: 'mosaico', pessoas: escolhidos.map((m) => ({ id: m.id, src: fotos[m.id] || undefined, iniciais: iniciais(m.full_name), destaque: DESTAQUE[m.role ?? ''] })) }
    : null

  const classes = Object.entries(SECTION_LABELS).filter(([s]) => membros.some((m) => m.section === s))
  const termo = semAcentos(pesquisa.trim())
  const visiveis = membros.filter((m) => (!classe || m.section === classe) && (!termo || semAcentos(m.full_name).includes(termo)))
  const todosMarcados = visiveis.length > 0 && visiveis.every((m) => marcados.has(m.id))

  const mudar = (ids: string[], marcar: boolean) =>
    setMarcados((prev) => {
      const novo = new Set(prev)
      for (const m of ids) {
        if (marcar) novo.add(m)
        else novo.delete(m)
      }
      return novo
    })

  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 pb-10 pt-6">
      <div className="flex items-center gap-3">
        <Link href="/admin?tab=tools" className="text-slate-500 hover:text-slate-700" title="Voltar às Ferramentas">
          <ChevronLeft className="h-5 w-5" />
        </Link>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
          <PartyPopper className="h-6 w-6 text-red-600" /> Imagens festivas
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Imagem do clube</CardTitle>
          <CardDescription>As fotos de perfil à volta do logo, para enviar no grupo ou pôr nas redes sociais. A coordenação fica em destaque, seguida dos dirigentes. Não aparecem nomes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Opcoes<FestividadeId> rotulo="Festividade" valor={id} onChange={setId} opcoes={FESTIVIDADES.map((f) => [f.id, `${f.emoji} ${f.nome}`])} />

          <Gerador
            key={id}
            festividade={festividade}
            ano={ano}
            assinatura={assinaturaDoClube(festividade, ano)}
            nomeFicheiro={CLUBE.nome}
            foto={foto}
            fotoId={escolhidos.map((m) => (fotos[m.id] ? m.id : `${m.id}!`)).join()}
            pronto={pronto}
            aviso={
              falhadas.length > 0 ? (
                <>
                  Ficam as iniciais de {falhadas.map((m) => shortDisplayName(m.full_name)).join(', ')}, porque a foto não carregou.{' '}
                  <button type="button" onClick={() => setTentativa((t) => t + 1)} className="cursor-pointer font-bold text-blue-800 underline">
                    Tentar outra vez
                  </button>
                </>
              ) : escolhidos.length === 0 ? (
                'Ninguém marcado: a imagem fica só com o desenho.'
              ) : undefined
            }
          >
            <div className="space-y-2">
              <p className={ROTULO}>
                Quem aparece <span className="font-normal text-stone-500">({escolhidos.length} de {membros.length})</span>
              </p>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <Input value={pesquisa} onChange={(e) => setPesquisa(e.target.value)} placeholder="Procurar pelo nome" aria-label="Procurar pelo nome" className="pl-9" />
              </div>
              <Opcoes rotulo="Classe" valor={classe} onChange={setClasse} opcoes={[['', 'Todas'], ...classes]} />
              <label className="flex cursor-pointer items-center gap-3 rounded-xl bg-stone-100 px-3 py-2 text-sm font-bold text-stone-700">
                <input
                  type="checkbox"
                  checked={todosMarcados}
                  disabled={visiveis.length === 0}
                  onChange={(e) => mudar(visiveis.map((m) => m.id), e.target.checked)}
                  className="h-4 w-4 accent-blue-950"
                />
                Selecionar todos{(classe || termo) && ' os desta lista'}
              </label>
              <ul className="max-h-72 divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
                {visiveis.map((m) => (
                  <li key={m.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-stone-50">
                      <input type="checkbox" checked={marcados.has(m.id)} onChange={(e) => mudar([m.id], e.target.checked)} className="h-4 w-4 shrink-0 accent-blue-950" />
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-blue-950 text-xs font-extrabold text-yellow-400">
                        {fotos[m.id] ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={fotos[m.id]} alt="" className="h-full w-full object-cover" />
                        ) : (
                          iniciais(m.full_name)
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-stone-800">{m.full_name}</span>
                        <span className="block text-xs text-stone-500">
                          {[CARGO[m.role ?? ''], m.section && SECTION_LABELS[m.section], !m.avatar_url && 'sem foto, aparecem as iniciais'].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
                {visiveis.length === 0 && <li className="px-3 py-6 text-center text-sm text-stone-500">Ninguém com esse nome.</li>}
              </ul>
            </div>
          </Gerador>
        </CardContent>
      </Card>
    </main>
  )
}
