# Devlog

## 2026-12-05: M0 and M1

**Foundation.** The Angular icon library is out; Vite, strict TypeScript and three.js are in. The sim came first and stayed pure: a fixed 60 Hz step, LUT trig, a seeded PRNG and a hash of the whole state per frame. Vitest replays matches and checks every frame's hash.

**Input.** The right thumb's stroke commits a strike 16 px in and refines it after (heavy, hook, charge, feint). The left thumb is a trackpad: walk at the thumb's speed, flick to jump, dash or slip. Keys, pads and bots all send the same gesture events into one funnel.

**Blender.** `npm run assets` builds everything headless. Vela is modelled from skin-modifier chains and sculpt blobs, voxel-remeshed into a ~127k-face high poly, then decimated to a 14,000-triangle low poly. Normals, AO and two light masks (veins, cracks) are baked from high to low. She is auto-weighted to a 21-bone rig and exported. The rooftop is modelled and lit, with a 2048² lightmap baked in Cycles (light in RGB, wetness in alpha). The city is 320 procedural towers rendered to a 4096×2048 panorama, plus an HDR environment for reflections. The optimiser turns all of it into meshopt GLBs with KTX2 textures and checks the budgets.

**Animation.** No keyframed clips: each strike's tip follows its frame data (wind-up, contact, follow-through), and a solver turns that into a body using two-bone IK, springs, planted feet that step and limb stretch on the fast frames. Hits kick the springs; knockdowns blend into lying poses.

**First light.** The first browser run worked end to end. The first screenshots showed four things to fix:
- **Haze.** The whole frame was a milky pink. Bloom was not the cause; the magenta sign light flooded the bake and the tonemap was flat. The composite also never encoded to sRGB. Fixes: sRGB encoding, a "punchy" AgX look, a focused sign light and a dimmer sky fill for the rebake.
- **Invisible effects.** Particles, rain splashes and floor ripples were back-face culled, because the quad's basis was mirrored. Sparks are now streaks as long as the distance they travel.
- **Colour clash.** Vela's magenta and cyan were the mid and high tell colours. They are now violet and crimson.
- **Floor star.** The duel-circle star read as an occult symbol. It is now a broken ring with start lines.

**Gates.**
- `npm run balance`: 1,200 mirror matches, P1 wins 51.6% (gate 45–55%), and each bot level beats the one below.
- `npm run e2e`: the production build at 844×390 passes all of these:
  - it loads;
  - three seeds hash identically in the browser and in Node;
  - a swipe gives a straight, an upward swipe a rising strike, a tap a jab, and a flick a jump;
  - pause works;
  - a full match plays to the results screen.
- A `?fixed` timestep makes screenshots deterministic, even on a software renderer.

**Second pass.**
- **Rebake.** The rooftop now has a 2048² lightmap with deep shadows and pools of light, and a broken ring instead of the star. The city is a crisp 4096×2048 panorama (the earlier one was a 1024² quick build). A gain on the baked light (0.72) darkens the stage so the obsidian fighters stand out.
- **Torso lean.** A suspected sign error in the rig turned out to be a misread screenshot. Measured in world space, positive pitch leans her toward the opponent, as the animator assumes.
- **KO.** It no longer whites out the frame: a smaller ring, a burst of the loser's own colour on the roof, and a gentler flash.
- **Menus.** The how-to sheet fits a phone held sideways, BACK sits in the corner, and the grab tell is listed. A best combo under two hits shows a dash.
- **Harness.** The preview server starts vite directly in its own process group, so every gate shuts it down cleanly.
- **Phone link.** The build is published as a private claude.ai page (D18). In the viewer, WebAssembly, blob workers and the page's own files all work. Without WebGL the game now explains itself (D19).


**Third pass: natural kicks.**
- **The complaint.** Roy said the kick's leg moved unnaturally.
- **A pose lab.** Debug hooks let a browser script queue player 1's inputs, draw frames one at a time and pin the camera, so any move can be shot frame by frame from the side, the front and above.
- **What it showed.** The kicking foot slid along straight lines, and the knee pointed forward whatever the kick. The leg stretched 12% to reach. The body barely turned, and the foot dragged back along the floor.
- **The fix.** Kicks are rebuilt in `src/render/kick.ts` (D20): chamber, snap, re-chamber and set down, with hip turnover, a pivoting standing foot, a lean away from the leg and counterbalancing arms.
- **Hooks.** The hook now cocks with the elbow up and swings level from the hips, instead of winding the fist out wide behind her.
- **Deploy.** Live at https://roymootsana.art/strikelight/ through the portfolio (D21).

## 2026-12-06: Kindled

**The ask.** Roy said the fighters looked like placeholder dummies. The game needed character and soul, and STRIKELIGHT had to "seep through every pore". He asked for:
- powers: shadow steps, vanishing, appearing behind the opponent;
- controls that are easy and, above all, satisfying;
- black silhouettes with refined glowing accents, after his references;
- a loading screen like a fighting game's: epic, a character with lore, eyes glowing, large and ethereal.

**Powers (D22).** One meter, Light, three cells:
- **Flashstep:** dash twice to vanish and re-form behind them.
- **Fade:** the same vanish, backward.
- **STRIKELIGHT:** the super. Time stops, lightning comes down into her, and she goes through them as the bolt.

Back hits do more. The super is a pass-through strike that sweeps its whole path, so it connects from point blank; it also cancels out of any grounded strike. Bots use all three powers by level. `tests/powers.test.ts` adds 13 tests.

**Controls (D23).** The super is a drawn zigzag, a bolt: the stroke flares white and the phone double-pulses the moment it reads. It fires on at least 48 of 50 drawn bolts and never on a V, a hook or any of 200 random strokes. A bolt button appears when Light is full; keys and pads have their own buttons. Each power is taught once by a coach mark, in the device's own words.

**Look (D24).**
- The fighters are night-glass: black, clear-coated, rimmed.
- The veins carry the meter: dim when empty, storm-white at full, with arcs crawling over her.
- Two eye slits always burn, and a lantern glows at the heart.
- A Flashstep dissolves her from a noise threshold with a hot edge, leaves a glint where she will appear, and re-forms her. The super pulls the camera in close, drains the colour, calls a bolt from the sky and leaves a jagged streak through the opponent.

**Storm (D25).** The city is re-rendered with a transparent sky, and the game draws the storm behind it, live: a moon, clouds, mist and lightning, with thunder after each flash. The super calls its own bolt; between supers, random strikes flash the rim light.

**Key art (D26).** `render_keyart.py` poses her own game mesh in Cycles: a high guard, head bowed, eyes burning, the moon set behind her head like a halo, storm and mist painted around her. The loading screen is now that portrait, with her name, her story, the bar and rotating tips, and the glow on her eyes breathes. The first renders came out grey: the area lights were washing out the night-glass. With the lights nearly off, the moonlit sky plane alone rims her, and she reads black.

## 2026-12-07: Lantern String

**The ask.** Roy wanted the fight to feel fluid, natural and satisfying:
- more natural movement, the kicks above all;
- variety in the punches, spinning ones included;
- better powers and dashes, and more of them;
- a better loading experience;
- Higgsfield images to push the character model further.

The research came from fighting-game and phone-fighter design writing:
- Skullgirls' GDC talk on animation (anticipation and hitstop);
- the twelve principles of animation as applied to games;
- Shadow Fight 3, HeroVersus and Punch-Out on mobile, for one-thumb rhythm;
- notes on combo and chain design;
- motion warping, for fitting captured motion to fixed timing.

**Motion capture (D27).** Six strikes now play CMU motion capture, retargeted to Vela and time-warped onto each move's frame data, with the step scaled so her feet stay planted and the striking limb bent exactly onto the hitbox.

**The Lantern String (D28).** Keep tapping through a jab for the Second Spark, the Lantern Hook and the Comet Spin, a full turn into a backfist that floors them. The links flow on hit and on block, never on a whiff before the active frames end.

**Powers (D29, D30).**
- **Lantern Spark** (1 cell): an orb thrown down the line. It lights the roof, bursts on a body or a guard, cancels another Spark, and can be jumped.
- **Stormcall** (2 cells): a ring of runes where they stand, and lightning 28 frames later.

Both have buttons on the touch HUD, keys and pad triggers. Fast moves leave rim-lit afterimages, a Flashstep leaves a bolt along its path, dashes load, lean and brake, and water sprays from her feet. Bots throw Sparks at range, call storms on a grounded opponent, and jump or dash out of what is coming. Side balance P1 51.3%; the ladder holds.

**Loading (D32).** The portrait, story and bar are in the page itself, so they show at once; every big download is preloaded alongside the script; the bar never stalls; the title follows as soon as it is ready.

**The model (D31).** One Higgsfield concept turnaround (1.5 credits) led to a taller crest, a cut-crystal lantern, folded shoulder plates, a sash with tails, a faceted obsidian normal bake and matte cloth wraps. Bone-heat weighting broke on the first build, because the thin crest fin was a single voxel thick in the low mesh. The fin is thicker now, and the build fails loudly if weighting ever misses more than 1% of the body.

## 2026-12-08: Roy, the Technomancer

**In the game (D33).** Roy is the second fighter. Pick him on the title screen; the bot takes Vela, and a mirror match gives P2 the red colourway.

His model is built headless from `tools/blender/build_roy.py` like everything else, and `npm run assets` now builds and optimises it (14,609 triangles, 1.8 MB). The shirt's normal bake had dark specks along the placket, the pocket and the buttons: steps in the sculpt caught in one texel each. These parts are now left out of the normal bake:
- the buttons, the buckle and the watch, which give the atlas colour, not shape;
- the cloth's stitching bump.

Any texel leaning more than 50° is laid back, and a cloth texel that leans more than 16° from the median around it takes that median. The folds are broad, so the median keeps them.

**His kit.**
- **The Circuit**, by tapping on: Static Jab, Arc Cross, Coil Hook, Thunderclap (an overhead knockdown).
- **Arc Bolt** (1 cell): lightning flat down the line, faster than a Spark.
- **Grid Lock** (2 cells): a disc of circuit grid under them, then current up out of the floor. It is a low.
- **STORMBOW** (3 cells): time stops while he draws a bow of lightning, left hand on the bow and the string at his jaw. The arrow goes through a Spark, can't be jumped on reaction, and a guard still stops it.

His Light runs as circuit traces down his forearms.

**One animator, two bodies.** Her poses are retargeted onto his proportions every frame. Striking limbs are pinned to the hitbox on the active frames, so what lands on screen is what the sim says landed.

**Balance.** His first moves reached too short, and bots playing him won as little as 5% against her. With his punches reaching as far as his arms allow, he wins 46–52%. The balance run now gates every matchup at 35–65%.

## 2026-12-08: Roy, in his own body

Roy asked to fight as himself, with his body given the same care as his face. He is now the default pick.

**Shape.** The body was measured against his turnaround sheet at the same scale. Changes:
- the legs are deeper through the thigh and knee;
- the shirt tucks in at the waist and blouses a little over a belt that now sits proud;
- the hips and seat read in the jeans.

**Detail that survives the game mesh (D34).** Detail now drawn into the textures before the bake:
- the shirt: a pointed collar (its own low mesh), a placket, five pearl buttons, a chest pocket, and folds at the tuck, the sides and the rolled sleeves;
- the jeans: a soft wash, stitched front and back pockets, a J-stitched fly, side seams, seven belt loops and turned-up cuffs;
- the belt: a silver buckle;
- the watch: silver;
- the runners: white, with a wavy mudguard, a grey band and heel and a navy collar.

Baked contact shading puts the folds and the tuck in their own shadow.

**Motion (D34).** He no longer moves like Vela. Each fighter now carries a motion style:
- he stands taller with his feet closer, his guard low enough to see over;
- he rocks and breathes slowly instead of bouncing;
- his walk is heavier, with a bob in step with his feet and a shorter stride;
- more weight goes behind each strike, and a hit moves him less;
- he pushes his glasses up as the round is introduced and crosses his arms when he wins.

Vela's motion is unchanged, and so are the sim and every replay.

**Numbers.** Roy is 14,834 triangles (budget 15,000) and 2.9 MB. The build is 10.55 MB (budget 12). 115 tests pass, the e2e determinism check passes, and the performance report passes.

## 2026-12-09: Natural strikes, slips both ways, Shallows

Roy played it for a while and asked for four things: natural motion in the strikes and kicks, better hands, a fix for slips that only went one way and hid the screen, and the serene lake stage that was planned and never built. The research is in docs/RESEARCH_MOTION.md.

**Strikes (D35).**
- Hooks bend about 110° at the elbow, the elbow out at fist height, the hips throwing them. They used to straighten and read as straights.
- The uppercut keeps a right angle with the elbow under the fist and rises to the opponent's chin.
- The free hand stays at the chin in every strike, mocap included.
- After a punch lands, the hand comes back to the chin instead of dropping to the belt.
- Dynamo is now the turning shovel hook its note always described. It used to be a lunging cross.
- Body shots come from bent knees.
- Roy's guard sits higher and tighter.

**Hit feel (D35).** The camera jolts along each blow and springs back, on top of the shake.

**Slips (D36).** Down-left or down-right slips that way (Q and E on a keyboard). The camera no longer ends up behind a wall: it swings, rises or widens to keep both fighters in view.

**Shallows (D37).** A new default stage. An endless mirror lake at dawn over a sunken stone terrace, with rings from footsteps, blows and falling drops. It is all shaders, so it adds nothing to the download.

**Fists (D38).** Roy's hands are modelled as loose fists. His game hands have no finger bones, and the remesh had fused his open fingers into mittens.

Vela's sim, frame data and every replay are unchanged.

## 2026-12-10: Roy's face, refined, and Roy in Cape Town

Roy asked for his model in his Cape Town game too, restyled to fit that world, and for an objective look at it from every angle: smoother, more attractive, true to his portrait.

**His face (the fighter's too).**
- A warmer closed smile: the corners about 4.5 mm up (they were 3.5).
- The cheeks' fullness sits high, across the cheekbones, not low in the jowls.
- The jaw's corners are drawn in and there's less fullness under the jaw, so the face tapers to a round chin and runs into his neck in one curve.
- The dimple is a broad, shallow crescent that catches the light (it was deep enough to read as a dent).
- Irises the warm chestnut brown of his portrait, in the game's eye shader and the look-dev material alike (the head sheet's saturated amber read as lit from within). Lips a warmer rose-brown, brows a touch fuller and darker.
- Clear lenses: the exported lens was a milky white at 14%, and lit by the sky it greyed his eyes to blue. The game now draws it as coated glass that only adds a faint reflection (fighter.ts), and the eye's wet coat reflects the sky less, so a bright sky no longer films over the iris (roy_eye.ts).

**Cape Town's Roy** (`build_roy.py --target ct`, roy_ct.py). The same model, rebuilt for that world:
- this world's proportions, with his head scaled as one down to a plane under the jaw, so the chin stays narrower than the mouth;
- open hands with joints for Cape Town's finger bones;
- a shirt that sits closer, with a flatter belly, slimmer sleeves and shoulders that slope into them;
- its own lows and a 2048² atlas, each piece's texels in proportion to its real area, crumbs of islands merged into their neighbours. The atlas starved the shirt before, and the V-neck came out jagged.

Cape Town takes it from there (docs/roy.md there). He walks the city in Free roam as `?as=roy`.

The fighter's body, hands, rig, motion, sim, frame data and every replay are unchanged; only his face's shape and colours moved.

## 2026-12-10: Reads, trials and the Climb (M2)

Roy found the fight basic: the models, the movement and the actions all felt unrefined. He asked for research into what makes fighting satisfying, how combos should be taught and done, and what brings players back, then for that to be built properly and shipped. The research and its sources are in [RESEARCH_FIGHT.md](RESEARCH_FIGHT.md). The decisions are D39–D44.

**What the research said was missing.** The hit feel was already strong (hit stop, sound and camera: D35). What it lacked was *contrast*: the best moments looked like every other hit. The defender had a button but no skill. Reads weren't named or paid. Combos were possible but never taught. And nothing carried from one match to the next.

**The fight (sim).**
- **Perfect Guard.** Start your guard within 5 frames of a hit. The reward: no chip, no guard drain, a little shield and Light back, and 8 frames off the attacker's advantage. Holding guard never earns it, so trying for one is a risk (D39).
- **PUNISH** (a hit on a strike's recovery: 1.2× damage, 8 more frames of stun) and **Crumple**. A heavy counter or punish folds the opponent to the floor over 60 frames, hittable the whole way, once per combo. The first crumple pushed them half a hit's distance and no follow-up could reach; a fifth is right (D40).
- The bots go for both by level, and the balance runner counts them.

**Teaching.**
- Twelve **Combo Trials** (six per fighter), with **SHOW ME**, which plays the route on the dummy from the same deterministic sim.
- A test solves every trial with a search over timing, walking and dashing before each step. The test caught three kinds of impossible trial in the first draft, each in both fighters' lists: a heavy too slow to link after a jab, a Flashstep onto a dummy that had just turned round (so the dummy now misses on a script), and a punish whose follow-up couldn't reach (D41).
- Training shows the frame advantage after each of your hits and blocks.

**Coming back.**
- A profile with levels, fighter mastery, colourways and titles. Everything is earned and shown in advance; nothing is random, nothing is bought, and nothing changes the fight.
- Three daily challenges, picked from the date. They carry no streak and no timer.
- **The Climb**: five bouts ending at ECHO, your own fighter in pale violet, with a run score and a best run (D42–D43).
- The results screen counts the XP up line by line and reveals level-ups, unlocks, challenges and new records.

**Feel.**
- Combo grades (NICE to STRIKELIGHT) appear beside the fighter.
- A Perfect Guard gets a gold-white ring, a guard that snaps outward, a bell and a 12-frame stop.
- A crumple gets a stagger-kneel-fold pose and a breath of slow motion (render only).
- PUNISH has its own crack (D44).

All of it is in `src/meta` (pure, no DOM, 31 new tests) and wired through `src/main.ts`, `src/ui` and `src/render`.

## 2026-12-10: Motion, contact, Light and sound

Roy: the fighting itself needed the work. His fighter's arms vanished on a low sweep; punches and strings should flow and connect; more powers and more Light; the sound was teeny; the models should be smooth with fine edges. Research is in docs/RESEARCH_CONTACT.md; decisions are D45–D50.

- **Sweep and trip.** A new sweep solver drops low, turns whole turns and plants both hands. Spins unwind the short way. A low knockdown is now a trip. Hands are kept out of every fighter's own torso, measured off the mesh. Checked frame by frame on Roy's Floor Sweep and low roundhouse, where his near arm had disappeared into his body.
- **Strings.** Inertialization at every hand-over between strikes. A jab string still hits on the same frames.
- **Light.** About twice the gain, a passive trickle and a cell at the start of every round. New BURST: two cells to break out of a combo or blockstring.
- **Powers.** The Spark gets swirling plasma, arcs and a spiral tail. Roy's Arc Bolt forks. Burst has its own gather, rings and flare.
- **Sound.** Every hit is built from four layers (transient, body, saturated sub, tail), with a room and a hall, a warm master and a limiter. The glassy highs are gone.
- **Models.** Phong-tessellated subdivision of both bodies on capable devices, and 4× MSAA on every real GPU.

## 2026-12-12: SKYBREAK, and a painted look

Roy wanted the fighters to have more life and dimension, in an art style that doesn't try to be true to life, and a whole new way to play: fully 3D, flying, with burst attacks, blastaways, special moves with their own animations and beam supers, still on the swipe. The design and the research are in [SKYBREAK.md](SKYBREAK.md); the decisions are D51–D56.

**The look (D51).** Painted cel: one key light per fighter fixed to the camera, hard shadows tinted cool, a warm band where skin is lit through, a crisp highlight, a hard rim, and ink lines coloured from the body's own texture. Faces are biased toward the light. Roy's model, face and atlas are unchanged; the change is in how light lands on them. *Settings → Fighters: painted / classic* switches it live.

**SKYBREAK (D52–D55).** A new mode from the title screen.
- Locked-on flight over **Azure Reach** (Shallows opened out, with spires you can crash into and islands adrift).
- The **rush** flies you in from 30 m; five taps string; any swipe finishes with a smash: **Blastaway**, **Skyward**, **Meteor Drop**, **Guard Crusher**, **Sky Throw**. Tap as they fly to **chase** (twice a combo).
- **Crashes** into spires and the water; **Perfect Guard**; **Afterimage** vanishes; **Burst** out of a combo or as a charge.
- Light: homing **blasts**, Vela's **Comet Dive** and Roy's **Grid Cage**, and the beams, **Dawnline** and **Stormbow Volley**, with their own charge poses and camera. Two beams that meet **clash**: tap fast.
- An over-the-shoulder camera with intro, beam, clash and KO shots; a lock-on reticle and an off-screen arrow.
- Bots at five levels; Vela and Roy within 45–55% of each other at levels 3–5.

**Checked without a browser (D56).** `npm run shaders` compiles every custom shader as three.js builds it; `npm run sky:smoke` drives whole bot matches through the real models and the mode on a mocked WebGL context. 171 tests pass. Nobody has seen a frame yet: the next step is a phone.

## 2026-12-12: The models, the motion and a quieter HUD

Roy saw the fighters looking wonky. With no browser on this machine, the first job was a way to see them: `npm run poses` renders real match frames and held test poses as clay (D57). The sheets showed the problems straight away.
- **Elbows pinched to a neck** on every bend, worst on Roy: the forearm was twisted up to half a turn against the upper arm. Now the forearm and shin only hinge on their parent (D58).
- **Roy's legs bent like hoses** and his clothes' inner shells showed through: tighter blends at the knees and elbows, inward triangles turned out, front faces only (D59).
- **Fists sank into bodies** and broad bodies overlapped: strikes now stop at the surface they hit, and the views ease apart when two torsos would overlap. Roy stands taller and sinks less into lunges (D60).
- **The HUD** is now hairline bars that settle back when nothing is happening, and the callouts hang by the fighters (D61).

Checks: tsc, 171 tests, all shaders, the sky smoke run, moves and balance (the sim is unchanged), the build. Still not seen on a real screen: the e2e run and screenshots need a browser.

## 2026-12-12, later: Frame by frame

Roy asked for every motion worked frame by frame. `npm run poses moves` now isolates each move and draws it as a contact sheet (D62). Fixed from the sheets:
- **The trip** sat them down in an invisible chair. Now their feet are taken, the body turns over with the legs thrown high, a beat, and an accelerating fall into a breakfall (D63).
- **Thunderclap** raised one fist. Now both come up together and hammer down. Overhead knockdowns (Thunderclap, Ground Fault, Axe Heel) drive them into the floor instead of launching them (D63).
- **Throws** held the pair still for 40 frames. Now: grip, hoist, sling (D64).
- **Knockdowns** land with a ring of light across the floor and a thump (D64).

## 2026-12-12: A steadier pace, after a live playtest

Roy played it live: too fast to engage, too much clipping, and it should take the whole phone screen.
- **Pace** (D62): a new setting, steady by default (the fight runs at 82% of real time), quick for the old speed. In the sky, slower flight and dashes, and the rush's fly-in cut from 30 m to 12 m so there's room to manoeuvre.
- **Clipping and smoothness** (D63): more room between bodies in the air, strikes stop at the body there too, a wider camera up close, longer blends between states.
- **Light**: a cell that fills flares once; the power buttons are bigger.
- **Full screen** (D64): asked for at every fight and on any tap that finds it gone; an install manifest for the home screen, with a tip on iPhone.

Checks: tsc, 171 tests, shaders, the sky smoke run, moves and balance, the build; sky bots even after the changes. Not seen on a phone.

## 2026-12-12, evening: A researched pass on motion, hits and neutral

Roy asked for the fighting, motion and feel to be built from real sources, not guesses. docs/RESEARCH_FEEL.md lists them.
- **Motion** (D65): springs on the drawn hands, feet, hips and torso, eased elbow and knee poles, and a bend side that can't flip. Jerking frames fell from 16.3% to 5.1% on the same matches.
- **Hits** (D66): both fighters shake through hitstop, the striker less; struck bodies snap into the reaction.
- **Neutral** (D67): bots hold the edge of reach and walk in and out of it, so there's space between contact.

Not seen on a phone.

## 2026-12-12, night: The team pass

Seven parts researched and rebuilt side by side, then merged (D69 to D76): planted feet and cleaner motion, readable hits with a calmer camera and a KO beat, walking with weight and slips that circle, a cleaner cel look with less pinching, SKYBREAK with weight and a camera that doesn't whip, a friendlier phone layout with a first-steps drill, and smooth frame pacing with no mid-fight shader hitches. 216 tests, 45 shader stages, sky smoke, moves and balance all pass. Not seen on a phone.

## 2026-12-24: First impressions, seen in a browser

Looked at in Chromium (SwiftShader) at a phone held both ways, a Galaxy Z Fold closed and open, and a desktop.
- **A phone held upright** showed a black screen with "turn your phone sideways". Now the title's sparring match plays on behind the logo and a small card that asks for the phone sideways.
- **A Fold open** (about 4:5) was turned away too. Only a narrow upright screen (3:4 or narrower) is now; on the Fold open the logo and menu sit along the foot, the pair above them.
- **The title's pair** is drawn in the open space between the logo's column and the menu (a view offset measured from the page), so neither stands behind the buttons.
- **A desktop** started on thumb hints. With no touch screen it now starts on the keys: the hints and coach marks name keys.
- **Shallows' dawn** reaches further round the sun: apricot toward it, blue away, instead of an even pale blue.
- The milestone footer on the title is gone.
