import type { LevelDef } from './config';
import type { WordStat } from './game';
import type { CoachReport } from './coach';

const pad = (n: number, len = 2) => String(Math.max(0, Math.floor(n))).padStart(len, '0');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const gems = (n: number, cls = 'gem') =>
  [0, 1, 2].map((i) => `<i class="${cls}${i < n ? ' on' : ''}" style="--d:${0.45 + i * 0.16}s"></i>`).join('');

export interface MenuItem {
  /** Short code in the first column: 01, ∞, DY… */
  id: string;
  /** What the player types to pick it. */
  name: string;
  tagline: string;
  /** Right-hand column as plain text (or, when locked, the unlock hint). */
  state: string;
  /** Right-hand column as trusted HTML, e.g. gem rows; wins over `state`. */
  stateHtml?: string;
  locked: boolean;
  accent?: boolean;
}

export interface MenuPage {
  head: string;
  foot: string;
  stats: { wpm: number; stars: string; streak: number };
}

export interface ResultData {
  won: boolean;
  level: LevelDef;
  wpm: number;
  acc: number;
  score: number;
  streak: number;
  stars: number;
  cleared: number;
  /** Name of the next level when it was just unlocked. */
  next: string | null;
  newBest: boolean;
  words: WordStat[];
  /** Endless only: the wave the run reached. */
  wave?: number;
  coach?: CoachReport;
  /** Practice only: the drilled keys and how accurate they were. */
  practice?: { keys: string[]; acc: number } | null;
  /** Sprint only: seconds the sprint lasted. */
  sprint?: number;
  daily?: { n: number; counted: boolean; streak: number; twist: string };
  /** Where ⌫ goes: the campaign level list or the mode hub. */
  back: 'Levels' | 'Modes';
}

/** Totals across all five levels, shown once on the victory finale. */
export interface FinaleTotals {
  stars: number;
  maxStars: number;
  bestWpm: number;
  totalScore: number;
}

const SPEAKER_ON =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>';
const SPEAKER_OFF =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/></svg>';
const LOCK =
  '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

export class Hud {
  onMute: () => void = () => {};

  private root: HTMLDivElement;
  private q = <T extends HTMLElement = HTMLElement>(sel: string) => this.root.querySelector(sel) as T;
  private last = { score: -1, mult: -1, lives: -1, prog: -1, danger: -1 };
  private levelRows: HTMLLIElement[] = [];
  private items: MenuItem[] = [];

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'ui';
    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="flash"></div>
      <div class="hud hidden">
        <div class="hud-left">
          <div class="lvl-num">01</div>
          <div class="lvl-meta">
            <div class="lvl-name"><span class="lvl-label">SPARK</span> <span class="dim">/ 05</span></div>
            <div class="lives"><i></i><i></i><i></i></div>
          </div>
        </div>
        <div class="progress"><div class="progress-fill"></div></div>
        <div class="hud-right">
          <div class="mult">×1</div>
          <div class="score">000000</div>
        </div>
      </div>
      <div class="menu hidden">
        <div class="menu-top">
          <div class="logo">WORD<b>BUST</b></div>
          <div class="menu-stats"><span>BEST <em class="m-wpm">0 WPM</em></span><span>STARS <em class="m-stars">0 / 15</em></span><span>DAILY STREAK <em class="m-streak">0 DAYS</em></span></div>
        </div>
        <div class="menu-head">
          <span class="menu-head-label">TYPE A MODE TO PLAY</span>
          <span class="typed-wrap">typed: <span class="typed"></span><i class="caret"></i></span>
        </div>
        <ol class="levels"></ol>
        <div class="menu-foot"></div>
      </div>
      <div class="banner hidden"><div class="banner-kicker"></div><div class="banner-title"></div><div class="banner-sub"></div></div>
      <div class="results hidden"></div>
      <div class="pause hidden">
        <div class="pause-title">Paused</div>
        <div class="keys"><kbd>ESC</kbd> resume &nbsp;·&nbsp; <kbd>⌫</kbd> quit to levels</div>
      </div>
      <div class="popups"></div>
      <button class="mute" type="button" aria-label="Toggle sound">${SPEAKER_ON}</button>
      <div class="loading"><div class="logo">WORD<b>BUST</b></div><div class="loading-bar"><i></i></div></div>
    `;
    parent.appendChild(this.root);
    const mute = this.q<HTMLButtonElement>('.mute');
    mute.addEventListener('click', () => {
      this.onMute();
      mute.blur();
    });
  }

  ready(): void {
    const el = this.q('.loading');
    el.classList.add('done');
    window.setTimeout(() => el.remove(), 700);
  }

  setMuted(m: boolean): void {
    this.q('.mute').innerHTML = m ? SPEAKER_OFF : SPEAKER_ON;
  }

  // ---------- menu ----------

  showMenu(page: MenuPage, items: MenuItem[]): void {
    this.items = items;
    this.hide('.hud', '.results', '.pause', '.banner');
    this.q('.m-wpm').textContent = `${page.stats.wpm} WPM`;
    this.q('.m-stars').textContent = page.stats.stars;
    this.q('.m-streak').textContent = `${page.stats.streak} DAY${page.stats.streak === 1 ? '' : 'S'}`;
    this.q('.menu-head-label').textContent = page.head;
    this.q('.menu-foot').innerHTML = page.foot;
    const list = this.q('.levels');
    list.innerHTML = '';
    this.levelRows = items.map((it, i) => {
      const li = document.createElement('li');
      li.className = `lvl${it.locked ? ' locked' : ''}${it.accent ? ' accent' : ''}`;
      li.style.setProperty('--i', String(i));
      li.innerHTML = `
        <span class="lvl-id">${esc(it.id)}</span>
        <span class="lvl-word">${[...it.name].map((c) => `<span class="ch">${c}</span>`).join('')}</span>
        <span class="lvl-tag">${esc(it.tagline)}</span>
        <span class="lvl-state">${it.locked ? `${LOCK}${esc(it.state)}` : it.stateHtml ?? `<span class="lvl-best">${esc(it.state)}</span>`}</span>`;
      list.appendChild(li);
      return li;
    });
    this.menuTyped('');
    this.show('.menu');
  }

  /** Gem row for a level's stars, for menu items. */
  gems(n: number): string {
    return gems(n);
  }

  menuTyped(buf: string): void {
    const b = buf.toUpperCase();
    this.q('.typed').textContent = b;
    this.levelRows.forEach((row, i) => {
      const name = this.items[i].name;
      const match = b.length > 0 && name.startsWith(b) && !this.items[i].locked;
      row.classList.toggle('dim', b.length > 0 && !match);
      row.classList.toggle('active', match);
      row.querySelectorAll<HTMLElement>('.ch').forEach((ch, j) => ch.classList.toggle('on', match && j < b.length));
    });
  }

  menuDeny(): void {
    const list = this.q('.levels');
    list.classList.remove('deny');
    void list.offsetWidth;
    list.classList.add('deny');
  }

  menuPick(index: number): void {
    this.levelRows[index]?.classList.add('picked');
  }

  hideMenu(): void {
    this.hide('.menu');
  }

  // ---------- in-game ----------

  showHud(l: LevelDef): void {
    this.hide('.menu', '.results', '.pause');
    const endless = l.id === 6;
    const practice = l.id === 7;
    const daily = l.id === 8;
    const sprint = l.id === 9;
    this.q('.lvl-num').textContent = endless ? '∞' : practice ? 'PR' : daily ? 'DY' : sprint ? '60' : pad(l.id);
    this.q('.lvl-num').classList.remove('warn');
    this.q('.lvl-label').textContent = l.name;
    this.q('.lvl-name .dim').textContent = endless
      ? '· WAVE 01'
      : practice
        ? '· NO LIVES LOST'
        : daily
          ? `· ${l.tagline.toUpperCase()}`
          : sprint
            ? '· SECONDS LEFT'
            : '/ 05';
    this.q('.hud').classList.toggle('no-lives', practice || sprint);
    this.last = { score: -1, mult: -1, lives: -1, prog: -1, danger: -1 };
    this.show('.hud');
  }

  hideHud(): void {
    this.hide('.hud');
    this.setDanger(0);
  }

  /** Sprint countdown in the level-number slot; turns red for the last seconds. */
  setClock(secs: number, warn: boolean): void {
    const el = this.q('.lvl-num');
    el.textContent = pad(secs);
    el.classList.toggle('warn', warn);
  }

  setWave(n: number): void {
    this.q('.lvl-name .dim').textContent = `· WAVE ${pad(n)}`;
  }

  update(score: number, mult: number, lives: number, prog: number): void {
    const L = this.last;
    if (score !== L.score) {
      const el = this.q('.score');
      el.textContent = pad(score, 6);
      if (L.score >= 0) this.bump(el);
      L.score = score;
    }
    if (mult !== L.mult) {
      const el = this.q('.mult');
      el.textContent = `×${mult}`;
      el.classList.toggle('max', mult >= 8);
      if (L.mult >= 0 && mult > L.mult) this.bump(el);
      L.mult = mult;
    }
    if (lives !== L.lives) {
      this.root.querySelectorAll('.lives i').forEach((pip, i) => pip.classList.toggle('lost', i >= lives));
      L.lives = lives;
    }
    if (Math.abs(prog - L.prog) > 0.001) {
      this.q('.progress-fill').style.transform = `scaleX(${prog})`;
      L.prog = prog;
    }
  }

  setDanger(d: number): void {
    if (Math.abs(d - this.last.danger) < 0.02) return;
    this.last.danger = d;
    this.q('.vignette').style.opacity = String(d * 0.9);
  }

  banner(kicker: string, title: string, sub: string, kind = ''): void {
    const el = this.q('.banner');
    this.q('.banner-kicker').textContent = kicker;
    this.q('.banner-title').textContent = title;
    this.q('.banner-sub').textContent = sub;
    el.classList.remove('hidden', 'play', 'small');
    if (kind) el.classList.add(kind);
    void el.offsetWidth;
    el.classList.add('play');
  }

  popup(text: string, x: number, y: number, kind = ''): void {
    const el = document.createElement('div');
    el.className = `pop ${kind}`;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.addEventListener('animationend', () => el.remove());
    this.q('.popups').appendChild(el);
  }

  flash(kind: 'miss' | 'crash' | 'warn' | 'clear'): void {
    const el = this.q('.flash');
    el.className = 'flash';
    void el.offsetWidth;
    el.classList.add(kind);
  }

  showPause(on: boolean): void {
    if (on) this.show('.pause');
    else this.hide('.pause');
  }

  // ---------- results ----------

  showResults(r: ResultData): void {
    this.hide('.hud', '.pause', '.banner');
    this.setDanger(0);
    const el = this.q('.results');
    const endless = r.wave !== undefined;
    const practice = !!r.practice;
    let title = !r.won ? 'Three words got through.' : r.stars === 3 ? 'Nothing got through.' : 'Level cleared.';
    let status = r.won ? 'CLEARED' : 'BROKE THROUGH';
    let id = pad(r.level.id);
    if (endless) {
      title = `Made it to wave ${r.wave}.`;
      status = 'RUN OVER';
      id = '∞';
    } else if (r.sprint) {
      title = `${r.cleared} words in ${r.sprint} s.`;
      status = 'TIME';
      id = 'SP';
    } else if (r.daily) {
      title = r.won ? 'Daily cleared.' : 'Three got through.';
      status = `#${r.daily.n} · ${r.daily.counted ? (r.won ? 'CLEARED' : 'BROKE THROUGH') : 'REPLAY · NOT COUNTED'}`;
      id = 'DY';
    } else if (r.practice) {
      const keys = r.practice.keys.map((k) => k.toUpperCase()).join(', ');
      title = keys ? `${keys} at ${Math.round(r.practice.acc * 100)}%.` : 'Drill done.';
      status = 'DRILL DONE';
      id = 'PR';
    }
    const drill = r.coach?.drill.map((k) => k.toUpperCase()).join(' ') ?? '';
    const maxSecs = Math.max(1, ...r.words.map((w) => w.secs));
    const bars = r.words
      .map((w) => {
        const h = w.crash ? 72 : Math.round(14 + (w.secs / maxSecs) * 58);
        return `<i class="${w.crash || w.miss ? 'bad' : ''}" style="height:${h}px"></i>`;
      })
      .join('');
    el.innerHTML = `
      <div class="res-head">
        <div class="res-kicker${r.won || (endless && r.newBest) ? '' : ' bad'}">${id} · ${r.level.name} · ${status}</div>
        <div class="res-title-row">
          <h1 class="res-title">${title}</h1>
          ${
            r.daily
              ? `<div class="res-streak"><b>${r.daily.streak}</b><span>DAY STREAK</span></div>`
              : endless || practice || r.sprint
                ? ''
                : `<div class="res-gems">${gems(r.stars, 'gem big')}</div>`
          }
        </div>
      </div>
      <div class="res-grid">
        <div class="cell"><b class="hero volt" data-count="${Math.round(r.wpm)}">0</b><span class="cap">WORDS PER MINUTE</span></div>
        <div class="cell"><b class="hero"><em data-count="${Math.round(r.acc * 100)}">0</em><small>%</small></b><span class="cap">ACCURACY</span></div>
        <div class="cell list">
          <div><span>SCORE</span><b>${pad(r.score, 6)}${r.newBest ? ' <em class="best">BEST</em>' : ''}</b></div>
          <div><span>BEST STREAK</span><b>${r.streak}</b></div>
          <div><span>WORDS</span><b>${endless || r.sprint ? r.cleared : `${r.cleared} / ${r.level.count}`}</b></div>
        </div>
        <div class="cell chart">
          <span class="cap">TIME TO BREAK, PER WORD</span>
          <div class="bars">${bars}</div>
          <div class="legend"><span><i></i> clean</span><span><i class="bad"></i> miss or crash</span></div>
        </div>
      </div>
      ${r.coach ? this.coachHtml(r.coach) : ''}
      <div class="res-actions">
        ${
          practice
            ? `<div class="act primary"><kbd>P</kbd>Drill again${drill ? ` · ${drill}` : ''}</div>`
            : `${r.next ? `<div class="act primary"><kbd>SPACE</kbd>${r.level.id >= 5 ? 'Play' : 'Next level ·'} ${r.next}</div>` : ''}
        ${r.daily ? '<div class="act primary copy"><kbd>C</kbd><span>Copy result</span></div>' : ''}
        <div class="act${r.next || r.daily ? '' : ' primary'}"><kbd>ENTER</kbd>${endless ? 'Run again' : r.sprint ? 'Again' : r.won ? 'Replay' : 'Try again'}</div>
        <div class="act"><kbd>P</kbd>Practice${drill ? ` · ${drill}` : ''}</div>`
        }
        <div class="act"><kbd>⌫</kbd>${r.back}</div>
      </div>`;
    el.classList.remove('finale');
    el.classList.toggle('has-coach', !!r.coach);
    this.show('.results');
    el.querySelectorAll<HTMLElement>('[data-count]').forEach((n) => this.countUp(n, Number(n.dataset.count)));
  }

  private coachHtml(c: CoachReport): string {
    const goal = c.pace.goal ? ` · NEXT GOAL <b>${c.pace.goal}</b>` : '';
    const pace = c.pace.wpm > 0 ? `TYPING SPEED <b>${c.pace.wpm} WPM</b> · ${c.pace.band.toUpperCase()}${goal}` : '';
    const tips = c.tips
      .map(
        (t, i) => `
        <div class="tip ${t.kind}" style="--d:${0.35 + i * 0.12}s">
          <span class="tip-kind">${t.kind === 'fix' ? 'FIX' : 'STRENGTH'}</span>
          <b>${esc(t.title)}</b>
          <p>${esc(t.body)}</p>
        </div>`,
      )
      .join('');
    return `
      <div class="coach">
        <div class="coach-head"><span class="cap">COACH</span><span class="pace">${pace}</span><span class="heat-note">KEYBOARD BELOW · KEY ACCURACY THIS RUN</span></div>
        <div class="coach-tips">${tips}</div>
      </div>`;
  }

  /** Confirm the daily result reached the clipboard (or say it didn't). */
  copied(ok: boolean): void {
    const el = this.root.querySelector<HTMLElement>('.act.copy span');
    if (el) el.textContent = ok ? 'Copied to clipboard' : 'Copy blocked by browser';
  }

  /** Shown once, after BLACKOUT is first cleared and the five names have blown up. */
  showFinale(r: ResultData, t: FinaleTotals): void {
    this.hide('.hud', '.pause', '.banner');
    this.setDanger(0);
    const el = this.q('.results');
    el.innerHTML = `
      <div class="res-head">
        <div class="res-kicker">${pad(r.level.id)} · ${r.level.name} · CLEARED · ${pad(r.score)} PTS</div>
        <div class="res-title-row">
          <h1 class="res-title finale-title">All five broken.</h1>
          <div class="res-gems">${gems(r.stars, 'gem big')}</div>
        </div>
      </div>
      <div class="res-grid">
        <div class="cell"><b class="hero volt"><em data-count="${t.stars}">0</em><small>/${t.maxStars}</small></b><span class="cap">STARS EARNED</span></div>
        <div class="cell"><b class="hero" data-count="${t.bestWpm}">0</b><span class="cap">BEST WPM</span></div>
        <div class="cell list">
          <div><span>TOTAL BEST SCORE</span><b>${t.totalScore}</b></div>
          <div><span>LEVELS</span><b>5 / 5</b></div>
          <div><span>${r.level.name} ACCURACY</span><b>${Math.round(r.acc * 100)}%</b></div>
        </div>
        <div class="cell unlock">
          <span class="cap volt-cap">UNLOCKED</span>
          <b class="unlock-name">∞ ENDLESS</b>
          <span class="unlock-sub">No finish line. Every wave is faster, and the twists start to stack.</span>
        </div>
      </div>
      <div class="res-actions">
        <div class="act primary"><kbd>SPACE</kbd>Play endless</div>
        <div class="act"><kbd>ENTER</kbd>Replay ${r.level.name}</div>
        <div class="act"><kbd>⌫</kbd>Levels</div>
      </div>`;
    el.classList.add('finale');
    el.classList.remove('has-coach');
    this.show('.results');
    el.querySelectorAll<HTMLElement>('[data-count]').forEach((n) => this.countUp(n, Number(n.dataset.count)));
  }

  hideResults(): void {
    this.hide('.results');
  }

  // ---------- helpers ----------

  private countUp(el: HTMLElement, to: number): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = String(to);
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / 900);
      el.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private bump(el: HTMLElement): void {
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  private show(...sels: string[]): void {
    for (const s of sels) this.q(s).classList.remove('hidden');
  }

  private hide(...sels: string[]): void {
    for (const s of sels) this.q(s).classList.add('hidden');
  }
}
