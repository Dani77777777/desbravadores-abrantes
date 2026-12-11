import { expect, test } from 'bun:test'
import type { JAEvent } from './ja-agenda'
import {
  JA_RETURN_MAX_MS, hasJALink, jaLinkStatus, jaPrefill, jaSignupUrl, lisbonDay, parseJAReturn, serializeJAReturn,
  withoutLinkedJAEvents,
} from './ja-link'

const ja = (id: string, title: string, start_at: string, extra: Partial<JAEvent> = {}): JAEvent => ({
  id, title, type: 'Nacional', description: '', start_at, location: null, deadline_text: null, deadline_at: null,
  price: null, image_url: null, url: `https://juventudeadventista.pt/agenda/${id.slice(3)}`, sections: [], source: 'ja', ...extra,
})

const gain = ja('ja-358', 'Youth GAiN 2027 | A UMA SÓ VOZ', '2027-02-06T00:00:00')
const club = { id: 'c1', title: 'Youth GAiN 2027 | A UMA SÓ VOZ', start_at: '2027-02-06T09:00:00Z', ja_event_id: 'ja-358', ja_url: 'https://antigo/358' }

test('hasJALink: ligado à agenda ou com link à mão', () => {
  expect(hasJALink(club)).toBe(true)
  expect(hasJALink({ ja_url: 'https://forms.gle/x' })).toBe(true)
  expect(hasJALink({ ja_event_id: null, ja_url: null })).toBe(false)
  expect(hasJALink(null)).toBe(false)
})

test('jaSignupUrl: usa o link atual da agenda e, sem ele, o guardado', () => {
  const moved = { ...gain, url: 'https://juventudeadventista.pt/eventos/youth-gain' }
  expect(jaSignupUrl(club, [moved])).toBe('https://juventudeadventista.pt/eventos/youth-gain')
  expect(jaSignupUrl(club, [])).toBe('https://antigo/358')
  expect(jaSignupUrl({ ...club, ja_event_id: null, ja_url: null }, [gain])).toBe(null)
})

test('withoutLinkedJAEvents: o evento JA ligado não aparece em duplicado', () => {
  const other = ja('ja-400', 'ACNAC Tições', '2027-03-01T00:00:00')
  expect(withoutLinkedJAEvents([gain, other], [club, { ja_event_id: null }]).map((j) => j.id)).toEqual(['ja-400'])
})

test('jaLinkStatus: ok, sem ligação, agenda em baixo', () => {
  expect(jaLinkStatus(club, [gain], [club]).kind).toBe('ok')
  expect(jaLinkStatus({ ...club, ja_event_id: null }, [gain], [club]).kind).toBe('none')
  // Site da JA em baixo (agenda vazia): não se alarma ninguém
  expect(jaLinkStatus(club, [], [club]).kind).toBe('none')
})

test('jaLinkStatus: a JA voltou a pôr o evento com outro número → sugestão', () => {
  const renumbered = ja('ja-412', 'Youth GAiN 2027 | A Uma Só Voz', '2027-02-06T00:00:00')
  const s = jaLinkStatus(club, [renumbered], [club])
  expect(s.kind).toBe('missing')
  expect(s.kind === 'missing' && s.suggestion?.id).toBe('ja-412')
})

test('jaLinkStatus: sem sugestão se mudar o dia, o título, ou já estiver ligado a outro evento', () => {
  const otherDay = ja('ja-412', 'Youth GAiN 2027', '2027-02-07T00:00:00')
  const otherTitle = ja('ja-413', 'Congresso de Jovens', '2027-02-06T00:00:00')
  const s = jaLinkStatus(club, [otherDay, otherTitle], [club])
  expect(s).toEqual({ kind: 'missing', suggestion: null })

  const renumbered = ja('ja-412', 'Youth GAiN 2027', '2027-02-06T00:00:00')
  const taken = { id: 'c2', title: 'x', start_at: club.start_at, ja_event_id: 'ja-412' }
  expect(jaLinkStatus(club, [renumbered], [club, taken])).toEqual({ kind: 'missing', suggestion: null })
})

test('lisbonDay: datas da agenda sem fuso e datas do clube em UTC', () => {
  expect(lisbonDay('2027-02-06T00:00:00')).toBe('2027-02-06')
  // 23:30 UTC no verão já é dia seguinte em Lisboa
  expect(lisbonDay('2027-07-10T23:30:00Z')).toBe('2027-07-11')
})

test('jaPrefill: dados, hora por omissão e prazo das inscrições', () => {
  const p = jaPrefill({ ...gain, location: 'Colégio Marista de Carcavelos', deadline_at: '2027-01-15T00:00:00', description: 'Desc' })
  expect(p).toEqual({
    title: gain.title,
    description: 'Desc',
    location: 'Colégio Marista de Carcavelos',
    startLocal: '2027-02-06T09:00',
    rsvpDeadlineLocal: '2027-01-15T23:59',
    url: gain.url,
  })
  // Prazo no próprio dia (ou depois) não serve para o RSVP
  expect(jaPrefill({ ...gain, deadline_at: '2027-02-06T00:00:00' }).rsvpDeadlineLocal).toBe('')
  expect(jaPrefill(gain).rsvpDeadlineLocal).toBe('')
})

test('parseJAReturn: marca válida, expirada, no futuro ou estragada', () => {
  const at = 1_000_000_000
  expect(parseJAReturn(serializeJAReturn('c1', at), at + 5000)).toEqual({ eventId: 'c1', at })
  expect(parseJAReturn(serializeJAReturn('c1', at), at + JA_RETURN_MAX_MS + 1)).toBe(null)
  expect(parseJAReturn(serializeJAReturn('c1', at + 10 * 60_000), at)).toBe(null)
  expect(parseJAReturn('{nope', at)).toBe(null)
  expect(parseJAReturn(JSON.stringify({ eventId: 3, at }), at)).toBe(null)
  expect(parseJAReturn(null, at)).toBe(null)
})
