export type Twist = 'none' | 'drift' | 'haze' | 'rush' | 'blackout';

export interface LevelDef {
  id: number;
  name: string;
  tagline: string;
  twist: Twist;
  /** Number of words in the level. */
  count: number;
  /** Lane speed in world units per second: [start, end]. */
  speed: [number, number];
  /** Spacing between spawned words along the lane. */
  gap: number;
  pool: string[];
}

/** Studio Kiln palette: graphite room, fired-ceramic words, one power accent, one danger accent. */
export const COLORS = {
  ink: 0x0b0b0c,
  floor: 0x19191b,
  base: 0x121214,
  keycap: 0x1f1f22,
  bone: 0xece8df,
  baked: 0x8f8a7e,
  legend: 0xd9d5cc,
  volt: 0xd8ff3c,
  signal: 0xff5a36,
};

export const LANE = {
  spawnZ: -72,
  crashZ: -1.0,
  /** While the front word is farther than this, the whole queue glides in fast. */
  catchUpZ: -22,
  minGap: 7,
  knockback: 0.35,
};

export const STREAK_FOR_FULL_GLOW = 40;
export const MAX_MULT = 8;
export const STREAK_PER_MULT = 5;

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: 'SPARK',
    tagline: 'Warm up those fingers',
    twist: 'none',
    count: 18,
    speed: [3.4, 5.0],
    gap: 13,
    pool: [
      'fox', 'mint', 'glow', 'dust', 'reef', 'pine', 'wave', 'kite', 'moss', 'bolt',
      'lamp', 'nest', 'frog', 'yarn', 'crab', 'drum', 'owl', 'ink', 'jam', 'hop',
      'zip', 'cub', 'fig', 'oak', 'gem', 'tide', 'plum', 'silk', 'hint', 'warp',
      'bulb', 'cape', 'dove', 'fern', 'vow', 'rim',
    ],
  },
  {
    id: 2,
    name: 'DRIFT',
    tagline: "Words won't hold still",
    twist: 'drift',
    count: 20,
    speed: [3.8, 5.6],
    gap: 13,
    pool: [
      'comet', 'stone', 'maple', 'quill', 'honey', 'river', 'tiger', 'mango', 'cloud', 'brick',
      'pixel', 'sugar', 'lemon', 'robot', 'opera', 'vapor', 'cedar', 'flute', 'ivory', 'jelly',
      'knack', 'lunar', 'nylon', 'orbit', 'prism', 'raven', 'solar', 'tulip', 'vivid', 'waltz',
    ],
  },
  {
    id: 3,
    name: 'HAZE',
    tagline: "You can't see what's coming",
    twist: 'haze',
    count: 22,
    speed: [4.0, 6.0],
    gap: 12,
    pool: [
      'shadow', 'marble', 'cobalt', 'falcon', 'jungle', 'nectar', 'oyster', 'pepper', 'quartz', 'ripple',
      'saddle', 'timber', 'velvet', 'walnut', 'yonder', 'zipper', 'beacon', 'candle', 'dragon', 'ember',
      'frozen', 'glider', 'harbor', 'insect', 'jigsaw', 'kernel', 'lagoon', 'meadow', 'nimble', 'outlaw',
    ],
  },
  {
    id: 4,
    name: 'RUSH',
    tagline: 'They surge without warning',
    twist: 'rush',
    count: 22,
    speed: [4.2, 6.2],
    gap: 12,
    pool: [
      'blaze', 'thunder', 'rocket', 'sprint', 'hustle', 'dash', 'turbo', 'gallop', 'vortex', 'flurry',
      'racket', 'bounce', 'crash', 'swift', 'zoom', 'cyclone', 'tempest', 'rapid', 'launch', 'frenzy',
      'charge', 'kinetic', 'burst', 'surge', 'whirl', 'voltage', 'jolt', 'stampede',
    ],
  },
  {
    id: 5,
    name: 'BLACKOUT',
    tagline: 'Lights out. Trust your hands',
    twist: 'blackout',
    count: 24,
    speed: [4.6, 6.8],
    gap: 11,
    pool: [
      'midnight', 'eclipse', 'lantern', 'phantom', 'whisper', 'obsidian', 'nocturne', 'starless', 'shutter', 'cavern',
      'gloom', 'umbra', 'blackbird', 'dusk', 'twilight', 'moonless', 'sleepless', 'hushed', 'fadeout', 'nightjar',
      'owlet', 'sable', 'inkwell', 'abyss', 'murky', 'shroud', 'dimmer', 'vanish', 'cloak', 'raven',
    ],
  },
];

/** Words per endless wave; each wave is faster and brings a new twist. */
export const ENDLESS_WAVE = 8;

/** Unlocked by clearing BLACKOUT. Words, speed and twists come from the wave, not this table. */
export const ENDLESS: LevelDef = {
  id: 6,
  name: 'ENDLESS',
  tagline: 'No finish line. Twists stack',
  twist: 'none',
  count: Infinity,
  speed: [3.8, 8.5],
  gap: 13,
  pool: [],
};

/** Drill built from the player's weak keys; its words come from the coach, not this table. */
export const PRACTICE: LevelDef = {
  id: 7,
  name: 'PRACTICE',
  tagline: 'Drill your weak keys',
  twist: 'none',
  count: 16,
  speed: [2.8, 3.6],
  gap: 12,
  pool: [],
};

/** 60-second time attack: words keep coming, crashes cost the streak but never a life. */
export const SPRINT_SECONDS = 60;
export const SPRINT: LevelDef = {
  id: 9,
  name: 'SPRINT',
  tagline: '60 seconds. No lives',
  twist: 'none',
  count: Infinity,
  speed: [5.2, 5.2],
  gap: 9,
  pool: [],
};
