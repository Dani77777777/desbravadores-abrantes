'use client';

// Modo Infinito do VANTUR: uma palavra a seguir à outra, 6 tentativas cada.
// Usa a grelha e o teclado do desafio diário, mas cada palpite vai ao servidor
// (submitVanturEndlessGuess), que valida, grava e paga o XP.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Flame, Infinity as InfinityIcon, Target, Trophy, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { normalizeText } from '@/utils/text-normalization';
import { WORD_LIST } from '@/utils/vantur-word-list';
import { VANTUR_ENDLESS_MAX_ATTEMPTS, endlessRewardLabel, type EndlessSetting } from '@/utils/endless';
import { startVanturEndlessRound, submitVanturEndlessGuess } from '@/lib/actions/vantur-endless';
import type { EndlessRoundView } from '@/lib/vantur-server';
import type { EndlessStatsView } from '@/lib/endless-server';
import WordleGrid from './WordleGrid';
import VanturKeyboard from './VanturKeyboard';
import { cleanSecretWord, computeKeyStatusesPerGrid } from './key-statuses';
import './Vantur.css';

const REVEAL_DELAY_MS = 300;
const REVEAL_DURATION_MS = 500;
const CELEBRATE_DELAY_MS = 70;
const CELEBRATE_DURATION_MS = 500;
const WORD_LENGTH = 5;

interface Props {
  initialRound: EndlessRoundView | null;
  initialStats: EndlessStatsView;
  initialTodayXp: number;
  setting: EndlessSetting;
  /** Palavras bíblicas fora do WORD_LIST (forma limpa → forma com acentos). */
  extraWords: Record<string, string>;
}

type Reward = { xp: number; todayXp: number; cap: number; capped: boolean };

const emptyGuess = () => Array(WORD_LENGTH).fill('') as string[];

export default function VanturEndlessGame({ initialRound, initialStats, initialTodayXp, setting, extraWords }: Props) {
  const [round, setRound] = useState<EndlessRoundView | null>(initialRound);
  const [stats, setStats] = useState(initialStats);
  const [todayXp, setTodayXp] = useState(initialTodayXp);
  const [lastReward, setLastReward] = useState<Reward | null>(null);
  const [currentGuess, setCurrentGuess] = useState<string[]>(emptyGuess);
  const [cursorPos, setCursorPos] = useState(0);
  const [message, setMessage] = useState('');
  const [shakeRow, setShakeRow] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [revealingAttemptIndex, setRevealingAttemptIndex] = useState<number | null>(null);
  const [celebratingInfo, setCelebratingInfo] = useState<{ attemptIdx: number; gridIdx: number } | null>(null);

  const isRevealing = revealingAttemptIndex !== null;
  const isCelebrating = celebratingInfo !== null;
  const secret = useMemo(() => (round ? cleanSecretWord(round.secretWord) : ''), [round]);
  const finished = !!round && round.status !== 'playing';
  const blocked = !round || finished || isLoading || isRevealing || isCelebrating;
  const rewardsOn = setting.enabled && setting.xp_per_win > 0 && setting.daily_cap_xp > 0;
  const capReached = rewardsOn && todayXp >= setting.daily_cap_xp;

  const showMessage = (msg: string, duration = 1800) => {
    setMessage(msg);
    setTimeout(() => setMessage(''), duration);
  };

  const shake = (msg: string) => {
    setShakeRow(true);
    showMessage(msg);
    setTimeout(() => setShakeRow(false), 500);
  };

  const keyStatusesPerGrid = useMemo(() => {
    if (!round) return [{}];
    const attempts = isRevealing ? round.attempts.slice(0, revealingAttemptIndex!) : round.attempts;
    return computeKeyStatusesPerGrid([secret], attempts);
  }, [round, secret, isRevealing, revealingAttemptIndex]);

  const startRound = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await startVanturEndlessRound();
      if (res.error || !res.round) {
        toast.error(res.error || 'Não foi possível começar a ronda.');
        return;
      }
      setRound(res.round);
      setLastReward(null);
      setCurrentGuess(emptyGuess());
      setCursorPos(0);
    } catch {
      toast.error('Não foi possível começar a ronda.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const onEnter = useCallback(async () => {
    if (blocked || !round) return;
    if (currentGuess.some((c) => !c)) return shake('Palavra incompleta');

    const clean = normalizeText(currentGuess.join(''));
    const known =
      WORD_LIST[clean] !== undefined || extraWords[clean] !== undefined || clean === normalizeText(secret);
    if (!known) return shake('Palavra não encontrada');

    setIsLoading(true);
    try {
      const res = await submitVanturEndlessGuess(round.id, clean);
      if (res.invalidWord) return shake('Palavra não encontrada');
      if (res.error || !res.round) {
        toast.error(res.error || 'Não foi possível guardar o palpite.');
        return;
      }

      const next = res.round;
      const revealIdx = next.attempts.length - 1;
      setRound(next);
      setCurrentGuess(emptyGuess());
      setCursorPos(0);
      setRevealingAttemptIndex(revealIdx);

      const totalRevealMs = (WORD_LENGTH - 1) * REVEAL_DELAY_MS + REVEAL_DURATION_MS + 150;
      setTimeout(() => {
        setRevealingAttemptIndex(null);
        if (res.stats) setStats(res.stats);
        if (res.reward) {
          setLastReward(res.reward);
          setTodayXp(res.reward.todayXp);
        }
        if (next.status === 'won') {
          setCelebratingInfo({ attemptIdx: revealIdx, gridIdx: 0 });
          const totalCelebrateMs = (WORD_LENGTH - 1) * CELEBRATE_DELAY_MS + CELEBRATE_DURATION_MS + 100;
          setTimeout(() => setCelebratingInfo(null), totalCelebrateMs);
        }
      }, totalRevealMs);
    } catch {
      toast.error('Não foi possível guardar o palpite.');
    } finally {
      setIsLoading(false);
    }
  }, [blocked, round, currentGuess, extraWords, secret]);

  const onDelete = useCallback(() => {
    if (blocked) return;
    if (currentGuess[cursorPos]) {
      setCurrentGuess((prev) => prev.map((c, i) => (i === cursorPos ? '' : c)));
    } else if (cursorPos > 0) {
      const newPos = cursorPos - 1;
      setCursorPos(newPos);
      setCurrentGuess((prev) => prev.map((c, i) => (i === newPos ? '' : c)));
    }
  }, [blocked, currentGuess, cursorPos]);

  const onKey = useCallback((key: string) => {
    if (blocked) return;
    const char = key.toLowerCase();
    if (/^[a-zç]$/.test(char)) {
      setCurrentGuess((prev) => prev.map((c, i) => (i === cursorPos ? char.toUpperCase() : c)));
      setCursorPos((p) => Math.min(p + 1, WORD_LENGTH - 1));
    }
  }, [blocked, cursorPos]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (finished && e.key === 'Enter' && !isRevealing && !isCelebrating && !isLoading) {
        startRound();
        return;
      }
      if (e.key === 'Enter') onEnter();
      else if (e.key === 'Backspace') onDelete();
      else if (e.key === 'ArrowLeft') setCursorPos((p) => Math.max(p - 1, 0));
      else if (e.key === 'ArrowRight') setCursorPos((p) => Math.min(p + 1, WORD_LENGTH - 1));
      else onKey(e.key);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onEnter, onDelete, onKey, finished, isRevealing, isCelebrating, isLoading, startRound]);

  const statsBar = (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm font-bold">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-orange-700">
        <Flame className="h-4 w-4" /> {stats.currentStreak} seguida{stats.currentStreak === 1 ? '' : 's'}
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-amber-700">
        <Trophy className="h-4 w-4" /> Recorde {stats.bestStreak}
      </span>
      {stats.rounds > 0 && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-slate-600">
          <Target className="h-4 w-4" /> {stats.wins}/{stats.rounds} ganhas ({Math.round((stats.wins / stats.rounds) * 100)}%)
        </span>
      )}
      {rewardsOn && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-blue-700">
          <Zap className="h-4 w-4" /> {Math.min(todayXp, setting.daily_cap_xp)}/{setting.daily_cap_xp} XP hoje
        </span>
      )}
    </div>
  );

  if (!round) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-6 rounded-[2.5rem] border border-slate-100 bg-white p-8 text-center shadow-sm">
        <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-slate-900">
          <InfinityIcon className="h-12 w-12 text-amber-400" />
        </div>
        <div>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-black uppercase tracking-wider text-amber-800">
            Só para experts
          </span>
          <h1 className="mt-3 text-3xl font-black text-slate-800">VANTUR Infinito</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Uma palavra a seguir à outra, 6 tentativas cada. Até onde vai a tua sequência?
          </p>
          <p className="mt-2 text-xs font-bold text-slate-400">{endlessRewardLabel(setting)}</p>
        </div>
        {statsBar}
        <button
          type="button"
          onClick={startRound}
          disabled={isLoading}
          className="w-full rounded-2xl bg-slate-900 py-4 font-bold text-white shadow-lg transition-all hover:bg-slate-800 active:scale-95 disabled:opacity-60"
        >
          {isLoading ? 'A sortear…' : 'COMEÇAR'}
        </button>
      </div>
    );
  }

  const won = round.status === 'won';
  const gridDone = finished;

  return (
    <div className="vantur-container relative">
      <div className="vantur-header relative flex w-full flex-col items-center justify-center gap-2 min-h-[40px]">
        <span className="vantur-mode-badge">VANTUR — INFINITO ∞</span>
        {statsBar}
        {message && <div className="vantur-message mt-2">{message}</div>}
      </div>

      <div className="vantur-grids-container mode-solo">
        <WordleGrid
          secretWord={secret}
          attempts={round.attempts}
          currentGuess={gridDone ? emptyGuess() : currentGuess}
          cursorPos={cursorPos}
          onCellClick={(pos) => { if (!blocked) setCursorPos(pos); }}
          isCompleted={won}
          isDone={gridDone}
          maxAttempts={VANTUR_ENDLESS_MAX_ATTEMPTS}
          shakeCurrentRow={shakeRow && !gridDone}
          revealingAttemptIndex={revealingAttemptIndex}
          celebratingInfo={celebratingInfo}
          gridIndex={0}
        />
      </div>

      <VanturKeyboard onKey={onKey} onEnter={onEnter} onDelete={onDelete} keyStatusesPerGrid={keyStatusesPerGrid} />

      {finished && !isRevealing && !isCelebrating && (
        <div className="vantur-victory-overlay">
          <div className="vantur-victory-card">
            <div style={{ fontSize: '3rem', lineHeight: 1 }}>{won ? '🔥' : '😔'}</div>
            <div>
              <p className="vantur-victory-title">{won ? 'CERTO!' : 'FIM DA SEQUÊNCIA'}</p>
              <p className="vantur-victory-subtitle">
                {won
                  ? `Sequência de ${stats.currentStreak}. Recorde: ${stats.bestStreak}.`
                  : `A palavra era esta. O teu recorde é ${stats.bestStreak}.`}
              </p>
            </div>

            <div className="vantur-victory-words">
              <span className="vantur-victory-word-chip">{secret}</span>
            </div>

            {won && rewardsOn && (
              <p className="text-sm font-bold text-blue-700">
                {lastReward && lastReward.xp > 0
                  ? `+${lastReward.xp} XP (${Math.min(todayXp, setting.daily_cap_xp)}/${setting.daily_cap_xp} hoje)`
                  : capReached
                    ? `Já ganhaste os ${setting.daily_cap_xp} XP de hoje. Agora é pelo recorde!`
                    : 'Sem XP nesta ronda.'}
              </p>
            )}

            <button className="vantur-victory-btn" onClick={startRound} disabled={isLoading}>
              {isLoading ? 'A sortear…' : won ? 'Próxima palavra ▶' : 'Nova sequência ▶'}
            </button>
            <Link href="/jogos/vantur" className="vantur-victory-btn secondary text-center">
              Voltar ao VANTUR
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
