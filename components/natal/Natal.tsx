'use client'

import { usePathname } from 'next/navigation'
import { Grinalda } from './Grinalda'
import { Neve } from './Neve'
import { mudarNatal, useNatal } from './estado'
import styles from './natal.module.css'

// Só as páginas do dia a dia, com a barra do menu. Os jogos (que têm o seu próprio
// ambiente), os projetores e a Gestão ficam de fora de propósito.
const PAGINAS = new Set(['/', '/profile', '/leaderboard', '/contacts', '/shop', '/jogos', '/suggestions', '/points-history'])

/** Ambiente de Natal: aparece sozinho de 1 dez a 6 jan e cada pessoa pode desligá-lo no seu aparelho. */
export function Natal() {
  const estado = useNatal()
  const pagina = usePathname()
  if (estado === 'fora-da-epoca' || !PAGINAS.has(pagina)) return null
  const ligado = estado === 'ligado'

  return (
    <>
      {ligado && <Grinalda />}
      {ligado && <Neve />}
      <button
        type="button"
        role="switch"
        aria-checked={ligado}
        aria-label="Ambiente de Natal"
        title={ligado ? 'Desligar o ambiente de Natal' : 'Ligar o ambiente de Natal'}
        onClick={() => mudarNatal(!ligado)}
        className={styles.interruptor}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d="M12 0l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" />
        </svg>
        {/* Desligado fica só a estrela, para não ocupar espaço a quem não quer. */}
        {ligado && <>Natal<span aria-hidden className={styles.calha} /></>}
      </button>
    </>
  )
}
