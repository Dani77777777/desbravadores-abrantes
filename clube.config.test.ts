// O clube.config.ts muda o site, mas há ficheiros que não o conseguem ler. Estes testes dizem
// quais ficaram com o nome, o endereço ou o fuso de outro clube. Não há nada para mudar aqui.
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { CLUBE } from './clube.config'

const RAIZ = import.meta.dir
const ler = (ficheiro: string) => readFileSync(join(RAIZ, ficheiro), 'utf8')
const naoEsta = (texto: string, ficheiro: string) => (ler(ficheiro).includes(texto) ? [] : [`${ficheiro}: falta «${texto}»`])

describe('clube.config.ts', () => {
  test('os valores têm o formato certo', () => {
    expect(CLUBE.id).toMatch(/^[a-z0-9-]+$/)
    expect(CLUBE.siteUrl).toMatch(/^https:\/\/[^/]+$/)
    expect(CLUBE.dominioPerfisCrianca).toMatch(/^[a-z0-9.-]+\.invalid$/)
    expect(CLUBE.contactos.email).toContain('@')
    expect(() => new URL(CLUBE.contactos.instagram)).not.toThrow()
    expect(() => new Intl.DateTimeFormat('pt-PT', { timeZone: CLUBE.fuso })).not.toThrow()
  })

  test('as imagens existem em public/', () => {
    const doSw = [...ler('public/sw.js').matchAll(/'(\/images\/[^']+)'/g)].map((m) => m[1])
    const doManifest = (JSON.parse(ler('public/manifest.json')).icons as { src: string }[]).map((i) => i.src)
    const emFalta = [...Object.values(CLUBE.imagens), ...doSw, ...doManifest].filter((i) => !existsSync(join(RAIZ, 'public', i)))
    expect(emFalta).toEqual([])
  })
})

describe('ficheiros que se mudam à mão têm o clube certo', () => {
  test('app instalável e notificações', () => {
    const manifest = JSON.parse(ler('public/manifest.json'))
    expect(manifest.name).toBe(CLUBE.nomeCurto)
    expect(manifest.short_name).toBe(CLUBE.sigla)
    expect(manifest.description).toContain(CLUBE.nomeCompleto)
    expect(naoEsta(`'${CLUBE.nomeCurto}'`, 'public/sw.js')).toEqual([])
  })

  test('lista de clubes da app Vana Local', () => {
    const clubes = JSON.parse(ler('public/app-local/clubes.json')).clubes
    expect(clubes).toContainEqual({ id: CLUBE.id, nome: CLUBE.nome, site: CLUBE.siteUrl })
  })

  test('modelos de email do Supabase', () => {
    expect(['email-change', 'magic-link'].flatMap((m) => naoEsta(CLUBE.nomeCompleto, `supabase/templates/${m}.html`))).toEqual([])
  })

  test('base de dados: nome no hub e fuso horário', () => {
    const sql = ler('supabase-schema-completo.sql').split(/\r?\n/).filter((l) => !l.startsWith('--')).join('\n')
    expect(sql).toContain(`club_name text NOT NULL DEFAULT '${CLUBE.nome}'`)
    const fusos = [...new Set([...sql.matchAll(/'((?:Europe|Atlantic)\/[A-Za-z_]+)'/g)].map((m) => m[1]))]
    expect(fusos).toEqual([CLUBE.fuso])
  })
})

test('nenhum ficheiro do site tem um fuso horário escrito à mão (usar CLUBE.fuso)', async () => {
  const comFuso: string[] = []
  for await (const f of new Glob('{app,components,hooks,lib,utils}/**/*.{ts,tsx}').scan(RAIZ)) {
    if (!f.includes('.test.') && /timeZone: *['"](?!UTC)|['"](Europe|Atlantic)\/[A-Z]/.test(ler(f))) comFuso.push(f)
  }
  expect(comFuso).toEqual([])
})
