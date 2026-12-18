# WordBust

A 3D typing arcade game. Ceramic-white words march down a dark studio floor toward your keyboard. Each correct letter cracks its glyph open (a volt-green core glows through the seams, chips fly off), the word shakes harder the more it is broken, and the last letter freezes time for a beat before the whole word detonates into hot shards. Clean typing builds a streak: the multiplier climbs, the lights drop, the stage starts to glow and the music builds. Three words through and it's over.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static bundle in dist/
```

## Play

- **Menu:** type a level's name to start it. Levels unlock in order.
- **In game:** type the front word. `Esc` pauses.
- **Results:** `Enter` retry, `Space` next level, `Backspace` levels.

| # | Level | Twist |
|---|-------|-------|
| 1 | SPARK | none, warm-up |
| 2 | DRIFT | words sway side to side |
| 3 | HAZE | thick fog hides the queue |
| 4 | RUSH | random speed surges |
| 5 | BLACKOUT | lights cut out and the key hint disappears |
| ∞ | ENDLESS | unlocked by clearing BLACKOUT. Waves of 8 words, each faster. Waves 2–5 add drift, haze, rush, blackout in turn; waves 6–8 pick one at random; from wave 9 two twists stack. Best score and wave are saved |

The first time BLACKOUT is cleared, a one-time finale plays: the five level names drop in, type themselves out on the keyboard and detonate, each harder than the last, then the "All five broken" screen shows totals and unlocks endless. Saves from before this change count as finished if BLACKOUT has a star.

Stars: clear = 1, 90%+ accuracy = 2, 96%+ accuracy with no lives lost = 3. Progress is saved in `localStorage`.

## Code map

| File | Role |
|------|------|
| `src/game.ts` | State machine, lane logic, input, scoring, twists |
| `src/stage.ts` | Renderer, camera shake, lights, bloom, streak glow, fog |
| `src/keyboard.ts` | 3D keyboard, spring key presses, hint/flash |
| `src/letters.ts` | `GlyphKit`: extruded Unbounded glyphs, pre-fractured Voronoi shard sets, glowing core; `Letter` crack springs; `Word` |
| `src/fx.ts` | Pooled sparks, rings, smoke; `shatter()` throws shards with hot edges that cool to black |
| `src/audio.ts` | Web Audio synth SFX + adaptive music |
| `src/hud.ts`, `src/style.css` | DOM overlay: HUD, menu, results |
| `src/coach.ts` | Typing coach: per-keystroke tracker, tip rules, 20-run history in localStorage, weak-key practice drills |
| `src/daily.ts` | Daily number from the local date, seeded word list and twist, share text |
| `src/config.ts` | Colors, lane tuning, level definitions and word lists |
| `scripts/build-font.mjs` | Regenerates `src/assets/unbounded-black.typeface.json` from the Unbounded 900 font (`node scripts/build-font.mjs`) |

Tuning lives in `src/config.ts` (`LANE`, per-level `speed`/`gap`/`count`).

## Look: Studio Kiln

Ink `#0B0B0C` room, graphite keyboard, bone `#ECE8DF` ceramic letters. Volt `#D8FF3C` means power (hits, streak glow, multiplier); signal `#FF5A36` means danger (crashes, lost lives). Type is Unbounded 900 for display and IBM Plex Mono for UI. `prefers-reduced-motion` turns off camera shake, word tremor and the hit-stop.

## Coach & practice

Every run records each keystroke: per-key hits and misses, wrong-key pairs, gaps between keys, letter-pair timing, word start delay, misses near the keyboard and how crashes happened. The results screen shows typing speed (WPM while actually typing), a pace band with the next goal, two things to fix and one strength, and colours the 3D keyboard by key accuracy. Press **P** on any results screen for a 16-word practice drill built from the weakest keys and slowest letter pairs; practice never costs a life. The last 20 runs are kept in `localStorage` (`wordbust.coach.v1`) for trend tips such as "P is improving".

## Modes

The menu is a hub: type a mode's name to pick it.

| Mode | What it is |
|---|---|
| CAMPAIGN | Opens the five levels (⌫ goes back to the hub) |
| ENDLESS | Unlocked by clearing BLACKOUT |
| DAILY | Same 20 words, order and twist for everyone on the same date (seeded from the local date, no server). The first run of the day counts and builds a day streak; replays are marked "not counted". Press **C** on the results to copy a spoiler-free result card |
| SPRINT | 60-second time attack. Words keep coming, crashes cost the streak but never a life. Best word count is saved |
| PRACTICE | Drill built from your weak keys |
