import { describe, expect, test } from 'bun:test'
import { detectComputer, latestRetroApp, retroAppEntryLink } from './download'

describe('detectComputer', () => {
  const cases: [string, string, ReturnType<typeof detectComputer>][] = [
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'windows'],
    ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 'mac'],
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', null],
    ['Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', null],
    ['Linux', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', null],
    ['sem user-agent', '', null],
  ]
  for (const [name, ua, computer] of cases) test(name, () => expect(detectComputer(ua)).toBe(computer))
})

test('link com a conta', () => {
  expect(retroAppEntryLink('https://abcd.supabase.co', 'x_-1')).toBe('retrospetiva-video://entrar?projeto=abcd&codigo=x_-1')
})

test('uma versão sem ficheiro para o Mac não dá um link partido', async () => {
  const github = (async (url: string) => {
    if (url.endsWith('/latest.yml')) return new Response('version: 0.6.0\n')
    if (url.endsWith('.dmg')) return new Response(null, { status: 404 })
    return new Response(null, { headers: { 'content-length': '249112930' } })
  }) as unknown as typeof fetch
  expect(await latestRetroApp(github)).toEqual({
    version: '0.6.0',
    windows: { url: 'https://github.com/Dani77777777/retrospetiva-video/releases/download/v0.6.0/RetrospetivaVideo-Setup-0.6.0.exe', size: '238 MB' },
    mac: null,
  })
})
