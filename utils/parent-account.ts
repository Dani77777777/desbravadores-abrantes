// Conta de pai/mãe: a criança registou-se com o email do pai ou da mãe e o adulto ficou sem
// poder criar conta. Funções puras, partilhadas pelo servidor, pelo Painel e pela administração.

import { ADULT_AGE, ageOn, cleanOwnEmail, isManagedEmail, type FamilyKind } from '@/utils/club-families'

export const PARENT_PASSWORD_MIN = 6

export type ParentAccountForm = {
  fullName: string
  birthDate: string
  gender: 'm' | 'f' | null
  password: string
  /** Opcional: email da própria criança, para continuar a entrar sozinha. */
  childEmail: string
}

export type ParentAccountData = {
  fullName: string
  birthDate: string
  gender: 'm' | 'f'
  password: string
  childEmail: string | null
}

/** Porque é que não se pode pedir a conta de pai/mãe a partir desta pessoa (null = pode). */
export function parentRequestBlock(child: {
  email: string | null | undefined
  birthDate: string | null | undefined
  role: string | null | undefined
  kind: FamilyKind | null
}, today: Date = new Date()): string | null {
  if (child.role === 'antigo') return 'Esta pessoa já não está no clube.'
  if (!child.email) return 'Esta conta não tem email.'
  if (isManagedEmail(child.email)) return 'Este perfil já não tem email próprio: o adulto da família entra nele pela conta dele.'
  const age = ageOn(child.birthDate, today)
  if (age === null) return 'Falta a data de nascimento. Indica-a primeiro, para confirmar que é menor.'
  if (age >= ADULT_AGE || child.kind === 'adult') return 'Só serve para menores. Um adulto pode trocar o email no perfil dele.'
  return null
}

/** Confirma o que o pai ou a mãe escreveu. `accountEmail` é o email que vai passar para o adulto. */
export function checkParentForm(
  form: ParentAccountForm,
  accountEmail: string,
  today: Date = new Date(),
): { data: ParentAccountData; error?: undefined } | { data?: undefined; error: string } {
  const fullName = String(form.fullName ?? '').replace(/\s+/g, ' ').trim()
  if (fullName.length < 2 || fullName.length > 100 || fullName.includes('@')) return { error: 'Escreve o nome do pai ou da mãe.' }

  const birthDate = String(form.birthDate ?? '')
  const date = new Date(`${birthDate}T12:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== birthDate) {
    return { error: 'Indica a data de nascimento do pai ou da mãe.' }
  }
  const age = ageOn(birthDate, today)
  if (age === null || age < ADULT_AGE || age > 120) return { error: 'Confirma a data: tem de ser a do pai ou da mãe, com 18 anos ou mais.' }

  if (form.gender !== 'm' && form.gender !== 'f') return { error: 'Indica se és do sexo masculino ou feminino.' }

  const password = String(form.password ?? '')
  // O Supabase (bcrypt) não aceita mais de 72 bytes.
  if (password.length < PARENT_PASSWORD_MIN) return { error: `A palavra-passe precisa de pelo menos ${PARENT_PASSWORD_MIN} caracteres.` }
  if (new TextEncoder().encode(password).length > 72) return { error: 'A palavra-passe é demasiado longa.' }

  const rawChildEmail = String(form.childEmail ?? '').trim()
  const childEmail = rawChildEmail ? cleanOwnEmail(rawChildEmail) : null
  if (rawChildEmail && !childEmail) return { error: 'O email do filho ou da filha não é válido. Corrige-o ou deixa-o em branco.' }
  if (childEmail && childEmail === accountEmail.trim().toLowerCase()) {
    return { error: 'Este email vai passar a ser o teu. Para o teu filho ou filha, escreve outro ou deixa em branco.' }
  }

  return { data: { fullName, birthDate, gender: form.gender, password, childEmail } }
}
