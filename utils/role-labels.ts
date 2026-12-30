// Cargos e funções no género da pessoa (profiles.gender). Na base de dados ficam sempre no
// masculino: o site ordena, filtra e escolhe por esse texto. O feminino é só para mostrar.
// A app Retrospetiva em Vídeo faz o mesmo (src/shared/board.ts).

const FEMININE: Record<string, string> = {
  'Diretor': 'Diretora',
  'Vice-Diretor': 'Vice-Diretora',
  'Secretário': 'Secretária',
  'Tesoureiro': 'Tesoureira',
  'Coordenador': 'Coordenadora',
  'Desbravador': 'Desbravadora',
}

/** O cargo no género da pessoa. Sem sexo indicado, ou num texto livre ("Outro"), fica como está. */
export const inGender = (label: string, gender: string | null | undefined): string =>
  gender === 'f' ? FEMININE[label] ?? label : label

/** profiles.role por extenso: "Coordenadora", "Dirigente", "Desbravador". */
export const roleName = (role: string | null | undefined, gender: string | null | undefined): string =>
  role ? inGender(role.charAt(0).toUpperCase() + role.slice(1), gender) : ''
