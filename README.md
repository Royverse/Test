# STRIKELIGHT

*Your thumb draws the strike.* A phone-first 3D fighting game for the browser: two thumbs, landscape. The left thumb steers the body like a trackpad; the right thumb's stroke starts a strike the moment its direction is clear, and the rest of the stroke shapes it.

M1, the feel slice: two fighters, Vela the Lantern Dancer and Roy the Technomancer, on the Upper Ward rooftop, against a bot that reacts on a human delay. Pick yours on the title screen.

## Play

`npm install`, then `npm run dev` and open the URL it prints (add `--host` to reach it from a phone on the same network). Keyboard: <kbd>A</kbd>/<kbd>D</kbd> walk, <kbd>W</kbd> jump, <kbd>S</kbd> crouch, <kbd>Space</kbd> jab, <kbd>J</kbd> <kbd>I</kbd> <kbd>K</kbd> <kbd>U</kbd> <kbd>L</kbd> strikes and grab (hold for heavy), <kbd>Space</kbd> again for the Lantern String; powers <kbd>G</kbd> Lantern Spark, <kbd>R</kbd> Stormcall, <kbd>F</kbd> STRIKELIGHT (pad: <kbd>LT</kbd>, <kbd>RT</kbd>, <kbd>RB</kbd>). Full controls are on the title screen under *How to play* and in [docs/GAME_BIBLE.md](docs/GAME_BIBLE.md).

URL options: `?q=lite|medium|high` forces a quality tier, `?perf` shows draw calls and frame rate, `?seed=N` fixes the match seed.

## Layout

| Path | What |
|---|---|
| `src/sim` | the fight: fixed 60 Hz, deterministic, no three.js, no DOM |
| `src/fighters` | move data, one file per fighter |
| `src/input` | thumbs, keys, pads → one input per frame |
| `src/ai` | bots (same input layer) and headless self-play |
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
| `npm test` | Vitest: sim determinism, frame data, gestures, Light powers |
| `npm run assets` | rebuild every 3D asset in Blender and render the loading screen's key art, optimise to meshopt + KTX2 + WebP, check budgets (`-- --quick` for fast previews, `-- --only vela,rooftop,keyart`) |
| `npm run clips` | retarget the CMU motion capture takes onto Vela → `src/render/clips.gen.json` |
| `npm run moves` | regenerate `docs/MOVES.md` from the move data |
| `npm run balance` | 1,200+ bot matches: side balance and bot ladder → `docs/BALANCE.md` |
| `npm run e2e` | the build in Chromium at 844×390: loads, browser/Node determinism, gestures, pause, a full match |
| `npm run shots` | phone screenshots of title, fight, tell, hit and KO → `docs/shots/` |
| `npm run report` | draw calls, triangles and download size against the budgets → `docs/PERF.md` |
| `npm run gates` | all of the above that gate a merge |

`npm run assets` needs Blender 5.x: set `BLENDER=/path/to/blender`, or unpack it to `~/tools/blender-<version>/`.

Everything here is original, except the motion capture and the font:
- Motion capture: the data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217.
- Fonts: Chakra Petch (SIL Open Font License).
