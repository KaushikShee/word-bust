import { LEVELS } from './config';

const KEY = 'wordbust.progress.v1';

export interface Progress {
  /** Highest unlocked level id (1-based). */
  unlocked: number;
  stars: number[];
  best: number[];
  /** Best words-per-minute per level. */
  wpm: number[];
  /** BLACKOUT has been cleared at least once: endless is open and the finale has played. */
  finished: boolean;
  endlessBest: number;
  endlessWave: number;
  /** Most words broken in one sprint, and that run's WPM. */
  sprintBest: number;
  sprintWpm: number;
  daily: DailyProgress;
}

export interface DailyResult {
  day: number;
  wpm: number;
  acc: number;
  score: number;
  cleared: number;
  count: number;
  won: boolean;
  share: string;
}

export interface DailyProgress {
  /** Daily number of the last counted attempt; 0 = never played. */
  last: number;
  streak: number;
  bestStreak: number;
  /** The first (counted) attempt of the most recent day played. */
  result: DailyResult | null;
}

function fresh(): Progress {
  return {
    unlocked: 1,
    stars: LEVELS.map(() => 0),
    best: LEVELS.map(() => 0),
    wpm: LEVELS.map(() => 0),
    finished: false,
    endlessBest: 0,
    endlessWave: 0,
    sprintBest: 0,
    sprintWpm: 0,
    daily: { last: 0, streak: 0, bestStreak: 0, result: null },
  };
}

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const p = JSON.parse(raw) as Partial<Progress>;
    const base = fresh();
    return {
      unlocked: Math.min(LEVELS.length, Math.max(1, Number(p.unlocked) || 1)),
      stars: base.stars.map((_, i) => Number(p.stars?.[i]) || 0),
      best: base.best.map((_, i) => Number(p.best?.[i]) || 0),
      wpm: base.wpm.map((_, i) => Number(p.wpm?.[i]) || 0),
      // Older saves have no flag: a star on the last level means it was cleared.
      finished: Boolean(p.finished) || (Number(p.stars?.[LEVELS.length - 1]) || 0) > 0,
      endlessBest: Number(p.endlessBest) || 0,
      endlessWave: Number(p.endlessWave) || 0,
      sprintBest: Number(p.sprintBest) || 0,
      sprintWpm: Number(p.sprintWpm) || 0,
      daily: {
        last: Number(p.daily?.last) || 0,
        streak: Number(p.daily?.streak) || 0,
        bestStreak: Number(p.daily?.bestStreak) || 0,
        result: p.daily?.result && typeof p.daily.result.share === 'string' ? p.daily.result : null,
      },
    };
  } catch {
    return fresh();
  }
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: progress lives for this session only */
  }
}
