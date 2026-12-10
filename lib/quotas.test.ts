import { describe, expect, test } from 'bun:test'
import { addToTotals, chargeLabel, chargeStatus, eventChargeLabel, quotaMissingCents, quotaView, emptyTotals, futurePeriodStarts, isOverdue, monthsList, quotaPeriodEnd, quotaPeriodLabel, quotaPeriodLongLabel, shortDay } from './quotas'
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

describe('Painel: quotas e contribuições à parte', () => {
  const quota = { id: 'q', kind: 'quota' as const, starts_on: '2026-12-01', ends_on: '2026-12-31', due_on: '2026-12-08', periodicity: 'mensal' as const, amount_eur: '3', status: 'por_pagar' as const, payment_id: null, paid_to: null, method: null, declared_by_me: false }
  const fee = { ...quota, id: 'e', kind: 'evento' as const, starts_on: '2026-12-05', ends_on: '2026-12-05', due_on: '2026-12-05', periodicity: null, event_title: 'Reunião', amount_eur: '1' }
  const base = {
    enabled: true as const, quotas_enabled: true, events_enabled: true, today: '2026-12-10', plan: null, future: [], coordinators: [],
    people: [{ user_id: 'u', full_name: 'Ana', is_me: true, payer: true, event_exempt: false, charges: [quota, fee], rejected: { reason: 'quota', at: 'x' }, rejected_events: { reason: 'evento', at: 'x' } }],
  }
  test('cada cartão só tem o que é seu', () => {
    expect(quotaView(base, 'quotas')!.people[0].charges.map(c => c.id)).toEqual(['q'])
    expect(quotaView(base, 'contribuicoes')!.people[0].charges.map(c => c.id)).toEqual(['e'])
    expect(quotaView(base, 'contribuicoes')!.people[0].rejected?.reason).toBe('evento')
    expect(quotaMissingCents(quotaView(base, 'quotas'), 'quotas')).toBe(300)
    expect(quotaMissingCents(quotaView(base, 'contribuicoes'), 'contribuicoes')).toBe(100)
  })
  test('contribuições sem quotas', () => {
    const only = { ...base, quotas_enabled: false }
    expect(quotaView(only, 'quotas')).toBeNull()
    expect(quotaView(only, 'contribuicoes')).not.toBeNull()
  })
  test('isento das contribuições não as paga (mas pode ter das antigas)', () => {
    const ex = { ...base, people: [{ ...base.people[0], event_exempt: true }] }
    expect(quotaView(ex, 'contribuicoes')!.people[0].payer).toBe(false)
  })
})

describe('inscrições (eventos pagos)', () => {
  const ins = { id: 'i', kind: 'inscricao' as const, starts_on: '2026-12-20', ends_on: '2026-12-20', due_on: '2026-12-20', periodicity: null, event_title: 'Acampamento', amount_eur: '30', status: 'por_pagar' as const, payment_id: null, paid_to: null, method: null, declared_by_me: false }
  const quota = { ...ins, id: 'q', kind: 'quota' as const, starts_on: '2026-12-01', ends_on: '2026-12-31', due_on: '2026-12-08', periodicity: 'mensal' as const, event_title: null, amount_eur: '3' }
  const o = {
    enabled: true as const, quotas_enabled: false, events_enabled: false, today: '2026-12-10', plan: null, future: [], coordinators: [],
    people: [{ user_id: 'u', full_name: 'Ana', is_me: true, payer: false, charges: [ins, quota], rejected: null, rejected_inscriptions: { reason: 'x', at: 'y' } }],
  }
  test('o cartão das inscrições existe sempre e só tem inscrições', () => {
    const v = quotaView(o, 'inscricoes')!
    expect(v.people[0].charges.map(c => c.id)).toEqual(['i'])
    expect(v.people[0].rejected?.reason).toBe('x')
    expect(quotaView(o, 'quotas')).toBeNull()
    expect(chargeLabel(ins)).toBe('Acampamento 20/12')
  })
  test('em falta: a inscrição de um evento futuro já conta (paga-se antes)', () => {
    expect(quotaMissingCents(quotaView(o, 'inscricoes'), 'inscricoes')).toBe(3000)
  })
  test('inscrição entra no Cofre (igual a public.cofre_sign)', () => {
    expect(movementSign('inscricao')).toBe(1)
  })
})
