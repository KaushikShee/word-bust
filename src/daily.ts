import { LEVELS, type LevelDef, type Twist } from './config';

/** Daily #1 is 19 Dec 2026; every local calendar day after that is one number higher. */
const EPOCH = Date.UTC(2026, 11, 19);
const TWISTS: Twist[] = ['none', 'drift', 'haze', 'rush', 'blackout'];
const DAILY_WORDS = 20;

/** Today's daily number, from the player's local calendar date. */
export function dailyNumber(now = new Date()): number {
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((day - EPOCH) / 86_400_000) + 1;
}

/** Small seeded PRNG so every player gets the same daily words. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The daily level: same words, order and twist for everyone on the same date. */
export function makeDaily(n: number): LevelDef {
  const rnd = mulberry32(n * 7919 + 17);
  const pick = (from: number[], k: number, out: string[]) => {
    const pool = from.flatMap((i) => LEVELS[i].pool).filter((w) => !out.includes(w));
    for (let i = 0; i < k && pool.length; i++) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  };
  const words: string[] = [];
  pick([0, 1], 6, words);
  pick([2, 3], 8, words);
  pick([4], DAILY_WORDS - 14, words);
  const twist = TWISTS[((n % TWISTS.length) + TWISTS.length) % TWISTS.length];
  return {
    id: 8,
    name: 'DAILY',
    tagline: twist === 'none' ? 'Same words for everyone today' : `Today: ${twist}`,
    twist,
    count: words.length,
    speed: [4.0, 6.2],
    gap: 12,
    pool: words,
  };
}

/** One square per word: clean, missed or crashed. Copied as a spoiler-free result. */
export function shareText(
  n: number,
  r: { wpm: number; acc: number; cleared: number; count: number; twist: Twist; streak: number },
  words: { miss: boolean; crash: boolean }[],
): string {
  const grid = words.map((w) => (w.crash ? '✕' : w.miss ? '□' : '■')).join('');
  const lines = [
    `WORDBUST DAILY #${n}${r.twist !== 'none' ? ` · ${r.twist.toUpperCase()}` : ''}`,
    `${Math.round(r.wpm)} WPM · ${Math.round(r.acc * 100)}% · ${r.cleared}/${r.count}`,
    grid,
  ];
  if (r.streak > 1) lines.push(`${r.streak}-day streak`);
  return lines.join('\n');
}
