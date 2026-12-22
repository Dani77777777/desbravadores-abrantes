import { describe, expect, spyOn, test } from 'bun:test'
import { detectDevice, latestVanaLocal, parseLatestVersion } from './download'

describe('detectDevice', () => {
  const cases: [string, string, ReturnType<typeof detectDevice>][] = [
    ['Chrome no Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'windows'],
    ['Chrome no Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'android'],
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 'apple'],
    ['Mac (e iPad)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 'apple'],
    ['Linux', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'other'],
    ['sem user-agent', '', 'other'],
  ]
  for (const [name, ua, device] of cases) test(name, () => expect(detectDevice(ua)).toBe(device))
})

test('parseLatestVersion', () => {
  expect(parseLatestVersion('version: 1.0.2\nfiles:\n  - url: x.exe\n')).toBe('1.0.2')
  expect(parseLatestVersion('version: ../../outra-coisa\n')).toBeNull()
  expect(parseLatestVersion('<html>erro</html>')).toBeNull()
})

describe('latestVanaLocal', () => {
  const github = (apkStatus: number) =>
    (async (url: string) => {
      if (url.endsWith('/latest.yml')) return new Response('version: 2.3.4\n')
      if (url.endsWith('.apk')) return new Response(null, { status: apkStatus, headers: { 'content-length': '131392381' } })
      return new Response(null, { headers: { 'content-length': '242209180' } })
    }) as unknown as typeof fetch

  test('os ficheiros da última versão, com o tamanho', async () => {
    const base = 'https://github.com/Dani77777777/vana-local/releases/download/v2.3.4'
    expect(await latestVanaLocal(github(200))).toEqual({
      version: '2.3.4',
      windows: { url: `${base}/Vana-Local-Setup-2.3.4.exe`, size: '231 MB' },
      android: { url: `${base}/Vana-Local-2.3.4.apk`, size: '125 MB' },
    })
  })

  test('um Release sem APK não dá um link partido', async () => {
    const release = await latestVanaLocal(github(404))
    expect(release?.android).toBeNull()
    expect(release?.windows).not.toBeNull()
  })

  test('GitHub em baixo: null', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    expect(await latestVanaLocal((async () => new Response('', { status: 503 })) as unknown as typeof fetch)).toBeNull()
    expect(await latestVanaLocal((async () => { throw new Error('sem rede') }) as unknown as typeof fetch)).toBeNull()
    log.mockRestore()
  })
})
