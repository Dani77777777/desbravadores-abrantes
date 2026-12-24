'use client'

import { useEffect, useState } from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { blobToSmallDataUrl, toSmallDataUrl } from '@/components/share/imagem'
import { getMyClubFamily } from '@/lib/actions/club-families'
import { shortDisplayName } from '@/utils/display-name'
import { nomeDaFamilia, saudacao, type Festividade } from './epoca'
import { Gerador, Opcoes, ROTULO } from './Gerador'

type Assina = 'eu' | 'familia' | 'outro'
type FotoEscolhida = 'sem' | 'perfil' | 'aparelho'

export interface MembroFestivo {
  nome: string | null
  avatarUrl: string | null
}

/** Janela do Painel onde cada pessoa faz a sua imagem. */
export default function GeradorMembro({ festividade, ano, membro, onClose }: { festividade: Festividade; ano: number; membro: MembroFestivo; onClose: () => void }) {
  const [assina, setAssina] = useState<Assina>('eu')
  const [outro, setOutro] = useState('')
  const [familia, setFamilia] = useState<string | null>(null)
  const [escolha, setEscolha] = useState<FotoEscolhida>('sem')
  const [perfil, setPerfil] = useState<string | null>(null) // null = ainda não carregou; '' = falhou
  const [aparelho, setAparelho] = useState<{ src: string; id: number; eixo: 'x' | 'y' | null } | null>(null)
  const [centro, setCentro] = useState(50)

  // Só ao abrir a janela, para não pesar no Painel.
  useEffect(() => {
    let cancelado = false
    getMyClubFamily()
      .then(({ family }) => { if (!cancelado && family) setFamilia(nomeDaFamilia(family.name)) })
      .catch(() => {}) // sem rede: fica só sem a opção da família
    return () => { cancelado = true }
  }, [])

  const usarPerfil = async () => {
    setEscolha('perfil')
    if (perfil || !membro.avatarUrl) return
    setPerfil(null)
    setPerfil(await toSmallDataUrl(membro.avatarUrl, 900, 'image/jpeg').catch(() => ''))
  }

  // A foto fica no aparelho: serve só para desenhar a imagem e não é enviada para lado nenhum.
  const usarFicheiro = async (ficheiro: File | undefined) => {
    if (!ficheiro) return
    try {
      const src = await blobToSmallDataUrl(ficheiro, 900, 'image/jpeg')
      const img = new Image()
      img.src = src
      await img.decode()
      const forma = img.naturalWidth / img.naturalHeight
      setAparelho({ src, id: Date.now(), eixo: forma > 1.05 ? 'x' : forma < 0.95 ? 'y' : null })
      setCentro(50)
      setEscolha('aparelho')
    } catch {
      toast.error('Não foi possível abrir essa foto. Experimenta outra.')
    }
  }

  const eu = shortDisplayName(membro.nome, 'Desbravador')
  const assinatura = assina === 'familia' && familia ? familia : assina === 'outro' ? outro.trim() : eu
  const src = escolha === 'perfil' ? perfil : escolha === 'aparelho' ? aparelho?.src : ''
  const posicao = escolha === 'aparelho' && aparelho?.eixo ? (aparelho.eixo === 'x' ? `${centro}% 50%` : `50% ${centro}%`) : undefined

  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto) onClose() }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{festividade.emoji} {saudacao(festividade, ano)}</DialogTitle>
          <DialogDescription>Faz a tua imagem para o WhatsApp ou para as redes sociais.</DialogDescription>
        </DialogHeader>

        <Gerador
          festividade={festividade}
          ano={ano}
          assinatura={assinatura}
          foto={src ? { tipo: 'perfil', src, posicao } : null}
          fotoId={escolha === 'aparelho' ? `aparelho:${aparelho?.id}:${centro}` : `${escolha}:${src ? 1 : 0}`}
          pronto={escolha !== 'perfil' || perfil !== null}
          aviso={escolha === 'perfil' && perfil === '' ? 'A tua foto não carregou: a imagem fica só com o desenho.' : undefined}
          naJanela
        >
          <div className="space-y-1.5">
            <p className={ROTULO}>Quem assina</p>
            <Opcoes<Assina>
              rotulo="Quem assina"
              valor={assina}
              onChange={setAssina}
              opcoes={[['eu', 'O meu nome'], ...(familia ? [['familia', 'A minha família'] as [Assina, string]] : []), ['outro', 'Outro']]}
            />
            {assina === 'outro' && (
              <Input
                autoFocus
                maxLength={40}
                value={outro}
                onChange={(e) => setOutro(e.target.value)}
                placeholder="Ex.: Avós Maria e João"
                aria-label="Nome que assina a imagem"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <p className={ROTULO}>Foto</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Opcoes<FotoEscolhida>
                rotulo="Foto"
                valor={escolha}
                onChange={(v) => (v === 'perfil' ? usarPerfil() : setEscolha(v))}
                opcoes={[
                  ['sem', 'Sem foto'],
                  ...(membro.avatarUrl ? [['perfil', 'A minha foto'] as [FotoEscolhida, string]] : []),
                  ...(aparelho ? [['aparelho', 'A que escolhi'] as [FotoEscolhida, string]] : []),
                ]}
              />
              <label className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-dashed border-stone-300 px-3 py-1.5 text-sm font-bold text-stone-600 transition-colors focus-within:border-blue-400 hover:border-blue-300">
                <ImagePlus className="h-4 w-4" /> {aparelho ? 'Trocar foto' : 'Escolher foto'}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    usarFicheiro(e.target.files?.[0])
                    e.target.value = '' // para poder voltar a escolher a mesma
                  }}
                />
              </label>
              {escolha === 'perfil' && perfil === null && <Loader2 className="h-4 w-4 animate-spin text-stone-400" />}
            </div>
            {escolha === 'aparelho' && aparelho?.eixo && (
              <label className="flex items-center gap-3 text-sm text-stone-600">
                <span className="shrink-0">{aparelho.eixo === 'x' ? 'Esquerda ou direita' : 'Cima ou baixo'}</span>
                <input type="range" min={0} max={100} value={centro} onChange={(e) => setCentro(Number(e.target.value))} className="min-w-0 flex-1 accent-blue-950" />
              </label>
            )}
            {escolha === 'aparelho' && <p className="text-xs text-stone-500">A foto não sai do teu aparelho: só a usamos para fazer a imagem.</p>}
          </div>
        </Gerador>
      </DialogContent>
    </Dialog>
  )
}
