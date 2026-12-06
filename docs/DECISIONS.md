# Decisions

Each entry: what was decided, why, and what it costs. Newest at the bottom.

### D1. This repo becomes STRIKELIGHT
The Angular icon library is gone; Vite 8, strict TypeScript 5.9 and three.js 0.187 replace it. Roy asked for one repo, not two. Cost: the old history stays in git, unrelated to the game.

### D2. A deterministic sim with no three.js and no DOM
`src/sim` steps at a fixed 60 Hz using lookup-table trig, a seeded PRNG (mulberry32) and an FNV hash of the whole state every frame. It runs the same in Node and in every browser, which the e2e gate checks hash for hash. That is what replays, rollback netcode and Echoes (ghost opponents) all need later. Cost: no `Math.random`, no `Math.sin`, no clocks in the sim, ever.

### D3. Moves are data; frame advantage is computed
Each fighter is one file of move definitions. Advantage on hit and block, and MOVES.md, come from the data (`src/sim/framedata.ts`), and a design lint flags anything fast, safe and strong at once, or a tell under the floor (10 frames, 16 for heavies). Cost: a move's feel lives in numbers, not in an animation file.

### D4. Commit then refine
A strike fires ~16 px into a stroke, the moment its direction is stable; the rest of the stroke upgrades it (heavy, hook, charge, feint) during startup. Waiting for the finger to lift felt like lag. Each refinement is its own event on its own frame, so replays re-run exactly what was drawn.

### D5. The body thumb is a trackpad
Walking speed follows the thumb's own speed and stops when it stops; flicks are fast-and-far over 70 ms. A virtual joystick drifts and needs a home position; a trackpad doesn't.

### D6. Bots use the input layer
Bots send the same gesture events a thumb does, see their opponent only after a human reaction delay (300 ms at level 1, 150 ms at level 5), and draw randomness from their own seeded PRNG. They can't block what a person couldn't, and bot-vs-bot matches replay exactly.

### D7. Animation is procedural, driven by frame data
The sim says where the striking limb's tip is on each frame (`windup → from → to`). The renderer solves the pose from that with two-bone IK, critically damped springs, planted feet that step instead of sliding, and limb stretch up to 1.16× on active frames (a smear). The hitbox and the drawn fist are the same point, so what you see is what hits. Cost: poses are only as good as the solver; hand-keyed clips can layer on later.

### D8. Blender, headless, from the first milestone
`npm run assets` runs Blender scripts in `tools/blender` that model, sculpt (skin modifier + voxel remesh), bake (normals, AO, light masks, the arena's lightmap with Cycles), rig and export. Then the optimiser meshopt-compresses and quantises the GLBs and turns every texture into KTX2 (UASTC + zstd). Scripts and exported GLBs are committed; Blender never is. Exported files are never hand-edited. Cost: a full rebuild takes ~20 minutes on 4 CPU cores.

### D9. Baked light, live fighters
The arena is unlit at runtime: one lightmap (RGB light, A wetness), decoded from a range-encoded PNG (`(linear/6)^(1/2.2)`), plus live extras the bake can't know about: blob shadows under the fighters, impact light, rain ripples and a planar reflection on wet ground. The fighters are lit live by point lights placed where the baked neon is. Cost: the arena can't change its lights at runtime beyond the flicker of its neon tubes.

### D10. Post: HDR, mip-chain bloom, AgX with a punchy look
A half-float scene target (MSAA on medium and high), a 13-tap bloom down a mip chain with a Karis-weighted first pass, then AgX tone mapping with Blender's "punchy" contrast and saturation, vignette, a little grain, and per-hit chromatic aberration, flash and zoom blur. The punchy look keeps blacks deep and neon saturated, which the night roof needs.

### D11. Three quality tiers, chosen per device
`lite`, `medium`, `high` (MSAA, bloom depth, reflection resolution, rain, particle counts, pixel ratio). The chip is matched against a table of known GPUs (adapted from Mother City). Phones never start on high, because they throttle after a few minutes. `?q=` or the title's Settings override it.

### D12. Fighter colours stay out of the tell palette
Vela's veins were magenta and her mirror colourway cyan, which are the mid and high tells. They are now violet and ember crimson, so a lit limb always means a tell. Tell glyphs also differ by shape (triangle, dot, chevron, diamond) for colour-blind players.

### D13. The duel circle is a ring, not a star
The first inlay was an eight-pointed star in a circle, which reads as an occult symbol. It's now a broken ring with a start line for each fighter.

### D14. Effects are CPU-simulated and drawn in one call
Sparks, embers, splashes and motes share one instanced pool; sparks are drawn as streaks as long as the distance they travel in ~1/40 s. A few hundred particles cost nothing on the CPU, and every effect stays easy to tune.

### D15. Every sound is synthesised
Web Audio: hits are a falling sine thump, a noise crack and inharmonic "glass" partials; blocks are a bright clack; the rain, the city hum and an adaptive music loop are generated too. Nothing to download, and every sound is shaped by what caused it. Cost: it sounds synthetic up close; recorded layers can come later.

### D16. Deploys: Netlify per pull request, claude.ai as the fallback
`netlify.toml` builds every PR into its own preview. Until Netlify is linked to the repo (one tap from Roy), each build is also published as a private claude.ai artifact so there is always a link to open on a phone.

### D17. The KTX2 transcoder ships in the bundle
three r187's KTX2Loader imports its Basis transcoder, so Vite hashes it into `/bundle` (cached forever). The earlier copy in `public/basis` was dropped.

### D18. The claude.ai link hosts the models as assets
The claude.ai viewer won't serve `.glb` or `.hdr` among a page's files. For that link only, the two GLBs are uploaded to the artifact's asset store and the HDR goes up base64-encoded as `assets/env.hdr.b64.txt`. A small `assets/hosted.json` tells the loader where each file lives. Netlify and local builds ship an empty `hosted.json` (`{}`) and load `assets/` as usual. Cost: publishing to claude.ai is a manual three-step job (page, assets, map) until Netlify is linked.

### D19. No WebGL 2, no black screen
If the browser can't create a WebGL 2 context (switched off, blocklisted, or too old), the game says so and suggests a fix instead of failing silently.

### D20. Kicks are posed in angles, from the hip
Feedback: the kick's leg motion looked unnatural. The foot was dragged along straight lines between data points, and the IK knee always pointed forward. Every kick now comes from `src/render/kick.ts`. It poses the leg as a thigh frame (direction and kneecap), a knee flex and a foot point, and blends between those, so the foot travels the arcs a real hip and knee make. The beats are:
1. weight onto the standing leg;
2. chamber;
3. snap from the knee;
4. hold;
5. re-chamber;
6. set down.

Each style has its own shape:
- **Front snap kicks** (Ankle Flick, Shin Flick) and the **push kick** (Spine Kick) chamber in front.
- **Round kicks** (both Crescents) turn the hips over and whip the shin across.
- The **axe kick** raises a straight leg and drops the heel.
- **Sweeps** and the **spinning heel** carry the leg round with the turn.

Around the leg:
- The standing foot pivots on its ball, lifts its heel and slides with the hips instead of stepping.
- The torso leans away from the leg.
- One arm guards the chin while the kicking side's arm swings to counter the leg.
- The hips travel forward just far enough for the ball of the foot to reach the hitbox. The leg barely stretches, where it used to stretch by 12%.

The ankle is measured from the posed hip joint, so the knee's shape survives the torso's springs. The sim and its frame data are unchanged; `tests/kick.test.ts` checks that the leg keeps its length, starts and ends on its own spot, and lands on the hitbox.

### D21. The portfolio is the phone link
STRIKELIGHT is served at https://roymootsana.art/strikelight/ by Roy's portfolio (`Royverse/portfolio-v1`), the way his other apps are: the build is committed under `src/strikelight` and `scripts/copy-static.js` copies it into the site. Two changes make it safe there:
- The portfolio caches every `.webp` for a year, so each asset URL carries a hash of its file (`?v=`, computed in `vite.config.ts`).
- The build ships an empty `hosted.json`, so the console stays clean.

### D22. One meter, three cells, three powers
Roy asked for powers: shadow steps, vanishing, appearing behind the opponent, an epic bout. They all spend one resource, **Light** (300 = three cells), so the decision in the moment stays legible: one bar, and the body shows how full it is.
- **Flashstep** (1 cell, a second dash mid-dash): vanish, re-form behind them, turned to face their back. Its target is worked out again at the moment she appears, so it lands behind where they are, not where they were.
- **Fade** (1 cell, a second backdash): vanish backward, 2.6 m.
- **STRIKELIGHT** (all 3): the super. It is a pass-through strike: it travels only during its active frames and sweeps the whole path for hits, so it connects from point blank to 2.4 m.
- **Back hits** do 1.15×. That is the reward for a Flashstep read.

Light comes from landing (0.16 × damage), taking (0.12×) and blocking hits, so the player who is losing still builds toward the comeback. Bots use the powers by level (`power` in `src/ai/bot.ts`). The balance run lands near one super a round, and the side and ladder gates still pass. `tests/powers.test.ts` pins all of it.

### D23. The super is a drawn bolt
On a phone the super had to be as satisfying to perform as to watch, without a fourth button in the way. It is a **zigzag** drawn on the strike side: two sharp turns (each ≥ 95° within 34 px) inside one stroke. The stroke turns bright white the moment it reads as a bolt, and the phone gives a double pulse.
- The gesture tests show the shape is deliberate: it fires on 48 or more of 50 drawn zigzags, and never on a V, a hook or any of 200 random strokes.
- For discoverability, a bolt button also appears on the strike side whenever Light is full. Keys: <kbd>F</kbd> or <kbd>O</kbd>. Pad: <kbd>RB</kbd>.
- A coach mark teaches each power once, the first time it is affordable, in the words of the device in use.

### D24. Black silhouettes; light is earned
Roy's references were black silhouettes against bright mist, with refined glowing accents. The fighters are now **night-glass**: near-black, clear-coated, with a bright rim.
- The veins carry the meter: dim at 0, brighter with each cell, storm-white and flickering at full, with arcs crawling over the body.
- The eyes always burn: two slits on the mask, the one constant point of light.
- A lantern glows at the heart.
- A Flashstep dissolves the body with a noise threshold and a hot edge, the same shader in both directions.

### D25. The storm is drawn live
The city backdrop is rendered with a transparent sky (`--skip-bake` re-renders only the backdrop and the environment). The game's sky shader draws the storm behind it: a moon with a halo, drifting clouds with silver edges, mist at the horizon, and lightning. Live lightning can strike on cue: every STRIKELIGHT calls a bolt out of the sky, and random strikes light the rim and the stage between them. Thunder follows each flash after a delay.

### D26. The key art is the game mesh
The loading screen's portrait is rendered by `tools/blender/render_keyart.py` from `build/assets/vela.glb`, so the art can never drift from the fighter.
- **Pose.** IK on the arms, and bones turned in armature space so the importer's bone rolls don't matter.
- **Material.** The same night-glass, veins from the masks texture, and a lantern placed by each vertex's rest position.
- **Sky and mist.** Painted with numpy onto planes that fill the camera's view. The sky plane really lights her rims; the mist plane is seen only by the camera.
- **Post.** Bloom, vignette and grain, saved through AgX.

`keyart.json` records where her eyes land, so the loading screen can lay a breathing glow exactly over them. The screen fades the portrait up, slowly breathes it and flickers lightning across it. It stays at least 1.8 s once shown (a tap skips it), then dissolves into the title.
