import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import ProfileSettings from './ProfileSettings'
import { getMyClubFamily } from '@/lib/actions/club-families'
import { listMyAppLocalPcs } from '@/lib/app-local/accounts'
import { hubLigado } from '@/lib/hub-ligado'
import { isOpenTransfer, type MyTransfer } from '@/utils/club-transfer'

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ familia?: string }> }) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single()

  if (!profile) {
    redirect('/onboarding')
  }

  const { data: purchases } = await supabase
    .from('store_purchases')
    .select(`
      id,
      product_id,
      status,
      digital_key_delivered,
      created_at,
      price_eur,
      discount_eur,
      volume_discount_percent,
      volume_discount_eur,
      amount_due_eur,
      extra_eur,
      quantity,
      gold_spent,
      paid_at,
      delivered_at,
      payment_ref,
      is_gift,
      gift_delivered,
      store_products (
        name,
        type,
        image_url,
        is_preorder
      )
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  // Insígnia "Peregrino da Promessa" (VanaTrilha): 7 estações completadas.
  const { data: trilhaProgress } = await supabase
    .from('vanatrilha_station_progress')
    .select('station')
    .eq('user_id', user.id)

  const [clubFamily, params, { data: receivedGifts }, appLocalPcs, hubOptout, { data: transfer }] = await Promise.all([
    getMyClubFamily(),
    searchParams,
    // Ofertas da Loja já entregues a este membro (supabase-migration-store-gifts.sql).
    supabase.rpc('get_my_received_gifts'),
    // PCs com a app Vana Local ligados à conta (supabase-migration-app-local-contas.sql).
    listMyAppLocalPcs(user.id, profile.role === 'coordenador'),
    // Ranking nacional (supabase-migration-hub-nacional.sql): erro = migração por correr.
    supabase.from('hub_optout').select('user_id').eq('user_id', user.id).maybeSingle(),
    // Pedido de mudança de clube (supabase-migration-hub-transferencias.sql); sem a migração vem vazio.
    supabase.rpc('hub_transferencia_minha'),
  ])
  const myTransfer = transfer as MyTransfer | null

  return <ProfileSettings 
    profile={profile} 
    user={user} 
    userEmail={user.email || ''} 
    purchases={purchases || []}
    receivedGifts={receivedGifts || []}
    appLocalPcs={appLocalPcs || []}
    hubParticipa={hubOptout.error ? null : !hubOptout.data}
    hubLigado={await hubLigado()}
    movingTo={myTransfer && isOpenTransfer(myTransfer) ? myTransfer.clube : null}
    vanaTrilhaStations={new Set((trilhaProgress || []).map((r) => r.station)).size}
    clubFamily={clubFamily}
    familyCode={params?.familia || ''}
  />
}
