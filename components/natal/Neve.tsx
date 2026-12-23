'use client'

import { useEffect, useRef } from 'react'
import styles from './natal.module.css'

type Floco = { x: number; y: number; r: number; vel: number; deriva: number; fase: number; alfa: number; cristal: boolean }

/**
 * Neve num <canvas> por cima da página, sem apanhar cliques. Derrete a meio do
 * ecrã para não incomodar a leitura, pára com o separador escondido e não existe
 * com "reduzir movimento" ligado.
 */
export function Neve() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)')

    let largura = 0
    let altura = 0
    const flocos: Floco[] = []
    let raf = 0
    let ultimo = 0

    const novo = (y: number): Floco => {
      const cristal = Math.random() < 0.22
      const r = cristal ? 4.5 + Math.random() * 3 : 1.4 + Math.random() * 2
      return {
        x: Math.random() * largura,
        y,
        r,
        vel: 20 + Math.random() * 26 + (cristal ? 0 : r * 6),
        deriva: 8 + Math.random() * 18,
        fase: Math.random() * Math.PI * 2,
        alfa: 0.7 + Math.random() * 0.3,
        cristal,
      }
    }

    const ajustar = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      largura = window.innerWidth
      altura = window.innerHeight
      canvas.width = Math.round(largura * dpr)
      canvas.height = Math.round(altura * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const quantos = Math.round(Math.min(70, Math.max(34, largura / 20)))
      while (flocos.length < quantos) flocos.push(novo(Math.random() * altura))
      flocos.length = quantos
    }

    const desenhar = (agora: number) => {
      const dt = Math.min(0.05, (agora - ultimo) / 1000)
      ultimo = agora
      ctx.clearRect(0, 0, largura, altura)
      // Azul quase branco: no azul-escuro parece branco e nas zonas claras ainda se vê.
      ctx.fillStyle = '#d5e4ff'
      ctx.lineCap = 'round'
      const fim = altura * 0.85
      for (const f of flocos) {
        f.y += f.vel * dt
        f.fase += dt * 0.8
        if (f.y > fim) Object.assign(f, novo(-10))
        const x = f.x + Math.sin(f.fase) * f.deriva
        ctx.globalAlpha = f.alfa * Math.min(1, (fim - f.y) / (altura * 0.4))
        ctx.beginPath()
        if (f.cristal) {
          for (let i = 0; i < 3; i++) {
            const a = f.fase * 0.5 + (i * Math.PI) / 3
            ctx.moveTo(x - Math.cos(a) * f.r, f.y - Math.sin(a) * f.r)
            ctx.lineTo(x + Math.cos(a) * f.r, f.y + Math.sin(a) * f.r)
          }
          ctx.strokeStyle = '#c3d8ff'
          ctx.lineWidth = 1.5
          ctx.stroke()
        } else {
          ctx.arc(x, f.y, f.r, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      raf = requestAnimationFrame(desenhar)
    }

    const arrancar = () => {
      cancelAnimationFrame(raf)
      ctx.clearRect(0, 0, largura, altura)
      if (document.hidden || reduzir.matches) return
      ultimo = performance.now()
      raf = requestAnimationFrame(desenhar)
    }

    ajustar()
    arrancar()
    window.addEventListener('resize', ajustar)
    document.addEventListener('visibilitychange', arrancar)
    reduzir.addEventListener('change', arrancar)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', ajustar)
      document.removeEventListener('visibilitychange', arrancar)
      reduzir.removeEventListener('change', arrancar)
    }
  }, [])

  return <canvas ref={ref} aria-hidden className={styles.neve} />
}
