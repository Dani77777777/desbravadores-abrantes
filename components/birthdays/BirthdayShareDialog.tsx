'use client'

import { useEffect, useRef, useState } from 'react'
import { Cake, Copy, Download, Loader2, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ageAtNextBirthday, isBirthdayToday } from '@/utils/birth-date'
import { shortDisplayName } from '@/utils/display-name'
import { BIRTHDAY_SIZES, BirthdayCard, type BirthdayFormat } from './BirthdayCard'

export interface BirthdayMember {
  id: string
  full_name: string | null
  avatar_url?: string | null
  birth_date: string
  section?: string | null
}

const FORMATS: [BirthdayFormat, string][] = [
  ['square', 'Quadrado · grupo'],
  ['story', 'Vertical · estado'],
]

const defaultMessage = (firstName: string, isToday: boolean) =>
  [
    `🎉 Parabéns, ${firstName}! 🎂`,
    '',
    `${isToday ? 'Hoje é o teu dia! ' : ''}O Clube de Desbravadores de Abrantes deseja-te um dia muito feliz. Que Deus te abençoe em mais um ano de vida! 🙏`,
    '',
    'Maranata! ⛺',
  ].join('\n')

/**
 * Descarrega a imagem e devolve-a encolhida em data URL. Assim a captura não
 * depende da rede nem do CORS, e o Safari não a deixa em branco por ser pesada.
 */
async function toSmallDataUrl(url: string, max: number, type: 'image/png' | 'image/jpeg'): Promise<string> {
  const res = await fetch(url, { mode: 'cors' })
  if (!res.ok) throw new Error('A imagem não carregou')
  const objectUrl = URL.createObjectURL(await res.blob())
  try {
    const img = new Image()
    img.src = objectUrl
    await img.decode()
    const ratio = Math.min(1, max / Math.min(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.naturalWidth * ratio)
    canvas.height = Math.round(img.naturalHeight * ratio)
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL(type, 0.92)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/** Parabéns em imagem para o WhatsApp e redes sociais. `member` a null = fechado. */
export function BirthdayShareDialog({ member, onClose }: { member: BirthdayMember | null; onClose: () => void }) {
  return (
    <Dialog open={!!member} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        {member && <ShareBody key={member.id} member={member} />}
      </DialogContent>
    </Dialog>
  )
}

function ShareBody({ member }: { member: BirthdayMember }) {
  const cardRef = useRef<HTMLDivElement>(null)
  const name = shortDisplayName(member.full_name, 'Desbravador')
  const birth = new Date(member.birth_date)
  const age = ageAtNextBirthday(member.birth_date)
  const isToday = isBirthdayToday(member.birth_date)

  const [format, setFormat] = useState<BirthdayFormat>('square')
  const [showAge, setShowAge] = useState(false)
  const [message, setMessage] = useState(() => defaultMessage(name.split(' ')[0], isToday))
  const [assets, setAssets] = useState<{ photo: string; logo: string; photoFailed: boolean } | null>(null)
  const [images, setImages] = useState<Record<string, { dataUrl: string; file: File }>>({})
  const [failedKey, setFailedKey] = useState<string | null>(null)

  // Uma imagem por combinação; trocar e voltar atrás não gera outra vez.
  const key = `${format}:${showAge}`
  const image = images[key]
  const failed = failedKey === key

  useEffect(() => {
    let cancelled = false
    Promise.allSettled([
      member.avatar_url ? toSmallDataUrl(member.avatar_url, 900, 'image/jpeg') : Promise.resolve(''),
      toSmallDataUrl('/images/Logo%20Desbravadores.png', 400, 'image/png'),
    ]).then(([photo, logo]) => {
      if (cancelled) return
      setAssets({
        photo: photo.status === 'fulfilled' ? photo.value : '',
        logo: logo.status === 'fulfilled' ? logo.value : '',
        photoFailed: photo.status === 'rejected',
      })
    })
    return () => { cancelled = true }
  }, [member.avatar_url])

  // A imagem fica pronta antes do toque em «Partilhar»: o iPhone só abre a partilha
  // se for chamada logo a seguir ao toque.
  useEffect(() => {
    if (!assets || image || failed) return
    let cancelled = false
    const generate = async () => {
      try {
        const { toPng } = await import('html-to-image')
        await document.fonts?.ready
        const node = cardRef.current
        if (!node || cancelled) return
        await Promise.allSettled(Array.from(node.querySelectorAll('img')).map((img) => img.decode()))
        const options = { pixelRatio: 1, width: BIRTHDAY_SIZES[format].w, height: BIRTHDAY_SIZES[format].h }
        // No Safari a primeira captura pode sair sem a foto; a segunda já a leva.
        if (/^((?!chrome|android|crios).)*safari/i.test(navigator.userAgent) || /iPad|iPhone/.test(navigator.userAgent)) {
          await toPng(node, options)
        }
        const dataUrl = await toPng(node, options)
        const blob = await (await fetch(dataUrl)).blob()
        if (cancelled) return
        const slug = name.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
        const file = new File([blob], `parabens-${slug}${format === 'story' ? '-vertical' : ''}.png`, { type: 'image/png' })
        setImages((prev) => ({ ...prev, [key]: { dataUrl, file } }))
      } catch (err) {
        console.error('[BirthdayShareDialog]', err)
        if (!cancelled) setFailedKey(key)
      }
    }
    generate()
    return () => { cancelled = true }
  }, [assets, image, failed, key, format, name])

  const download = () => {
    if (!image) return
    const a = document.createElement('a')
    a.href = image.dataUrl
    a.download = image.file.name
    a.click()
  }

  const share = async () => {
    if (!image) return
    if (navigator.canShare?.({ files: [image.file] })) {
      try {
        await navigator.share({ files: [image.file], text: message })
        return
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
      }
    }
    // Sem partilha de ficheiros (alguns computadores): descarrega e copia a mensagem.
    download()
    try {
      await navigator.clipboard.writeText(message)
      toast.success('Imagem descarregada e mensagem copiada. Agora é só enviar no grupo.')
    } catch {
      toast.success('Imagem descarregada. Agora é só enviar no grupo.')
    }
  }

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message)
      toast.success('Mensagem copiada.')
    } catch {
      toast.error('Não foi possível copiar a mensagem.')
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Cake className="h-4 w-4 text-pink-600" />
          Partilhar parabéns
        </DialogTitle>
        <DialogDescription>Imagem de {name} para o grupo do WhatsApp ou redes sociais.</DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1 text-sm font-bold">
        {FORMATS.map(([f, label]) => (
          <button
            key={f}
            type="button"
            aria-pressed={format === f}
            onClick={() => setFormat(f)}
            className={`cursor-pointer rounded-lg px-2 py-1.5 transition-colors ${format === f ? 'bg-white text-blue-950 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex h-80 items-center justify-center rounded-2xl bg-stone-100 p-3">
        {image ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={image.dataUrl} alt={`Cartão de parabéns de ${name}`} className="max-h-full max-w-full rounded-xl shadow-lg" />
        ) : failed ? (
          <div className="text-center text-sm text-stone-600">
            <p>Não foi possível criar a imagem.</p>
            <button type="button" onClick={() => setFailedKey(null)} className="mt-2 cursor-pointer font-bold text-blue-800 underline">
              Tentar outra vez
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 text-sm font-semibold text-stone-500">
            <Loader2 className="h-7 w-7 animate-spin" />
            A preparar a imagem…
          </div>
        )}
      </div>
      {assets && !assets.photo && (
        <p className="-mt-2 text-center text-xs text-stone-500">
          {assets.photoFailed ? 'A foto não carregou: ficam as iniciais.' : 'Ainda não tem foto de perfil: ficam as iniciais.'}
        </p>
      )}

      {age !== null && (
        <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-semibold text-stone-700">
          Mostrar a idade ({age})
          <Switch checked={showAge} onCheckedChange={setShowAge} />
        </label>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="birthday-message" className="text-sm font-semibold text-stone-700">Mensagem</label>
          <button type="button" onClick={copyMessage} className="flex cursor-pointer items-center gap-1 text-xs font-bold text-blue-800 hover:underline">
            <Copy className="h-3.5 w-3.5" /> Copiar
          </button>
        </div>
        <Textarea id="birthday-message" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
      </div>

      {/* sempre à vista, mesmo em telemóveis pequenos */}
      <div className="sticky -bottom-6 -mx-6 -mb-6 grid grid-cols-2 gap-3 border-t border-stone-100 bg-background px-6 py-4">
        <button
          type="button"
          onClick={download}
          disabled={!image}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-blue-100 py-3 text-sm font-bold text-blue-900 transition-colors hover:border-blue-400 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Download className="h-4 w-4" /> Descarregar
        </button>
        <button
          type="button"
          onClick={share}
          disabled={!image}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-950 py-3 text-sm font-bold text-white transition-colors hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Share2 className="h-4 w-4" /> Partilhar
        </button>
      </div>

      {/* cartão em tamanho real, fora do ecrã, só para a captura */}
      {assets && (
        <div style={{ position: 'fixed', top: 0, left: -99999, pointerEvents: 'none' }} aria-hidden>
          <BirthdayCard
            ref={cardRef}
            format={format}
            name={name}
            section={member.section}
            day={birth.getUTCDate()}
            month={birth.toLocaleDateString('pt-PT', { month: 'long', timeZone: 'UTC' })}
            isToday={isToday}
            age={showAge ? age : null}
            photo={assets.photo}
            logo={assets.logo}
          />
        </div>
      )}
    </>
  )
}
