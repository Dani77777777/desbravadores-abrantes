import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/sonner'
import { ScrollbarBackdrop } from '@/components/layout/ScrollbarBackdrop'
import { Natal } from '@/components/natal/Natal'
import { CLUBE } from '@/clube.config'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: `Clube de Desbravadores - ${CLUBE.terra}`,
  description: `Plataforma de gamificação do ${CLUBE.nomeCompleto}`,
  manifest: '/manifest.json',
  icons: {
    icon: CLUBE.imagens.icone,
    apple: CLUBE.imagens.icone,
    shortcut: CLUBE.imagens.icone,
  },
  verification: {
    google: CLUBE.googleVerification || undefined,
  },
  // NÃO MUDAR (nem o translate="no" do <html>).
  // Bloqueia a tradução automática do browser: o Google Translate mexe nos nós
  // de texto por fora do React e provoca erros removeChild/insertBefore nos
  // ecrãs que atualizam muito (o temporizador do VanaQuest atualiza a cada 50 ms).
  other: {
    google: 'notranslate',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="pt" translate="no">
      <body className={inter.className}>
        {children}
        <Toaster />
        <ScrollbarBackdrop />
        <Natal />
      </body>
    </html>
  )
}
