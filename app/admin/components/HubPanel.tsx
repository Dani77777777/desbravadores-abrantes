'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Globe2, KeyRound, Copy, ShieldOff, AlertTriangle, ImageIcon, Store, Trophy, Zap } from 'lucide-react'
import { GAMES } from '@/utils/games'
import { DIAS_DUELOS, type DiaDuelos } from '@/utils/hub-vanaduelo'
import { definirFotosHub, definirLojaHub, definirNomeClubeHub, gerarTokenHub, revogarTokenHub } from '@/lib/actions/hub'
import { CLUBE } from '@/clube.config'
import type { ClubTransfers } from '@/utils/club-transfer'
import { ClubTransfersPanel } from './ClubTransfersPanel'
import { NationalAwardsList, type HubPremio } from './NationalAwardsList'

export type HubEstado = {
  club_name: string
  token_ativo: boolean
  token_criado_em: string | null
  token_ultimo_uso: string | null
  optout: number
  /** Só existe depois de correr a migração outra vez (2026-12-21). */
  enviar_fotos?: boolean
}

/** Loja no hub (supabase-migration-hub-loja.sql). */
export type HubLojaEstado = {
  loja_ativa: boolean
  loja_max_abertas: number
  por_aceitar: number
  /** Só os artigos partilhados (hub_visible). */
  artigos: { id: string; nome: string; tipo: 'physical' | 'digital'; ativo: boolean; preco_eur: number }[]
}

/** Um jogo nacional recebido do hub (supabase-migration-hub-jogos-nacionais.sql). */
export type HubLotePontos = {
  id: string
  jogo: string
  evento: string
  percentagem: number
  jogado_em: string
  recebido_em: string
  aplicados: number
  ignorados: { id: string; nome: string | null; motivo: string }[]
}

const nomeJogo = (id: string) => GAMES.find((g) => g.id === id)?.title ?? id

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-PT', { timeZone: CLUBE.fuso, dateStyle: 'short', timeStyle: 'short' }) : '—'

/** "2026-12-25" → "25/12/2026". */
const fmtDia = (dia: string) => dia.split('-').reverse().join('/')

/** Hub Nacional: nome do clube, token do hub (gerar/revogar) e passos de ligação. */
export function HubPanel({ estado, loja, lotes, premios, duelos, mudancas }: { estado: HubEstado | null; loja: HubLojaEstado | null; lotes: HubLotePontos[] | null; premios: HubPremio[] | null; duelos: DiaDuelos[] | null; mudancas: ClubTransfers | null }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [token, setToken] = useState<string | null>(null)
  const [nome, setNome] = useState(estado?.club_name ?? '')
  const [maxAbertas, setMaxAbertas] = useState(String(loja?.loja_max_abertas ?? 20))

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
          O hub recebe o <strong>XP da época</strong> de cada membro (a ordem fica igual à do Ranking XP), o primeiro nome com a inicial do apelido,
          a classe, se já é investido e, se ligares abaixo, a foto de perfil. Nunca recebe email nem datas de nascimento, e nunca guarda Gold:
          só o passa a outro clube quando um membro muda e os dois clubes aceitam.
          Entram os desbravadores e dirigentes do Ranking XP, sem quem escolheu sair
          ({estado.optout} {estado.optout === 1 ? 'membro saiu' : 'membros saíram'}). Os coordenadores não entram no ranking.
        </p>
      </div>

      <ClubTransfersPanel data={mudancas} pending={pending} run={run} />

      <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-3">
        <label className="block text-sm font-semibold text-gray-800" htmlFor="hub-nome">Nome do clube no hub</label>
        <div className="flex flex-wrap gap-2">
          <input id="hub-nome" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} className="flex-1 min-w-[14rem] border rounded-xl px-3 py-2 text-sm" />
          <button disabled={pending || nome.trim() === estado.club_name} onClick={() => run(() => definirNomeClubeHub(nome), 'Nome guardado.')}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">Guardar</button>
        </div>
      </div>

      {estado.enviar_fotos !== undefined && (
        <div className="rounded-2xl border bg-white p-5 shadow-sm flex items-start gap-4">
          <div className="flex-1">
            <h3 className="flex items-center gap-2 font-bold text-gray-900"><ImageIcon className="w-4 h-4" /> Enviar fotos ao hub</h3>
            <p className="mt-1 text-sm text-gray-600">
              As fotos de perfil aparecem no ranking nacional, que é público. Liga só se o clube tiver autorização dos pais para isso.
              Quem saiu do hub não aparece de todo. Ao desligar, as fotos saem do hub na sincronização seguinte (até 1 hora).
            </p>
          </div>
          <button role="switch" aria-checked={estado.enviar_fotos} aria-label="Enviar fotos ao hub" disabled={pending}
            onClick={() => run(() => definirFotosHub(!estado.enviar_fotos), estado.enviar_fotos ? 'As fotos deixam de ir para o hub.' : 'As fotos passam a ir para o hub.')}
            className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${estado.enviar_fotos ? 'bg-blue-600' : 'bg-gray-300'}`}>
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${estado.enviar_fotos ? 'left-6' : 'left-1'}`} />
          </button>
        </div>
      )}

      {loja ? (
        <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-start gap-4">
            <div className="flex-1">
              <h3 className="flex items-center gap-2 font-bold text-gray-900"><Store className="w-4 h-4" /> Loja no hub</h3>
              <p className="mt-1 text-sm text-gray-600">
                Membros de outros clubes veem os artigos partilhados e reservam-nos no hub. A reserva aparece em
                Loja → Encomendas para aceitares ou recusares. O pagamento e a entrega fazem-se em mão, entre os clubes
                (por exemplo num encontro). O hub nunca recebe dinheiro. As reservas do hub não caducam por falta de pagamento.
              </p>
              {loja.por_aceitar > 0 && (
                <a href="/admin?tab=store" className="mt-2 inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-200">
                  {loja.por_aceitar} {loja.por_aceitar === 1 ? 'reserva por aceitar' : 'reservas por aceitar'} →
                </a>
              )}
            </div>
            <button role="switch" aria-checked={loja.loja_ativa} aria-label="Loja no hub" disabled={pending}
              onClick={() => run(() => definirLojaHub(!loja.loja_ativa), loja.loja_ativa ? 'A loja saiu do hub.' : 'A loja aparece no hub na próxima sincronização (até 1 hora).')}
              className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${loja.loja_ativa ? 'bg-blue-600' : 'bg-gray-300'}`}>
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${loja.loja_ativa ? 'left-6' : 'left-1'}`} />
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm font-semibold text-gray-800" htmlFor="hub-max">
              Máximo de reservas do hub por pagar
              <input id="hub-max" type="number" min={1} max={200} value={maxAbertas} onChange={(e) => setMaxAbertas(e.target.value)}
                className="mt-1 block w-28 border rounded-xl px-3 py-2 text-sm" />
            </label>
            <button disabled={pending || Number(maxAbertas) === loja.loja_max_abertas}
              onClick={() => run(() => definirLojaHub(loja.loja_ativa, Number(maxAbertas)), 'Máximo guardado.')}
              className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">Guardar</button>
          </div>

          <div>
            <p className="text-sm font-semibold text-gray-800">Artigos partilhados ({loja.artigos.length})</p>
            <p className="text-xs text-gray-500">
              Escolhe-se em cada artigo: Loja → Produtos → editar → «Partilhar no Hub Nacional». Só artigos públicos
              (sem nível mínimo e sem restrições de secção), físicos ou digitais. Nos digitais, quem reservou vê a chave no hub depois de pago.
            </p>
            {loja.artigos.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2">
                {loja.artigos.map((a) => (
                  <li key={a.id} className={`rounded-full px-3 py-1 text-xs font-semibold ${a.ativo ? 'bg-indigo-50 text-indigo-800' : 'bg-gray-100 text-gray-400 line-through'}`}
                    title={a.ativo ? undefined : 'Inativo: não aparece no hub'}>
                    {a.nome}{a.tipo === 'digital' && ' · digital'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <p className="font-semibold flex items-center gap-2"><Store className="w-4 h-4" /> Loja no hub</p>
          <p className="mt-1">Para mostrares artigos no hub, corre <code>supabase-migration-hub-loja.sql</code> no SQL Editor do Supabase deste clube.</p>
        </div>
      )}

      {lotes ? (
        <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-3">
          <div>
            <h3 className="flex items-center gap-2 font-bold text-gray-900"><Trophy className="w-4 h-4" /> Pontos recebidos de jogos nacionais</h3>
            <p className="mt-1 text-sm text-gray-600">
              O líder do clube escolhe a percentagem no hub; aqui só se veem os pontos que já entraram. As campanhas e os
              multiplicadores do site não se aplicam a estes pontos.
            </p>
          </div>
          {lotes.length === 0 ? (
            <p className="text-sm text-gray-500">Ainda não chegaram pontos de jogos nacionais.</p>
          ) : (
            <ul className="divide-y">
              {lotes.map((l) => (
                <li key={l.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="min-w-0 break-words text-sm font-semibold text-gray-900">{l.evento} · {nomeJogo(l.jogo)}</p>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-800">{l.percentagem}%</span>
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    Jogado a {fmt(l.jogado_em)} · recebido a {fmt(l.recebido_em)} · {l.aplicados} {l.aplicados === 1 ? 'membro recebeu' : 'membros receberam'}
                  </p>
                  {l.ignorados.length > 0 && (
                    <ul className="mt-2 space-y-0.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      {l.ignorados.map((i) => (
                        <li key={i.id}><strong>{i.nome ?? 'Sem nome'}</strong> não recebeu: {i.motivo}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          {lotes.length === 50 && <p className="text-xs text-gray-500">Só aparecem os últimos 50.</p>}
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <p className="font-semibold flex items-center gap-2"><Trophy className="w-4 h-4" /> Pontos de jogos nacionais</p>
          <p className="mt-1">Para o clube receber os pontos dos jogos nacionais, corre <code>supabase-migration-hub-jogos-nacionais.sql</code> no SQL Editor do Supabase deste clube.</p>
        </div>
      )}

      <NationalAwardsList premios={premios} />

      {duelos ? (
        <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-3">
          <div>
            <h3 className="flex items-center gap-2 font-bold text-gray-900"><Zap className="w-4 h-4" /> Pontos do VanaDuelo</h3>
            <p className="mt-1 text-sm text-gray-600">
              Duelos na app Vana Local, dos últimos {DIAS_DUELOS} dias. O hub decide quem ganha e os valores são iguais para todos os
              clubes. As campanhas e os multiplicadores do site não se aplicam a estes pontos.
            </p>
          </div>
          {duelos.length === 0 ? (
            <p className="text-sm text-gray-500">Não há duelos com pontos nos últimos {DIAS_DUELOS} dias.</p>
          ) : (
            <ul className="divide-y">
              {duelos.map((d) => (
                <li key={d.dia} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="text-sm font-semibold text-gray-900">{fmtDia(d.dia)}</p>
                    <p className="text-xs text-gray-500">
                      {d.jogos} {d.jogos === 1 ? 'jogo' : 'jogos'} · pontos dados {d.entradas} {d.entradas === 1 ? 'vez' : 'vezes'}
                    </p>
                  </div>
                  {d.ignorados.length > 0 && (
                    <ul className="mt-2 space-y-0.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      {d.ignorados.map((i) => (
                        <li key={i.id + i.motivo}><strong>{i.nome ?? 'Sem nome'}</strong> não recebeu{i.vezes > 1 && ` em ${i.vezes} jogos`}: {i.motivo}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <p className="font-semibold flex items-center gap-2"><Zap className="w-4 h-4" /> Pontos do VanaDuelo</p>
          <p className="mt-1">Para o clube receber os pontos do VanaDuelo, corre <code>supabase-migration-hub-vanaduelo.sql</code> no SQL Editor do Supabase deste clube.</p>
        </div>
      )}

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
