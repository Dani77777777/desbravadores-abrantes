'use client'

import { useState } from 'react'
import { AlertTriangle, ArrowRight, Tent } from 'lucide-react'
import { decidirMudancaClube, confirmarContaMudanca } from '@/lib/actions/hub'
import { CLUBE } from '@/clube.config'
import { SECTION_LABELS } from '@/utils/permissions'
import {
  canLeave, groupTransfers, historyLabel, isOpenTransfer, joinNames, levelOf, needsAccountCheck, totalAfter, type ClubTransfer, type ClubTransfers,
} from '@/utils/club-transfer'

type Run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) => void

const nf = new Intl.NumberFormat('pt-PT')
const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' })
const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-PT', { timeZone: CLUBE.fuso })

/** Gestão → Hub Nacional: quem quer sair, quem quer entrar e o histórico (null = migração por correr). */
export function ClubTransfersPanel({ data, pending, run }: { data: ClubTransfers | null; pending: boolean; run: Run }) {
  if (!data) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold flex items-center gap-2"><Tent className="w-4 h-4" /> Mudanças de clube</p>
        <p className="mt-1">Para os membros poderem mudar de clube com o XP e o Gold, corre <code>supabase-migration-hub-transferencias.sql</code> e a seguir <code>supabase-migration-hub-transferencias-familia.sql</code> no SQL Editor do Supabase deste clube.</p>
      </div>
    )
  }

  const abertos = data.pedidos.filter(isOpenTransfer)
  const saidas = groupTransfers(abertos.filter((t) => t.sentido === 'saida'))
  const entradas = groupTransfers(abertos.filter((t) => t.sentido === 'entrada'))
  const historico = data.pedidos.filter((t) => !isOpenTransfer(t))

  return (
    <div className="rounded-2xl border bg-white p-5 shadow-sm space-y-4">
      <div>
        <h3 className="flex items-center gap-2 font-bold text-gray-900"><Tent className="w-4 h-4" /> Mudanças de clube</h3>
        <p className="mt-1 text-sm text-gray-600">
          O membro pede no hub e os dois clubes têm de aceitar, cada um no seu site. Leva o XP e o Gold; o cargo não passa.
          Uma família muda junta, num só pedido.
          O hub não guarda o Gold: só o leva de um clube para o outro.
        </p>
      </div>

      {abertos.length === 0 && <p className="text-sm text-gray-500">Não há pedidos abertos.</p>}

      {saidas.length > 0 && (
        <section className="space-y-3">
          <h4 className="text-sm font-bold text-gray-800">Quer sair</h4>
          {saidas.map((g) => <SaidaCard key={g[0].id} g={g} pending={pending} run={run} />)}
        </section>
      )}

      {entradas.length > 0 && (
        <section className="space-y-3">
          <h4 className="text-sm font-bold text-gray-800">Quer entrar</h4>
          {!data.pode_receber && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Este clube está na primeira época e já tem pontos de anos anteriores. Só pode receber alguém depois do fecho da época, para não estragar o ranking.
            </p>
          )}
          {entradas.map((g) => <EntradaCard key={g[0].id} g={g} podeReceber={data.pode_receber} goldPorEuro={data.gold_por_euro} pending={pending} run={run} />)}
        </section>
      )}

      {historico.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-gray-700">Histórico ({historico.length})</summary>
          <ul className="mt-2 divide-y">
            {historico.map((t) => (
              <li key={t.id} className="py-2 text-sm">
                <p className="break-words text-gray-900"><strong>{t.nome}</strong> · {historyLabel(t)}</p>
                <p className="break-words text-xs text-gray-500">
                  {dia(t.concluido_em ?? t.decidido_em ?? t.criado_em)}
                  {t.estado === 'concluida' && t.valores && ` · ${nf.format(t.valores.xp_epoca)} XP da época · ${nf.format(t.valores.gold)} Gold`}
                  {t.motivo && ` · ${t.motivo}`}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

const nomeDe = (t: ClubTransfer) => (t.sentido === 'saida' && t.conta_nome) || t.nome

function Cabecalho({ g }: { g: ClubTransfer[] }) {
  const t = g[0]
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="break-words font-bold text-gray-900">{joinNames(g.map(nomeDe))}</p>
        <p className="flex flex-wrap items-center gap-x-1.5 break-words text-sm text-gray-600">
          <span>{g.length > 1 ? `Família, ${g.length} pessoas` : t.classe ? SECTION_LABELS[t.classe] ?? t.classe : ''}{(g.length > 1 || t.classe) && ' ·'}</span>
          {t.sentido === 'saida' ? <>para <ArrowRight className="h-3.5 w-3.5" /></> : 'vem de'} <strong>{t.outro_clube}</strong>
        </p>
        {g.length === 1 && t.pedido_por && <p className="break-words text-xs text-gray-500">Pedido por {t.pedido_por}, da família</p>}
      </div>
      <span className="text-xs text-gray-500">{t.sentido === 'saida' ? 'Pedido' : 'Recebido'} a {dia(t.criado_em)}</span>
    </div>
  )
}

/** Numa família, o nome por cima do que é só dessa pessoa. */
function Pessoa({ t, mostrar }: { t: ClubTransfer; mostrar: boolean }) {
  if (!mostrar) return null
  return (
    <p className="break-words text-sm font-semibold text-gray-900">
      {nomeDe(t)}{t.classe && <span className="font-normal text-gray-500"> · {SECTION_LABELS[t.classe] ?? t.classe}</span>}
    </p>
  )
}

function SaidaCard({ g, pending, run }: { g: ClubTransfer[]; pending: boolean; run: Run }) {
  const [pais, setPais] = useState(false)
  const t = g[0]
  const livre = g.every(canLeave)

  return (
    <div className="space-y-3 rounded-xl border p-4">
      <Cabecalho g={g} />
      {g.filter((x) => x.pendencias.length > 0).map((x) => (
        <div key={x.id} className="space-y-1.5">
          <Pessoa t={x} mostrar={g.length > 1} />
          <ul className="space-y-1.5">
            {x.pendencias.map((p) => (
              <li key={p.tipo} className={`rounded-lg px-3 py-2 text-xs ${p.impede ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
                <a href={`/admin?tab=${p.aba}`} className="font-semibold underline">{p.texto}</a>
                {p.impede ? ' (tem de ficar resolvido)' : ' (só aviso)'}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {t.estado === 'aceite' ? (
        <Aceite texto={!livre
          ? 'Aceite, mas a mudança só se faz quando o que está a vermelho ficar resolvido.'
          : g.length > 1
            ? 'Aceite. Falta o clube novo aceitar e a família ligar as contas de lá; depois as contas daqui ficam todas arquivadas ao mesmo tempo.'
            : 'Aceite. Falta o clube novo aceitar e a pessoa ligar a conta de lá; depois a conta daqui fica arquivada.'} />
      ) : !t.proprio && (
        <label className="flex cursor-pointer items-start gap-2 text-sm text-gray-800">
          <input type="checkbox" checked={pais} onChange={(e) => setPais(e.target.checked)} className="mt-0.5 h-4 w-4 accent-blue-600" />
          Já falei com os pais ou responsáveis.
        </label>
      )}
      <Decisao g={g} pending={pending} run={run} podeAceitar={pais && livre}
        aceitar={() => run(() => decidirMudancaClube(t.id, true, '', pais), 'Saída aceite. O hub avisa o clube novo.')} />
    </div>
  )
}

function EntradaCard({ g, podeReceber, goldPorEuro, pending, run }: { g: ClubTransfer[]; podeReceber: boolean; goldPorEuro: number; pending: boolean; run: Run }) {
  const t = g[0]
  const familia = g.length > 1
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <Cabecalho g={g} />
      {g.map((x) => {
        const v = x.valores
        return (
          <div key={x.id} className="space-y-2">
            <Pessoa t={x} mostrar={familia} />
            {v && (
              <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                <Valor nome="XP desta época" valor={nf.format(x.xp_convertido ?? 0)} nota={`${nf.format(v.xp_epoca)} no clube de origem, convertido pelo coeficiente`} />
                <Valor nome="Nível" valor={String(levelOf(totalAfter(x)))} nota={`${nf.format(totalAfter(x))} XP no total`} />
                <Valor nome="Gold" valor={nf.format(v.gold)} nota={`vale ${eur.format(x.gold_eur ?? 0)} em descontos na loja (${nf.format(goldPorEuro)} Gold = 1 €)`} />
              </dl>
            )}
            {needsAccountCheck(x) && (
              <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <p>Ligou a conta <strong>{x.conta_nome || 'sem nome'}</strong>, que não tem o mesmo nome. É a mesma pessoa que <strong>{x.nome}</strong>?</p>
                <div className="flex flex-wrap gap-2">
                  <button disabled={pending} onClick={() => run(() => confirmarContaMudanca(x.id, true), 'Conta confirmada.')}
                    className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Sim, é a mesma</button>
                  <button disabled={pending} onClick={() => run(() => confirmarContaMudanca(x.id, false), 'Conta desligada. A pessoa tem de ligar a certa no hub.')}
                    className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-gray-700 ring-1 ring-inset ring-gray-200 disabled:opacity-50">Não é</button>
                </div>
              </div>
            )}
          </div>
        )
      })}
      {t.estado === 'aceite' && !g.some(needsAccountCheck) && (
        <Aceite texto={g.every((x) => x.user_id)
          ? `Aceite, com ${familia ? 'as contas ligadas' : `a conta ${t.conta_nome || 'nova'} ligada`}. O hub entrega os pontos na próxima sincronização.`
          : familia
            ? 'Aceite. Falta o adulto criar conta neste site, criar no Perfil as contas das crianças e ligá-las no hub.'
            : 'Aceite. Falta a pessoa criar conta neste site e ligá-la no hub.'} />
      )}
      <Decisao g={g} pending={pending} run={run} podeAceitar={podeReceber}
        aceitar={() => run(() => decidirMudancaClube(t.id, true), 'Entrada aceite.')} />
    </div>
  )
}

function Valor({ nome, valor, nota }: { nome: string; valor: string; nota: string }) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <dt className="text-xs font-semibold text-gray-500">{nome}</dt>
      <dd className="text-lg font-bold text-gray-900">{valor}</dd>
      <dd className="text-xs text-gray-500">{nota}</dd>
    </div>
  )
}

const Aceite = ({ texto }: { texto: string }) => <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900">{texto}</p>

/** Aceitar e Recusar, sempre o pedido inteiro. Depois de aceite só se pode voltar atrás, enquanto a mudança não for feita. */
function Decisao({ g, podeAceitar, aceitar, pending, run }: { g: ClubTransfer[]; podeAceitar: boolean; aceitar: () => void; pending: boolean; run: Run }) {
  const t = g[0]
  const [aRecusar, setARecusar] = useState(false)
  const [motivo, setMotivo] = useState('')

  if (t.proprio) return <p className="text-sm text-gray-500">Este pedido é teu ou da tua família: tem de ser outra pessoa da coordenação a decidir.</p>

  if (aRecusar) {
    return (
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-gray-800">
          Motivo (quem pediu vai vê-lo)
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} rows={2} autoFocus
            className="mt-1 block w-full rounded-xl border px-3 py-2 text-sm font-normal" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button disabled={pending || !motivo.trim()} onClick={() => run(() => decidirMudancaClube(t.id, false, motivo), 'Pedido recusado.')}
            className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Recusar o pedido</button>
          <button disabled={pending} onClick={() => setARecusar(false)} className="rounded-xl px-4 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-100">Voltar</button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      {t.estado === 'por_decidir' && (
        <button disabled={pending || !podeAceitar} onClick={aceitar}
          className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{g.length > 1 ? 'Aceitar a família' : 'Aceitar'}</button>
      )}
      <button disabled={pending} onClick={() => setARecusar(true)}
        className="rounded-xl bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50">
        {t.estado === 'aceite' ? 'Voltar atrás e recusar' : 'Recusar'}
      </button>
    </div>
  )
}
