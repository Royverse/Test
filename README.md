# STRIKELIGHT

*Your thumb draws the strike.* A phone-first 3D fighting game for the browser: two thumbs, landscape. The left thumb steers the body like a trackpad; the right thumb's stroke starts a strike the moment its direction is clear, and the rest of the stroke shapes it.

M2, reads and reasons to come back: two fighters, Vela the Lantern Dancer and Roy the Technomancer, on two stages, against bots that react on a human delay. On top of the fight: Perfect Guards, PUNISHes and crumples; combo grades; **The Climb** (five bouts to ECHO, your own shadow); **Combo Trials** with a frame-exact SHOW ME; and a profile with levels, fighter mastery, cosmetic unlocks and three daily challenges. Nothing is random and nothing is for sale. Why each piece is there: [docs/RESEARCH_FIGHT.md](docs/RESEARCH_FIGHT.md); the sources behind the motion, hit feel and neutral: [docs/RESEARCH_FEEL.md](docs/RESEARCH_FEEL.md).

## Play

`npm install`, then `npm run dev` and open the URL it prints (add `--host` to reach it from a phone on the same network). Keyboard: <kbd>A</kbd>/<kbd>D</kbd> walk, <kbd>W</kbd> jump, <kbd>S</kbd> crouch, <kbd>Space</kbd> jab, <kbd>J</kbd> <kbd>I</kbd> <kbd>K</kbd> <kbd>U</kbd> <kbd>L</kbd> strikes and grab (hold for heavy), <kbd>Space</kbd> again for the Lantern String; powers <kbd>G</kbd> Lantern Spark, <kbd>R</kbd> Stormcall, <kbd>F</kbd> STRIKELIGHT (pad: <kbd>LT</kbd>, <kbd>RT</kbd>, <kbd>RB</kbd>). Full controls are on the title screen under *How to play* and in [docs/GAME_BIBLE.md](docs/GAME_BIBLE.md).

**SKYBREAK** (on the title screen): the open-sky fight. Left thumb flies (hold still to guard, flick to dash, flick down twice to vanish), right thumb rushes and smashes. Keys: <kbd>A</kbd>/<kbd>D</kbd> round them, <kbd>W</kbd>/<kbd>S</kbd> up and down (double-tap to dash), <kbd>Shift</kbd> guard, <kbd>Q</kbd> vanish, <kbd>Space</kbd> rush, <kbd>J</kbd> <kbd>I</kbd> <kbd>K</kbd> <kbd>U</kbd> <kbd>L</kbd> smashes and throw, <kbd>G</kbd> blast, <kbd>R</kbd> special, <kbd>F</kbd> beam, hold <kbd>C</kbd> to charge, <kbd>B</kbd> burst.

The fighters are drawn in a painted-cel look; *Settings → Fighters* switches back to the classic one.

URL options: `?q=lite|medium|high` forces a quality tier, `?perf` shows draw calls and frame rate, `?seed=N` fixes the match seed.

## Layout

| Path | What |
|---|---|
| `src/sim` | the fight: fixed 60 Hz, deterministic, no three.js, no DOM |
| `src/sky` | SKYBREAK, the open-sky mode: its own sim, bots, controls, camera, arena, effects and shell ([docs/SKYBREAK.md](docs/SKYBREAK.md)) |
| `src/fighters` | move data, one file per fighter |
| `src/input` | thumbs, keys, pads → one input per frame |
| `src/ai` | bots (same input layer) and headless self-play |
| `src/meta` | combo grades, the profile and XP, daily challenges, the Climb, combo trials: pure, tested, no DOM |
| `src/render` | stage, fighters, procedural animation, effects, camera, post |
| `src/audio`, `src/ui` | synthesised sound; HUD, touch overlay, menus |
| `tools/blender` | headless Blender scripts that build every 3D asset and the key art |
| `tools/mocap` | motion capture → strike clips (`src/render/clips.gen.json`) |
| `public/assets` | exported, optimised GLBs and textures (generated: never edit by hand) |
| `docs` | game bible, decisions, moves, balance, performance, devlog, previews |

## Scripts

| Command | Does |
|---|---|
| `npm run dev` / `build` / `preview` | develop, build to `dist/`, serve the build |
| `npm test` | Vitest: sim determinism, frame data, gestures, Light powers, reads, progression, and a solver that proves every combo trial can be done |
| `npm run assets` | rebuild every 3D asset in Blender and render the loading screen's key art, optimise to meshopt + KTX2 + WebP, check budgets (`-- --quick` for fast previews, `-- --only vela,rooftop,keyart`) |
| `npm run clips` | retarget the CMU motion capture takes onto Vela → `src/render/clips.gen.json` |
| `npm run shaders` | compile every custom shader as three.js builds it, with glslangValidator (apt: glslang-tools); no browser |
| `npm run sky:smoke` | whole SKYBREAK bot matches through the real models and the mode on a mocked WebGL context; no browser |
| `npm run poses [rest\|lab\|ground\|sky\|close\|stats]` | the fighters drawn as clay on the CPU (real frames, held test poses) to `shots/poses/`; no browser |
| `npm run moves` | regenerate `docs/MOVES.md` from the move data |
| `npm run balance` | 1,200+ bot matches: side balance and bot ladder → `docs/BALANCE.md` |
| `npm run e2e` | the build in Chromium at 844×390: loads, browser/Node determinism, gestures, pause, a full match, XP saved, trials and SHOW ME, a bout of the Climb |
| `npm run shots` | phone screenshots of title, fight, tell, hit, KO, results, trials → `docs/shots/` |
| `npm run report` | draw calls, triangles and download size against the budgets → `docs/PERF.md` |
| `npm run gates` | all of the above that gate a merge |

`npm run assets` needs Blender 5.x: set `BLENDER=/path/to/blender`, or unpack it to `~/tools/blender-<version>/`.

Everything here is original, except the motion capture and the font:
- Motion capture: the data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217.
- Fonts: Chakra Petch (SIL Open Font License).
