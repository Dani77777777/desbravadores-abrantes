import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { Navbar } from '@/components/layout/Navbar'
import { FestividadesClient, type MembroDoMosaico } from '@/components/festividades/FestividadesClient'
import { FESTIVIDADES, anoDaFestividade, festividadeSeguinte, type FestividadeId } from '@/components/festividades/epoca'
import { effectiveRole } from '@/utils/permissions'
import { activeMembers } from '@/utils/club-transfer'
import { isHiddenFromRanking } from '@/utils/ranking'

export default async function FestividadesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/admin/ferramentas/festividades')

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single()
  const role = effectiveRole(profile)
  // Os dirigentes também veem o separador Ferramentas, mas esta é só da coordenação.
  if (role !== 'coordenador') redirect(role === 'dirigente' ? '/admin?tab=tools' : '/')

  const { data: membros } = await supabase.from('profiles').select('id, full_name, avatar_url, section, role').order('full_name')

  // As datas calculam-se aqui, para o servidor e o browser não discordarem à meia-noite.
  const agora = new Date()
  const anos = Object.fromEntries(FESTIVIDADES.map((f) => [f.id, anoDaFestividade(f, agora)])) as Record<FestividadeId, number>

  return (
    <div className="min-h-screen bg-stone-50">
      <Navbar user={user} profile={profile} />
      <FestividadesClient
        membros={(activeMembers(membros) as MembroDoMosaico[]).filter((m) => !isHiddenFromRanking(m.full_name))}
        inicial={festividadeSeguinte(agora).id}
        anos={anos}
      />
    </div>
  )
}
