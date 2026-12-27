import { Tent } from 'lucide-react'
import { HUB_URL } from '@/lib/hub-url'

/** Aviso de quem pediu para mudar de clube: porque é que o Gold está parado. O bloqueio é na BD (transfer_gold). */
export function ClubTransferNotice({ clube, className = '' }: { clube: string; className?: string }) {
  return (
    <div className={`flex items-start gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-inset ring-amber-200 ${className}`}>
      <Tent className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0">
        <p className="break-words font-bold">Pediste para mudar para {clube}</p>
        <p className="mt-1">
          Até o pedido ficar resolvido não podes transferir nem receber Gold de outros membros. O resto do site funciona como sempre.
        </p>
        <a href={`${HUB_URL}/eu`} target="_blank" rel="noopener" className="mt-2 inline-block font-bold underline">Ver ou cancelar no Hub Nacional</a>
      </div>
    </div>
  )
}
