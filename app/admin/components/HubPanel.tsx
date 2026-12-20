'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Globe2, KeyRound, Copy, ShieldOff, AlertTriangle } from 'lucide-react'
import { definirNomeClubeHub, gerarTokenHub, revogarTokenHub } from '@/lib/actions/hub'

export type HubEstado = {
  club_name: string
  token_ativo: boolean
  token_criado_em: string | null
  token_ultimo_uso: string | null
  optout: number
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' }) : '—'

/** Hub Nacional: nome do clube, token do hub (gerar/revogar) e passos de ligação. */
export function HubPanel({ estado }: { estado: HubEstado | null }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [token, setToken] = useState<string | null>(null)
  const [nome, setNome] = useState(estado?.club_name ?? '')

  if (!estado) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Falta correr a migração</p>
        <p className="mt-1">Corre <code>supabase-migration-hub-nacional.sql</code> no SQL Editor do Supabase deste clube.</p>
      </div>
    )
  }

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      try {
        const res = await fn()
        if (res.ok) { toast.success(ok); router.refresh() } else toast.error(res.error ?? 'Erro')
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro') }
    })

  const gerar = () =>
    start(async () => {
      try {
        const res = await gerarTokenHub()
        if (res.ok) { setToken(res.token); router.refresh() } else toast.error(res.error)
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Erro') }
    })

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="rounded-2xl border bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900"><Globe2 className="w-5 h-5 text-blue-600" /> Hub Nacional dos Desbravadores</h2>
        <p className="mt-1 text-sm text-gray-600">
          O hub recebe só a <strong>atividade</strong> de cada membro (partidas jogadas, perguntas respondidas), nunca XP, Gold, email ou fotos.
          Entram desbravadores e dirigentes com movimento nos últimos 90 dias, sem contas de teste e sem quem escolheu sair
          ({estado.optout} {estado.optout === 1 ? 'membro saiu' : 'membros saíram'}). Os coordenadores não entram no ranking.
        </p>
      </div>

      <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-3">
        <label className="block text-sm font-semibold text-gray-800" htmlFor="hub-nome">Nome do clube no hub</label>
        <div className="flex flex-wrap gap-2">
          <input id="hub-nome" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} className="flex-1 min-w-[14rem] border rounded-xl px-3 py-2 text-sm" />
          <button disabled={pending || nome.trim() === estado.club_name} onClick={() => run(() => definirNomeClubeHub(nome), 'Nome guardado.')}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">Guardar</button>
        </div>
      </div>

      <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-3">
        <h3 className="flex items-center gap-2 font-bold text-gray-900"><KeyRound className="w-4 h-4" /> Token do hub</h3>
        <p className="text-sm text-gray-600">
          {estado.token_ativo
            ? <>Token ativo, criado a {fmt(estado.token_criado_em)}. Última vez usado pelo hub: {fmt(estado.token_ultimo_uso)}.</>
            : 'Não há token ativo: o hub não consegue ler este clube.'}
        </p>

        {token && (
          <div className="rounded-xl border border-green-300 bg-green-50 p-3 space-y-2">
            <p className="text-sm font-semibold text-green-900">Copia já o token: não volta a aparecer.</p>
            <div className="flex gap-2">
              <code className="flex-1 break-all rounded-lg bg-white border px-3 py-2 text-xs">{token}</code>
              <button onClick={() => { navigator.clipboard.writeText(token); toast.success('Token copiado.') }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold bg-green-600 text-white"><Copy className="w-4 h-4" /> Copiar</button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button disabled={pending}
            onClick={() => {
              if (!estado.token_ativo || confirm('Gerar um token novo revoga o anterior: o hub deixa de ler este clube até colares o novo. Continuar?')) gerar()
            }}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">
            {estado.token_ativo ? 'Gerar token novo' : 'Gerar token'}
          </button>
          {estado.token_ativo && (
            <button disabled={pending}
              onClick={() => { if (confirm('Revogar o token? O hub deixa de ler este clube.')) { setToken(null); run(revogarTokenHub, 'Token revogado.') } }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold text-red-700 bg-red-50 hover:bg-red-100">
              <ShieldOff className="w-4 h-4" /> Revogar
            </button>
          )}
        </div>
      </div>

      <div className="rounded-2xl border bg-white p-5 shadow-sm text-sm text-gray-700 space-y-2">
        <h3 className="font-bold text-gray-900">Para ligar ao hub</h3>
        <ol className="list-decimal pl-5 space-y-1">
          <li>No hub, o líder pede a adesão do clube (nome, site, URL do Supabase).</li>
          <li>Depois de aprovado, o hub mostra o guia: ativar o OAuth Server no Supabase deste clube, registar o hub como cliente e colar o <em>client_id</em>/<em>secret</em>.</li>
          <li>Cola no hub o token gerado acima e a chave publishable do Supabase deste clube.</li>
        </ol>
      </div>
    </div>
  )
}
