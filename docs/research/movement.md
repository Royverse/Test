# Movement research (swarm/movement)

Ground movement, controls and neutral. Each source below was read for this pass. Numbers are sim frames (60 a
second of game time; at the default Pace, 0.82, a frame is about 20 ms of real time).

## Sources

**Maj, The Footsies Handbook, index and Chapter 1** (sonichurricane.com)
https://sonichurricane.com/?page_id=1702 , https://sonichurricane.com/?p=691
- Footsies is the mid-range ground game: control the flow, bait errors, punish. Chapter 1, Element 01: step briefly
  into their poke range and back out without attacking, to draw a reaction. Maj, in the comments: "Walking is special
  because it's inherently offensive yet has no recovery... Learn to walk." The quoted Buktooth triangle: sticking out
  a move beats walking in, walking in beats waiting to whiff-punish, whiff-punishing beats sticking out a move.
- Changed: walking keeps "no recovery" (a guard goes up the frame the thumb holds still, even while a step slows:
  `neutral()` in src/sim/match.ts), and the bot's footsies gain the missing side of the triangle. When it has seen
  them walk in and lets the poke go, it now sometimes gives ground with a backdash (`giveGround` in src/ai/bot.ts).
  The D67 hover / step-in / poke-from-the-edge logic is unchanged.

**Pokkén Basics, Chapter 7 Part 1: Footsies Primer**
https://heron-broccoli-yjtx.squarespace.com/basics/chapter7part1
- "a character's forward walk is almost always faster than a backwards walk"; walking back too long walks you into
  your own corner; space control is the genre.
- Changed: kept walkFwd > walkBack. The bot's ground-giving backdash happens only off the wall (`me.wall < 0`), and it
  backdashes instead of walking back, because a walk back loses to a walk in.

**Virtua Fighter wiki, Movement** (virtuafighter.com)
https://virtuafighter.com/wiki/movement
- A forward dash can be cancelled into a block to stop short and control spacing. A back dash can't be cancelled:
  you're vulnerable for all of it, and hits on it are counter hits. The evade (DM) lasts 23 frames. Linear attacks can
  be evaded either way, half-circulars one way, full-circulars not at all.
- Changed: a dash now stops short on any guard (thumb held, back, crouch) from `TUNE.dashGuardFrom` (12). Before, only
  a crouch or a flick stopped it. With a thumb down (the touch default) the dash goes 0.64 m and you can guard on
  frame 12 instead of 16. The backdash stays a commitment: a held guard doesn't end it, and only another flick takes it
  on from frame 15. Slips keep their 18 frames, and tracking (homing) strikes still catch them.

**Hotspawn, Tekken 8 beginner series: movement and how to cancel it**
https://www.hotspawn.com/tekken/guide/tekken-8-beginner-series-movement-and-how-to-cancel-it
- Walking back is slow, so backdash for distance. Sidestep and sidewalk beat linear moves. Homing moves "fully track
  lateral Tekken 8 movement no matter what". You can't block while sidestepping or sidewalking. Movement is built to be
  cancelled into the next movement.

**Prima Games, How to sidestep in Tekken 8**
https://primagames.com/gaming/how-to-sidestep-in-tekken-8
- A tap is a sidestep. Holding the second input turns it into a sidewalk that circles the opponent, for off-angle
  setups.
- Changed (both Tekken sources): slips chain into a circle run. A slip flicked from `TUNE.slipChainFrom` (9) on starts
  the next one at a steady run (`slipChainV` 0.05 m/frame) instead of a fresh burst, so flick, flick, flick runs
  round them with no gap. On keys, holding Q or E re-slips every 180 ms; on a pad, holding Y does the same
  (src/input/devices.ts). A slip now keeps to the circle it started on (`integrate()`): it steps round them instead
  of off the line and away. Slips still can't guard, and hooks still track them.

**Steve Swink, Game Feel, chapters 12-13** (course excerpt, PDF)
https://puccjogos.github.io/balanceamento-2017-1s/materiais/Caps12-13_Swink.pdf
- Super Mario Bros.: "Mario now accelerated gradually, without perceptible switches, up to his full speed". "The rate
  at which he comes to a stop is its own variable". Donkey Kong: "There is no period of acceleration between standing
  still and running full speed." Asteroids' rotation has an attack of about a third of a second: "without it, the
  rotation feels stiff and robotic".
- Changed: the walk has an envelope, `TUNE.walkRamp` 6 frames to full speed and `walkBrake` 4 frames to stop, with
  stopping separate from speeding up, as in SMB (`walkSpeed()` in src/sim/match.ts). Turning round brakes through
  zero. A walk out of a dash bleeds the dash's speed off instead of snapping to nothing. A short thumb nudge is now a
  finer step (6 frames go 0.16 m, from 0.19). The attack is far shorter than Asteroids' because a fighter has to be
  able to step out of a poke.

**Steve Swink, Game Feel: The Secret Ingredient** (Game Developer)
https://www.gamedeveloper.com/design/game-feel-the-secret-ingredient
- Response is how the system processes and changes input in real time. Defines natural mapping. Mario speeds up and
  slows down gradually.
- Supports the walk envelope above.

**Maddy Thorson, Celeste & Forgiveness**
https://maddymakesgames.com/articles/celeste_and_forgiveness/
- Jump buffering: a jump pressed a short time before landing comes out on the landing frame. Coyote time, corner
  correction and wide wall-jump windows are all there so the game does what the player meant.

**GameDev.net, Your players hate missed jump inputs: here's why**
https://gamedev.net/news/4298-your-players-hate-missed-jump-inputs-heres-why/
- "Eaten" presses are among the worst feel problems. A buffer "stores player intent for a short window"; 0.12 s by
  default, long enough to catch timing errors without feeling mushy.

**yosispring, Input Buffering, Action Canceling, and also Forbidden Knowledge** (Medium)
https://medium.com/@yosispring/input-buffering-action-canceling-and-also-forbidden-knowledge-47a3f8a95151
- A buffer that's too large makes the game act on inputs you no longer wanted (Smash Ultimate). Prefer a smaller
  buffer or newer inputs. Clear a buffered input once it's used, or it fires twice.
- Changed (these three buffer sources): flicks are buffered. Before, the sim kept a strike for 8 frames but dropped
  any flick (jump, dash, backdash, slip) made a moment early, in recovery, blockstun, a landing, a dash, or a hit
  freeze. Now a flick waits `TUNE.actBuffer` (7 frames, about 140 ms at the default pace) for the first frame it can
  go. The newest flick wins, a strike drawn after it replaces it, and it's cleared the moment it's used
  (`actBuffered()` and `useAct()` in src/sim/match.ts; `bufferInput()` keeps flicks through hitstop). A backdash
  flicked 5 frames before blockstun ends now comes out on the first free frame. Before, it was lost.

**WPI Digital Game Mechanics wiki, Input Buffer**
https://dgmiwiki.wpi.edu/mechanic/input_buffer
- Buffers exist to loosen timing. KOF XV buffers specials 5-8 frames into a normal. Supports the size chosen above.

**Game Developer, UX review: Marvel Contest of Champions**
https://gamedeveloper.com/audio/ux-review-marvel-contest-of-champions
**Law of Game Design, Marvel Contest of Champions and 2D fighting with few controls**
https://lawofgamedesign.com/tag/contest-of-champions/
- MCoC moves only toward and away, by swipe, and holds the left side to block. "toward" and "away" are enough to
  make and take space.
- Changed: confirms the trackpad's flick-to-dash and hold-to-guard as the core of touch movement. The new piece is
  the return stroke (below), which a swipe-heavy scheme needs.

**Game Developer, Designing better controls for the touchscreen experience**
https://www.gamedeveloper.com/game-platforms/designing-better-controls-for-the-touchscreen-experience
**Game Developer, Let's talk about touching: making great touchscreen controls**
https://www.gamedeveloper.com/design/let-s-talk-about-touching-making-great-touchscreen-controls
- Disambiguate the kind of touch in code rather than with mode buttons (The Room). Gestures carry nuance; there is
  no floating stick (Rogers rejects one).
- Changed: the body thumb tells a flick from the thumb going home. A flick that comes straight back (more than about
  135 degrees from the last one) within 180 ms of it re-anchors and sends nothing (`returnMs` in src/input/body.ts).
  Without it, flicking down to slip and back up would jump, and a dash's return stroke would now be buffered into a
  backdash. A flick the other way after a pause is still a new action. SKYBREAK reads the same flicks, so its "two
  flicks down vanish" no longer sends a stray dash-in between them.

## Not built from

- Soul Calibur 8-way run: no developer or system source I could read in full here. The chained slip plays its part.
- A held-thumb sidewalk on touch: on the trackpad a still thumb means guard (D5), and a slip then a held thumb must
  stay "slip, then guard". Circling on touch is repeated flicks, and holding Q / E or Y on keys and pads.

## Measured (before → after; /tmp scripts against the sim, plus `npm run poses -- pops`)

| | before | after |
|---|---:|---:|
| walk: frames to 90% speed / to stop | 1 / 1 | 6 / 4 |
| a 6-frame thumb nudge (Vela / Roy) | 0.19 / 0.17 m | 0.16 / 0.14 m |
| dash, thumb held: distance, can guard from | 0.68 m, frame 16 | 0.64 m, frame 12 |
| dash, no guard | 0.68 m, 16 f | 0.68 m, 16 f |
| backdash | 0.75 m, 20 f | 0.75 m, 20 f (another flick takes it on from 15) |
| one slip: gap 1.60 m afterwards | 1.61 m | 1.60 m, axis turned 22° |
| four slips flicked 10 frames apart | 45° round (two were lost), 4 frames standing | 82° round, never out of the slip |
| backdash flicked 5 frames before blockstun ends | lost | comes out on the first free frame |
| bots, 32 matches L2-L5, both fighters: mean distance | 1.77 m | 1.73 m |
| …time within 1.4 m | 39.2% | 41.6% |
| …match length | 93.1 s | 89.4 s |
| …fighter-frames dashing, backdashing or slipping | 1.8% | 2.8% |
| pose jerks over 0.035 m/frame² (`poses pops`) | 14974 (85.8% of frames) | 14071 (80.3%) |
