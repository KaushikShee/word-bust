import { LEVELS } from './config';

/**
 * Typing coach: records every keystroke of a run, turns the numbers into a few
 * plain-language tips, and builds practice drills from the weakest keys.
 */

// ---------- keyboard geometry (QWERTY, touch typing) ----------

type Row = 'top' | 'home' | 'bottom';
type Hand = 'left' | 'right';

const ROWS: Record<Row, string> = { top: 'qwertyuiop', home: 'asdfghjkl', bottom: 'zxcvbnm' };
const FINGER: Record<string, string> = {};
for (const [keys, finger] of [
  ['qaz', 'L-pinky'], ['wsx', 'L-ring'], ['edc', 'L-middle'], ['rfvtgb', 'L-index'],
  ['yhnujm', 'R-index'], ['ik', 'R-middle'], ['ol', 'R-ring'], ['p', 'R-pinky'],
] as const) {
  for (const k of keys) FINGER[k] = finger;
}
const HOME_KEY: Record<string, string> = {
  'L-pinky': 'A', 'L-ring': 'S', 'L-middle': 'D', 'L-index': 'F',
  'R-index': 'J', 'R-middle': 'K', 'R-ring': 'L', 'R-pinky': ';',
};
const FINGER_NAME: Record<string, string> = {
  'L-pinky': 'left pinky', 'L-ring': 'left ring finger', 'L-middle': 'left middle finger', 'L-index': 'left index finger',
  'R-index': 'right index finger', 'R-middle': 'right middle finger', 'R-ring': 'right ring finger', 'R-pinky': 'right pinky',
};

const handOf = (k: string): Hand => (FINGER[k]?.startsWith('L') ? 'left' : 'right');
const mirror = (a: string, b: string) =>
  FINGER[a] && FINGER[b] && FINGER[a].slice(2) === FINGER[b].slice(2) && FINGER[a][0] !== FINGER[b][0];

function keyPos(k: string): [number, number] | null {
  const shift: Record<Row, number> = { top: 0, home: 0.25, bottom: 0.75 };
  for (const [i, r] of (['top', 'home', 'bottom'] as Row[]).entries()) {
    const x = ROWS[r].indexOf(k);
    if (x >= 0) return [x + shift[r], i];
  }
  return null;
}
const adjacent = (a: string, b: string) => {
  const pa = keyPos(a);
  const pb = keyPos(b);
  return !!pa && !!pb && Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) < 1.3;
};

const up = (s: string) => s.toUpperCase();
const pct = (x: number) => `${Math.round(x * 100)}%`;
const secs = (x: number) => `${x.toFixed(1)} s`;
function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---------- recording ----------

interface KeyStat {
  hit: number;
  miss: number;
}

/** What a word looked like when a key was pressed on it. */
export interface KeyContext {
  /** Opaque identity of the word being typed. */
  word: object;
  /** Time the word became the front word (run seconds). */
  frontAt: number;
  expected: string;
  typed: string;
  /** The letter after the expected one, if any. */
  after: string | undefined;
  /** 0..1, how close the word is to the keyboard. */
  danger: number;
  t: number;
}

export class Tracker {
  keys: Record<string, KeyStat> = {};
  confusions = new Map<string, number>();
  bigrams = new Map<string, { sum: number; n: number }>();
  intervals: number[] = [];
  reactions: number[] = [];
  events: boolean[] = [];
  ahead = 0;
  dangerKeys = 0;
  dangerMiss = 0;
  crashIdle = 0;
  crashSlow = 0;

  private word: object | null = null;
  private lastOk = -1;
  private lastCh = '';
  private dirty = false;

  key(c: KeyContext): void {
    if (c.word !== this.word) {
      this.word = c.word;
      this.reactions.push(Math.min(3, Math.max(0, c.t - c.frontAt)));
      this.lastOk = -1;
      this.dirty = false;
    }
    const s = (this.keys[c.expected] ??= { hit: 0, miss: 0 });
    const ok = c.typed === c.expected;
    this.events.push(ok);
    if (c.danger > 0.6) {
      this.dangerKeys++;
      if (!ok) this.dangerMiss++;
    }
    if (!ok) {
      s.miss++;
      const pair = `${c.expected}>${c.typed}`;
      this.confusions.set(pair, (this.confusions.get(pair) ?? 0) + 1);
      if (c.typed === c.after) this.ahead++;
      this.dirty = true;
      return;
    }
    s.hit++;
    // Only clean gaps (no miss in between) count towards rhythm and letter pairs.
    if (this.lastOk >= 0 && !this.dirty) {
      const gap = c.t - this.lastOk;
      if (gap < 2.5) {
        this.intervals.push(gap);
        const bg = this.lastCh + c.expected;
        const b = this.bigrams.get(bg) ?? { sum: 0, n: 0 };
        b.sum += gap;
        b.n++;
        this.bigrams.set(bg, b);
      }
    }
    this.lastOk = c.t;
    this.lastCh = c.expected;
    this.dirty = false;
  }

  crash(started: boolean): void {
    if (started) this.crashSlow++;
    else this.crashIdle++;
  }

  /** Accuracy per key, for keys tried at least `min` times. */
  accuracy(min = 1): Map<string, number> {
    const out = new Map<string, number>();
    for (const [k, s] of Object.entries(this.keys)) {
      const n = s.hit + s.miss;
      if (n >= min) out.set(k, s.hit / n);
    }
    return out;
  }

  /** Words per minute while the fingers are actually typing (12 / seconds per key). */
  typingWpm(): number {
    const m = median(this.intervals);
    return m > 0 ? 12 / m : 0;
  }

  /** Letter pairs that take far longer than this player's normal gap. */
  slowPairs(): { pair: string; ratio: number }[] {
    const base = median(this.intervals);
    if (!base) return [];
    return [...this.bigrams.entries()]
      .filter(([, b]) => b.n >= 3)
      .map(([pair, b]) => ({ pair, ratio: b.sum / b.n / base }))
      .filter((p) => p.ratio >= 1.6)
      .sort((a, b) => b.ratio - a.ratio);
  }
}

// ---------- history ----------

const HISTORY_KEY = 'wordbust.coach.v1';
const HISTORY_RUNS = 20;

export interface RunSummary {
  at: number;
  typingWpm: number;
  acc: number;
  keys: Record<string, [number, number]>;
}

export function loadHistory(): RunSummary[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as RunSummary[];
    return Array.isArray(raw) ? raw.slice(-HISTORY_RUNS) : [];
  } catch {
    return [];
  }
}

export function saveRun(history: RunSummary[], t: Tracker, acc: number): RunSummary[] {
  const keys: Record<string, [number, number]> = {};
  for (const [k, s] of Object.entries(t.keys)) keys[k] = [s.hit, s.miss];
  const next = [...history, { at: Date.now(), typingWpm: Math.round(t.typingWpm()), acc, keys }].slice(-HISTORY_RUNS);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: coaching still works for this run */
  }
  return next;
}

function pastAccuracy(history: RunSummary[], k: string): { acc: number; n: number } {
  let hit = 0;
  let miss = 0;
  for (const r of history) {
    const s = r.keys[k];
    if (s) {
      hit += s[0];
      miss += s[1];
    }
  }
  return { acc: hit + miss ? hit / (hit + miss) : 1, n: hit + miss };
}

// ---------- tips ----------

export interface Tip {
  kind: 'fix' | 'good';
  title: string;
  body: string;
  score: number;
}

export interface CoachReport {
  /** Speed band name and the next WPM goal, based on typing speed. */
  pace: { wpm: number; band: string; goal: number | null };
  tips: Tip[];
  /** Keys the practice drill should focus on (may be empty). */
  drill: string[];
}

const BANDS: [number, string][] = [
  [25, 'Starting out'],
  [45, 'Developing'],
  [70, 'Solid'],
  [90, 'Fast'],
  [Infinity, 'Elite'],
];

export interface RunFacts {
  acc: number;
  bestStreak: number;
}

/** Turn one run into a pace line, two fixes and one strength. */
export function coach(t: Tracker, facts: RunFacts, history: RunSummary[]): CoachReport {
  const fixes: Tip[] = [];
  const goods: Tip[] = [];
  const typed = t.events.length;
  const wpm = t.typingWpm();
  const bandIdx = BANDS.findIndex(([max]) => wpm < max);
  const pace = { wpm: Math.round(wpm), band: BANDS[bandIdx][1], goal: bandIdx < BANDS.length - 1 ? BANDS[bandIdx][0] : null };

  const accMap = t.accuracy(5);
  const weak = [...accMap.entries()].filter(([, a]) => a <= 0.88).sort((a, b) => a[1] - b[1]).slice(0, 3);

  // 1. Accuracy before speed.
  if (typed >= 25 && facts.acc < 0.92) {
    fixes.push({
      kind: 'fix',
      score: (0.96 - facts.acc) * 30 + (wpm >= 45 ? 1 : 0),
      title: 'Slow down to speed up',
      body: `${pct(facts.acc)} accuracy. Every miss resets your multiplier. Ease off a little and aim for 96% — the speed comes back on its own.`,
    });
  }

  // 2. Weak keys.
  if (weak.length) {
    const list = weak.map(([k]) => up(k)).join(', ');
    const [k0] = weak[0];
    const s = t.keys[k0];
    fixes.push({
      kind: 'fix',
      score: 1.2 + (1 - weak[0][1]) * 6,
      title: `Weak key${weak.length > 1 ? 's' : ''}: ${list}`,
      body: `${up(k0)} missed ${s.miss} of ${s.hit + s.miss}. Its finger is your ${FINGER_NAME[FINGER[k0]]} — start from ${HOME_KEY[FINGER[k0]]} and reach, don't hunt. Press P for a drill.`,
    });
  }

  // 3. The most common wrong key, explained by how the fingers got there.
  const top = [...t.confusions.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 3) {
    const [want, got] = top[0].split('>');
    const n = top[1];
    let tip: Omit<Tip, 'score' | 'kind'>;
    if (FINGER[want] && FINGER[want] === FINGER[got]) {
      tip = {
        title: `Reach error: ${up(got)} for ${up(want)}`,
        body: `${n} times. Both keys belong to your ${FINGER_NAME[FINGER[want]]}. Bring it back to ${HOME_KEY[FINGER[want]]} after every reach so the next one starts from home.`,
      };
    } else if (mirror(want, got)) {
      tip = {
        title: `Hand mix-up: ${up(got)} for ${up(want)}`,
        body: `${n} times. Same finger, opposite hand. Say the letter in your head as you press it — it stops the mirror slip.`,
      };
    } else if (adjacent(want, got)) {
      tip = {
        title: `Neighbour slip: ${up(got)} for ${up(want)}`,
        body: `${n} times your finger landed one key over. Type ${up(want)} slowly a few times to re-learn where it sits.`,
      };
    } else {
      tip = {
        title: `${up(got)} pressed for ${up(want)}`,
        body: `${n} times. Keep your eyes on the word, not the keyboard, and let the finger find the key from home row.`,
      };
    }
    fixes.push({ kind: 'fix', score: 1 + n * 0.35, ...tip });
  }

  // 4. Typing letters before their turn.
  if (t.ahead >= 4) {
    fixes.push({
      kind: 'fix',
      score: 1 + t.ahead * 0.3,
      title: 'Rushing ahead',
      body: `${t.ahead} times you pressed the next letter before the current one. Finish each key cleanly — order beats speed.`,
    });
  }

  // 5. Slow starts on each word.
  const react = median(t.reactions);
  if (t.reactions.length >= 6 && react > 0.8) {
    fixes.push({
      kind: 'fix',
      score: (react - 0.6) * 3,
      title: 'Slow starts',
      body: `You wait ${secs(react)} before the first key of each word. Read the next word (it's already behind this one) while you finish the current one.`,
    });
  }

  // 6. Rhythm.
  if (t.intervals.length >= 40) {
    const mean = t.intervals.reduce((a, b) => a + b, 0) / t.intervals.length;
    const sd = Math.sqrt(t.intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / t.intervals.length);
    const cv = sd / mean;
    if (cv > 0.65) {
      fixes.push({
        kind: 'fix',
        score: (cv - 0.5) * 3,
        title: 'Uneven rhythm',
        body: 'Bursts, then pauses. An even beat is faster overall — try typing in time with the music.',
      });
    } else if (cv < 0.38) {
      goods.push({ kind: 'good', score: 1, title: 'Steady rhythm', body: 'Your keystrokes land on an even beat. That is what fast typists sound like.' });
    }
  }

  // 7. Slow letter pairs.
  const slow = t.slowPairs().slice(0, 3);
  if (slow.length) {
    fixes.push({
      kind: 'fix',
      score: 0.8 + slow[0].ratio * 0.4,
      title: `Slow pairs: ${slow.map((s) => up(s.pair)).join(', ')}`,
      body: `${up(slow[0].pair)} takes ${slow[0].ratio.toFixed(1)}× your normal gap. Common pairs like these are worth drilling until they feel like one move.`,
    });
  }

  // 8. Rows and hands.
  const rowStat = (r: Row) => {
    let hit = 0;
    let miss = 0;
    for (const k of ROWS[r]) {
      hit += t.keys[k]?.hit ?? 0;
      miss += t.keys[k]?.miss ?? 0;
    }
    return { n: hit + miss, miss: hit + miss ? miss / (hit + miss) : 0 };
  };
  const home = rowStat('home');
  for (const r of ['bottom', 'top'] as Row[]) {
    const s = rowStat(r);
    if (s.n >= 15 && s.miss >= 0.08 && s.miss >= home.miss * 2) {
      fixes.push({
        kind: 'fix',
        score: 0.8 + s.miss * 8,
        title: `${r === 'top' ? 'Top' : 'Bottom'} row misses`,
        body: `${pct(s.miss)} of ${r} row keys missed vs ${pct(home.miss)} on the home row. Keep fingers anchored on A S D F / J K L and reach ${r === 'top' ? 'up' : 'down'} from there.`,
      });
      break;
    }
  }
  if (home.n >= 20 && home.miss <= 0.02) {
    goods.push({ kind: 'good', score: 0.9, title: 'Home row solid', body: `${pct(1 - home.miss)} clean on A S D F G H J K L. That's the base everything else builds on.` });
  }
  const handStat = (h: Hand) => {
    let hit = 0;
    let miss = 0;
    for (const [k, s] of Object.entries(t.keys)) {
      if (handOf(k) === h) {
        hit += s.hit;
        miss += s.miss;
      }
    }
    return { n: hit + miss, miss: hit + miss ? miss / (hit + miss) : 0 };
  };
  const L = handStat('left');
  const R = handStat('right');
  if (L.n >= 20 && R.n >= 20) {
    const [weakHand, strong] = L.miss > R.miss ? ['left', R] : ['right', L];
    const w = weakHand === 'left' ? L : R;
    if (w.miss >= 0.08 && w.miss >= strong.miss * 2) {
      fixes.push({
        kind: 'fix',
        score: 0.7 + w.miss * 6,
        title: `${weakHand === 'left' ? 'Left' : 'Right'} hand lags`,
        body: `${pct(w.miss)} misses on the ${weakHand} hand vs ${pct(strong.miss)} on the other. Slow, deliberate presses on that side will even it out.`,
      });
    }
  }

  // 9. Fatigue.
  if (typed >= 40) {
    const half = typed >> 1;
    const a1 = t.events.slice(0, half).filter(Boolean).length / half;
    const a2 = t.events.slice(half).filter(Boolean).length / (typed - half);
    if (a1 - a2 >= 0.06) {
      fixes.push({
        kind: 'fix',
        score: (a1 - a2) * 12,
        title: 'Fading accuracy',
        body: `${pct(a1)} in the first half, ${pct(a2)} in the second. Relax your shoulders and wrists, and take a short break between levels.`,
      });
    }
  }

  // 10. Panic near the keyboard.
  if (t.dangerMiss >= 3 && t.dangerKeys >= 6) {
    const dangerRate = t.dangerMiss / t.dangerKeys;
    const base = typed ? t.events.filter((e) => !e).length / typed : 0;
    if (dangerRate >= Math.max(0.12, base * 2)) {
      fixes.push({
        kind: 'fix',
        score: 1 + dangerRate * 5,
        title: 'Panic in the red zone',
        body: `${pct(dangerRate)} misses when a word is close vs ${pct(base)} overall. One clean pass is faster than mashing — breathe and type it once.`,
      });
    }
  }

  // 11. Crashes.
  if (t.crashIdle >= 1) {
    fixes.push({
      kind: 'fix',
      score: 1.5 + t.crashIdle,
      title: 'Words got through untouched',
      body: `${t.crashIdle} word${t.crashIdle > 1 ? 's' : ''} crashed before the first letter. Watch the lane, not your hands — the highlighted key shows where to start.`,
    });
  } else if (t.crashSlow >= 2) {
    fixes.push({
      kind: 'fix',
      score: 1.2 + t.crashSlow * 0.5,
      title: 'Long words ran out of road',
      body: `${t.crashSlow} words crashed half-typed. Start the moment a word is in front — waiting costs more than typing slowly.`,
    });
  }

  // Strengths.
  if (typed >= 25 && facts.acc >= 0.97) {
    goods.push({ kind: 'good', score: 1.4, title: 'Clean hands', body: `${pct(facts.acc)} accuracy. Precision like this is what lets the speed climb.` });
  }
  if (facts.bestStreak >= 30) {
    goods.push({ kind: 'good', score: 1.1 + facts.bestStreak / 100, title: `${facts.bestStreak}-key streak`, body: 'Long clean runs keep the multiplier maxed. Keep that focus.' });
  }
  if (t.reactions.length >= 6 && react > 0 && react < 0.45) {
    goods.push({ kind: 'good', score: 1, title: 'Quick reader', body: `You start each word in ${secs(react)}. You're reading ahead — that's a pro habit.` });
  }
  // Improvement vs earlier runs on a key that used to be weak.
  for (const [k, a] of accMap) {
    const past = pastAccuracy(history, k);
    if (past.n >= 10 && past.acc <= 0.85 && a - past.acc >= 0.08) {
      goods.push({ kind: 'good', score: 1.3, title: `${up(k)} is improving`, body: `${pct(past.acc)} in earlier runs, ${pct(a)} now. The practice is paying off.` });
      break;
    }
  }
  const pastWpm = history.filter((h) => h.typingWpm > 0).map((h) => h.typingWpm);
  if (pastWpm.length >= 3 && wpm > 0) {
    const avg = pastWpm.reduce((a, b) => a + b, 0) / pastWpm.length;
    if (wpm >= avg * 1.08) {
      goods.push({ kind: 'good', score: 1.2, title: 'Faster than usual', body: `${Math.round(wpm)} WPM typing speed vs your ${Math.round(avg)} average.` });
    }
  }

  fixes.sort((a, b) => b.score - a.score);
  goods.sort((a, b) => b.score - a.score);
  // Two things to fix, one thing done well.
  const tips = fixes.slice(0, 2);
  if (goods.length) tips.push(goods[0]);
  else if (tips.length < 3 && typed > 0) {
    tips.push({ kind: 'good', score: 0, title: 'Keep going', body: 'Every run teaches your fingers something. A few more and the patterns will show.' });
  }
  if (!tips.length) {
    tips.push({ kind: 'fix', score: 0, title: 'Start with the glowing key', body: 'The key that pulses on the keyboard is the next letter. Press it to crack the word.' });
  }

  // Drill focus: this run's weak keys, topped up from history.
  const drill = weak.map(([k]) => k);
  if (drill.length < 3) {
    const pastWeak = 'abcdefghijklmnopqrstuvwxyz'
      .split('')
      .map((k) => ({ k, ...pastAccuracy(history, k) }))
      .filter((p) => p.n >= 10 && p.acc <= 0.9 && !drill.includes(p.k))
      .sort((a, b) => a.acc - b.acc);
    for (const p of pastWeak) {
      if (drill.length >= 3) break;
      drill.push(p.k);
    }
  }
  return { pace, tips, drill };
}

// ---------- drills ----------

const ALL_WORDS = [...new Set(LEVELS.flatMap((l) => l.pool))];

/** Pick real words dense in the focus keys and slow pairs. */
export function buildDrill(keys: string[], pairs: string[], count: number): string[] {
  const scored = ALL_WORDS.map((w) => {
    let s = 0;
    for (const ch of w) if (keys.includes(ch)) s += 3;
    for (const p of pairs) if (w.includes(p)) s += 4;
    return { w, s: s / Math.max(4, w.length) + Math.random() * 0.4 };
  })
    .filter((x) => x.s > 0.5 || keys.length === 0)
    .sort((a, b) => b.s - a.s);
  const pick = scored.slice(0, Math.max(count, 12)).map((x) => x.w);
  const out: string[] = [];
  while (out.length < count && pick.length) {
    const w = pick[Math.floor(Math.random() * pick.length)];
    if (out[out.length - 1] !== w && out.filter((x) => x === w).length < 2) out.push(w);
    else if (pick.length < 3) out.push(w);
  }
  while (out.length < count) out.push(ALL_WORDS[Math.floor(Math.random() * ALL_WORDS.length)]);
  return out;
}
