// Quanto tempo esperar pela app depois de carregar em «Abrir a app», e como perceber que abriu.
//
// Os browsers não dizem se um programa está instalado nem quando acabou de abrir. O que se vê é a
// página perder o foco: logo de seguida, para a pergunta «Abrir a Retrospetiva em Vídeo?», ou mais
// tarde, para a janela da app. Num PC lento a janela pode demorar bem mais de 10 segundos.

/** A pergunta do browser aparece quase logo; um foco perdido depois disto já é a app. */
const PROMPT_MS = 1500
const MIN_MS = 10_000
const MAX_MS = 60_000

/** Com quanto tempo a app abriu da última vez espera-se o dobro; na primeira, conta o que o browser diz do PC. */
export function openingWait({ cores, memoryGb, lastMs }: { cores?: number; memoryGb?: number; lastMs?: number | null }): number {
  if (lastMs && lastMs > 0) return Math.min(MAX_MS, Math.max(MIN_MS, lastMs * 2))
  // Só o Chrome e o Edge dizem a memória.
  const slow = (cores ?? 8) <= 4 || (memoryGb ?? 16) <= 8
  return slow ? 25_000 : 15_000
}

export type Opening = {
  opened: boolean
  /** Quanto demorou a janela a aparecer; null se não se conseguiu medir. */
  ms: number | null
}

/** Chama-se ao abrir o link. Acaba quando a app aparece, quando passa o tempo ou quando se desiste (signal). */
export function watchOpening(target: EventTarget, waitMs: number, signal: AbortSignal, promptMs = PROMPT_MS): Promise<Opening> {
  return new Promise((resolve) => {
    let start = performance.now()
    let prompted = false
    let answered = false
    let timer: ReturnType<typeof setTimeout>

    const finish = (result: Opening) => {
      clearTimeout(timer)
      target.removeEventListener('blur', onBlur)
      target.removeEventListener('focus', onFocus)
      signal.removeEventListener('abort', onAbort)
      resolve(result)
    }
    // Se a pergunta apareceu, a app está instalada, mesmo que a janela não se tenha visto.
    const arm = () => { timer = setTimeout(() => finish({ opened: prompted, ms: null }), waitMs) }
    const onBlur = () => {
      const ms = performance.now() - start
      if (answered || ms > promptMs) finish({ opened: true, ms })
      else prompted = true
    }
    const onFocus = () => {
      if (!prompted) return
      // Respondeu à pergunta: a app só começa a abrir agora.
      answered = true
      start = performance.now()
      clearTimeout(timer)
      arm()
    }
    const onAbort = () => finish({ opened: false, ms: null })

    target.addEventListener('blur', onBlur)
    target.addEventListener('focus', onFocus)
    signal.addEventListener('abort', onAbort)
    arm()
  })
}
