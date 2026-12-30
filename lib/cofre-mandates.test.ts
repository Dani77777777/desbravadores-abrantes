import { describe, expect, test } from 'bun:test'
import { isActiveOn, mandateSpanNote, mandatesForPeriod, overlapsPeriod, roleChangeTarget, type ClubMandate } from './cofre-mandates'

const md = (id: string, title: string, starts: string, ends: string | null, name = id): ClubMandate => ({
  id, profile_id: null, person_name: name, title, starts_on: starts, ends_on: ends, created_by: null, created_at: '2026-12-10T10:00:00Z',
})

describe('mandatos', () => {
  test('em funções no período (datas inclusivas)', () => {
    expect(overlapsPeriod(md('a', 'Diretor', '2026-01-01', null), '2026-11-01', '2026-11-30')).toBe(true)
    expect(overlapsPeriod(md('a', 'Diretor', '2026-01-01', '2026-10-31'), '2026-11-01', '2026-11-30')).toBe(false)
    expect(overlapsPeriod(md('a', 'Diretor', '2026-01-01', '2026-11-01'), '2026-11-01', '2026-11-30')).toBe(true)
    expect(overlapsPeriod(md('a', 'Diretor', '2026-11-30', null), '2026-11-01', '2026-11-30')).toBe(true)
    expect(overlapsPeriod(md('a', 'Diretor', '2026-12-01', null), '2026-11-01', '2026-11-30')).toBe(false)
    expect(isActiveOn(md('a', 'Diretor', '2026-01-01', '2026-06-30'), '2026-06-30')).toBe(true)
    expect(isActiveOn(md('a', 'Diretor', '2026-01-01', '2026-06-30'), '2026-07-01')).toBe(false)
  })

  test('ordem das assinaturas: função, depois quem começou primeiro', () => {
    const list = [
      md('t', 'Tesoureiro', '2026-01-01', null),
      md('x', 'Capelão', '2026-01-01', null),
      md('d2', 'Diretor', '2026-03-16', null),
      md('d1', 'Diretor', '2026-01-01', '2026-03-15'),
      md('old', 'Secretário', '2025-01-01', '2025-12-31'),
    ]
    expect(mandatesForPeriod(list, '2026-03-01', '2026-03-31').map(m => m.id)).toEqual(['d1', 'd2', 't', 'x'])
  })

  test('nota de datas só quando o mandato não cobre o período todo', () => {
    expect(mandateSpanNote(md('a', 'Diretor', '2026-01-01', null), '2026-03-01', '2026-03-31')).toBeNull()
    expect(mandateSpanNote(md('a', 'Diretor', '2026-01-01', '2026-03-15'), '2026-03-01', '2026-03-31')).toBe('até 15/03/2026')
    expect(mandateSpanNote(md('a', 'Diretor', '2026-03-16', null), '2026-03-01', '2026-03-31')).toBe('desde 16/03/2026')
    expect(mandateSpanNote(md('a', 'Diretor', '2026-03-05', '2026-03-20'), '2026-03-01', '2026-03-31')).toBe('de 05/03/2026 a 20/03/2026')
    expect(mandateSpanNote(md('a', 'Diretor', '2026-03-01', '2026-03-31'), '2026-03-01', '2026-03-31')).toBeNull()
  })
})

describe('mudanças de cargo', () => {
  const roles = { desbravador: 'Membro', dirigente: 'Dirigente', coordenador: 'Coordenador' }
  const sections = { rebentos: 'Rebentos' }
  test('descrição do cargo novo', () => {
    expect(roleChangeTarget({ new_role: 'dirigente', new_leadership_section: 'rebentos', new_title: null }, roles, sections)).toBe('Dirigente (Rebentos)')
    expect(roleChangeTarget({ new_role: 'dirigente', new_leadership_section: null, new_title: null }, roles, sections)).toBe('Dirigente')
    expect(roleChangeTarget({ new_role: 'coordenador', new_leadership_section: null, new_title: 'Secretário' }, roles, sections)).toBe('Coordenador · Secretário')
    expect(roleChangeTarget({ new_role: 'coordenador', new_leadership_section: null, new_title: 'Secretário' }, roles, sections, 'f')).toBe('Coordenadora · Secretária')
    expect(roleChangeTarget({ new_role: 'desbravador', new_leadership_section: null, new_title: null }, roles, sections)).toBe('Membro')
  })
})
