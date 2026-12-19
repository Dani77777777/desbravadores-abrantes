import { describe, expect, test } from 'bun:test'
import { recomputeVanaEspadaBatch, type DbVerse, type VanaEspadaBatch } from './app-local-vana-espada'
import { vanaEspadaAwards } from './vana-espada-awards'
import { calcEspadaRewards, scoreLocate } from './vana-espada'

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ANA = u(1), RUI = u(2), VISITA = u(3), JOAO = u(4)
const V_JO = u(101), V_SL = u(102)
const members = new Map([
  ['m-ana', { id: 'm-ana', full_name: 'Ana Maria Costa' }],
  ['m-rui', { id: 'm-rui', full_name: 'Rui Sá' }],
  ['m-joana', { id: 'm-joana', full_name: 'Joana Pereira' }],
])
const verses = new Map<string, DbVerse>([
  [V_JO, { id: V_JO, book_id: 43, chapter: 3, verse_start: 16, verse_end: 16, excerpt: 'Porque Deus amou o mundo…', translation: 'Almeida' }],
  [V_SL, { id: V_SL, book_id: 19, chapter: 23, verse_start: 1, verse_end: 2, excerpt: 'O Senhor é o meu pastor…', translation: 'Almeida' }],
])
const NOW = Date.parse('2026-12-20T12:00:00Z')

type G = VanaEspadaBatch['actions'][0]
function batch(over: (b: VanaEspadaBatch, g: G) => void = () => {}): VanaEspadaBatch {
  const g: G = {
    rounds: [{ round_index: 0, verse_id: V_JO, time_seconds: 30 }, { round_index: 1, verse_id: V_SL, time_seconds: 30 }],
    answers: [
      // Ana: Jo 3:16 certo aos 3 s; Sl 23:2 (dentro do intervalo) aos 10 s
      { participant_id: ANA, round_index: 0, guess_book: 43, guess_chapter: 3, guess_verse: 16, elapsed_ms: 3000, created_at: '2026-12-18T20:01:00Z' },
      { participant_id: ANA, round_index: 1, guess_book: 19, guess_chapter: 23, guess_verse: 2, elapsed_ms: 10000, created_at: '2026-12-18T20:02:00Z' },
      // Rui: só sabe o livro
      { participant_id: RUI, round_index: 0, guess_book: 43, guess_chapter: null, guess_verse: null, elapsed_ms: 5000, created_at: '2026-12-18T20:01:00Z' },
      // Visita: capítulo errado; Joana P: livro da mesma secção
      { participant_id: VISITA, round_index: 0, guess_book: 43, guess_chapter: 4, guess_verse: 1, elapsed_ms: 20000, created_at: '2026-12-18T20:01:00Z' },
      { participant_id: JOAO, round_index: 1, guess_book: 20, guess_chapter: 1, guess_verse: 1, elapsed_ms: 999999, created_at: '2026-12-18T20:02:00Z' },
    ],
  }
  const b: VanaEspadaBatch = {
    local_session_id: u(99), game_id: 'vana-espada', played_at: '2026-12-18T20:00:00Z', content_ids: [V_JO, V_SL],
    participants: [
      { local_id: ANA, user_id: 'm-ana', guest_name: null, rewards_recipient_id: null, rewards_skipped: false },
      { local_id: RUI, user_id: 'm-rui', guest_name: null, rewards_recipient_id: null, rewards_skipped: false },
      { local_id: VISITA, user_id: null, guest_name: 'Visita', rewards_recipient_id: 'm-rui', rewards_skipped: false },
      { local_id: JOAO, user_id: null, guest_name: 'Joana P', rewards_recipient_id: null, rewards_skipped: false },
    ],
    actions: [g],
  }
  over(b, g)
  return b
}
const reason = (b: VanaEspadaBatch) => {
  const r = recomputeVanaEspadaBatch(b, verses, members, NOW)
  return r.ok ? 'ok' : r.reason
}

describe('Vana Local: recalcular um VanaEspada jogado sem internet', () => {
  test('pontos com o scoreLocate do jogo ao vivo e as referências da BD', () => {
    const r = recomputeVanaEspadaBatch(batch(), verses, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const jo = { bookId: 43, chapter: 3, verseStart: 16, verseEnd: 16 }
    const sl = { bookId: 19, chapter: 23, verseStart: 1, verseEnd: 2 }
    const anaPts = scoreLocate({ bookId: 43, chapter: 3, verse: 16 }, jo, 3000, 30000).points + scoreLocate({ bookId: 19, chapter: 23, verse: 2 }, sl, 10000, 30000).points
    const ana = r.data.players.find((p) => p.id === ANA)!
    expect(ana).toMatchObject({ display_name: 'Ana Costa', is_guest: false, total_points: anaPts })
    expect(r.data.answers.filter((a) => a.player_id === ANA).every((a) => a.is_correct)).toBe(true)
    // tempo acima do limite conta como o limite
    expect(r.data.answers.find((a) => a.player_id === JOAO)!.elapsed_ms).toBe(30000)
    expect(r.data.rounds.map((x) => [x.round_index, x.book_id, x.chapter])).toEqual([[0, 43, 3], [1, 19, 23]])
    expect(r.data.session).toEqual({ total_rounds: 2, current_round: 1 })
  })

  test('prémios: o mesmo cálculo do botão do site; convidados doam ou ficam por atribuir', () => {
    const r = recomputeVanaEspadaBatch(batch(), verses, members, NOW)
    if (!r.ok) throw new Error(r.reason)
    const ana = r.data.players.find((p) => p.id === ANA)!
    const { gold, xp } = calcEspadaRewards(ana.total_points)
    const anaRow = r.data.points.find((p) => p.target_user_id === 'm-ana')!
    expect(anaRow).toEqual({ target_user_id: 'm-ana', amount_xp: xp, amount_gold: gold, description: `VanaEspada (offline, 18/12/2026) — ${ana.total_points} pts` })
    // a Visita doou ao Rui → o Rui tem duas linhas (a dele e a doada)
    const rui = r.data.points.filter((p) => p.target_user_id === 'm-rui')
    expect(rui).toHaveLength(2)
    expect(rui.some((p) => p.description.endsWith('(doado por Visita)'))).toBe(true)
    // a Joana P não decidiu → por atribuir, com a Joana Pereira sugerida
    expect(r.data.unassigned).toHaveLength(1)
    expect(r.data.unassigned[0]).toMatchObject({ guest_name: 'Joana P', suggested_user_id: 'm-joana' })
    // se tivesse dispensado, não fica nada
    const skipped = recomputeVanaEspadaBatch(batch((b) => { b.participants[3].rewards_skipped = true }), verses, members, NOW)
    expect(skipped.ok && skipped.data.unassigned).toEqual([])
  })

  test('o botão do site continua a dar o mesmo de antes', () => {
    const { rows } = vanaEspadaAwards([
      { total_points: 1240, is_guest: false, user_id: 'a', rewards_recipient_id: null, display_name: 'Ana' },
      { total_points: 4826, is_guest: true, user_id: null, rewards_recipient_id: 'b', display_name: 'Visita' },
      { total_points: 300, is_guest: true, user_id: null, rewards_recipient_id: null, display_name: 'Sem decisão' },
      { total_points: 0, is_guest: false, user_id: 'c', rewards_recipient_id: null, display_name: 'Zero' },
    ])
    expect(rows).toEqual([
      { target_user_id: 'a', amount_xp: 248, amount_gold: 124, description: 'VanaEspada — 1240 pts' },
      { target_user_id: 'b', amount_xp: 300, amount_gold: 150, description: 'VanaEspada — 4826 pts (doado por Visita)' },
    ])
  })

  test('rejeita o que não bate certo', () => {
    expect(reason(batch((_b, g) => { g.rounds[1].verse_id = u(555) }))).toContain('já não existe')
    expect(reason(batch((_b, g) => { g.rounds[1].round_index = 5 }))).toContain('Rondas')
    expect(reason(batch((_b, g) => { g.rounds[0].time_seconds = 5 }))).toContain('Tempo de ronda')
    expect(reason(batch((b) => { b.participants[0].user_id = 'm-x' }))).toContain('membro')
    expect(reason(batch((b) => { b.participants[1].user_id = 'm-ana' }))).toContain('duas vezes')
    expect(reason(batch((b) => { b.participants[2].rewards_recipient_id = 'm-x' }))).toContain('doou')
    expect(reason(batch((b) => { b.participants[2].guest_name = 'V' }))).toContain('Convidado')
    expect(reason(batch((_b, g) => { g.answers.push({ ...g.answers[0] }) }))).toContain('repetidas')
    expect(reason(batch((_b, g) => { g.answers[0].guess_chapter = 99 }))).toContain('Palpite')
    expect(reason(batch((_b, g) => { g.answers[2].guess_verse = 3 }))).toContain('Palpite') // versículo sem capítulo
    expect(reason(batch((_b, g) => { g.answers[0].round_index = 7 }))).toContain('ronda')
    expect(reason(batch((_b, g) => { g.answers[0].participant_id = u(77) }))).toContain('não está no jogo')
    expect(reason(batch((b) => { b.played_at = '2027-06-01T00:00:00Z' }))).toContain('Data')
    expect(reason(batch((b) => { b.game_id = 'vana-quest' }))).toContain('desconhecido')
  })
})
