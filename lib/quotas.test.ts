import { describe, expect, test } from 'bun:test'
import { addToTotals, chargeLabel, chargeStatus, eventChargeLabel, emptyTotals, futurePeriodStarts, isOverdue, monthsList, quotaPeriodEnd, quotaPeriodLabel, quotaPeriodLongLabel, shortDay } from './quotas'
import { movementSign } from './cofre'

describe('nomes dos períodos (iguais a public.quota_period_label)', () => {
  test('mensal', () => {
    expect(quotaPeriodLabel('2026-12-01', '2026-12-31', 'mensal')).toBe('dez 2026')
    expect(quotaPeriodLongLabel('2026-12-01', '2026-12-31', 'mensal')).toBe('dezembro de 2026')
  })
  test('anual a começar em janeiro é só o ano', () => {
    expect(quotaPeriodLabel('2027-01-01', '2027-12-31', 'anual')).toBe('2027')
  })
  test('anual a meio do ano', () => {
    expect(quotaPeriodLabel('2026-09-01', '2027-08-31', 'anual')).toBe('set 2026–ago 2027')
  })
  test('meses sem quota e dias', () => {
    expect(monthsList([8])).toBe('agosto')
    expect(monthsList([8, 7])).toBe('julho e agosto')
    expect(monthsList([6, 7, 8])).toBe('junho, julho e agosto')
    expect(shortDay('2026-12-08')).toBe('8 de dez')
  })
})

describe('estado das quotas', () => {
  const pays = new Map([['p1', { status: 'confirmado' as const }], ['p2', { status: 'a_confirmar' as const }], ['p3', { status: 'recusado' as const }]])
  test('pago, a confirmar, por pagar e perdoado', () => {
    expect(chargeStatus({ payment_id: 'p1', forgiven_at: null }, pays)).toBe('pago')
    expect(chargeStatus({ payment_id: 'p2', forgiven_at: null }, pays)).toBe('a_confirmar')
    expect(chargeStatus({ payment_id: null, forgiven_at: null }, pays)).toBe('por_pagar')
    expect(chargeStatus({ payment_id: null, forgiven_at: '2026-12-01' }, pays)).toBe('perdoado')
  })
  test('mês perdoado a todos: perdoado, mas o que já estava pago fica pago', () => {
    expect(chargeStatus({ payment_id: null, forgiven_at: null }, pays, { forgiven_at: 'x' })).toBe('perdoado')
    expect(chargeStatus({ payment_id: 'p1', forgiven_at: null }, pays, { forgiven_at: 'x' })).toBe('pago')
  })
  test('atrasada só se por pagar e depois do prazo', () => {
    expect(isOverdue('por_pagar', '2026-12-08', '2026-12-09')).toBe(true)
    expect(isOverdue('por_pagar', '2026-12-08', '2026-12-08')).toBe(false)
    expect(isOverdue('a_confirmar', '2026-12-08', '2026-12-20')).toBe(false)
  })
})

describe('totais', () => {
  test('perdoado não conta como esperado', () => {
    const t = emptyTotals()
    addToTotals(t, 'pago', '3.00')
    addToTotals(t, 'a_confirmar', 3)
    addToTotals(t, 'por_pagar', '3')
    addToTotals(t, 'perdoado', 3)
    expect(t.expectedCents).toBe(900)
    expect(t.paidCents).toBe(300)
    expect(t.pendingCents).toBe(300)
    expect(t.missingCents).toBe(300)
    expect(t.forgivenCents).toBe(300)
  })
})

describe('sinais dos tipos novos (iguais a public.cofre_sign)', () => {
  test('quota, donativo e juros entram; o estorno tira', () => {
    expect(movementSign('quota')).toBe(1)
    expect(movementSign('donativo')).toBe(1)
    expect(movementSign('juros')).toBe(1)
    expect(movementSign('estorno', 'juros')).toBe(-1)
  })
})

describe('períodos seguintes (iguais a public.quota_future_starts)', () => {
  const plan = { starts_on: '2026-12-01', ends_on: null, periodicity: 'mensal' as const, skip_months: [8], amount_eur: '3.00' }
  test('mensal: 12 meses depois de hoje, sem agosto', () => {
    const f = futurePeriodStarts(plan, '2026-12-10')
    expect(f.length).toBe(12)
    expect(f[0].starts_on).toBe('2027-01-01')
    expect(f.some(x => x.starts_on.slice(5, 7) === '08')).toBe(false)
    expect(f[11].starts_on).toBe('2028-01-01')
  })
  test('um período que já existe mantém o valor', () => {
    const f = futurePeriodStarts(plan, '2026-12-10', [{ starts_on: '2027-01-01', amount_eur: '2.50' }])
    expect(f[0].amount_eur).toBe('2.50')
    expect(f[1].amount_eur).toBe('3.00')
  })
  test('anual: só o próximo ano, a contar do mês em que o plano começou', () => {
    const f = futurePeriodStarts({ ...plan, periodicity: 'anual', skip_months: [], starts_on: '2026-09-01' }, '2026-12-10')
    expect(f).toHaveLength(1)
    expect(f[0].starts_on).toBe('2027-09-01')
    expect(f[0].ends_on).toBe('2028-08-31')
    expect(quotaPeriodEnd('2027-02-01', 'mensal')).toBe('2027-02-28')
  })
  test('plano fechado: nada para adiantar', () => {
    expect(futurePeriodStarts({ ...plan, ends_on: '2027-01-31' }, '2026-12-10')).toHaveLength(0)
  })
})

describe('contribuições por evento', () => {
  test('nome: título e dia', () => {
    expect(eventChargeLabel('Reunião', '2026-12-14')).toBe('Reunião 14/12')
    expect(chargeLabel({ kind: 'evento', starts_on: '2026-12-14', ends_on: '2026-12-14', periodicity: null, event_title: 'Acampamento' })).toBe('Acampamento 14/12')
    expect(chargeLabel({ kind: 'quota', starts_on: '2026-12-01', ends_on: '2026-12-31', periodicity: 'mensal' })).toBe('dez 2026')
  })
  test('contribuição entra no Cofre (igual a public.cofre_sign)', () => {
    expect(movementSign('contribuicao')).toBe(1)
    expect(movementSign('estorno', 'contribuicao')).toBe(-1)
  })
})
