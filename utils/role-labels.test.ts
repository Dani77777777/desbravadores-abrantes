import { describe, expect, test } from 'bun:test'
import { inGender, roleName } from './role-labels'
import { MANDATE_TITLES } from '../lib/cofre-mandates'

describe('cargos no género da pessoa', () => {
  test('todas as funções da lista têm feminino', () => {
    expect(MANDATE_TITLES.map(t => inGender(t, 'f'))).toEqual(['Diretora', 'Vice-Diretora', 'Secretária', 'Tesoureira'])
  })
  test('masculino, sem sexo indicado e texto livre ficam como estão', () => {
    expect(inGender('Vice-Diretor', 'm')).toBe('Vice-Diretor')
    expect(inGender('Vice-Diretor', null)).toBe('Vice-Diretor')
    expect(inGender('Dirigente', 'f')).toBe('Dirigente')
    expect(inGender('Capelã', 'f')).toBe('Capelã')
  })
  test('cargo do perfil por extenso', () => {
    expect(roleName('coordenador', 'f')).toBe('Coordenadora')
    expect(roleName('desbravador', 'f')).toBe('Desbravadora')
    expect(roleName('dirigente', 'f')).toBe('Dirigente')
    expect(roleName('coordenador', undefined)).toBe('Coordenador')
    expect(roleName(null, 'f')).toBe('')
  })
})
