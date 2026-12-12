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

### D27. Strikes are motion capture, fitted to the frame data
Roy wanted the kicks and punches to move naturally. Procedural poses read as stiff, so six of Vela's strikes now play motion capture of real boxing and martial-arts takes from the CMU Graphics Lab Motion Capture Database: the jab, the cross, the lunging Comet Cross, the Heartline body blow, the low and mid front kicks and the turning Crescent Kick.
- `tools/mocap` (`npm run clips`) parses ASF/AMC, retargets each take to Vela's model space and leg length, and writes `src/render/clips.gen.json`.
- `src/render/clip.ts` time-warps a clip onto the move's startup, active and recovery frames, so the frame data stays the truth and the animation follows it (the same idea as motion warping).
- It scales the clip's step to the move's advance so planted feet stay planted, blends in from her current pose and back out to her stance, and bends the striking limb exactly onto the hitbox at the active frame.

The data is credited in the README: it was obtained from mocap.cs.cmu.edu, and the database was created with funding from NSF EIA-0196217.

### D28. Strings by tapping on
Roy asked for variety in the punches, spinning punches included. Phone fighters that feel good (Shadow Fight 3, HeroVersus) give the thumb a rhythm to follow, so the variety is reached by **tapping on**: a tap during a strike's cancel window chains the next link of the **Lantern String** (jab, Second Spark, Lantern Hook, Comet Spin). The links flow on hit and on block, and on a whiff once the active frames are over, so mashing still ends wide open. Each link combos into the next on hit; the spinning backfist floors them and is very unsafe on block. Bots tap on by level.

### D29. Two more powers on the same meter
The powers needed range and spectacle. Both new ones spend the same Light (D22), so the meter stays the only thing to read:
- **Lantern Spark** (1 cell): a projectile at chest height, one in flight at a time. A jump clears it, a guard stops it, and two Sparks cancel. It answers a turtle at range.
- **Stormcall** (2 cells): a delayed area strike that lands where the opponent stood (28 frames, 0.62 m ring). It controls space and punishes a getup: bots call it on a knocked-down opponent.

They get their own buttons (touch HUD, <kbd>G</kbd>/<kbd>R</kbd>, <kbd>LT</kbd>/<kbd>RT</kbd>) rather than more gestures: the strike side already has enough strokes, and a button that lights up when it is affordable teaches itself. The balance run counts both; the side and ladder gates still pass.

### D30. Afterimages on fast moves
A dash or a Flashstep needed to read as speed, not just as a position change. Fast moves now leave **afterimages**: two or three skinned clones of her body (two on the lite tier), with a rim-lit additive material, snapped to her pose and fading out. Dashes and backdashes also got a wind-up, a lean and a brake, after the "anticipation and follow-through" principle. The clones share her skeleton's pose by copying bone transforms, so they cost draw calls but no extra animation work.

### D31. The model follows a concept turnaround
Roy suggested Higgsfield images to push the character model. One concept turnaround was generated (Seedream, 1.5 credits; the default image model needs a paid plan, which was not bought). It was used as a design reference only and is kept out of the repository. The model is still built entirely by `tools/blender/build_vela.py`; nothing in it is traced or projected from the image. From the concept, the script now adds:
- a taller crest sweeping back from the brow;
- a cut crystal for the lantern;
- three folded plates on the lead shoulder;
- a sash knot with two tails;
- a faceted normal bake, from a decimated copy of the high mesh, so the glass reads as knapped obsidian;
- a cloth mask in the masks texture's alpha, which the game shades as matte, dark woven wraps without clear coat.

Bone-heat weighting failed on most of the body when the crest fin was thinner than LOW's remesh voxel. The crest is now at least 1.6 cm across. The script gives any vertex bone heat misses to its nearest bone, and it fails the build if more than 1% are missed, because one unweighted vertex is enough for the glTF exporter to drop the skin.

### D32. The loading screen is in the HTML
The loading screen used to wait for the 1 MB game script before anything showed. Now the portrait, name, story and bar are plain HTML in `index.html`, so they are up within a few hundred milliseconds. A Vite plugin adds `preload` links for the portrait, both models, the rig, the sky and the light, at exactly the `?v=` URLs the script will ask for, so the downloads run alongside the script instead of after it. The bar eases toward the real progress and creeps while a step takes its time. The GPU steps yield a frame between them, and shaders compile asynchronously where the browser can. The title comes up as soon as it is ready.

### D33. Roy joins the roster: one animator, two bodies
Roy asked to be in the game with his own special abilities. He is built differently from Vela (legs two thirds as long, a longer torso, broader shoulders), and every strike's motion is solved in Vela's body (anim.ts, clip.ts, kick.ts). Rather than a second animator, a **retarget** (`src/render/retarget.ts`) puts her pose on his body each frame:
- the torso's bends, the joints' poles and the hands' and feet's angles carry over as they are;
- the hips drop by her knee-bend scaled to his legs, and the jump (the sim's) carries over whole;
- a hand that isn't striking sits where hers would be from her shoulder, scaled to his arm, from his shoulder, plus his own guard offset;
- a striking hand or foot blends onto the hitbox's exact point over its startup, so on the active frames his fist is where the sim says it is.

His stance (feet and guard) is his own, given in his fighter data (`art.stance`), and the animator plants his feet there.

His body is not night glass, so he wears a second material (`src/render/baked.ts`): the baked atlas, lit like everything else, with the same uniforms as hers so the view drives both alike (the tell's halo, the flash of a clean hit, the Flashstep's unmaking, the KO's dimming, a rim of his colour). His Light shows as circuit traces on the forearms instead of veins.

His powers are **data, not code**: a power move can carry its own shot (`shot`: speed, life, radius, how high a jump must be to clear it, whether it pierces) and its own ring (`ring`: delay and radius). The sim, the bot and the renderer read them through `shotOf` and `ringOf`, which fall back to the Spark's and the Stormcall's, so Vela's behaviour and every replay of her are unchanged. What a power *looks like* is the fighter's art (`art.shot`: orb or bolt; `art.call`: runes or grid; `art.super`: streak or bow).

STORMBOW is a projectile super: time stops while he draws the bow (the bow, the string and the arrow are three ribbons drawn from his hands each frame; the bow in the left hand, the right hand anchored at the jaw), then a fast, piercing arrow at head height. It is fast enough that it can't tunnel past a body in one step (tested), and too low to jump on reaction.

**Balance.** His first moves reached 15–45% shorter than hers, and bots playing him won 5–26% against her. His arms are as long as hers and his shoulders broader, so his punches now reach within a few centimetres of hers; his leg strikes stay shorter and step in further. With 1040 health to her 1000, he wins 46–52% at bot levels 2, 3 and 5. `npm run balance` now gates every fighter against the first: no more than 65% either way.

The title screen has a fighter pick; the bot takes the other fighter, and a mirror match gives P2 the alternate colour.

### D34. Roy moves like himself, and his clothes are in the texture
Roy asked to fight as himself, and for his body to get the same care as his face. That means two things: how he is built and dressed, and how he moves.

**Motion is fighter data.** One animator still drives both bodies (D33), but its feel is no longer fixed constants. They are a `MotionStyle` in `src/render/anim.ts`, and a fighter's `art.motion` overrides any of them:
- the idle: the bounce, the breath and a slow shoulder rock;
- the stance: how far the hips drop and how deep the knees bend, standing and crouching;
- the walk: its rate, a bob and a sway that follow the feet, and the stride;
- how far a hit moves him (`impact`), how slowly he settles from it (`settle`), and how much body is behind a strike (`torque`).

The defaults are exactly the old constants, so Vela moves as she did. Roy stands taller with his feet closer together, rocks and breathes slowly instead of bouncing, walks heavier with a shorter stride, puts more behind his strikes and is moved less by a hit.

A fighter can also have **its own poses** (`poses: 'roy'`). They are worked out in its own body, after the retarget, so they don't pass through Vela's proportions: wrist and elbow targets in the model's space, blended in by a weight (`AnimOut.own`). Roy pushes his glasses up with a small nod in the intro and crosses his arms when he wins, and the default fist raise is skipped for him. All of this is the renderer's: the sim, the replays and the balance are unchanged.

**His clothes are in the texture, not only the mesh.** At 5,000 triangles for the body, a placket, a button or a pocket seam doesn't survive as geometry, so it is drawn into the cloth materials before the bake: the placket's edges, the button rims and the pocket on the shirt; pockets, a fly, seams, a wash and cuffs on the jeans; the runners' panels; the belt loops as their own small strips. The collar is a separate low mesh of 228 triangles, since a voxel remesh rounds a pointed collar into a lump; it takes its skin weights from the nearest body vertex.

**Contact shading.** An AO bake of the high body onto the low one is multiplied into the colour (at most 60%, never below 0.3), so the folds, the tuck, the collar and the belt sit in their own shadow under any light. Thin strips and metal (the placket, buttons, buckle, watch) are left out of it and hidden from its rays, because they speckled the shirt; the result is median-filtered, then blurred. Metals are made non-metallic for the colour bake, or they bake black.

### D35. Strikes bend where a body bends; the camera follows the blow
After playtesting, Roy said the strikes didn't move naturally. Research brief: docs/RESEARCH_MOTION.md.

**A reach limit per arm.** The pose has `reach.armL/armR`: the furthest the wrist may be from the shoulder, as a share of the arm's length. If a target is further away, the fist stops short along the line to it. The animator sets it per kind of strike:
- hook: 0.82, about 110° at the elbow, the elbow out to the side at fist height (half down for a shovel hook to the body);
- uppercut: 0.74, a right angle, the elbow under the fist;
- overhead: 0.9;
- straights and mocap strikes: 1, no limit.

The solver (rig.ts) applies it to each body's own shoulder and arm, so it holds for Roy after the retarget too. Hooks used to straighten to reach the hitbox and read as straights; they now land a few centimetres short of its centre, inside its radius.

**The hands guard the chin.** In mocap strikes the free hand rides a chin guard that turns, drops and leans with the torso, and the punching hand returns to it after contact. The capture actor's hands dropped to the belt. Procedural strikes' free-hand guard now follows the body down into a body shot; it used to float above the head.

**Dynamo is the shovel hook its note describes.** It was the lunging cross clip. Its kind is now `hook`. The sim reads a move's kind only to decide whether it can be fast, and hooks and straights both can, so frame data, replays and balance are unchanged.

**Roy's guard** sits higher and tighter: `guardUp` -0.07 → -0.03, `guardOut` 0.05 → 0.03.

**Directional jolt.** On a hit the camera kicks along the blow and springs back in a few frames:
- sideways for straights and hooks;
- down for overheads and knockdowns;
- up for uppercuts and launchers.

It sits on top of the random-noise shake, which stays. Hit stop is unchanged (5–8 frames for lights, 10–12 for heavies), already in the range fighting games use.

### D36. Slips go left or right; the fight camera stays inside the walls
A slip used to have one direction, into depth on the near side. Repeated slips walked the pair round in a circle until the camera stood behind the parapet or inside the bulkhead and most of the screen was wall.

There are now two slips, `SLIP_L` and `SLIP_R`, relative to the screen:
- touch: a flick down-left or down-right;
- keyboard: Q and E;
- pad: Y plus the stick's side.

The bot uses both.

The camera keeps inside the roof's walls:
1. When its place would be outside them, it swings round the pair by the smallest angle that fits, keeping the same side it last swung to.
2. Failing that, it comes in, rises and looks down.
3. It widens its field of view so both fighters still fit.

On the lake there are no walls and no limits.

### D37. A second stage: Shallows
Shallows is an endless lake at dawn: a hand's depth of still water over a sunken stone terrace. The terrace's edges, seen through the water, are the fight's bounds; beyond them the lake goes deep and runs out to a hazy horizon with ink-wash ridges.

It is all shaders, with no new asset to download (`src/render/lake.ts`):
- one draw for the water, one for the sky, a few for the corner posts, one for the drops;
- the water mirrors the fighters through the rooftop's planar reflection, and the sky analytically where that is off;
- the stone, its caustics and the fighters' contact shadows show through it by Fresnel;
- a footfall, a landing, a dash, a slip, a throw, a knockdown or a hit flash low down puts a ring on the water;
- single drops fall now and then; the falling drop and the ring it leaves come from the same hash, so they meet.

The fighters are lit by a low warm sun, a cool sky and a rim light, and their environment map is this sky, pre-filtered with PMREM. The rain and the city hum are turned down to a hush.

The stage is picked on the title screen, next to the bot level, and Shallows is the default. The design is original: it is not modelled on any existing game's stage.

### D38. Roy's hands are fists
His game hands have no finger bones, and the 0.011 m voxel remesh fused his relaxed open fingers into a mitten, which then sat on the end of every punch. They are now modelled as loose fists:
- the fingers turn a right angle down from the knuckles, making the flat front of the fist;
- the fingers fold back along the palm, the tips tucked in, the little finger's knuckle a little further back;
- the thumb wraps outside them, across the front of the index and middle fingers.

A fused fist is still a fist, and the baked normal map keeps the knuckles and creases. The source model changed (`roy_body.skin_forms`), so the look-dev renders now show fists too.

### D39. Perfect Guard: a timed guard, not a parry button
Guarding is resting your thumb (D5). Starting the guard (putting the thumb down, pressing back, or switching height) within 5 frames (83 ms) of a hit is a **Perfect Guard**: no chip, no guard drain, 12 guard back, a quarter cell of Light, and the attacker's blockstun advantage cut by 8 frames. It gets a 12-frame hit stop, a gold-white ring, a bell and a deflect pose, so the best defensive moment reads as loudly as the best offensive one.

Holding guard never earns one: each guard press counts once. To try for one you have to lift your thumb, and that is the risk that keeps the reward honest. The shape is Garou's Just Defend rather than SF6's parry stance.

Five frames, not SF6's two, because touch has a frame more latency and jitter than a stick. Bots try for it from level 3 (12%, 25%, 40%). The sim tracks it with three new fields (`guardF`, `guardV`, `held`), which are hashed.

Cost: the hash changed, so replays recorded before this don't play back. The research behind it: docs/RESEARCH_FIGHT.md §3.

### D40. PUNISH and Crumple: name the reads, pay them
A hit during a strike's recovery (it missed, or it was blocked) is a **PUNISH**: 1.2× damage, 8 more frames of hitstun (a counter keeps 6), and its own callout and sound. A heavy that lands as a counter or a punish **crumples** them. They stagger where they stand, then fold to their knees from frame 44, and go down at 60. They're hittable the whole way, so a correct read earns a free combo.

They barely move back, a fifth of the hit's push, so the follow-up is in reach. A trial needed that: from half the push, the jab after a punishing Spine Kick couldn't reach. Once they're kneeling, highs pass over the head.

A crumple can happen only once per combo: they can't be crumpled again until they're free, so it can't loop. The renderer slows for a breath as they fold; the sim's step doesn't change.

Cost: another state (`ST.CRUMPLE`) for the animator and the bots to know, and the hash changed. Bots at level 3 and up follow a crumple with a string (standing) or a mid heavy (kneeling).

### D41. Combo trials, solved by the sim
Training has six trials per fighter: a tap string, a string from a swipe, a launch and juggle, a PUNISH into a crumple into a string, a Flashstep to the back of a dummy that has just missed, and a string cashed into the super.

Each trial is written as gestures (tap, swipe high, swipe up long…), not frames. A solver (`src/meta/trials.ts`) finds the timing by running the real sim on a clone. For each step, it tries waiting, walking in or dashing in, picks the earliest frame that lands the step as the next hit of the combo, and backtracks if a later step can't follow. The solver does three jobs:
- the tests prove every trial can be done;
- SHOW ME plays the solved inputs through the live fight, so a demo can never drift from the game;
- the timing shown is the timing the sim really has.

Where a trial needs the dummy to make a mistake, it throws a heavy that misses on a script, the same in every attempt. The trial resets itself after a clear, a dropped combo, or a miss that came and went. A first clear is worth 100 XP. Training also shows the frame advantage of your last strike once you can both act again.

Writing the trials found three that couldn't be done. A jab doesn't combo into a heavy, so that trial was replaced. A Flashstep doesn't reach the back of an idle dummy, which just turns round, so the dummy now misses on a script first. And a PUNISH's follow-up couldn't reach a crumpling opponent, who was pushed half a hit's distance away. That third one was a flaw in the game, not the trial: a crumple you can't follow up is no reward. So the crumple's push came down to a fifth (D40).

Cost: up to 0.4 s of solving the first time SHOW ME is pressed on the longest trial.

### D42. Progression you can see, and nothing to buy
A player level, and a mastery level per fighter (up to 10). Mastery unlocks three colourways each, at mastery 2, 4 and 7. Fourteen titles come from levels, mastery and feats: 25 Perfect Guards, a STRIKELIGHT grade, beating a level 5 bot, clearing the Climb, every trial for a fighter. Records cover the longest and heaviest combos, the best grade, Perfect Guards, PUNISHes and Climbs.

XP comes line by line from the match (played, won, rounds, perfect rounds, style, Perfect Guards), the Climb's bouts, trials and challenges. Three daily challenges come from the date itself, the same three for everyone, with no server.

The rules (docs/RESEARCH_FIGHT.md §6):
- every reward is fixed and shown before it is earned (the next colourway and the XP to the next level are on the title screen);
- nothing is random;
- nothing is bought;
- nothing changes the fight: unlocks are colourways and titles only;
- challenges carry no streak and simply end at midnight;
- there are no timers, no energy and no nags.

No colourway is a tell's colour (cyan, magenta, amber, white, green). In a mirror, the opponent wears whichever of the fighter's two own colours the player isn't wearing.

The profile is one localStorage key (`strikelight.profile.v1`). It is parsed field by field, so a broken or hand-edited save falls back to defaults instead of throwing. `awardMatch` is pure: a match summary goes in, and the new profile and what to show for it come out.

Cost: progress lives in one browser; clearing site data clears it. An account can come with netcode.

### D43. The Climb, and ECHO
Five bouts in a row:
1. the other fighter at level 1, on Shallows;
2. the other fighter at level 2, on the rooftop;
3. a mirror at level 3, on Shallows;
4. the other fighter at level 4, on the rooftop;
5. **ECHO**: your own fighter at level 5, in a cold pale violet that is neither fighter's colour nor any tell's.

One loss ends the run. A run is scored from each bout's level, the health kept, perfect rounds, style and speed, plus 2,500 for clearing it. The best run is kept per fighter, so a cleared Climb still has a better run in it. Between bouts the results screen pays out and offers the next bout. Nothing carries over except the score.

Cost: ECHO is the level 5 bot in a new colour, not a learned copy of you. The deterministic sim and replays make a real "Echo" (a ghost trained on your inputs) possible later.

### D44. Combo grades and the results screen
A finished combo is scored from:
- its damage;
- its hits;
- the different moves in it;
- how it opened (counter +10, punish +12, crumple +20, a back hit +8);
- a super, a launch or a KO.

A combo of three hits or more, or 200 damage or more, is graded beside its counter: NICE, SHARP, SURGE, OVERLOAD or STRIKELIGHT. Each grade has its own size, light and rising arpeggio; STRIKELIGHT gets thunder. A tap string grades SHARP. The top grade needs a crumple, a long route and the super to finish. The score is pure, and tests pin the thresholds; the sim never sees it.

The results screen keeps the verdict and the match's numbers on the left. On the right, it pays out what the match earned, one line at a time:
- the XP;
- the level and mastery bars filling;
- challenges ticked;
- unlocks revealed;
- records set.

The title screen shows your level, the bar to the next, your fighter's next colourway and today's three challenges, with how far along each is.

### D45. Sweeps drop and turn; hands stay out of bodies
A sweep is its own solver (`kick.ts`, `sweep()`). The hips drop to a fixed height, the leg is solved straight with the ankle skimming the floor, the body turns whole turns, and both hands plant on the floor in the torso's frame. Its lean is in the body's own frame, so it can't flip backward mid-spin. A low knockdown is a trip, not a launch: about 12 frames off the floor, the feet going out first and the hands reaching down. Every hand target is kept outside the fighter's own torso, which is measured off its mesh at load (`rig.ts`). This is a general fix for poses written for Vela's slim body sinking into Roy's broad one, not a per-move patch. Research: docs/RESEARCH_CONTACT.md §1.

### D46. Inertialization at every hand-over
When what drives the pose switches (a strike starts, a strike is cancelled into another, a string reuses the same fist), the old pose's offset and velocity decay on Bollo's quintic. The decay always ends before the new strike's first active frame, so timing and contact don't change.

### D47. About twice the Light, and it gathers on its own
Light gain from hits, hurts and blocks is about doubled. A trickle adds a cell about every 25 s (faster walking in), and every round opens with a cell lit. Powers become a choice every exchange instead of once a round.

### D48. BURST
Two cells, spent by tapping a power while in hitstun, blockstun, a juggle or a crumple. You are untouchable throughout, and a shockwave on frame 7 throws anyone within 1.75 m off. Both fighters are free at about the same moment, so it buys back neutral rather than a punish. The power buttons turn into a pulsing BURST when it is available. Bots use it about once per combo, scaled by level.

### D49. Sound in four layers
Every hit has a transient, a body, a saturated sub and a tail, sent to a short room and a long dark hall. The master goes through a warm low shelf, a softened top, a glue compressor and a limiter. The thin high "glass" partials are gone, and counters ring as dark metal around 196 Hz.

### D50. Smoother bodies, finer edges
On medium and high devices, each fighter's skinned body gets one level of Phong-tessellated subdivision at load. Silhouettes round off while every original vertex, including all of Roy's face, stays where it was. Multisampling (4×) is on for every tier except software renderers, and the lite tier's pixel ratio cap rises to 1.5.

### D51. The painted-cel look
Fighters are lit the way Arc System Works makes 3D read as drawn (Motomura, GDC 2015): one key light per fighter fixed to the camera, a hard terminator, the shade colour a cool tint of the albedo, a warm band where skin is lit through, a crisp highlight on glossy parts and a hard back rim. The face's threshold is biased toward the light and softened, so a shadow never cuts it in half (Arc hand-edits face normals for the same reason; we can't, so we bias). An inverted hull draws the ink line: the same skinned body pushed out by a constant number of pixels and drawn from behind, coloured from the body's own atlas at about a fifth, so lines on skin are brown and on denim navy. It changes how light lands on Roy's model, not the model: his face, atlas and rig are untouched. A share of the stage's own light still lands on top, so flashes and lamps read. One uniform blends it in, so the setting (*painted / classic*) switches live. Vela keeps her glass and gains the rim and the line. The lines stay out of the planar reflections.

### D52. SKYBREAK is its own sim
The sky's fight (src/sky/sim.ts) is a second deterministic sim, not flags on the ground's. The ground sim is a line fight: one axis, heights by band, frame data computed against a plane. Flight changes every rule (range, facing, what a guard means, where a body can be), so bending match.ts to fit would have put 1,000 lines of tested ground fight at risk for every sky rule. They share the input encoding (the same swipes), the bots' shape and the hashing discipline.

### D53. One animator, a stand-in, and a holder
The sky doesn't get a second animator. Each frame the sky fighter is translated into a stand-in ground fighter that the animator already understands (a rush hit plays a jab and its string's links, a smash a heavy straight, a tumble a launch, a vanish a Flashstep, Roy's beam STORMBOW's draw), with the sky's frames mapped phase to phase onto the ground move's so contact lines up. The animator's new `sky` flag keeps the feet hanging in every state. The whole body then sits in a holder that the sky places and turns: at the chest, facing them, leaning into flight, banking round a strafe, tumbling head over heels. Poses the ground never needed go over the top through a pose hook: the flying fist, the charge, the blasts, Vela's beam and the Burst. Every strike, mocap clip, hit reaction, tell and colour carries over for free.

### D54. In the air the left thumb is a stick
On the ground the left thumb is a trackpad (you move at the thumb's speed, and stop when it stops). In the air that fails: flight should hold its speed while the thumb holds still. So in SKYBREAK the thumb is a stick from wherever it lands: across strafes round them, up and down climbs. Held inside a small still zone it guards, which keeps the ground's rule (thumb down and still is guard). Flicks keep their meaning by direction: up dashes in, down backs off, sideways dashes that way, and two flicks down vanish (the ground's two flicks back for a Fade).

### D55. Light is three cells in the sky too
The sky could have had a bigger meter, but the HUD, the coach marks and the player's habits all read three cells. Blasts cost a quarter cell, the special one, Burst two, the beam all three. Charging gathers Light in the open at a risk.

### D56. Checked without a browser
The machine this was built on couldn't run a browser. So: every custom shader is assembled the way three.js assembles it (a WebGL 2 context mocked far enough for the renderer to build programs) and compiled by glslangValidator (`npm run shaders`); and whole bot matches run through the real models (textures stripped), views, animator, arena, camera and mode on the same mock (`npm run sky:smoke`), failing on any exception or NaN. Both are in the gates. Neither shows what a frame looks like.

### D57. Look at the bodies with no GPU
The build machine still can't run a browser, and Roy saw the fighters looking wonky. So `npm run poses` (tools/pose_shots.ts) draws them anyway: the real models, views, animator, rig and retarget, posed by real bot matches or held test poses, skinned on the CPU with the same bone matrices the GPU uses, and rasterised as clay to PNG contact sheets (tools/softrender.ts). It can colour each vertex by the bone that carries it. It shows shape, pose and deformation, not the game's shading. Every fix below was found and checked on those sheets.

### D58. The forearm and shin only hinge
The solver turned each forearm by its own reference (the direction back to the shoulder), which disagreed with the upper arm's by up to half a turn. Linear blend skinning averages the two bones' matrices across the elbow, and two bones twisted against each other average to a pinch: the elbow collapsed to a neck (the "candy wrapper"), worst on Roy. Now the upper arm and thigh turn so their rest hinge faces the way the joint now bends (the pole when the limb is straight, the shortest swing when even that is undefined, so a straight punch never flips), and the forearm and shin are their parent's turn plus a pure hinge. A twist between them is impossible by construction.

### D59. Joints bend at the joint
Roy's skin blends thigh into shin (and upper arm into forearm) along most of the limb, so his short, baggy legs bent like a rubber hose. At load, `tightenHinges` re-blends just the vertices carried by those two bones across a band of a few centimetres either side of the plane that halves the bend. His triangles that were wound inward are turned out, and his skin is drawn front faces only: his clothes are shells over shells, and with both sides drawn the insides showed through wherever a pose folded them. Through a seam you now see the ink outline's hull, which reads as a drawn line.

### D60. Strikes land on the body, and bodies don't sink into each other
The animator aims a strike at the sim's hitbox, which sits inside the defender (deeper into a broad body). After posing, a striking fist or foot that ends inside the other fighter's torso (spine segments out by that body's measured girth, the head a ball) is moved to the surface and the limb solved again. And because the sim's push boxes are the same for everyone, a broad body and a lunging one could overlap: if the two torsos overlap along the line between them, both views ease apart by half the overlap. Both are visual only; the sim, the hitboxes and the replays are untouched. Roy stands a little taller and sinks less into a lunge (`hipDrop`), with his knees less splayed.

### D61. A quiet HUD that lives by the fighters
The bars are hairlines; the guard shows only once it's worn; the top of the screen settles back after a couple of seconds with nothing new on it (damage, full Light, the last ten seconds bring it back). Callouts, combo counts and grades hang beside the head of the fighter they belong to instead of in fixed corners. The bodies carry the rest: veins fill with Light, cracks show the damage.

### D62. Every move on its own, frame by frame
`npm run poses moves` throws each move of each fighter at a standing opponent from where it reaches and draws the pair from the side every few frames, from the first frame until both are back in stance (MOVES, CHARS, STEP, FROM, TO, BLOCK narrow it). The sim's events are passed on to the views as main.ts passes them, so hits, sweeps and landings move the bodies on the sheets too. Without that, the earlier sheets never showed a hit reaction or a trip.

### D63. A trip turns the body over; a blow from above drives it down
A sweep takes the feet first. The legs swing up about the hips, a little ahead of the body's turn and thrown past its line. The body turns over backward fast, the arms fly up (the startle), there's a beat at hip height, then the drop gathers speed (a fall accelerates) into a breakfall slap. An overhead that knocks down is now a slam in the sim too (`TUNE.slamVy`, `slamVu`): a short, low drop where they stand, like a sweep, not a launch. In the view, the head and chest are driven down, the knees buckle, the seat hits the floor and the body goes back onto it.

### D64. Two-handed blows, throws with beats, a floor that answers
A move with `both` brings the free fist in beside the striking one from early in the wind-up (Roy's Thunderclap is a double-fisted hammer). A throw now has beats across the sim's 40 held frames: grip, a dip, a hoist that lifts them off their feet with their legs kicking, then a pivot through the hips that slings them out where the sim's launch takes over. When a knocked-down body lands, a flat ring of its own light runs across the floor, with a camera thump.

### D62. A steadier pace, by default
After playing it live Roy found it too fast to engage: either in contact or not. The sim keeps its 60 frames a second of game time; Settings → Pace feeds it, and the bodies, effects and camera with it, at a share of real time: steady (0.82, the default) or quick (1, the old speed). Every frame count, every replay and every test stays as it was. In the sky, flight is slower (9 m/s at full stick, from 12), dashes shorter, and the first tap of the rush flies you in from up to 12 m instead of 30, so there's a middle distance to fly round them, throw Light and choose when to go in. The bots stay even (Vela 53% at level 3, 47% at 5, over 30 matches each).

### D63. Less clipping in the air, and a camera that keeps them in view
The sky keeps the two chests 1.6 m apart (from 1.35), strikes stop at the body they meet as on the ground (D60), and the over-the-shoulder camera swings wider, higher and further back up close, so your own body doesn't stand between you and them in a rush. Transitions between states (not strikes, which still land on time) blend over a quarter second instead of a sixth.

### D64. The whole screen on a phone
Fullscreen is asked for (and the screen held in landscape) as every fight starts, ground or sky, and again on any tap in a fight that finds it gone. iPhone Safari has no fullscreen for a page, so the game ships an install manifest (fullscreen, landscape, icons) and the title tells iPhone players, three times at most, to add it to the home screen and play from there.

### D65. Drawn motion through springs, and a bend side that holds
Following Holden's spring roll-call: each drawn wrist, ankle, the root and the torso angles pass through a double critically damped spring (20 ms half-life) before the IK solves them, and the elbow and knee pole directions ease over 45 ms and 60 ms. Two-bone IK remembers which way each limb bent, keeps that side when the pole's answer is weak, and turns the bend plane at most 0.3 rad a frame, so an elbow or knee never flips through the limb. Visual only; the sim is untouched. On the same four bot matches the frames with a jerking joint fell from 16.3% to 5.1% (`npm run poses -- pops`). Sources in docs/RESEARCH_FEEL.md.

### D66. Hitstop the way Sakurai describes it
On a hit both bodies shake through the freeze: the one hit hard, the one hitting about a quarter as hard, both scaled by the blow's power, horizontal only, fading fast once the freeze ends. A block shakes the striker too unless it's a Perfect Guard. A struck body blends into its reaction in 50 ms (Bollo's inertialization; hit reactions start from the damaged pose), other transitions keep a quarter second. Hitbox and frame data unchanged.

### D67. Bots play footsies
Neutral was contact or nothing: bots wanted 1.25 to 1.65 m, inside each other's reach (about 1.6 m). They now hold just outside the other fighter's longest quick poke, step in and back out now and then, poke from the edge of their own reach, and stuff a walk forward with a fast straight once they have seen it, after their reaction delay (Maj's Footsies Handbook, the Pokkén primer). Over 24 bot matches, time spent inside 1.4 m fell from 70% to 50% and mean distance rose from 1.23 m to 1.61 m. The line is drawn from both reaches alike (hover outside the longer, poke inside the shorter): drawn from each fighter's own, Vela's few extra centimetres took Roy vs Vela to 30% and failed the roster gate. A poke from the edge lands alone, so the match-summary test now uses seeds where a combo happens.

### D68. A research doc
docs/RESEARCH_FEEL.md lists each source read for the feel of the game and what it changed, or that nothing was built from it yet.

### D69. Seven-part team pass (Dec 12)
Roy asked for the whole game to be researched and rebuilt as one push. Seven parts were done side by side, each with its own research notes in docs/research/ (motion, impact, movement, characters, sky, ui, perf), then merged. D70 to D76 summarise them.

### D70. Feet that stay planted (docs/research/motion.md)
Springs run by strike phase: crisp only through a strike's drive, softer elsewhere. Feet are smoothed in the world and lock while planted, strides scale with speed, recoveries return on an arc, hit reactions read by height and direction, a getup has two beats, and idles shift weight. Planted-foot drift fell from 2.57 to about 1.1 mm a frame; the Floor Sweep's late elbow jerk is gone. The pops tool now measures in world space and splits intended snaps from unwanted jerks.

### D71. Hits you can read at a glance (docs/research/impact.md)
Trauma-based camera shake on smooth noise (Eiserloh), leaning with the blow; the camera fits both bodies with the real field of view and keeps clear of them; distinct hit marks for hit, counter, punish, block, Perfect Guard and KO; a one- or two-frame ink impact frame on weighty hits; a KO beat (a 0.16 s stop, a held close-up, an eased slow-down, a moment of silence); audio with pitch and volume variation that climbs through a combo; Light gathering in the hand before a power. With reduced motion on, shake, punch-ins and zoom blur run at 40%.

### D72. Movement with weight and a way round (docs/research/movement.md)
Walking ramps up over 6 frames and stops over 4 with the guard still instant; flicks made a little early are kept for 7 frames; a dash stops short into guard from frame 12, a backdash commits; slips stay on a circle round the opponent and chain, so you can walk round them; a flick straight back within 180 ms is the thumb going home and sends nothing. Bots backdash and slip round at the higher levels. Balance gates pass.

### D73. A cleaner cel look and less pinching (docs/research/characters.md)
Face normals bent toward a sphere (the Guilty Gear Xrd technique), warmer, lighter shade on skin than cloth, a hard rim light with each fighter's hue, outlines welded across seams with per-part width, and a 60/40 blend of dual quaternion and linear skinning, which cuts collapsed edges at the shoulders and hips by 15 to 45%.

### D74. SKYBREAK with weight and a calm camera (docs/research/sky.md)
Flight relative to the opponent, so circling holds its distance; glides out of a stop; drift apart when nobody is attacking; blows stop at 1.65 m chest to chest (no frames under 1.55 m, from hundreds). The camera follows the line to the opponent on a spring with a dead zone and a turn cap (mean turn 111 to 33 deg/s), cuts instead of whipping after a vanish, and widens and rolls slightly with speed. Sky bots stay even over 120 matches.

### D75. The phone around the fight (docs/research/ui.md)
Power buttons with larger touch areas that fire on lift or a 170 ms rest and become a strike if the thumb slides; a ring under every strike touch; short haptics with a rhythm per read (Android); FIRST STEPS, an eight-step drill for new players (TRY THE BASICS in How to play); reduced motion fades callouts in instead of hiding them; outlined callouts; bigger small targets; safe-area insets; more robust fullscreen and landscape lock.

### D76. Smooth frames on any phone (docs/research/perf.md)
The shader warm-up now compiles against the real render target and draws one full hidden frame, so no program or geometry is built mid-fight (25 and 53 before). Frames advance by whole display refreshes with the rounding error carried, a stall resyncs instead of replaying steps, phones cap at an even 60 (90 Hz stays 90) and drop to half rate only if frames keep missing. Dynamic resolution scales the 3D targets on smoothed frame time with hysteresis, then steps quality down if a phone is still too hot. Per-frame garbage fell from 153 KB to 100 KB. ?perf shows the live numbers.
