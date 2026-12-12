import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { createClient } from '@/utils/supabase/server';
import { Navbar } from '@/components/layout/Navbar';
import VanaCodigoEndlessGame from '@/components/vana-codigo/VanaCodigoEndlessGame';
import { getVanaCodigoEndlessState } from '@/lib/vana-codigo-server';

// Modo Infinito do VanaCódigo. Só abre depois dos três desafios de hoje; senão
// volta à página do VanaCódigo, onde o cartão diz o que falta.
export default async function VanaCodigoEndlessPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login?next=/jogos/vana-codigo/infinito');

  const [{ data: profile }, state] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).single(),
    getVanaCodigoEndlessState(supabase, user.id),
  ]);

  if (!state.setting.enabled || !state.unlocked) redirect('/jogos/vana-codigo');

  return (
    <div className="min-h-screen bg-stone-50">
      <Navbar user={user} profile={profile} />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Link href="/jogos/vana-codigo" className="inline-flex items-center gap-2 text-gray-500 hover:text-emerald-600 mb-8 font-medium transition-colors group">
          <ChevronLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" /> Voltar ao VanaCódigo
        </Link>

        <VanaCodigoEndlessGame
          initialRound={state.activeRound}
          initialStats={state.stats}
          initialTodayXp={state.todayXp}
          setting={state.setting}
        />
      </main>
    </div>
  );
}
