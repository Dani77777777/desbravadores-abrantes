import { shortDisplayName } from '@/utils/display-name'

/** Iniciais do primeiro e do último nome, para quem não tem foto. */
export const iniciais = (nome: string) => shortDisplayName(nome).split(' ').map((p) => p.charAt(0)).join('').slice(0, 2).toUpperCase()
