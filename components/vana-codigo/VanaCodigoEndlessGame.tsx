'use client';

// Modo Infinito do VanaCódigo: mensagens seguidas, cada uma num código ao acaso.
// Usa as casas, os símbolos e o teclado do desafio diário, mas cada palpite vai
// ao servidor (submitVanaCodigoEndlessGuess), que valida, grava e paga o XP.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Flame, Infinity as InfinityIcon, Target, Trophy, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { CODE_LABELS, encodeLetter } from '@/utils/vana-codigo/codecs';
import {
  VANA_CODIGO_ENDLESS_MAX_ATTEMPTS,
  codigoLockedIndices,
  endlessRewardLabel,
  type EndlessSetting,
} from '@/utils/endless';
import { startVanaCodigoEndlessRound, submitVanaCodigoEndlessGuess } from '@/lib/actions/vana-codigo-endless';
import type { CodigoRoundView } from '@/lib/vana-codigo-server';
import type { EndlessStatsView } from '@/lib/endless-server';
import SemaphoreChar from './SemaphoreChar';
import CodeReference from './CodeReference';
import './VanaCodigo.css';

const KEYS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'DELETE'],
];

const WRONG_FLASH_MS = 900;
const CELEBRATE_DELAY_MS = 70;
const CELEBRATE_DURATION_MS = 500;

type Reward = { xp: number; todayXp: number; cap: number; capped: boolean };

interface Props {
  initialRound: CodigoRoundView | null;
  initialStats: EndlessStatsView;
  initialTodayXp: number;
  setting: EndlessSetting;
}

export default function VanaCodigoEndlessGame({ initialRound, initialStats, initialTodayXp, setting }: Props) {
  const [round, setRound] = useState<CodigoRoundView | null>(initialRound);
  const [stats, setStats] = useState(initialStats);
  const [todayXp, setTodayXp] = useState(initialTodayXp);
  const [lastReward, setLastReward] = useState<Reward | null>(null);
  const [starting, setStarting] = useState(false);

  const rewardsOn = setting.enabled && setting.xp_per_win > 0 && setting.daily_cap_xp > 0;

  const startRound = useCallback(async () => {
    setStarting(true);
    try {
      const res = await startVanaCodigoEndlessRound();
      if (res.error || !res.round) {
        toast.error(res.error || 'Não foi possível começar a ronda.');
        return;
      }
      setLastReward(null);
      setRound(res.round);
    } catch {
      toast.error('Não foi possível começar a ronda.');
    } finally {
      setStarting(false);
    }
  }, []);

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
          <Target className="h-4 w-4" /> {stats.wins}/{stats.rounds} decifradas ({Math.round((stats.wins / stats.rounds) * 100)}%)
        </span>
      )}
      {rewardsOn && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">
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
          <h1 className="mt-3 text-3xl font-black text-slate-800">VanaCódigo Infinito</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Mensagens seguidas, cada uma num código diferente: Morse, Semáforo e cifras. 5 tentativas cada.
          </p>
          <p className="mt-2 text-xs font-bold text-slate-400">{endlessRewardLabel(setting)}</p>
        </div>
        {statsBar}
        <button
          type="button"
          onClick={startRound}
          disabled={starting}
          className="w-full rounded-2xl bg-slate-900 py-4 font-bold text-white shadow-lg transition-all hover:bg-slate-800 active:scale-95 disabled:opacity-60"
        >
          {starting ? 'A preparar a mensagem…' : 'COMEÇAR'}
        </button>
      </div>
    );
  }

  return (
    <RoundBoard
      key={round.id}
      initialRound={round}
      statsBar={statsBar}
      stats={stats}
      rewardsOn={rewardsOn}
      dailyCap={setting.daily_cap_xp}
      todayXp={todayXp}
      lastReward={lastReward}
      starting={starting}
      onNext={startRound}
      onFinished={(nextStats, reward) => {
        if (nextStats) setStats(nextStats);
        if (reward) {
          setLastReward(reward);
          setTodayXp(reward.todayXp);
        }
      }}
    />
  );
}

/** Uma ronda: o estado do palpite recomeça a cada ronda nova (key = id da ronda). */
function RoundBoard({
  initialRound,
  statsBar,
  stats,
  rewardsOn,
  dailyCap,
  todayXp,
  lastReward,
  starting,
  onNext,
  onFinished,
}: {
  initialRound: CodigoRoundView;
  statsBar: React.ReactNode;
  stats: EndlessStatsView;
  rewardsOn: boolean;
  dailyCap: number;
  todayXp: number;
  lastReward: Reward | null;
  starting: boolean;
  onNext: () => void;
  onFinished: (stats: EndlessStatsView | undefined, reward: Reward | undefined) => void;
}) {
  const [round, setRound] = useState(initialRound);
  const [message, setMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [wrongIndices, setWrongIndices] = useState<number[]>([]);
  const [isCelebrating, setIsCelebrating] = useState(false);
  const [showOverlay, setShowOverlay] = useState(initialRound.status !== 'playing');

  const secret = round.secretText;
  const totalLetters = secret.length;
  const finished = round.status !== 'playing';
  const won = round.status === 'won';

  const lockedIndices = useMemo(() => codigoLockedIndices(secret, round.attempts), [secret, round.attempts]);
  const revealedSet = useMemo(() => new Set(round.revealedIndices), [round.revealedIndices]);
  const isEditable = useCallback((i: number) => !lockedIndices.has(i) && !revealedSet.has(i), [lockedIndices, revealedSet]);

  const [currentGuess, setCurrentGuess] = useState<string[]>(() => Array(totalLetters).fill(''));
  const [cursorPos, setCursorPos] = useState(0);

  const activeCursor = useMemo(() => {
    if (isEditable(cursorPos)) return cursorPos;
    for (let i = 0; i < totalLetters; i++) if (isEditable(i)) return i;
    return cursorPos;
  }, [cursorPos, isEditable, totalLetters]);

  const blocked = finished || isLoading || isCelebrating;

  const showMessage = useCallback((msg: string, duration = 1800) => {
    setMessage(msg);
    setTimeout(() => setMessage(''), duration);
  }, []);

  const nextEditable = useCallback((from: number): number => {
    for (let i = from; i < totalLetters; i++) if (isEditable(i)) return i;
    return from - 1 >= 0 ? from - 1 : 0;
  }, [totalLetters, isEditable]);

  const prevEditable = useCallback((from: number): number => {
    for (let i = from; i >= 0; i--) if (isEditable(i)) return i;
    return -1;
  }, [isEditable]);

  const onKey = useCallback((key: string) => {
    if (blocked) return;
    const char = key.toUpperCase();
    if (!/^[A-Z]$/.test(char) || !isEditable(activeCursor)) return;
    setCurrentGuess((prev) => prev.map((c, i) => (i === activeCursor ? char : c)));
    const after = nextEditable(activeCursor + 1);
    setCursorPos(after > activeCursor ? after : activeCursor);
  }, [blocked, activeCursor, isEditable, nextEditable]);

  const onDelete = useCallback(() => {
    if (blocked) return;
    if (isEditable(activeCursor) && currentGuess[activeCursor]) {
      setCurrentGuess((prev) => prev.map((c, i) => (i === activeCursor ? '' : c)));
    } else {
      const prevPos = prevEditable(activeCursor - 1);
      if (prevPos >= 0) {
        setCursorPos(prevPos);
        setCurrentGuess((prev) => prev.map((c, i) => (i === prevPos ? '' : c)));
      }
    }
  }, [blocked, currentGuess, activeCursor, isEditable, prevEditable]);

  const onEnter = useCallback(async () => {
    if (blocked) return;
    const fullGuess = secret.split('').map((letter, i) => (isEditable(i) ? currentGuess[i] || '' : letter));
    if (fullGuess.some((c) => !c)) {
      showMessage('Mensagem incompleta');
      return;
    }

    setIsLoading(true);
    try {
      const guessString = fullGuess.join('');
      const res = await submitVanaCodigoEndlessGuess(round.id, guessString);
      if (res.error || !res.round) {
        toast.error(res.error || 'Não foi possível guardar o palpite.');
        return;
      }
      const next = res.round;
      setRound(next);

      if (next.status === 'won') {
        setIsCelebrating(true);
        const totalCelebrateMs = (totalLetters - 1) * CELEBRATE_DELAY_MS + CELEBRATE_DURATION_MS + 200;
        setTimeout(() => {
          setIsCelebrating(false);
          onFinished(res.stats, res.reward);
          setShowOverlay(true);
        }, totalCelebrateMs);
      } else {
        const wrong: number[] = [];
        for (let i = 0; i < totalLetters; i++) if (guessString[i] !== secret[i]) wrong.push(i);
        setWrongIndices(wrong);
        setTimeout(() => {
          setWrongIndices([]);
          setCurrentGuess((prev) => prev.map((c, i) => (wrong.includes(i) ? '' : c)));
          if (next.status === 'lost') {
            onFinished(res.stats, res.reward);
            setShowOverlay(true);
          } else {
            showMessage(VANA_CODIGO_ENDLESS_MAX_ATTEMPTS - next.attempts.length === 1 ? 'Última tentativa!' : 'Tenta outra vez');
          }
        }, WRONG_FLASH_MS);
      }
    } catch {
      toast.error('Não foi possível guardar o palpite.');
    } finally {
      setIsLoading(false);
    }
  }, [blocked, secret, isEditable, currentGuess, round.id, totalLetters, onFinished, showMessage]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (showOverlay) {
        if (e.key === 'Enter' && !starting) onNext();
        return;
      }
      if (e.key === 'Enter') onEnter();
      else if (e.key === 'Backspace') onDelete();
      else if (e.key === 'ArrowLeft') {
        const prev = prevEditable(activeCursor - 1);
        if (prev >= 0) setCursorPos(prev);
      } else if (e.key === 'ArrowRight') {
        const next = nextEditable(activeCursor + 1);
        if (next > activeCursor) setCursorPos(next);
      } else onKey(e.key);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onEnter, onDelete, onKey, prevEditable, nextEditable, activeCursor, showOverlay, starting, onNext]);

  const renderCell = (letter: string, index: number) => {
    const locked = lockedIndices.has(index);
    const revealed = revealedSet.has(index);
    const wrong = wrongIndices.includes(index);
    const value = locked || revealed || finished ? letter : currentGuess[index];

    let className = 'vanacodigo-cell';
    if (locked || won) className += ' locked';
    else if (revealed) className += ' hint';
    else if (wrong) className += ' wrong';
    else if (value) className += ' filled';
    if (!finished && !locked && !revealed && index === activeCursor) className += ' cursor';
    if (isCelebrating) className += ' celebrate';

    return (
      <div
        key={index}
        className={className}
        style={isCelebrating ? ({ '--celebrate-delay': `${index * CELEBRATE_DELAY_MS}ms` } as React.CSSProperties) : undefined}
        onClick={() => { if (!blocked && isEditable(index)) setCursorPos(index); }}
      >
        {wrong ? currentGuess[index] : value}
      </div>
    );
  };

  const renderSymbol = (letter: string) => {
    if (round.codeType === 'semaforo') {
      return <SemaphoreChar letter={letter} size={44} className="vanacodigo-semaphore" />;
    }
    const symbolClass = round.codeType === 'morse' ? 'morse' : round.codeType === 'numeros' ? 'numeros' : 'cifra';
    return <span className={`vanacodigo-symbol ${symbolClass}`}>{encodeLetter(letter, round.codeType)}</span>;
  };

  const capReached = rewardsOn && todayXp >= dailyCap;

  return (
    <div className="vanacodigo-container relative">
      <div className="vanacodigo-header relative flex w-full flex-col items-center justify-center gap-2 min-h-[40px]">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className="vanacodigo-mode-badge">VANACÓDIGO — INFINITO ∞</span>
          <span className="vanacodigo-code-badge">{CODE_LABELS[round.codeType]}</span>
        </div>
        {statsBar}
        {message && <div className="vanacodigo-message mt-2">{message}</div>}
      </div>

      <div className="vanacodigo-attempts" title={`${VANA_CODIGO_ENDLESS_MAX_ATTEMPTS - round.attempts.length} tentativas restantes`}>
        {Array.from({ length: VANA_CODIGO_ENDLESS_MAX_ATTEMPTS }).map((_, i) => (
          <div key={i} className={`vanacodigo-attempt-dot ${i < round.attempts.length ? 'used' : ''}`} />
        ))}
      </div>

      <div className="vanacodigo-board" style={{ '--vc-letters': totalLetters } as React.CSSProperties}>
        <div className="vanacodigo-word">
          {secret.split('').map((letter, index) => (
            <div key={index} className="vanacodigo-letter-col">
              {renderSymbol(letter)}
              {renderCell(letter, index)}
            </div>
          ))}
        </div>
      </div>

      <CodeReference codeType={round.codeType} />

      <div className="vanacodigo-keyboard">
        {KEYS.map((row, i) => (
          <div key={i} className="keyboard-row">
            {row.map((key) => {
              const isWide = key === 'ENTER' || key === 'DELETE';
              return (
                <button
                  key={key}
                  className={`vanacodigo-key${isWide ? ' wide' : ''}`}
                  onClick={() => {
                    if (key === 'ENTER') onEnter();
                    else if (key === 'DELETE') onDelete();
                    else onKey(key);
                  }}
                >
                  {key === 'DELETE' ? '⌫' : key}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {showOverlay && (
        <div className="vanacodigo-victory-overlay">
          <div className="vanacodigo-victory-card">
            <div style={{ fontSize: '3rem', lineHeight: 1 }}>{won ? '🔥' : '😔'}</div>
            <div>
              <p className="vanacodigo-victory-title">{won ? 'DECIFRADO!' : 'FIM DA SEQUÊNCIA'}</p>
              <p className="vanacodigo-victory-subtitle">
                {won
                  ? `Sequência de ${stats.currentStreak}. Recorde: ${stats.bestStreak}.`
                  : `A mensagem era esta. O teu recorde é ${stats.bestStreak}.`}
              </p>
            </div>

            <span className="vanacodigo-victory-word-chip">{secret}</span>

            {won && rewardsOn && (
              <p className="text-sm font-bold text-emerald-700">
                {lastReward && lastReward.xp > 0
                  ? `+${lastReward.xp} XP (${Math.min(todayXp, dailyCap)}/${dailyCap} hoje)`
                  : capReached
                    ? `Já ganhaste os ${dailyCap} XP de hoje. Agora é pelo recorde!`
                    : 'Sem XP nesta ronda.'}
              </p>
            )}

            <button className="vanacodigo-victory-btn" onClick={onNext} disabled={starting}>
              {starting ? 'A preparar…' : won ? 'Próxima mensagem ▶' : 'Nova sequência ▶'}
            </button>
            <Link href="/jogos/vana-codigo" className="vanacodigo-victory-btn secondary text-center">
              Voltar ao Posto
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
