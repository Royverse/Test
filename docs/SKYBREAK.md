# SKYBREAK: the open-sky fight

Roy asked for a second way to play STRIKELIGHT: fully 3D, with flight, burst attacks, blastaways, special moves with
their own animations, still driven by the swipe, with an art style that reads as stylised rather than true to life,
and the polish of a big-budget game. This is the design, what it borrows from the genre, and how it is built. The
decisions are D51 to D56 in DECISIONS.md.

Everything here is original: the names, the moves, the arena and the fighters are STRIKELIGHT's own. What the genre
taught us is the shape of the loop, not any game's content.

## 1. What the genre does, and what we took

3D arena fighters built around flight share a loop that a phone can carry if the controls are honest about it:

| The genre's piece | Why it works | In SKYBREAK |
|---|---|---|
| Lock-on, always | In free 3D space, aiming is the first thing that breaks. A lock turns "where is he" into "what do I do" | Both fighters always face each other (turning at a limited rate, so a vanish can get behind). The camera hangs over your right shoulder and keeps them in frame; a reticle marks them and an arrow points when they're off screen |
| A rush that closes the distance | Space is huge; walking to someone is dead time | A tap flies you in from up to 12 m (a launch, then a brake into the blow) and strikes. Keep tapping for five hits |
| Smash finishers that send people flying | The camera and the arena become part of the combo | Any swipe in a rush finishes it: toward or away **Blastaway**, up **Skyward**, down **Meteor Drop**, bent **Guard Crusher**, back toward you up close a **Sky Throw** |
| Chase | Turns a knockback into a decision instead of an ending | A tap while they fly vanishes you into their path for another hit (twice a combo: the second spikes them into the water) |
| The arena hits back | Crashing someone into scenery is the payoff players clip and share | Twelve stone spires stand out of the lake and the water is solid at speed: a tumble that hits either is a **Crash** for more damage and a bounce |
| Vanish defence | A dodge with timing is a read, not a button | Flick down twice: you vanish. Time it into their blow and you reappear behind them (**Afterimage**); hits from behind can't be guarded and land harder |
| A meter for "ki" | Spending is a decision every exchange | Light, three cells, the same as on the ground: blasts, the special, **Burst**, the beam. Hold **Charge** to gather it in the open, at a risk |
| Beam supers, and beam clashes | The single most iconic moment of the genre | Each fighter has a beam with its own charge pose and a cinematic camera. Two beams that meet **Clash**: both hold, and the faster tapper pushes theirs through |
| A combo breaker | Long combos in 3D are long; the defender needs an out | **Burst** (two cells) breaks you out of a combo with a shockwave. In the open, the same button is a **Burst Rush** that shrugs off hits |

What we did **not** take: transformations, a roster of borrowed heroes, ki-blast spam with no cost, and rubble that
blocks the camera (the most common complaint about the genre's newest entry: a camera that loses the action).

## 2. Controls on a phone

The ground game's rule holds: the left thumb is the body, the right thumb draws the strike.

- **Left thumb, a stick from wherever it lands.** Across: fly round them. Up and down: climb and sink. Held still:
  guard. Lifted: hover. Flick up: dash in. Flick down: back off. Flick sideways: dash that way. Flick down twice:
  vanish. (A stick here, where the ground uses a trackpad: in the air there is no floor to walk on and speed should
  hold while the thumb holds. D54.)
- **Right thumb, the same swipes.** Tap rush. Toward or away Blastaway. Up Skyward. Down Meteor Drop. Bent Guard
  Crusher. Back toward yourself up close, a throw. A zigzag, the beam.
- **Buttons.** Blast (a quarter cell), the special (one cell: Vela's Comet Dive, Roy's Grid Cage), the beam (three
  cells), Charge (hold) and Burst (two cells). Under a combo with two cells, the power buttons turn into BURST, as on
  the ground.
- Keys and pads have full maps (the title's How to Play and src/sky/input.ts).

## 3. The fighters in the sky

| | Vela | Roy |
|---|---|---|
| Flight | 10% faster | 3% slower |
| Health, damage | 1000, ×1.04 | 1010, ×0.98 |
| Special | **Comet Dive**: she dives as a comet from up to 50 m, homing, spins through four hits and flings them up | **Grid Cage**: a turning cube of circuit grid homes in and locks them for most of a second |
| Beam | **Dawnline**: the lantern in her chest opens into a line of dawn light; hands drawn back to the hip, then thrust out together | **Stormbow Volley**: he draws the bow of lightning (his ground super's pose, the string at his jaw) and looses an arrow that never stops |

Balance (bot against bot, 40 seeds per level, both fighters on both sides): 45 to 55% at levels 3, 4 and 5.

## 4. The art style

Painted cel (D51), after Arc System Works' account of how they make 3D read as hand-drawn (Junya Motomura, GDC 2015):
one key light per fighter fixed to the camera; a hard terminator; shade colours as a tint of the albedo, not a
darkening of it; faces biased toward the light so a shadow never cuts one in half; a crisp highlight and a hard rim;
and an inverted-hull ink line whose colour comes from the body's own texture. It keeps Roy's model, face and atlas
exactly as they are: the change is in how light lands on them. The setting *Fighters: painted / classic* switches it
live. Vela keeps her night glass and gains the rim and the line.

## 5. Azure Reach

Shallows opened out into the whole sky: the same endless lake and washed ridges, with the sun higher and the sky
bluer. Twelve spires of pale stone with blue-grey strata and moss on their broken tops stand out of the water; islands
of rock drift above, each with a lamp of blue glass like the posts round the terrace. It is all generated at load: no
download. A haze takes the far spires. ("Azure world" in Roy's note: nothing by that name was in the repository, so
this builds on Shallows, the blue dawn lake. Easy to change if he meant something else.)

## 6. How it is built

- `src/sky/sim.ts`: the fight, deterministic at 60 Hz, plain numbers, no three.js. Every mechanic above has a test
  (tests/sky.test.ts), and bot matches replay to the same hash.
- `src/sky/bot.ts`: five levels, deciding from what they saw a human reaction ago.
- `src/sky/body.ts`: the ground animator poses the body through a stand-in ground fighter (a rush hit is a jab, a
  tumble a launch, a vanish a Flashstep), with the feet always hanging; then the whole body is placed and turned in
  3D, and the sky's own poses go over it (D53).
- `src/sky/camera.ts`, `fx.ts`, `arena.ts`, `input.ts`, `mode.ts`: the camera's moments, the beams and blasts, the
  arena, the controls and the mode's shell.
- `tools/sky_feel.ts`: bot matches through the sim and the camera, measured: balance, spacing, clipping, jerk, how the
  camera turns.

## 7. How flight feels, and the camera (after Roy's playtest)

Roy found it either contact or none, too fast to steer, with bodies clipping. The research and numbers are in
docs/research/sky.md; the short of it:

- **Weight.** The stick's speed comes on quickly from a hover (70% in a fifth of a second), lets go slowly (a glide that
  carries into your next choice), and turning back on yourself costs more than starting. A dash launches at once, holds,
  then eases out into flight speed instead of stopping dead. The body leans with acceleration as well as speed, on
  springs with a small give at the end; a dash leans away for two frames, then throws itself in; smashes coil away
  through their startup and unwind through the blow, so the commitment reads before it lands.
- **Room.** Across on the stick is round them, in the lock's own frame: a strafe holds the distance you chose (in and
  out is a dash), and its turn round them is capped (about 82 deg/s), so circling close is an arc, not a spin. Out of a
  blow, two chests closer than 2.6 m drift apart. Blows fly you to 80% of their reach and land with the arm out; no two
  chests come within 1.6 m, a throw included. Bots hold a middle distance and pick their moment.
- **The camera** is an orbit over your shoulder whose heading follows the line to them on a spring, with a small dead
  zone and a cap on how fast it turns, slower and wider up close. When a vanish puts one of you on the far side it
  cuts, rather than swinging half round through a body. Speed opens the field of view a few degrees and the camera
  rolls a little into a strafe. Over bot matches its mean turn fell from about 115 to 34 deg/s and its 95th-percentile
  angular acceleration from 6-7k to about 1k deg/s^2 (`npx tsx tools/sky_feel.ts`).
- **The stick** has a round still zone (a diagonal no longer snaps to an axis) and a gentle curve: the first half of
  the throw steers finely, the rest is speed.

## 8. Checked without a phone

This was built without a browser (the build machine couldn't run one). What was checked instead (D56):
- `npm test`: the sim, the bots, the controls, the animation mapping.
- `npm run shaders`: every custom shader, assembled the way three.js assembles it, compiled by the Khronos reference
  compiler.
- `npm run sky:smoke`: whole bot-against-bot matches driven through the real models, views, animator, arena, camera
  and mode on a mocked WebGL context; it fails on any exception or NaN. At most about 95 draw calls (it varies with the effects a match throws up) and about 350k
  triangles a frame on the medium tier, reflection included.

What it can't check is how a frame looks. That needs a phone in landscape.

## Sources

The flight and camera sources (Nesky, Haigh-Hutchinson, Swink, Sutphin and others) are listed with what each changed in
docs/research/sky.md.

- Junya Motomura, *GuiltyGearXrd's Art Style: The X Factor Between 2D and 3D*, GDC 2015.
  https://www.ggxrd.com/Motomura_Junya_GuiltyGearXrd.pdf
- GDC Vault, the same talk. https://gdcvault.com/play/1022031/GuiltyGearXrd-s-Art-Style-The
- GamesRadar, hands-on with the genre's newest entry (pace, vanish chains, beam clashes, the camera losing the action).
  https://gamesradar.com/games/fighting/after-playing-dragon-ball-sparking-zero-im-convinced-it-has-what-it-takes-to-reinvigorate-anime-arena-fighters
