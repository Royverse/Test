# Research: what shaped the motion, the fighting and the feel

Roy asked for every part of the fight to be researched properly rather than guessed. The later team pass (D69 to D76) has its own notes per part in docs/research/: motion.md, impact.md, movement.md, characters.md, sky.md, ui.md and perf.md. These are the sources read for the pass on 2026-12-12 and what each one changed in the game. Where a source was read but nothing was built from it yet, it says so.

## Motion and animation

**Daniel Holden, "Spring-It-On: The Game Developer's Spring-Roll-Call"** — https://theorangeduck.com/page/spring-roll-call
Critically damped springs set by a half-life, a "double spring" (two in series) for motion that starts gently instead of with a kick, and springs as a cheap form of inertialization.
- Changed: every drawn wrist, ankle, the root and the torso angles now pass through a double critically damped spring with a 20 ms half-life before the IK solves them (`FighterView.smoothEnds`, D65). The elbow and knee pole directions ease with 45 ms and 60 ms half-lives (`smoothPoles`).

**David Bollo, "Inertialization: High-Performance Animation Transitions in Gears of War"** (GDC 2018) — https://www.gdcvault.com/play/1025165/Inertialization-High-Performance-Animation-Transitions
Blend from where the body actually is to the new pose by decaying the offset, so a transition never pops and never lags.
- Changed: hit reactions now inertialize over 50 ms, so a struck body snaps into the reaction (a hit should read at once) while other transitions keep the gentler quarter second (D66).

**"The role of animations in hit effects"** (Game Developer) — https://www.gamedeveloper.com/design/the-role-of-animations-in-hit-effects
Start the reaction from the damaged pose, no cross-fade into a hit reaction, reactions by direction, hit pause and camera shake scaled by the weight of the blow.
- Changed: the 50 ms reaction blend above, and the shake scaled by the blow's power (D66).

**Arc System Works, "The Animation of Guilty Gear Xrd" and Dragon Ball FighterZ talks** (GDC 2015, transcript read on Amara)
Held key poses with no in-betweening, a pose sculpted per frame, smears and speed lines on fast limbs, a light per character, a breathing idle.
- Kept: the snap into a strike's contact frame is deliberate. The remaining jerk the pop measure finds is almost all inside strikes, at the contact frame, which is where this source says the motion should snap.
- Not built yet: per-pose deformation and smears.

**Ladislav Kavan et al., "Skinning with Dual Quaternions"** (2007) — https://users.cs.utah.edu/~ladislav/kavan07skinning/
Linear blend skinning collapses volume at twisting joints (the "candy wrapper"); dual quaternion skinning keeps it at little cost.
- Not built yet: the hinged forearms and shins (D57) avoid the worst of it on the limbs. Dual quaternion skinning is the next step if the shoulders and hips still pinch on a phone.

**Two-bone IK, the bend side.** Not from one paper: a known failure of two-bone IK is the elbow or knee flipping sides when the target passes close to the line of the limb. The solver now remembers which way each limb bent last frame, keeps that side when the pole gives a weak answer, and turns the bend plane at most 0.3 rad a frame (`ik2`'s `prev`, D65).

**What the motion changes did, measured.** `npm run poses -- pops` plays four 45-second bot matches and counts frames where a joint's drawn path jerks (a second difference over 0.12 m per frame²), skipping hitstop, Flashstep and teleports. On the same matches, 2,866 jerks (16.3% of frames) before this pass and 894 (5.1%) after. With the new neutral (below), there are more strikes per match, so the count on those matches is 1,554 (8.7%); nearly all of it is inside strikes, at the contact frame.

## Hit feel

**Masahiro Sakurai on hitstop** (his column and YouTube series, Masahiro Sakurai on Creating Games) — https://wikidocs.net/461505 (and a GoNintendo write-up of the same episode)
On a hit both fighters freeze; the one hit shakes hard and the one hitting shakes a little; the shake starts large and fades; on the ground it is horizontal only, and only the drawn body moves, never the hitbox. The hit pose is reached within about four frames, and a strong hit holds about six frames.
- Changed: the striker now shakes too, about a quarter as hard as the one hit, on hits and on blocks that aren't Perfect Guards. The shake's size scales with the blow's power, it is horizontal only, and it fades faster once the freeze ends (D66). The sim's hitstop frames are unchanged.

**Jan Willem Nijman, "The Art of Screenshake"** (INDIGO 2013; a written breakdown on itch.io)
The layers of impact: animation, impact effects, a hit reaction, knockback, something that stays, the camera, screenshake, hit pause and recoil on the attacker.
- Changed: recoil on the attacker is the striker's shake above. The other layers were already in the game.

**Martin Pichlmair and Mads Johansen, "Designing Game Feel. A Survey"** (2020) — https://arxiv.org/abs/2011.09201
Sorts game feel into physicality, amplification and support, and lists the tools: input buffering, hit stop, screen shake, follow-through, idle motion, a dynamic camera. Draws on Steve Swink's definition of game feel.
- Used as the checklist for this pass. Buffering, follow-through and idle motion were already in; hit stop and shake were tuned as above.

## Neutral: room to move

**Maj, "Footsies Handbook"** (introduction, read on a blog mirror)
**"Footsies explained"** (Kotaku)
**Pokkén Tournament primer, "Footsies"** — https://heron-broccoli-yjtx.squarespace.com/basics/chapter7part1
Neutral is a fight over the edge of each other's reach: stand just outside theirs, walk in and out of it, poke the moment they step into yours, and punish a poke that misses.
- Changed: the bots now hold just outside the other fighter's longest quick poke, step inside and back out now and then, and stuff a forward walk with a fast straight once they've seen it (with their human reaction delay). The line is drawn from both fighters' reach alike, so a few centimetres of arm don't decide the matchup (D67).
- Measured over 24 bot matches: the fighters spent 70% of the fight inside 1.4 m of each other before, and half after; the mean distance went from 1.23 m to 1.61 m. Matches run 82 seconds of game time on average (92 before).

## Camera

**John Nesky, "50 Game Camera Mistakes"** (GDC 2014, read as a written summary)
Set distance and field of view together, give competing camera rules a priority on each axis, and move between camera states smoothly.
- Already followed by the ground and sky cameras (D63 widens the sky camera up close). Nothing new built from it this pass.

Links are given where the page itself was read at that address. A fighting-game wiki that blocked reading (bot protection) was left out rather than cited from memory.
