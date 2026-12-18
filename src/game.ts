import * as THREE from 'three';
import { Stage } from './stage';
import { Keyboard } from './keyboard';
import { GlyphKit, Word } from './letters';
import { Fx } from './fx';
import { Sound } from './audio';
import { Hud, type MenuItem, type ResultData } from './hud';
import { dailyNumber, makeDaily, shareText } from './daily';
import {
  COLORS,
  ENDLESS,
  ENDLESS_WAVE,
  LANE,
  LEVELS,
  MAX_MULT,
  PRACTICE,
  SPRINT,
  SPRINT_SECONDS,
  STREAK_FOR_FULL_GLOW,
  STREAK_PER_MULT,
  type LevelDef,
  type Twist,
} from './config';
import { loadProgress, saveProgress, type Progress } from './storage';
import { Tracker, buildDrill, coach, loadHistory, saveRun, type RunSummary } from './coach';

type Mode = 'menu' | 'playing' | 'paused' | 'finale' | 'results';
type MenuPageId = 'hub' | 'campaign';

/** One bar on the results chart: seconds a word took to break. */
export interface WordStat {
  secs: number;
  miss: boolean;
  crash: boolean;
}

interface Run {
  score: number;
  streak: number;
  best: number;
  mult: number;
  correct: number;
  typed: number;
  cleared: number;
  crashed: number;
  spawned: number;
  lives: number;
  time: number;
  words: WordStat[];
}

/** The victory finale: the five level names drop in and get typed out by themselves. */
interface Finale {
  step: number;
  t: number;
  phase: 'wait' | 'type' | 'end';
  results: ResultData;
}

const C = {
  volt: new THREE.Color(COLORS.volt),
  signal: new THREE.Color(COLORS.signal),
  bone: new THREE.Color(COLORS.bone),
  white: new THREE.Color(0xffffff),
};

const HIT_STOP = 0.09;
const CRACK = 0.035;
const FINALE_TYPE_GAP = 0.06;
const STACKABLE: Twist[] = ['drift', 'haze', 'rush', 'blackout'];

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const pad = (n: number) => String(n).padStart(2, '0');
const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Game {
  private stage: Stage;
  private keyboard = new Keyboard();
  private kit = new GlyphKit();
  private fx: Fx;
  private sound = new Sound();
  private hud: Hud;
  private reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  private mode: Mode = 'menu';
  private progress: Progress = loadProgress();
  private level: LevelDef = LEVELS[0];
  /** What SPACE starts from the results screen, if anything. */
  private nextLevel: LevelDef | null = null;
  private words: Word[] = [];
  private queue: string[] = [];
  private run: Run = this.freshRun();
  private won = false;
  private endIn = -1;
  private startIn = -1;
  /** Hit-stop: the world freezes for a beat before a finished word detonates. */
  private stopT = 0;
  private detonating: Word[] = [];
  private finale: Finale | null = null;
  /** Skip score popups while the finale types by itself. */
  private quiet = false;

  // Twists can stack in endless mode, so each has its own state.
  private twists = new Set<Twist>();
  private rushT = 0;
  private darkT = 0;
  private surge = 0;
  private dark = false;
  private wave = 1;
  private recent: string[] = [];

  // Typing coach.
  private tracker = new Tracker();
  private history: RunSummary[] = loadHistory();
  private drillKeys: string[] = [];
  private drillPairs: string[] = [];
  private dangerNow = 0;

  // Menu hub.
  private menuPage: MenuPageId = 'hub';
  private pendingGo: (() => void) | null = null;

  // Sprint and daily.
  private sprintLeft = 0;
  private lastSec = -1;
  private dailyN = 0;
  private dailyCounted = false;
  private shareCopy = '';

  private menuBuf = '';
  private time = 0;
  private lastFrame = 0;

  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();

  constructor(root: HTMLElement) {
    this.stage = new Stage(root);
    this.stage.scene.add(this.keyboard.group);
    this.fx = new Fx(this.stage.scene, this.stage.camera);
    this.fx.setMaterials(this.kit.faceMat, this.kit.sideMat);
    this.hud = new Hud(root);
    this.hud.onMute = () => this.toggleMute();

    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('pointerdown', () => this.sound.unlock());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'playing' && this.endIn < 0) this.pause();
    });
  }

  private get calm(): boolean {
    return this.reduceMotion.matches;
  }

  private get endless(): boolean {
    return this.level === ENDLESS;
  }

  private get practice(): boolean {
    return this.level === PRACTICE;
  }

  private get sprint(): boolean {
    return this.level === SPRINT;
  }

  private get daily(): boolean {
    return this.level.id === 8;
  }

  /** Where leaving a run goes back to: campaign levels return to their list. */
  private backPage(): MenuPageId {
    return this.level.id <= LEVELS.length ? 'campaign' : 'hub';
  }

  start(): void {
    this.kit.warm();
    this.warmShaders();
    this.enterMenu();
    this.hud.ready();
    requestAnimationFrame(this.frame);
  }

  /** Render every material once so the first crack or blast never stalls a frame. */
  private warmShaders(): void {
    const a = new Word('WARM', this.kit);
    a.group.scale.setScalar(1);
    a.group.position.z = -20;
    const b = new Word('UP', this.kit);
    b.arm(this.kit);
    b.group.scale.setScalar(1);
    b.group.position.set(4, 0, -20);
    this.stage.scene.add(a.group, b.group);
    this.fx.shatter([b.letters[0].shards[0].mesh], 'chip', C.volt);
    this.fx.burst(this.v1.set(0, -50, 0), { count: 1, speed: 0, colors: [C.white] });
    this.fx.ring(this.v1, C.white);
    this.fx.smoke(this.v1, 1);
    this.stage.warm();
    this.stage.scene.remove(a.group, b.group);
    this.fx.clear();
  }

  private freshRun(): Run {
    return {
      score: 0, streak: 0, best: 0, mult: 1, correct: 0, typed: 0, cleared: 0,
      crashed: 0, spawned: 0, lives: 3, time: 0, words: [],
    };
  }

  // ---------------- main loop ----------------

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const dt = this.lastFrame ? Math.min(0.05, (now - this.lastFrame) / 1000) : 1 / 60;
    this.lastFrame = now;
    if (this.mode === 'paused') {
      this.stage.render();
      return;
    }
    if (this.stopT > 0) {
      this.stopT -= dt;
      this.keyboard.update(dt, this.time, this.stage.glow);
      if (this.stopT <= 0) this.detonate();
      this.stage.update(0, this.calm);
      this.stage.render();
      return;
    }
    this.time += dt;
    if (this.mode === 'playing') this.updatePlay(dt);
    else if (this.mode === 'finale') this.updateFinale(dt);
    else if (this.mode === 'menu') this.tickMenu(dt);
    this.keyboard.update(dt, this.time, this.stage.glow);
    this.fx.update(dt);
    this.stage.update(dt, this.calm);
    this.stage.render();
  };

  // ---------------- input ----------------

  private onKeyDown(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    this.sound.unlock();
    const k = e.key;
    if (k === 'Backspace' || k === ' ' || k === 'Tab' || k === "'" || k === '/') e.preventDefault();
    if (e.repeat) return;
    const ch = k.length === 1 ? k.toLowerCase() : '';

    switch (this.mode) {
      case 'menu':
        this.menuKey(k, ch);
        break;
      case 'playing':
        if (k === 'Escape') this.pause();
        else if (/^[a-z]$/.test(ch) && this.endIn < 0) this.type(ch);
        else if (ch) this.keyboard.press(ch, 'neutral');
        break;
      case 'paused':
        if (k === 'Escape') this.resume();
        else if (k === 'Backspace') this.enterMenu(this.backPage());
        break;
      case 'finale':
        if (k === 'Escape' || k === 'Enter') this.endFinale();
        break;
      case 'results':
        if (k === 'Enter') this.startLevel(this.level);
        else if (k === 'Backspace' || k === 'Escape') this.enterMenu(this.backPage());
        else if (ch === 'c' && this.daily) this.copyDaily();
        else if (k === ' ' && this.nextLevel) this.startLevel(this.nextLevel);
        else if (ch === 'p' && !this.finale) this.startLevel(PRACTICE);
        break;
    }
  }

  /** Rows of the current menu page, each with what picking it does. */
  private menuEntries(): { item: MenuItem; go: () => void }[] {
    const p = this.progress;
    if (this.menuPage === 'campaign') {
      return LEVELS.map((l, i) => {
        const locked = l.id > p.unlocked;
        return {
          item: { id: pad(l.id), name: l.name, tagline: l.tagline, state: 'LOCKED', stateHtml: this.hud.gems(p.stars[i]), locked },
          go: () => this.startLevel(l),
        };
      });
    }
    const n = dailyNumber();
    const today = makeDaily(n);
    const played = p.daily.result?.day === n ? p.daily.result : null;
    const streak = this.dailyStreak();
    const stars = p.stars.reduce((a, b) => a + b, 0);
    const twist = today.twist === 'none' ? 'clean' : today.twist;
    return [
      {
        item: { id: 'LV', name: 'CAMPAIGN', tagline: 'Five levels, five twists', state: `${stars} / ${p.stars.length * 3} STARS`, locked: false },
        go: () => this.enterMenu('campaign'),
      },
      {
        item: {
          id: '∞', name: 'ENDLESS', tagline: ENDLESS.tagline, locked: !p.finished, accent: true,
          state: !p.finished ? `CLEAR ${pad(LEVELS.length)}` : p.endlessWave ? `W${pad(p.endlessWave)} · ${p.endlessBest}` : 'NEW',
        },
        go: () => this.startLevel(ENDLESS),
      },
      {
        item: {
          id: 'DY', name: 'DAILY', tagline: `#${n} · ${twist} · same for all`, locked: false, accent: !played,
          state: played
            ? `DONE · ${played.wpm} WPM`
            : streak > 0
              ? `NEW · ${streak}-DAY STREAK`
              : 'NEW TODAY',
        },
        go: () => this.startLevel(today),
      },
      {
        item: { id: 'SP', name: 'SPRINT', tagline: SPRINT.tagline, state: p.sprintBest ? `BEST ${p.sprintBest} WORDS` : 'NEW', locked: false },
        go: () => this.startLevel(SPRINT),
      },
      {
        item: {
          id: 'PR', name: 'PRACTICE', tagline: PRACTICE.tagline, locked: false,
          state: this.drillKeys.length ? `FOCUS ${this.drillKeys.map((k) => k.toUpperCase()).join(' · ')}` : 'MIXED KEYS',
        },
        go: () => this.startLevel(PRACTICE),
      },
    ];
  }

  /** Current daily streak; it lapses once a whole day is skipped. */
  private dailyStreak(): number {
    const d = this.progress.daily;
    return d.last >= dailyNumber() - 1 ? d.streak : 0;
  }

  private menuKey(k: string, ch: string): void {
    if (this.startIn >= 0) return;
    if (k === 'Backspace' || k === 'Escape') {
      if (!this.menuBuf) {
        if (this.menuPage === 'campaign') {
          this.sound.uiTick();
          this.enterMenu('hub');
        }
        return;
      }
      this.menuBuf = k === 'Escape' ? '' : this.menuBuf.slice(0, -1);
      this.sound.uiTick();
      this.hud.menuTyped(this.menuBuf);
      this.menuHint();
      return;
    }
    if (!/^[a-z]$/.test(ch)) return;
    const next = this.menuBuf + ch;
    const entries = this.menuEntries();
    const open = entries.filter((e) => !e.item.locked && e.item.name.toLowerCase().startsWith(next));
    this.sound.click();
    if (open.length === 0) {
      this.keyboard.press(ch, 'bad');
      this.sound.deny();
      this.hud.menuDeny();
      this.menuBuf = '';
      this.hud.menuTyped('');
      this.menuHint();
      return;
    }
    this.keyboard.press(ch, 'ok');
    this.sound.uiTick();
    const top = this.keyboard.keyTop(ch, this.v1);
    if (top) this.fx.burst(top, { count: 8, speed: 4, colors: [C.volt, C.white], life: 0.45 });
    this.menuBuf = next;
    this.hud.menuTyped(next);
    if (open.length === 1 && open[0].item.name.toLowerCase() === next) {
      this.hud.menuPick(entries.indexOf(open[0]));
      this.sound.uiSelect();
      this.keyboard.setHint(null);
      this.startIn = this.menuPage === 'hub' && open[0].item.name === 'CAMPAIGN' ? 0.3 : 0.45;
      this.pendingGo = open[0].go;
    } else {
      this.menuHint();
    }
  }

  /** Light up the key a player most likely wants next in the menu. */
  private menuHint(): void {
    const p = this.progress;
    if (!this.menuBuf) {
      let name: string;
      if (this.menuPage === 'campaign') name = LEVELS[p.unlocked - 1].name;
      else if (!p.finished) name = 'CAMPAIGN';
      else if (p.daily.result?.day !== dailyNumber()) name = 'DAILY';
      else name = 'ENDLESS';
      this.keyboard.setHint(name[0].toLowerCase());
      return;
    }
    const open = this.menuEntries().filter((e) => !e.item.locked && e.item.name.toLowerCase().startsWith(this.menuBuf));
    this.keyboard.setHint(open.length === 1 ? open[0].item.name[this.menuBuf.length].toLowerCase() : null);
  }

  // ---------------- mode changes ----------------

  private enterMenu(page: MenuPageId = 'hub'): void {
    this.menuPage = page;
    this.pendingGo = null;
    this.clearWords();
    this.fx.clear();
    this.sound.stopMusic();
    this.mode = 'menu';
    this.finale = null;
    this.quiet = false;
    this.menuBuf = '';
    this.startIn = -1;
    this.endIn = -1;
    this.setTwists([]);
    this.keyboard.setHeat(null);
    this.stage.setGlow(0);
    this.stage.danger = 0;
    this.hud.setDanger(0);
    const p = this.progress;
    const hub = page === 'hub';
    this.hud.showMenu(
      {
        head: hub ? 'TYPE A MODE TO PLAY' : "CAMPAIGN · TYPE A LEVEL'S NAME",
        foot: hub
          ? '<kbd>esc</kbd> pause in game · physical keyboard required'
          : '<kbd>⌫</kbd> back to modes · <kbd>esc</kbd> pause in game',
        stats: { wpm: Math.max(0, ...p.wpm, p.sprintWpm), stars: `${p.stars.reduce((a, b) => a + b, 0)} / ${p.stars.length * 3}`, streak: this.dailyStreak() },
      },
      this.menuEntries().map((e) => e.item),
    );
    this.menuHint();
  }

  private startLevel(def: LevelDef): void {
    this.clearWords();
    this.fx.clear();
    this.level = def;
    this.queue = [];
    this.tracker = new Tracker();
    this.keyboard.setHeat(null);
    if (def === PRACTICE) {
      this.queue = buildDrill(this.drillKeys, this.drillPairs, def.count);
    } else if (def.id === 8) {
      // Daily: fixed order, so every player faces the same run.
      this.queue = [...def.pool];
      this.dailyN = dailyNumber();
      this.dailyCounted = this.progress.daily.result?.day !== this.dailyN;
    } else if (def !== ENDLESS && def !== SPRINT) {
      const pool = shuffle([...def.pool]);
      while (pool.length < def.count) pool.push(...shuffle([...def.pool]));
      this.queue = pool.slice(0, def.count);
    }
    this.run = this.freshRun();
    this.won = false;
    this.endIn = -1;
    this.startIn = -1;
    this.finale = null;
    this.quiet = false;
    this.recent = [];
    this.wave = def === SPRINT ? 3 : 1;
    this.sprintLeft = SPRINT_SECONDS;
    this.lastSec = -1;
    this.setTwists(def.twist === 'none' ? [] : [def.twist]);
    this.stage.setGlow(0);
    this.hud.hideMenu();
    this.hud.hideResults();
    this.hud.showHud(def);
    this.hud.update(0, 1, 3, 0);
    if (def === ENDLESS) {
      this.hud.setWave(1);
      this.hud.banner('WAVE 01', 'ENDLESS', def.tagline);
    } else if (def === SPRINT) {
      this.hud.banner(`${SPRINT_SECONDS} SECONDS`, 'SPRINT', 'Break as many words as you can');
    } else if (def.id === 8) {
      this.hud.banner(`DAILY #${this.dailyN}`, 'DAILY', this.dailyCounted ? 'First run today counts' : 'Replay · not counted');
    } else if (def === PRACTICE) {
      const focus = this.drillKeys.length ? `Focus: ${this.drillKeys.map((k) => k.toUpperCase()).join(' · ')}` : 'Mixed keys. No lives lost';
      this.hud.banner('DRILL', 'PRACTICE', focus);
    } else {
      this.hud.banner(`LEVEL ${pad(def.id)}`, def.name, def.tagline);
    }
    this.sound.levelStart();
    this.sound.setIntensity(0, true);
    this.sound.startMusic();
    this.mode = 'playing';
  }

  private pause(): void {
    this.mode = 'paused';
    this.sound.stopMusic();
    this.hud.showPause(true);
  }

  private resume(): void {
    this.mode = 'playing';
    this.hud.showPause(false);
    this.sound.startMusic();
    this.lastFrame = 0;
  }

  private toggleMute(): void {
    this.sound.unlock();
    this.sound.setMuted(!this.sound.isMuted);
    this.hud.setMuted(this.sound.isMuted);
  }

  /** Switch the active twists, resetting anything a dropped twist left behind. */
  private setTwists(list: Twist[]): void {
    this.twists = new Set(list);
    this.rushT = rand(5, 7);
    this.darkT = 4;
    this.surge = 0;
    if (this.dark && !this.twists.has('blackout')) {
      this.dark = false;
      this.sound.powerUp();
    }
    this.dark = this.dark && this.twists.has('blackout');
    this.stage.setLight(this.dark ? 0.03 : 1);
    this.stage.setHaze(this.twists.has('haze'));
  }

  // ---------------- gameplay ----------------

  private updatePlay(dt: number): void {
    const r = this.run;
    const L = this.level;

    if (this.endIn >= 0) {
      this.endIn -= dt;
      this.moveWords(dt, 0);
      if (this.endIn < 0) this.showResults();
      return;
    }

    r.time += dt;
    const done = r.cleared + r.crashed;
    let speed: number;
    let gap: number;
    let prog: number;
    if (this.sprint) {
      this.sprintLeft -= dt;
      const sec = Math.max(0, Math.ceil(this.sprintLeft));
      if (sec !== this.lastSec) {
        this.lastSec = sec;
        this.hud.setClock(sec, sec <= 10);
        if (sec <= 10 && sec > 0) this.sound.uiTick();
      }
      if (this.sprintLeft <= 0) {
        this.endSprint();
        return;
      }
      prog = 1 - this.sprintLeft / SPRINT_SECONDS;
      speed = L.speed[0];
      gap = L.gap;
    } else if (this.endless) {
      const wave = 1 + Math.floor(done / ENDLESS_WAVE);
      if (wave > this.wave) this.nextWave(wave);
      prog = (done % ENDLESS_WAVE) / ENDLESS_WAVE;
      speed = Math.min(L.speed[1], L.speed[0] + 0.38 * (this.wave - 1) + 0.4 * prog);
      gap = Math.max(8.5, L.gap - 0.5 * (this.wave - 1));
    } else {
      prog = done / L.count;
      speed = lerp(L.speed[0], L.speed[1], prog);
      gap = L.gap;
    }

    if (this.twists.has('rush')) {
      this.rushT -= dt;
      if (this.rushT <= 0 && this.surge <= 0 && this.words.length) {
        this.surge = 1.15;
        this.rushT = rand(5, 8.5);
        this.sound.surge();
        this.hud.flash('warn');
        this.stage.addShake(0.25);
      }
      if (this.surge > 0) {
        this.surge -= dt;
        speed *= 2.5;
      }
    }
    if (this.twists.has('blackout')) {
      this.darkT -= dt;
      if (this.darkT <= 0) {
        this.dark = !this.dark;
        this.darkT = this.dark ? rand(2.6, 3.8) : rand(3.8, 5.5);
        this.stage.setLight(this.dark ? 0.03 : 1);
        if (this.dark) this.sound.powerDown();
        else this.sound.powerUp();
      }
    }

    const last = this.words[this.words.length - 1];
    if (r.spawned < L.count && (!last || last.z > LANE.spawnZ + gap)) this.spawnWord();

    const front = this.words[0];
    const boost = front && front.z < LANE.catchUpZ ? 4 : 1;
    this.moveWords(dt, speed * boost);

    if (front && front.z >= LANE.crashZ) this.crash(front);

    const f = this.words[0];
    this.keyboard.setHint(f && !this.dark ? f.next : null);
    const danger = f ? THREE.MathUtils.clamp((f.z + 15) / (LANE.crashZ + 15), 0, 1) : 0;
    this.dangerNow = danger;
    this.stage.danger = danger * danger;
    this.hud.setDanger(danger > 0.55 ? (danger - 0.55) / 0.45 : 0);

    const glow = Math.min(1, r.streak / STREAK_FOR_FULL_GLOW);
    this.stage.setGlow(glow);
    this.sound.setIntensity(glow);
    this.hud.update(r.score, r.mult, r.lives, prog);

    if (r.spawned >= L.count && this.words.length === 0 && r.lives > 0) this.finish(true);
  }

  /** Endless: every wave is faster; twists arrive one by one, then stack in pairs. */
  private nextWave(n: number): void {
    this.wave = n;
    let list: Twist[];
    if (n <= 5) list = [STACKABLE[n - 2]];
    else if (n < 9) list = [STACKABLE[Math.floor(Math.random() * STACKABLE.length)]];
    else list = shuffle([...STACKABLE]).slice(0, 2);
    this.setTwists(list);
    this.hud.setWave(n);
    this.hud.banner(`WAVE ${pad(n)}`, list.map((t) => t.toUpperCase()).join(' + '), 'Faster now', 'small');
    this.sound.levelStart();
    this.stage.kick(1.2);
  }

  /** Time's up: whatever is still on the lane breaks apart, then results. */
  private endSprint(): void {
    for (const w of [...this.words]) {
      this.fx.shatter(w.pieces(), 'blast', C.bone);
      this.removeWord(w);
    }
    this.hud.setClock(0, true);
    this.stage.addShake(0.3);
    this.finish(true);
  }

  /** Random word picker for endless and sprint: longer words unlock as the waves climb, no recent repeats. */
  private randomWord(): string {
    const lo = Math.min(2, Math.max(0, this.wave - 3));
    const hi = Math.min(LEVELS.length - 1, this.wave);
    for (let tries = 0; tries < 20; tries++) {
      const pool = LEVELS[lo + Math.floor(Math.random() * (hi - lo + 1))].pool;
      const w = pool[Math.floor(Math.random() * pool.length)];
      if (!this.recent.includes(w) || tries === 19) {
        this.recent.push(w);
        if (this.recent.length > 14) this.recent.shift();
        return w;
      }
    }
    return 'wave';
  }

  private moveWords(dt: number, speed: number): void {
    const drift = this.twists.has('drift');
    for (let i = 0; i < this.words.length; i++) {
      const w = this.words[i];
      w.z += speed * dt;
      if (i > 0) w.z = Math.min(w.z, this.words[i - 1].z - LANE.minGap);
      w.age += dt;
      w.punch = Math.max(0, w.punch - dt * 7);
      w.wobble = Math.max(0, w.wobble - dt * 4);

      if (i === 0 && !w.armed) {
        w.arm(this.kit);
        w.frontAt = this.run.time;
      }
      if (i === 0 && w.readyAt < 0 && w.z > LANE.catchUpZ) w.readyAt = this.run.time;
      w.focus += ((i === 0 ? 1 : 0.55) - w.focus) * (1 - Math.exp(-10 * dt));
      const appear = easeOutBack(Math.min(1, w.age / 0.55));
      w.group.scale.setScalar(w.size * w.focus * Math.max(0.001, appear) * (1 + w.punch * 0.06));

      // Freak-out: the more a word is broken, the harder it shakes.
      const dmg = w.index / w.text.length;
      const amp = this.calm ? 0 : Math.pow(dmg, 1.4) * 0.22 + w.wobble * 0.25;
      const x = drift ? Math.sin(this.time * 1.25 + w.phase) * 2.6 : 0;
      w.group.position.set(x + Math.sin(this.time * 73) * amp, Math.abs(Math.cos(this.time * 59)) * amp * 0.4, w.z);
      w.group.rotation.z = Math.sin(this.time * 45) * amp * 0.05;
      w.group.rotation.y = drift ? Math.cos(this.time * 1.25 + w.phase) * 0.12 : 0;
      w.update(dt, this.time, this.calm);
    }
  }

  private spawnWord(): void {
    const text = this.endless || this.sprint ? this.randomWord() : this.queue[this.run.spawned];
    this.run.spawned++;
    this.addWord(text, LANE.spawnZ);
  }

  private addWord(text: string, z: number): Word {
    const w = new Word(text, this.kit);
    w.z = z;
    w.group.position.z = z;
    this.stage.scene.add(w.group);
    this.words.push(w);
    return w;
  }

  private type(ch: string): void {
    const r = this.run;
    const w = this.words[0];
    this.sound.click();
    if (!w) {
      this.keyboard.press(ch, 'neutral');
      return;
    }
    r.typed++;
    const keyTop = this.keyboard.keyTop(ch, this.v2);
    if (!this.quiet) {
      this.tracker.key({
        word: w, frontAt: w.readyAt >= 0 ? w.readyAt : r.time, expected: w.next, typed: ch,
        after: w.text[w.index + 1], danger: this.dangerNow, t: r.time,
      });
    }

    if (ch !== w.next) {
      r.streak = 0;
      r.mult = 1;
      w.missed = true;
      this.keyboard.press(ch, 'bad');
      this.keyboard.press(w.next, 'neutral');
      this.sound.miss();
      w.wobble = 1;
      this.stage.addShake(0.16);
      this.hud.flash('miss');
      return;
    }

    r.correct++;
    r.streak++;
    r.best = Math.max(r.best, r.streak);
    const prevMult = r.mult;
    r.mult = Math.min(MAX_MULT, 1 + Math.floor(r.streak / STREAK_PER_MULT));
    r.score += 10 * r.mult;

    w.arm(this.kit);
    const L = w.letters[w.index];
    w.index++;
    L.hit = true;
    L.damage = 1;
    L.flash = 1;
    L.crack(CRACK, 0.09);

    // Knock one or two chips off the letter.
    const live = L.liveShards().sort((a, b) => b.area - a.area);
    if (live.length >= 4) {
      const chips = [live[1 + Math.floor(Math.random() * 2)]];
      if (Math.random() < 0.6) chips.push(live[live.length - 2]);
      for (const s of chips) s.gone = true;
      this.fx.shatter(chips.map((s) => s.mesh), 'chip', C.volt);
    }
    // Hairline cracks spread into untouched neighbours.
    for (const j of [w.index - 2, w.index]) {
      const N = w.letters[j];
      if (N && !N.hit && N.damage < 0.35) {
        N.damage = 0.35;
        N.crack(CRACK * 0.25, 0.02);
      }
    }

    L.group.getWorldPosition(this.v1);
    this.fx.burst(this.v1, { count: 18, speed: 10, colors: [C.volt, C.white, C.bone], up: 0.4, life: 0.55, intensity: 1.4 });
    if (keyTop) {
      this.fx.burst(keyTop, { count: 10, speed: 6, colors: [C.volt, C.white], up: 0.9, life: 0.4, size: 0.8, intensity: 1.4 });
      this.fx.ring(keyTop, C.volt, { scale: 0.7, life: 0.3, intensity: 1.8 });
    }
    this.keyboard.press(ch, 'ok');
    this.sound.hit(r.streak, keyTop ? keyTop.x / 6 : 0);
    w.z -= LANE.knockback;
    w.punch = 1;
    this.stage.addShake(0.08);

    if (r.mult > prevMult && !this.quiet) {
      const s = this.toScreen(this.v1.set(0, 4.4, 4.5));
      this.hud.popup(`×${r.mult}`, s.x, s.y, 'small');
    }
    if (w.done) this.finishWord(w);
  }

  /** Last letter typed: flash the whole word, freeze time, then detonate. */
  private finishWord(w: Word): void {
    const r = this.run;
    const bonus = w.text.length * 25 * r.mult;
    r.score += bonus;
    r.cleared++;
    r.words.push({ secs: r.time - w.frontAt, miss: w.missed, crash: false });
    for (const L of w.letters) L.flash = 1.4;
    this.sound.wordDone(r.mult, w.text.length, w.group.position.x / 6);
    const i = this.words.indexOf(w);
    if (i >= 0) this.words.splice(i, 1);
    this.detonating.push(w);
    if (!this.quiet) {
      const s = this.toScreen(this.v1.set(w.group.position.x, w.height(this.kit) + 2.4, w.z));
      this.hud.popup(`+${bonus}`, s.x, s.y);
    }
    this.stopT = this.calm ? 0.001 : HIT_STOP;
  }

  private detonate(): void {
    for (const w of this.detonating) {
      const center = this.v1.set(w.group.position.x, w.height(this.kit) * 0.5, w.z);
      this.fx.shatter(w.pieces(), 'blast', C.volt, center);
      this.fx.burst(center, { count: 70, speed: 16, colors: [C.volt, C.white, C.bone], up: 0.3, life: 0.9, size: 1.3, intensity: 1.8 });
      this.fx.ring(this.v2.set(center.x, 0.05, center.z), C.volt, { flat: true, scale: 5.5, life: 0.5, intensity: 2.2 });
      this.fx.smoke(this.v2.set(center.x, 0.4, center.z), 4, 3);
      this.stage.scene.remove(w.group);
      w.dispose();
    }
    this.detonating.length = 0;
    this.stage.addShake(0.32);
    this.stage.kick(2.2);
    this.hud.flash('clear');
  }

  private crash(w: Word): void {
    const r = this.run;
    r.crashed++;
    // Practice never costs a life: it is for learning, not surviving.
    if (!this.practice && !this.sprint) r.lives--;
    this.tracker.crash(w.index > 0);
    r.streak = 0;
    r.mult = 1;
    r.words.push({ secs: r.time - w.frontAt, miss: true, crash: true });

    const center = this.v1.set(w.group.position.x, 1.4, w.z + 0.8);
    this.fx.shatter(w.pieces(), 'crash', C.signal);
    this.fx.smoke(center, 10, 4);
    this.fx.burst(center, { count: 60, speed: 14, colors: [C.signal, C.bone, C.white], up: 0.6, life: 0.8, size: 1.4 });
    this.fx.ring(this.v2.set(center.x, 0.05, center.z - 0.8), C.signal, { flat: true, scale: 4, life: 0.5, intensity: 1.8 });
    this.keyboard.slam();
    this.stage.addShake(0.75);
    this.stage.kick(3);
    this.sound.crash(center.x / 6);
    this.hud.flash('crash');
    this.removeWord(w);

    if (r.lives <= 0) {
      for (const other of [...this.words]) {
        this.fx.shatter(other.pieces(), 'crash', C.signal);
        this.removeWord(other);
      }
      this.finish(false);
    }
  }

  private removeWord(w: Word): void {
    this.stage.scene.remove(w.group);
    w.dispose();
    const i = this.words.indexOf(w);
    if (i >= 0) this.words.splice(i, 1);
  }

  private clearWords(): void {
    for (const w of [...this.words, ...this.detonating]) {
      this.stage.scene.remove(w.group);
      w.dispose();
    }
    this.words.length = 0;
    this.detonating.length = 0;
    this.stopT = 0;
  }

  private finish(won: boolean): void {
    this.won = won;
    this.endIn = won ? 1.1 : 1.4;
    this.keyboard.setHint(null);
    this.sound.stopMusic();
    if (won) this.sound.win();
    else this.sound.gameOver();
    this.setTwists([]);
    this.stage.danger = 0;
    this.hud.setDanger(0);
  }

  private showResults(): void {
    const r = this.run;
    const L = this.level;
    const p = this.progress;
    const acc = r.typed ? r.correct / r.typed : 0;
    const wpm = r.time > 0 ? r.correct / 5 / (r.time / 60) : 0;

    const report = coach(this.tracker, { acc, bestStreak: r.best }, this.history);
    const drillAcc = this.practice ? this.focusAccuracy() : null;
    this.history = saveRun(this.history, this.tracker, acc);
    this.drillKeys = report.drill;
    this.drillPairs = this.tracker.slowPairs().slice(0, 2).map((p) => p.pair);
    this.keyboard.setHeat(this.tracker.accuracy());

    if (this.sprint) {
      const newBest = r.cleared > p.sprintBest;
      if (newBest) {
        p.sprintBest = r.cleared;
        p.sprintWpm = Math.round(wpm);
      }
      saveProgress(p);
      this.nextLevel = null;
      this.mode = 'results';
      this.stage.setGlow(0.3);
      this.hud.showResults({
        won: true, level: L, wpm, acc, score: r.score, streak: r.best, stars: 0, cleared: r.cleared,
        next: null, newBest: newBest && r.cleared > 0, words: r.words.slice(-60), coach: report,
        sprint: SPRINT_SECONDS, back: 'Modes',
      });
      return;
    }

    if (this.daily) {
      const n = this.dailyN;
      const d = p.daily;
      if (this.dailyCounted) {
        d.streak = d.last === n - 1 ? d.streak + 1 : 1;
        d.bestStreak = Math.max(d.bestStreak, d.streak);
        d.last = n;
      }
      const share = shareText(n, { wpm, acc, cleared: r.cleared, count: L.count, twist: L.twist, streak: d.streak }, r.words);
      if (this.dailyCounted) {
        d.result = { day: n, wpm: Math.round(wpm), acc, score: r.score, cleared: r.cleared, count: L.count, won: this.won, share };
      }
      saveProgress(p);
      // Replays share the counted result, so the posted score is always the first attempt.
      this.shareCopy = d.result?.day === n ? d.result.share : share;
      this.nextLevel = null;
      this.mode = 'results';
      this.stage.setGlow(this.won ? 0.6 : 0);
      this.hud.showResults({
        won: this.won, level: L, wpm, acc, score: r.score, streak: r.best, stars: 0, cleared: r.cleared,
        next: null, newBest: false, words: r.words, coach: report,
        daily: { n, counted: this.dailyCounted, streak: d.streak, twist: L.twist }, back: 'Modes',
      });
      return;
    }

    if (this.practice) {
      this.nextLevel = null;
      this.mode = 'results';
      this.stage.setGlow(0.3);
      this.hud.showResults({
        won: true, level: L, wpm, acc, score: r.score, streak: r.best, stars: 0,
        cleared: r.cleared, next: null, newBest: false, words: r.words, coach: report,
        practice: drillAcc, back: 'Modes',
      });
      return;
    }

    if (this.endless) {
      const newBest = r.score > p.endlessBest;
      p.endlessBest = Math.max(p.endlessBest, r.score);
      p.endlessWave = Math.max(p.endlessWave, this.wave);
      saveProgress(p);
      this.nextLevel = null;
      this.mode = 'results';
      this.stage.setGlow(0);
      this.hud.showResults({
        won: false, level: L, wpm, acc, score: r.score, streak: r.best, stars: 0,
        cleared: r.cleared, next: null, newBest: newBest && r.score > 0, words: r.words.slice(-60),
        wave: this.wave, coach: report, back: 'Modes',
      });
      return;
    }

    const stars = this.won ? 1 + (acc >= 0.9 ? 1 : 0) + (acc >= 0.96 && r.lives === 3 ? 1 : 0) : 0;
    const i = L.id - 1;
    const newBest = r.score > p.best[i];
    p.best[i] = Math.max(p.best[i], r.score);
    p.stars[i] = Math.max(p.stars[i], stars);
    p.wpm[i] = Math.max(p.wpm[i], Math.round(wpm));
    if (this.won) p.unlocked = Math.max(p.unlocked, Math.min(LEVELS.length, L.id + 1));
    const firstFinish = this.won && L.id === LEVELS.length && !p.finished;
    if (this.won && L.id === LEVELS.length) p.finished = true;
    saveProgress(p);

    this.nextLevel = !this.won ? null : L.id < LEVELS.length ? LEVELS[L.id] : p.finished ? ENDLESS : null;
    const results: ResultData = {
      won: this.won, level: L, wpm, acc, score: r.score, streak: r.best, stars,
      cleared: r.cleared, next: this.nextLevel ? this.nextLevel.name : null,
      newBest: newBest && r.score > 0, words: r.words, coach: report, back: 'Levels',
    };
    if (firstFinish) {
      this.startFinale(results);
      return;
    }
    this.mode = 'results';
    this.stage.setGlow(this.won ? 0.6 : 0);
    this.hud.showResults(results);
  }

  // ---------------- victory finale ----------------

  private startFinale(results: ResultData): void {
    this.clearWords();
    this.keyboard.setHeat(null);
    this.mode = 'finale';
    this.quiet = true;
    this.finale = { step: 0, t: 0, phase: 'wait', results };
    this.run.streak = 0;
    this.run.mult = 1;
    this.hud.hideHud();
    this.stage.setGlow(0.2);
    this.sound.levelStart();
  }

  /** Each level name drops in, types itself out and detonates, harder every time. */
  private updateFinale(dt: number): void {
    const f = this.finale!;
    f.t += dt;
    this.moveWords(dt, 0);
    const names = LEVELS.map((l) => l.name.toLowerCase());

    if (f.phase === 'wait') {
      if (f.t >= (f.step === 0 ? 0.5 : 0.25)) {
        this.addWord(names[f.step], -13 + f.step * 0.6);
        f.phase = 'type';
        f.t = -0.4;
      }
    } else if (f.phase === 'type') {
      const w = this.words[0];
      if (w && f.t >= FINALE_TYPE_GAP) {
        f.t = 0;
        this.type(w.next);
      } else if (!w && this.detonating.length === 0) {
        const last = f.step === names.length - 1;
        this.stage.setGlow((f.step + 1) / names.length);
        this.stage.addShake(0.15 + 0.12 * f.step);
        if (last) this.bigBang();
        f.step++;
        f.t = 0;
        f.phase = last ? 'end' : 'wait';
      }
    } else if (f.t >= 1.3) {
      this.endFinale();
    }
  }

  private bigBang(): void {
    const c = this.v1.set(0, 2, -12);
    for (let i = 0; i < 3; i++) {
      this.fx.ring(this.v2.set(0, 0.05, -12), i === 1 ? C.white : C.volt, { flat: true, scale: 7 + i * 4, life: 0.6 + i * 0.25, intensity: 2.4 });
    }
    this.fx.burst(c, { count: 160, speed: 24, colors: [C.volt, C.white, C.bone], up: 0.5, life: 1.3, size: 1.6, intensity: 2 });
    this.fx.smoke(this.v2.set(0, 0.5, -12), 12, 6);
    this.stage.addShake(this.calm ? 0 : 0.9);
    this.stage.kick(4);
    this.hud.flash('clear');
    this.sound.win();
  }

  private endFinale(): void {
    const f = this.finale;
    if (!f) return;
    this.finale = null;
    this.quiet = false;
    this.clearWords();
    this.mode = 'results';
    this.stage.setGlow(1);
    const p = this.progress;
    this.hud.showFinale(f.results, {
      stars: p.stars.reduce((a, b) => a + b, 0),
      maxStars: LEVELS.length * 3,
      bestWpm: Math.max(...p.wpm),
      totalScore: p.best.reduce((a, b) => a + b, 0),
    });
  }

  private copyDaily(): void {
    if (!this.shareCopy) return;
    this.sound.uiSelect();
    const done = (ok: boolean) => this.hud.copied(ok);
    // Older or locked-down browsers: copy through a hidden textarea instead.
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = this.shareCopy;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
      done(ok);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(this.shareCopy).then(() => done(true), fallback);
    else fallback();
  }

  /** Practice results: accuracy on the keys the drill was built around. */
  private focusAccuracy(): { keys: string[]; acc: number } {
    const keys = this.drillKeys;
    let hit = 0;
    let miss = 0;
    for (const k of keys) {
      hit += this.tracker.keys[k]?.hit ?? 0;
      miss += this.tracker.keys[k]?.miss ?? 0;
    }
    return { keys, acc: hit + miss ? hit / (hit + miss) : 1 };
  }

  private toScreen(v: THREE.Vector3): { x: number; y: number } {
    const p = v.clone().project(this.stage.camera);
    return { x: (p.x * 0.5 + 0.5) * window.innerWidth, y: (-p.y * 0.5 + 0.5) * window.innerHeight };
  }

  /** Runs the short delay between picking a level and starting it. */
  private tickMenu(dt: number): void {
    if (this.startIn < 0) return;
    this.startIn -= dt;
    if (this.startIn < 0) {
      const go = this.pendingGo;
      this.pendingGo = null;
      go?.();
    }
  }
}
