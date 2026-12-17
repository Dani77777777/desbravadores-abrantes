import { Gift } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export interface ReceivedGift {
  id: string
  product_name: string
  image_url: string | null
  delivered_at: string
  /** Só vem preenchido se quem ofereceu quis dizer o nome. */
  giver_name: string | null
}

/** Artigos da Loja que alguém comprou para oferecer e a direção entregou a este membro. */
export function ReceivedGifts({ gifts }: { gifts: ReceivedGift[] }) {
  if (gifts.length === 0) return null

  return (
    <Card className="gap-0 rounded-[1.75rem] border-none py-6 shadow-md shadow-blue-950/5 ring-1 ring-stone-200 sm:py-7">
      <CardHeader>
        <CardTitle className="flex items-center gap-3 text-xl font-extrabold text-blue-950">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pink-500 text-white shadow-md"><Gift className="h-5 w-5" /></span>
          {gifts.length === 1 ? 'Recebeste uma oferta!' : `Recebeste ${gifts.length} ofertas!`}
        </CardTitle>
        <CardDescription>Alguém comprou na loja a pensar em ti.</CardDescription>
      </CardHeader>
      <CardContent className="mt-6 space-y-3">
        {gifts.map(gift => (
          <div key={gift.id} className="flex items-center gap-4 rounded-2xl border border-pink-100 bg-pink-50/50 p-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-pink-100 bg-white">
              {gift.image_url
                ? <img src={gift.image_url} alt="" className="h-full w-full object-cover" />
                : <Gift className="h-6 w-6 text-pink-300" />}
            </div>
            <div className="min-w-0">
              <p className="font-bold text-gray-900">{gift.product_name}</p>
              <p className="text-xs text-gray-500">
                {gift.giver_name ? <>De <strong className="text-gray-700">{gift.giver_name}</strong></> : 'De alguém que gosta do clube'}
                {' · '}{new Date(gift.delivered_at).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
