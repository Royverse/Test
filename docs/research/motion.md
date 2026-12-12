# Motion research (swarm agent "motion")

What I read, what it says, and what changed because of it. Visual only: no sim, frame data or AI changed.

## Sources

1. **"The 12 Principles of Animation in Video Games"**, Jonathan Cooper (author of *Game Anim*), Game Developer.
   https://www.gamedeveloper.com/production/the-12-principles-of-animation-in-video-games
   Anticipation has to stay short on player attacks; follow-through and overlapping action (parts moving at
   different rates) give weight; slow in / slow out ("fast start, slow finish" sells weight); natural motion follows
   arcs, though deliberate breaks (a head snapping on a hit) add realism.
   *Changed:* `anim.ts strike()` recovery now travels home on an arc (the fist drops a little and rises into the
   guard) and the body unwinds ahead of the fist (overlap: torso drive uses the recovery clock x1.3). Wind-ups were
   left short (I tried a slow-in/slow-out quintic wind-up: it raised measured jerks from 254 to 283, so it was
   reverted; Cooper's point about short player wind-ups agrees). `fighter.ts smoothEnds()`: the striking limb stays
   crisp only through its drive, everything else eases (slow in / out), the "snap kept where it is meant" split.
   Hit reactions now break in the blow's direction (Cooper's "head snapping after a punch").

2. **"What Makes Fighting Games Feel Smooth?"** (jayts, neocities guide). https://jayts.neocities.org/guide/smooth.html
   A strike reads as: slow wind-up, fast strike, a brief stop, then a slower return; a held wind-up then a jump to
   the extension reads as fast.
   *Changed:* the measurement now separates the intended snap (last of the wind-up, active frames, contact) from
   everything else (`pose_shots.ts pops`: "by phase", "unwanted"), and the work targeted only the latter.

3. **Guilty Gear Xrd's Art Style: The X Factor Between 2D and 3D**, Junya C. Motomura (Arc System Works), GDC 2015,
   slides: https://www.ggxrd.com/Motomura_Junya_GuiltyGearXrd.pdf
   Limited animation: no interpolation between keys, "every frame is a key frame"; expressiveness over accuracy.
   *Not adopted:* stepped keys would directly contradict Roy's "smooth, no stuttering" ask on a phone at 60 fps;
   noted as the opposite pole. Kept the idea that the contact frame may snap (the drive is not smoothed further).

4. **Spring Roll Call**, Daniel Holden. https://www.theorangeduck.com/page/spring-roll-call
   Double spring (two springs at half the half-life: S-shaped start and stop), inertialization, timed springs (lag =
   halflife / ln 2).
   *Changed:* `smoothEnds()` half-life per channel and per phase (20 ms in the drive, 26-34 ms elsewhere, 12 ms for a
   planted foot), blended continuously so a change of half-life can't itself jerk; a foot changing space (floor to
   hip for a kick and back) now carries its spring state across instead of restarting at the new target (this alone
   took transition jerks from 106 to 54).

5. **Code vs Data Driven Displacement**, Daniel Holden. https://www.theorangeduck.com/page/code-vs-data-driven-displacement
   Code-driven movement under animated feet makes them slide; foot locking pins contacts (a last resort that is hard
   to make look good); velocity-limited adjustment.
   *Changed:* feet are smoothed in world space (a planted foot's target is still while the body moves over it, so the
   spring has nothing to lag), they travel with the body on a teleport (`anim.ts update`, Flashstep), the springs
   follow outright while the body is vanished, and steps are planned from measured body velocity.

6. **Motion Matching and The Road to Next-Gen Animation**, Simon Clavet (Ubisoft), GDC 2016 session page.
   https://www.gdcvault.com/play/1022985/Motion-Matching-and-The-Road
   Search the database for the frame matching the current pose and the desired future trajectory.
   *Taken:* plan from the predicted trajectory: a walking foot lands where its stance place will be when it lands,
   plus half a step's travel (`anim.ts feetStep`). No database (two hand-made bodies, no mocap locomotion).

7. **Walk lesson**, Larry's Toon Institute (AWN). https://www.awn.com/tooninstitute/lessonplan/walk.htm
   Contact sets stride; passing position; weight is on balance from contact to passing; arms and shoulders counter.
   *Changed:* stride scales with speed (lift once the body has left the foot about a step's travel behind; step
   duration 0.13-0.19 s, shorter when faster); the lift is a sin^2 bump so feet set down instead of stamping.

8. **"An Indie Approach to Procedural Animation"**, David Rosen, GDC 2014 Animation Bootcamp (vault page and Game
   Developer write-up). https://gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach ,
   https://gamedeveloper.com/design/video-an-indie-approach-to-procedural-animation
   Few key poses, interpolated and driven procedurally by code. The pages I could read don't detail the techniques
   (video is members only), so nothing specific is credited to it beyond the general approach already in anim.ts.

9. **DeepMotion: Foot Locking** https://deepmotion.com/article/foot-locking — lock modes (auto/always/never); no
   mechanism given. Only confirmed the terminology.

Not read / skipped: Mortal Kombat / Injustice GDC pages found were about cinematics and tutorials, not combat
animation; Street Fighter search results had no animation-process content I could verify (an 80.lv piece on SF IV vs
SF V punch posing says the SF IV punch "drives from the hips" — already how `strike()` works). Archive/Scribd copies
of The Animator's Survival Kit were not opened (not legitimate excerpts).

## Measurements (`npm run poses -- pops`, POP=0.12, 4 bot matches)

The tool used to measure in the root's local frame (the root's world matrix was never updated off-screen), so it
saw no foot slide. It now updates the root, measures in the world, skips cross-up mirror frames, splits jerks by
phase and adds a planted-foot drift metric. Baseline below is the old code measured with the corrected tool.

| | before | after |
|---|---|---|
| jerking body-frames | 1465 (8.41%) | 1387 (7.96%) |
| unwanted (not a strike's drive) | 716 (4.11%) | 617 (3.54%) |
| intended drive snaps | 749 | 770 |
| transitions | 129 | 57 |
| planted-foot drift, mean | 2.57 mm/frame | 1.30 mm/frame |
| planted-foot frames moving > 3 mm | 19.0% | 11.6% |
| walking | 3.79 mm, 29.6% | 0.75 mm, 8.4% |
| hitstun | 2.31 mm | 0.40 mm |
| Floor Sweep elbow.R frames 43-45 | 18 jerks | 0 |
