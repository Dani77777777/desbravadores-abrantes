import type { ComponentType } from 'react'
import type { DesenhoId } from '../epoca'
import { Acampamento, Amanhecer, Insignia } from './anoNovo'
import { Belem, Coroa, Neve } from './natal'
import type { DesenhoProps } from './pecas'

export const DESENHOS: Record<DesenhoId, ComponentType<DesenhoProps>> = {
  belem: Belem,
  neve: Neve,
  coroa: Coroa,
  acampamento: Acampamento,
  amanhecer: Amanhecer,
  insignia: Insignia,
}

export { TAM, type Formato, type Foto, type Pessoa } from './pecas'
