import Link from 'next/link';
import { Flame, Infinity as InfinityIcon, Lock, Trophy, Zap } from 'lucide-react';
import { endlessRewardLabel, type EndlessSetting } from '@/utils/endless';
import type { EndlessStatsView } from '@/lib/endless-server';

/** Lista "Solo, Mix e Plex". */
function joinModes(modes: string[], modeNames: Record<string, string>): string {
  const names = modes.map((m) => modeNames[m] ?? m);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/**
 * Cartão do modo Infinito na página de um jogo diário, por baixo dos modos do dia.
 * Fechado até os desafios de hoje estarem jogados (ganhos ou perdidos).
 */
export default function EndlessModeCard({
  href,
  blurb,
  modeNames,
  unlocked,
  missing,
  setting,
  stats,
  todayXp,
  hasActiveRound,
}: {
  /** Página do Infinito (ex.: /jogos/vantur/infinito). */
  href: string;
  /** Frase do cartão quando está aberto. */
  blurb: string;
  /** Nomes dos modos do dia, para dizer quais faltam. */
  modeNames: Record<string, string>;
  unlocked: boolean;
  missing: string[];
  setting: EndlessSetting;
  stats: EndlessStatsView;
  todayXp: number;
  hasActiveRound: boolean;
}) {
  const rewardsOn = setting.xp_per_win > 0 && setting.daily_cap_xp > 0;

  return (
    <div
      className={`w-full max-w-6xl rounded-[2.5rem] p-6 sm:p-8 flex flex-col sm:flex-row items-center gap-6 text-center sm:text-left transition-all ${
        unlocked
          ? 'bg-slate-900 text-white shadow-xl hover:-translate-y-1'
          : 'bg-white text-slate-800 border border-dashed border-slate-300'
      }`}
    >
      <div
        className={`flex h-20 w-20 flex-shrink-0 items-center justify-center rounded-3xl ${
          unlocked ? 'bg-white/10' : 'bg-slate-100'
        }`}
      >
        {unlocked ? (
          <InfinityIcon className="h-10 w-10 text-amber-400" />
        ) : (
          <Lock className="h-9 w-9 text-slate-400" />
        )}
      </div>

      <div className="flex-1 space-y-2">
        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
          <h3 className="text-2xl font-black">Infinito ∞</h3>
          <span className="rounded-full bg-amber-400 px-3 py-0.5 text-xs font-black uppercase tracking-wider text-slate-900">
            Só para experts
          </span>
        </div>
        <p className={`text-sm leading-relaxed ${unlocked ? 'text-slate-300' : 'text-slate-500'}`}>
          {unlocked
            ? blurb
            : `Desbloqueia quando jogares os desafios de hoje. Falta${missing.length === 1 ? '' : 'm'}: ${joinModes(missing, modeNames)}.`}
        </p>
        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs font-bold">
          <span className="text-slate-400">{endlessRewardLabel(setting)}</span>
          {(stats.bestStreak > 0 || stats.currentStreak > 0) && (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2.5 py-0.5 text-orange-500">
                <Flame className="h-3.5 w-3.5" /> {stats.currentStreak}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-amber-500">
                <Trophy className="h-3.5 w-3.5" /> Recorde {stats.bestStreak}
              </span>
            </>
          )}
          {unlocked && rewardsOn && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-blue-400">
              <Zap className="h-3.5 w-3.5" /> {Math.min(todayXp, setting.daily_cap_xp)}/{setting.daily_cap_xp} XP hoje
            </span>
          )}
        </div>
      </div>

      {unlocked ? (
        <Link
          href={href}
          className="w-full sm:w-auto flex-shrink-0 rounded-2xl bg-amber-400 px-8 py-4 text-center font-bold text-slate-900 shadow-lg transition-all hover:bg-amber-300 active:scale-95"
        >
          {hasActiveRound ? 'CONTINUAR' : 'JOGAR'}
        </Link>
      ) : (
        <div className="w-full sm:w-auto flex-shrink-0 rounded-2xl bg-slate-100 px-8 py-4 text-center font-bold text-slate-400 cursor-not-allowed">
          BLOQUEADO
        </div>
      )}
    </div>
  );
}
