import { headers } from 'next/headers'
import { detectComputer, latestRetroApp } from '@/lib/retrospetiva-app/download'
import { RetrospectiveAppCard } from './RetrospectiveAppCard'

/** Só em Windows e Mac: noutros aparelhos não há app, por isso o cartão nem aparece. */
export async function RetrospectiveAppTool() {
  const computer = detectComputer((await headers()).get('user-agent') ?? '')
  if (!computer) return null
  const release = await latestRetroApp()
  return <RetrospectiveAppCard computer={computer} version={release?.version ?? null} file={release?.[computer] ?? null} />
}
