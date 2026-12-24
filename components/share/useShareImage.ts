'use client'

import { useEffect, useState, type RefObject } from 'react'
import { toast } from 'sonner'

interface Opcoes {
  /** O cartão em tamanho real, fora do ecrã. */
  cardRef: RefObject<HTMLDivElement | null>
  /** Identifica tudo o que muda a imagem. Trocar e voltar atrás não gera outra vez. */
  imageKey: string
  /** As fotos e o logo já chegaram. */
  ready: boolean
  width: number
  height: number
  fileName: string
  type?: 'image/png' | 'image/jpeg'
  /** Espera antes de gerar, para não fazer uma imagem por cada letra escrita. */
  delay?: number
}

type ShareImage = { key: string; dataUrl: string; file: File }

/** Imagens guardadas: chega para trocar de opções e não encher a memória do telemóvel. */
const MAX_IMAGES = 6

/**
 * Transforma um cartão em imagem e partilha-a. Usado nos parabéns e nas imagens festivas.
 * `image` só existe quando corresponde ao que está escolhido, por isso nunca sai a versão antiga.
 */
export function useShareImage({ cardRef, imageKey, ready, width, height, fileName, type = 'image/png', delay = 0 }: Opcoes) {
  const [images, setImages] = useState<ShareImage[]>([])
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const image = images.find((i) => i.key === imageKey)
  const failed = failedKey === imageKey
  const pending = ready && !image && !failed

  // A imagem fica pronta antes do toque em «Partilhar»: o iPhone só abre a partilha
  // se for chamada logo a seguir ao toque.
  useEffect(() => {
    if (!pending) return
    let cancelled = false
    const generate = async () => {
      try {
        const { toPng, toJpeg } = await import('html-to-image')
        await document.fonts?.ready
        const node = cardRef.current
        if (!node || cancelled) return
        await Promise.allSettled(Array.from(node.querySelectorAll('img')).map((img) => img.decode()))
        if (cancelled) return
        const options = { pixelRatio: 1, width, height }
        const capture = () => (type === 'image/jpeg' ? toJpeg(node, { ...options, quality: 0.92 }) : toPng(node, options))
        // No Safari a primeira captura pode sair sem a foto; a segunda já a leva.
        if (/^((?!chrome|android|crios).)*safari/i.test(navigator.userAgent) || /iPad|iPhone/.test(navigator.userAgent)) {
          await capture()
        }
        const dataUrl = await capture()
        const blob = await (await fetch(dataUrl)).blob()
        if (cancelled) return
        const file = new File([blob], fileName, { type })
        setImages((prev) => [...prev.slice(1 - MAX_IMAGES), { key: imageKey, dataUrl, file }])
      } catch (err) {
        console.error('[useShareImage]', err)
        if (!cancelled) setFailedKey(imageKey)
      }
    }
    const timer = setTimeout(generate, delay)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [pending, imageKey, cardRef, width, height, fileName, type, delay])

  const download = () => {
    if (!image) return
    const a = document.createElement('a')
    a.href = image.dataUrl
    a.download = image.file.name
    a.click()
  }

  const share = async (message: string) => {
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

  const copyMessage = async (message: string) => {
    try {
      await navigator.clipboard.writeText(message)
      toast.success('Mensagem copiada.')
    } catch {
      toast.error('Não foi possível copiar a mensagem.')
    }
  }

  return { image, failed, retry: () => setFailedKey(null), download, share, copyMessage }
}
