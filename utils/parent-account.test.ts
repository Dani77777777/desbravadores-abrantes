import { expect, test } from 'bun:test'
import { checkParentForm, parentRequestBlock, type ParentAccountForm } from './parent-account'
import { MANAGED_EMAIL_DOMAIN } from './club-families'

const today = new Date(2027, 0, 2) // 2 de janeiro de 2027
const child = { email: 'mae@exemplo.pt', birthDate: '2015-05-10', role: 'desbravador', kind: null }
const form: ParentAccountForm = { fullName: '  Ana   Silva ', birthDate: '1985-03-20', gender: 'f', password: 'segredo1', childEmail: '' }
const check = (over: Partial<ParentAccountForm>) => checkParentForm({ ...form, ...over }, 'mae@exemplo.pt', today)

test('só se pede a partir de um menor com email próprio', () => {
  expect(parentRequestBlock(child, today)).toBeNull()
  expect(parentRequestBlock({ ...child, kind: 'child' }, today)).toBeNull()
  expect(parentRequestBlock({ ...child, kind: 'adult' }, today)).toContain('menores')
  expect(parentRequestBlock({ ...child, birthDate: '2009-01-02' }, today)).toContain('menores')
  expect(parentRequestBlock({ ...child, birthDate: '2009-01-03' }, today)).toBeNull()
  expect(parentRequestBlock({ ...child, birthDate: null }, today)).toContain('data de nascimento')
  expect(parentRequestBlock({ ...child, email: `family-x@${MANAGED_EMAIL_DOMAIN}` }, today)).toContain('já não tem email')
  expect(parentRequestBlock({ ...child, email: null }, today)).toContain('não tem email')
  expect(parentRequestBlock({ ...child, role: 'antigo' }, today)).toContain('já não está no clube')
})

test('dados do adulto: limpos, com 18 anos ou mais', () => {
  expect(check({}).data).toEqual({ fullName: 'Ana Silva', birthDate: '1985-03-20', gender: 'f', password: 'segredo1', childEmail: null })
  expect(check({ fullName: ' ' }).error).toContain('nome')
  expect(check({ birthDate: '2015-05-10' }).error).toContain('18 anos')
  expect(check({ birthDate: '1985-02-30' }).error).toContain('data de nascimento')
  expect(check({ birthDate: '' }).error).toContain('data de nascimento')
  expect(check({ gender: null }).error).toContain('sexo')
  expect(check({ password: '12345' }).error).toContain('6 caracteres')
  expect(check({ password: 'á'.repeat(37) }).error).toContain('longa')
})

test('email do filho é opcional, válido e diferente do que passa para o adulto', () => {
  expect(check({ childEmail: ' Filho@Exemplo.pt ' }).data?.childEmail).toBe('filho@exemplo.pt')
  expect(check({ childEmail: 'filho' }).error).toContain('não é válido')
  expect(check({ childEmail: 'MAE@exemplo.pt' }).error).toContain('passar a ser o teu')
})
