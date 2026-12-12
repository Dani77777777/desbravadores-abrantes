'use server'

import { createClient } from '@/utils/supabase/server'
import { normalizeText } from '@/utils/text-normalization'
import { lookupGeneralWord } from '@/lib/vantur-server'

/**
 * Palpite do desafio diário que não está na lista fixa nem nas bíblicas:
 * vê se existe no dicionário geral. Devolve a forma com acentos, ou null.
 */
export async function checkVanturWord(guess: string): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  return (await lookupGeneralWord(normalizeText(guess ?? ''))) ?? null
}
