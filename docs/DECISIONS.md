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
The claude.ai viewer won't serve `.glb` or `.hdr` among a page's files. For that link only, the two GLBs are uploaded to the artifact's asset store and the HDR goes up base64-encoded as `assets/env.hdr.b64.txt`. A small `assets/hosted.json` tells the loader where each file lives. Netlify and local builds have no `hosted.json` and load `assets/` as usual. Cost: publishing to claude.ai is a manual three-step job (page, assets, map) until Netlify is linked.

### D19. No WebGL 2, no black screen
If the browser can't create a WebGL 2 context (switched off, blocklisted, or too old), the game says so and suggests a fix instead of failing silently.
