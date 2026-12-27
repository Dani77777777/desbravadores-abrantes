'use client'

import { useState } from 'react'

/** Descrição de uma linha do histórico: até duas linhas, e inteira ao tocar. */
export function EntryDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const style = 'break-words text-left text-sm font-bold text-blue-950 sm:text-base'
  // As curtas cabem sempre em duas linhas: não precisam de ser um botão.
  if (text.length <= 36) return <p className={style}>{text}</p>
  return (
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${style} block w-full cursor-pointer`}>
      <span className={open ? 'block' : 'line-clamp-2'}>{text}</span>
    </button>
  )
}
