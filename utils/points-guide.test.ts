import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { GUIDE_RULES, suggestPoints, xpAt } from './points-guide'

const top = (reason: string): string | null => suggestPoints(reason).suggestions[0]?.id ?? null

describe('tabela de pontos', () => {
  test('os valores são os de docs/Tabela-de-pontos.md, linha a linha', () => {
    const doc = readFileSync(join(import.meta.dir, '../docs/Tabela-de-pontos.md'), 'utf8')
    const rows = doc.split(/\r?\n/).flatMap((line) => {
      const m = line.match(/^\| (.+?) \| (\d+) XP \| \*\*(\d+) XP\*\* \| (\d+) XP \| (\d+) \|/)
      return m ? [[m[1].replaceAll('**', ''), ...m.slice(2, 6).map(Number)]] : []
    })
    const byName = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]))
    expect(GUIDE_RULES.map((r) => [r.row, r.min, r.xp, r.max, r.gold]).sort(byName)).toEqual(rows.sort(byName))
  })
})

describe('sugestão pelo motivo', () => {
  const cases: [string, string | null][] = [
    ['Ajudou a montar o acampamento', 'ajudar'],
    ['Arrumou o material da reunião', 'ajudar'],
    ['Decorou a sala para a festa', 'ajudar'],
    ['Uniforme completo', 'uniforme'],
    ['Trouxe a Bíblia', 'material'],
    ['Fez a meditação', 'apresentar'],
    ['Ensinou um nó aos mais novos', 'apresentar'],
    ['Trouxe um amigo à reunião', 'visita'],
    ['Decorou um versículo', 'versiculo'],
    ['Decorou o Salmo 23', 'passagem'],
    ['Concluiu a especialidade de cozinha', 'insignia'],
    ['Foi investido', 'investidura'],
    ['1.º lugar no concurso de nós', 'lugar-1'],
    ['Ficou em 2º na gincana', 'lugar-2'],
    ['3o lugar', 'lugar-3'],
    ['Ganhou o concurso de nós', 'lugar-1'],
    ['Tarefa grande', 'tarefa-grande'],
    ['Deu uma boa ideia', 'sugestao'],
    ['VanaQuest sugerida aprovada', 'quest'],
    ['Caça ao tesouro', 'caca-tesouro'],
    ['Reunião de sábado', 'reuniao'],
    ['Caminhada na montanha', 'dia-inteiro'],
    ['Visita ao museu', 'meio-dia'],
    ['Ação missionária o dia todo', 'servico-dia'],
    ['Montou a tenda', 'ajudar'],
    ['Trouxe o lenço', 'material'],
    ['Bom comportamento', null],
    ['Fez um bom trabalho em equipa', null],
    ['Segundo o dirigente, portou-se bem no jogo', null],
    ['Venceu o medo do escuro', null],
    ['', null],
    ['a', null],
  ]
  for (const [reason, id] of cases) test(`«${reason}» → ${id}`, () => expect(top(reason)).toBe(id))

  test('aceita erros de escrita e falta de acentos', () => {
    expect(top('unifrome completo')).toBe(null) // duas letras trocadas são dois erros
    expect(top('unifome completo')).toBe('uniforme')
    expect(top('decorou um versiclo')).toBe('versiculo')
    expect(top('MEDITACAO')).toBe('apresentar')
  })

  test('o que é negado não conta', () => {
    expect(top('Veio sem uniforme')).toBe(null)
    expect(top('Não trouxe a Bíblia')).toBe(null)
    expect(top('Uniforme incompleto')).toBe(null)
    expect(top('Ajudou sem ninguém pedir')).toBe('ajudar')
  })

  test('uma tarefa sem tamanho mostra os três', () => {
    expect(suggestPoints('Fez a tarefa').suggestions.map((s) => s.id)).toEqual(['tarefa-simples', 'tarefa-media', 'tarefa-grande'])
    expect(suggestPoints('Tarefa simples').suggestions.map((s) => s.id)).toEqual(['tarefa-simples'])
  })

  test('soma coisas diferentes no mesmo motivo', () => {
    expect(suggestPoints('Uniforme e Bíblia').total).toEqual({ xp: 15, gold: 0, count: 2 })
    expect(suggestPoints('Uniforme, Bíblia e 2.º lugar no concurso').total).toEqual({ xp: 35, gold: 5, count: 3 })
    expect(suggestPoints('Ajudou a montar e a arrumar').total).toBe(null)
  })

  test('mais e menos conforme o que está escrito', () => {
    expect(suggestPoints('Ajudou a arrumar à chuva').suggestions[0].level).toBe('mais')
    expect(suggestPoints('Ajudou um pouco a arrumar').suggestions[0].level).toBe('menos')
    const s = suggestPoints('Ajudou a arrumar').suggestions[0]
    expect([s.level, xpAt(s, 'menos'), xpAt(s, 'normal'), xpAt(s, 'mais'), s.gold]).toEqual(['normal', 10, 15, 25, 5])
  })

  test('acampamento conta os dias, com teto', () => {
    const camp = (r: string) => { const s = suggestPoints(r).suggestions[0]; return [s.min, s.xp, s.max, s.gold] }
    expect(camp('Acampamento')).toEqual([80, 100, 120, 20])
    expect(camp('Acampamento de fim de semana')).toEqual([160, 200, 240, 40])
    expect(camp('Acampamento de três dias')).toEqual([240, 300, 360, 60])
    expect(camp('Acampamento de 7 dias')).toEqual([400, 400, 400, 80])
  })

  test('avisa quando não se devem dar pontos à mão', () => {
    expect(suggestPoints('Pagou a quota de março')).toEqual({ suggestions: [], total: null, warning: 'Pagar quotas ou inscrições não dá pontos.' })
    expect(suggestPoints('Inscrição no acampamento').warning).toBe('Pagar quotas ou inscrições não dá pontos.')
    expect(suggestPoints('Ganhou o VanaQuest').warning).toBe('Os jogos do site já dão os seus pontos.')
  })
})
