'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, CheckCircle2, Eye, EyeOff, Loader2, MailCheck, UsersRound } from 'lucide-react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { GenderChoice } from '@/components/profile/GenderChoice'
import { createParentAccount, sendParentAccountCode } from '@/lib/actions/parent-account'
import { PARENT_PASSWORD_MIN, checkParentForm, type ParentAccountForm } from '@/utils/parent-account'
import { createClient } from '@/utils/supabase/client'

const RESEND_COOLDOWN = 60
const EMPTY: ParentAccountForm = { fullName: '', birthDate: '', gender: null, password: '', childEmail: '' }
const inputClass = 'h-12 rounded-xl border-stone-200 bg-stone-50 px-4 text-base focus-visible:border-yellow-400 focus-visible:ring-yellow-400/40'
const mainButton = 'flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-yellow-400 px-5 py-3 font-extrabold text-blue-950 transition-colors hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-60'
const quietButton = 'min-h-12 cursor-pointer rounded-2xl px-5 py-3 font-bold text-stone-600 ring-1 ring-inset ring-stone-200 transition-colors hover:bg-stone-50 disabled:opacity-60'

/**
 * Cartão do Painel da criança que se registou com o email do pai ou da mãe (aparece a pedido da
 * coordenação): o adulto cria aqui a conta dele e o email passa para ela.
 *
 * Fica sempre montado, mesmo sem pedido (`email` null): ao criar a conta o pedido desaparece e o
 * Painel volta a ser desenhado, mas a mensagem final tem de continuar no ecrã.
 */
export function ParentAccountCard({ email: requestedEmail, childName, displayClass }: { email: string | null; childName: string; displayClass: string }) {
  const router = useRouter()
  const [step, setStep] = useState<'closed' | 'form' | 'code' | 'done'>('closed')
  // Guardado ao abrir: depois de criada a conta, o email já não é o desta sessão.
  const [email, setEmail] = useState('')
  const [form, setForm] = useState<ParentAccountForm>(EMPTY)
  const [showPassword, setShowPassword] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  if (!requestedEmail && step !== 'done') return null

  const child = childName.split(' ')[0]
  const set = (patch: Partial<ParentAccountForm>) => setForm((f) => ({ ...f, ...patch }))

  const sendCode = async () => {
    const checked = checkParentForm(form, email)
    if (checked.error !== undefined) {
      toast.error(checked.error)
      return
    }
    setBusy(true)
    try {
      const r = await sendParentAccountCode(form)
      if (r.error) {
        toast.error(r.error)
        return
      }
      setCode('')
      setStep('code')
      setCooldown(RESEND_COOLDOWN)
      toast.success('Código enviado.')
    } catch {
      toast.error('Não foi possível enviar o código. Tenta novamente.')
    } finally {
      setBusy(false)
    }
  }

  const create = async () => {
    setBusy(true)
    try {
      const r = await createParentAccount(form, code)
      if (r.error) {
        toast.error(r.error)
        if (r.codeUsed) {
          setCode('')
          setStep('form')
        }
        return
      }
      setStep('done')
    } catch {
      toast.error('Não foi possível confirmar. Recarrega a página antes de tentar outra vez.')
    } finally {
      setBusy(false)
    }
  }

  const enterAsParent = async () => {
    setBusy(true)
    const { error } = await createClient().auth.signInWithPassword({ email, password: form.password })
    if (error) {
      setBusy(false)
      toast.error('Não foi possível entrar. Sai da conta e entra com o teu email.')
      return
    }
    window.location.assign('/')
  }

  const stay = () => {
    setForm(EMPTY)
    setCode('')
    setStep('closed')
    router.refresh()
  }

  return (
    <section id="conta-pai-mae" className="scroll-mt-24 rounded-[1.75rem] bg-white p-5 shadow-md shadow-blue-950/5 ring-1 ring-yellow-300 sm:p-7">
      <div className="flex items-start gap-4">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-md ${step === 'done' ? 'bg-emerald-500 text-white' : 'bg-yellow-400 text-blue-950'}`}>
          {step === 'done' ? <CheckCircle2 className="h-6 w-6" /> : <UsersRound className="h-6 w-6" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`${displayClass} text-2xl font-extrabold leading-tight text-blue-950`}>
            {step === 'done' ? 'Conta criada!' : 'Conta para o pai ou a mãe'}
          </h2>
          {step === 'closed' && (
            <p className="mt-1 text-stone-600">
              A conta de {child} usa o email <b className="break-all text-blue-950">{requestedEmail}</b>. Se é o teu, pai ou mãe, cria aqui a tua conta com ele. {child} não perde nada.
            </p>
          )}
        </div>
      </div>

      {step === 'closed' && (
        <button type="button" onClick={() => { setEmail(requestedEmail ?? ''); setStep('form') }} className={`${mainButton} mt-5 sm:w-auto`}>
          Criar a minha conta <ArrowRight className="h-5 w-5" />
        </button>
      )}

      {step === 'form' && (
        <form className="mt-5 space-y-5" onSubmit={(e) => { e.preventDefault(); sendCode() }}>
          <ul className="list-disc space-y-1 rounded-2xl bg-stone-50 py-3 pl-8 pr-4 text-sm text-stone-600">
            <li>O email <b className="break-all text-blue-950">{email}</b> passa a ser da tua conta.</li>
            <li>{child} fica na tua família, com o mesmo XP, Gold e histórico.</li>
            <li>Entras na conta de {child} a partir da tua, no menu da fotografia.</li>
          </ul>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="parent-name" className="text-sm font-bold text-blue-950">O teu nome (pai ou mãe)</Label>
              <Input id="parent-name" autoComplete="name" required maxLength={100} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="parent-birth" className="text-sm font-bold text-blue-950">A tua data de nascimento</Label>
              <Input id="parent-birth" type="date" autoComplete="bday" required value={form.birthDate} onChange={(e) => set({ birthDate: e.target.value })} className={inputClass} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-sm font-bold text-blue-950">Sexo</Label>
            <GenderChoice name="parent-gender" value={form.gender} onChange={(gender) => set({ gender })} disabled={busy} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="parent-password" className="text-sm font-bold text-blue-950">Uma palavra-passe para ti</Label>
            <div className="relative">
              <Input
                id="parent-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={PARENT_PASSWORD_MIN}
                value={form.password}
                onChange={(e) => set({ password: e.target.value })}
                className={`${inputClass} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Esconder palavra-passe' : 'Mostrar palavra-passe'}
                className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-stone-400 hover:text-blue-950"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
            <p className="text-xs text-stone-500">Mínimo de {PARENT_PASSWORD_MIN} caracteres. Escolhe uma diferente da de {child}.</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="child-email" className="text-sm font-bold text-blue-950">
              Email de {child} <span className="font-medium text-stone-400">(opcional)</span>
            </Label>
            <Input id="child-email" type="email" autoComplete="off" value={form.childEmail} onChange={(e) => set({ childEmail: e.target.value })} className={inputClass} />
            <p className="text-xs text-stone-500">
              Com email, {child} continua a entrar sem ajuda, com a palavra-passe de sempre. Sem email, entra a partir da tua conta; podes dar-lhe um mais tarde, no teu perfil.
            </p>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button type="button" disabled={busy} onClick={() => setStep('closed')} className={quietButton}>Agora não</button>
            <button type="submit" disabled={busy || cooldown > 0} className={mainButton}>
              {busy ? <><Loader2 className="h-5 w-5 animate-spin" /> A enviar...</> : cooldown > 0 ? `Novo código em ${cooldown} s` : 'Enviar código para o meu email'}
            </button>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); create() }}>
          <p className="flex items-start gap-3 rounded-2xl bg-blue-50 p-4 text-sm text-blue-950">
            <MailCheck className="h-5 w-5 shrink-0" />
            <span>Enviámos um código para <b className="break-all">{email}</b>. O email chama-se «código de verificação». Se não o vires, espreita o spam.</span>
          </p>
          {form.childEmail.trim() && (
            <p className="text-sm text-stone-600">{child} passa a entrar com <b className="break-all text-blue-950">{form.childEmail.trim().toLowerCase()}</b>. Confirma se está bem escrito.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="parent-code" className="text-sm font-bold text-blue-950">Código</Label>
            <Input
              id="parent-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              className={`${inputClass} text-center font-mono text-2xl tracking-[0.3em]`}
            />
            <button type="button" onClick={sendCode} disabled={busy || cooldown > 0} className="cursor-pointer text-sm font-bold text-blue-700 hover:underline disabled:cursor-default disabled:text-stone-400 disabled:no-underline">
              {cooldown > 0 ? `Reenviar em ${cooldown} s` : 'Reenviar código'}
            </button>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button type="button" disabled={busy} onClick={() => setStep('form')} className={quietButton}>Voltar</button>
            <button type="submit" disabled={busy || !/^\d{6,8}$/.test(code)} className={mainButton}>
              {busy ? <><Loader2 className="h-5 w-5 animate-spin" /> A criar a conta...</> : 'Criar a minha conta'}
            </button>
          </div>
        </form>
      )}

      {step === 'done' && (
        <div className="mt-4 space-y-4">
          <p className="text-stone-600">
            Já podes entrar com <b className="break-all text-blue-950">{email}</b> e a tua palavra-passe nova. A conta de {child} continua aberta neste aparelho
            {form.childEmail.trim() ? ', e agora entra com o email que escolheste.' : '. Se sair, entras tu com a tua conta e mudas para a de ' + child + ' no menu da fotografia.'}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={busy} onClick={enterAsParent} className={mainButton}>
              {busy ? <><Loader2 className="h-5 w-5 animate-spin" /> A entrar...</> : 'Entrar na minha conta'}
            </button>
            <button type="button" disabled={busy} onClick={stay} className={`${quietButton} sm:whitespace-nowrap`}>Ficar na conta de {child}</button>
          </div>
        </div>
      )}
    </section>
  )
}
