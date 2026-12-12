# Impact: hits, blocks, KOs, the Light, the ground camera (swarm/impact)

What was read for this pass, what each source says, and what changed because of it. Pages listed are the ones
actually read; where a page turned out to be only a pointer to a talk, that is said.

## Camera shake

**Squirrel Eiserloh, "Math for Game Programmers: Juicing Your Cameras With Math"** (GDC 2016). Read through the
written accounts below; the Game Developer write-up (https://gamedeveloper.com/programming/video-sprucing-up-cameras-with-math)
only lists the talk's topics (kinds of shake, smoothed follow, framing).
- **wikidocs, "08-3. Screen shake: square the accumulated value and let it drain"** (https://wikidocs.net/461506):
  each event adds trauma (0..1), small hits stack, the shake is trauma squared (or cubed) so big and small hits differ
  sharply, and trauma drains at a fixed rate.
- **KidsCanCode, "Screen Shake" (Godot recipe)** (https://kidscancode.org/godot_recipes/3.x/2d/screen_shake/), built
  on the same talk: `amount = pow(trauma, power)`, power 2 or 3 is usually best; random offsets look erratic, smooth
  noise (sampled at a different place for each axis, moved along each frame) looks natural; roll is shaken too.
- Changed: `src/render/camera.ts` `FightCam.update`. The old shake was a sum of sines (the same pattern on every hit;
  frame-to-frame change 0.90 of its size, white noise is 1.38). It is now trauma² through smooth quintic value noise
  in two octaves (`noise1`, `fbm1`), a different noise channel for yaw, pitch and roll, frame-to-frame change 0.62
  (`tools/cam_metrics.ts`). The shake is mostly a turn of the head (yaw/pitch/roll, `SHAKE`) with only a small slide,
  so a big hit cannot move the camera into a body or wall; trauma drains at 1.5 a second.

**Masahiro Sakurai on screen shake in Smash Bros.**, via the same wikidocs page: the shake's pattern changes with its
size (small: vertical only; medium adds horizontal), and when the camera is further away the amplitude is raised to
compensate.
- Changed: the shake grows with the camera's distance (×0.75..1.5 against 5 m) so a hit reads the same when the pair is
  far apart. Instead of a fixed axis by size, the shake leans along the blow as the camera sees it (65% along, 35%
  across), `FightCam.lean` (an overhead shakes the view up and down, a hook sideways). The bodies' own hitstop shake
  (D66) is untouched.

## Framing and moving the camera

**John Nesky, "50 Game Camera Mistakes"** (GDC 2014), read as the written summary at
https://matellion.blogspot.com/2016/08/50-common-game-camera-mistakes-and-how.html (16 of the 50). Points used: keep a
gap between the character and the camera's own collision radius so it never clips through them (13); move distance
and framing together, driven by one input, so the subject's size on screen stays steady and nothing lags (16); give
competing rules each an axis and a priority (8).
- Changed: `FightCam.update`: the camera's distance is now the largest of the old spacing rule, the distance at which
  both bodies' outer edges sit inside 88% of the screen with half a metre to spare each side (`Dh`, from the real FOV
  and aspect), and the distance at which a jump's head and hands stay under the HUD (`Dv`). A jump now pulls the
  camera back as well as up. Before the target is damped, it is pushed out of a 1 m radius round each body (13).
- Tried and dropped: damping out faster than in (to keep up with a pair that spreads quickly). It cut off-screen side
  frames 11 to 7 but doubled the 99th-percentile camera jerk (29.5 to 56.5 mm/frame²). Smooth won.

**Mark Haigh-Hutchinson, "Real-Time Cameras", navigation and occlusion excerpt**
(https://gamedeveloper.com/design/real-time-cameras---navigation-and-occlusion): give the camera a collision volume;
hard constraints on its position cause jitter and discontinuous motion, use a damped spring instead.
- Changed: the keep-out is applied to the camera's target, not its drawn position, so the existing critically damped
  spring (`damp`) smooths it; the KO orbit turns away from the winner rather than being clamped round them.

## Hits, blocks, counters, punishes, KOs

**Aztez, "Anatomy of a Successful Attack"** (https://aztez.com/blog/2014/01/06/anatomy-of-a-successful-attack/): the
layers of a hit: the struck reaction (exaggerated, a flash), a hit effect that is "a large, quick burst, treated like an
explosion", screen shake used without overdoing it, and a freeze of both bodies; sound clean and bassy, built by
layering.
- Changed: `src/render/fx.ts` `FX.mark`, a new drawn hit mark (`STAR_FRAG`): a camera-facing burst over the bodies, at
  full size on its first frame, held whole for the freeze (`freezeSec()` in main.ts, the sim's hitstop), then breaking
  up from the middle out.

**Sakurai on hit marks** (GoNintendo report of his video,
https://www.gonintendo.com/contents/23556-masahiro-sakurai-discusses-hit-marks-in-his-latest-dev-video): only that the
marks carry the feedback because the camera is far back. The specifics are in the video, which I did not watch.
- Changed: because the camera is far back on a phone, each kind of contact has its own silhouette, not only its own
  colour: hit (6 blunt spikes, the height's colour), counter (9 long thin spikes and a second star turned inside, gold),
  punish (a heavy 4-armed cross, a white slash along the blow and a hollow ring, crimson), block (a crescent shield bowed
  toward the striker, blue), Perfect Guard (a thin gold glint), KO (22 long uneven rays, white). Measured on the CPU
  (`tools/mark_sheet.ts`, `docs/shots/marks.png`): mean silhouette overlap between kinds 0.19 IoU, worst pair (hit/counter)
  0.43. Before, every kind was the same spray of sparks at a different count.

**"The impact of a frame"** (Reframe newsletter, https://buttondown.com/reframe/archive/the-impact-of-a-frame/):
impact frames are single high-contrast, stylised frames that make a blow stand out; used in anime and in games (Prince
of Persia: The Lost Crown's counterattacks).
- Changed: `src/render/post.ts` composite gets `uInk`: for one drawn frame (a counter or punish of some weight, a
  crumple) or two (a KO, a super) the picture becomes ink and light in the blow's colour. Counted in drawn frames, not
  time, and never more than one every 0.35 s, so a combo can't strobe (kept well under the three-flashes-a-second
  guideline for flashing content). Ground fight only; the title's sparring match has none.

**Arc System Works interview on Guilty Gear Strive's visuals** (Unreal Engine developer interview,
https://www.unrealengine.com/en-US/developer-interviews/how-guilty-gear--strive--hits-an-ultra-combo-with-groundbreaking-visuals-and-gameplay):
read for its hit effects; it talks about per-part shading control and expressive animation, not hit effects. Nothing
built from it.

**Jan Willem Nijman, "The Art of Screenshake"**, the recreation's list of effects
(https://dkliao.itch.io/the-art-of-screenshake-recreation/devlog/451576/quick-breakdown-of-all-the-effects): muzzle
flash, impact effect, hit reaction, knockback, permanence, camera lerp, screenshake, hit pause, recoil. The page names
them without detail.
- Changed: the Light's release now has a muzzle flash (`FX.muzzle`: a cone of streaks down the line, a few kicked back
  past the hand, a flash and a small mark at the palm), in place of an all-round burst.

**KO.** The knockout is now a beat (`main.ts` `beat`, the KO case): the world stops dead for 0.16 s on the blow (an
ink frame, the sound cut), then the existing slow motion, which now eases back toward normal time instead of stepping
0.28 → 0.6 → 1 (`beat.scale`). The camera (`FightCam.ko`, KO mode) holds a push in on the blow from the fight's side for
0.55 s with the lens narrowed 12%, then eases into the slow orbit round the fallen, turning away from the winner.
Presentation only: the sim's frames are unchanged.

## Sound

**Game Developer, "The Power of Pitch Shifting"** (https://gamedeveloper.com/audio/the-power-of-pitch-shifting):
shifting each play's pitch randomly by a small amount, maybe not even noticeable alone, removes the repetitiveness; one
semitone is a ratio of about 1.06; pitch can carry information (a harder hit, a higher pitch).
- Changed: `src/audio/audio.ts` `Audio.vary`: each hit, block and whoosh is nudged in pitch (±70, ±90, ±120 cents) and
  level (±1.5..2 dB), never twice the same way in a row. A combo climbs: each hit after the first is three quarters of a
  semitone higher, to three semitones (`impact(..., combo)`), the "pitch as information" idea.

**Sakurai on impact audio** (GoNintendo report,
https://gonintendo.com/contents/29105-masahiro-sakurai-goes-over-audio-with-impact-in-his-latest-dev-video): the
report says only that the right sound and its placement lift the impact a lot and the approach differs per game.
Nothing specific built from it.

The layering itself (transient, body, sub, tail) was already in the hit sound (docs/RESEARCH_CONTACT.md). New for the KO:
`Audio.ko` cuts the effects bus to near silence for 0.12 s with a dry crack on the cut, then the boom, so the sound
holds still with the picture.

## The Light

- `src/render/powers.ts`: through a power's or the super's startup the throwing hand gathers light: motes drawn in from
  round it, more and closer as release nears, and a small sun in the palm that grows (the orb, so the Spark leaves from
  the same point it gathered in). Anticipation before release, as Aztez describes for attacks.
- `src/main.ts` 'spark': the release is the muzzle above; a clash of two Sparks gets the counter mark.

## Measured (`npx tsx tools/cam_metrics.ts`, four 60 s level-5 bot matches, phone landscape 844×390)

| | before | after |
|---|---|---|
| frames with a body off screen or under the HUD | 1.0% (side 11, top 84, bottom 5) | 0.4% (side 11, top 35, bottom 0) |
| camera inside 0.7 m of a body (fight) | 0% (nearest 2.73 m) | 0% (nearest 2.73 m) |
| KO orbit's nearest approach to a body | 1.44 m | 1.43 m |
| camera path jerk, mean / p99 (mm per frame²) | 3.17 / 29.5 | 3.19 / 31.7 |
| shake frame-to-frame change / size | 0.90 (sum of sines) | 0.62 (noise) |
| hit-mark silhouette overlap between kinds | (one shape for all) | mean 0.19, worst 0.43 IoU |
