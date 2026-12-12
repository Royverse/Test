# Research brief: natural strikes, fighter hands, impact feel, a mirror lake

Asked for after playtesting: the strikes, the hands and the kicks didn't move naturally, and the moveset felt jumbled. This is what we read and what we took from it. Where it changed the game, the decision is in DECISIONS.md (D35 to D38).

## Punches: the body throws them, the arm delivers them

- **The kinetic chain.** Power starts at the floor and goes up: the legs and hips drive, then the trunk turns, then the arm. Elite boxers get more of a punch from the hips than from the shoulders (Piorkowski, Lees and Barton, *Single maximal versus combination punch kinematics*, 2011: https://clok.uclan.ac.uk/3757/1/piorkowski-et-al-2011-punch-kinematics.pdf).
  - *Applied:* procedural punches already turn the hips first. Hooks turn them further (1.35x), and body shots now come from bent knees.
- **The other hand guards the chin.** Coaching sources all agree on this. Motion capture doesn't: the actor's free hand drops.
  - *Applied:* the free hand is pulled to a chin guard that rides the torso's turn, drop and lean, both in mocap strikes and in procedural ones. After contact, the punching hand returns to the chin, not to the belt.
- **The hook.** The elbow is bent at about 90°, lifted to the height of the fist and swung from the hips. The elbow never drops below the fist (FightCamp: https://blog.joinfightcamp.com/training/how-to-throw-a-boxing-lead-hook-rear-hook/; Peloton: https://www.onepeloton.com/blog/hook-punch).
  - *Applied:* a per-arm reach limit in the pose solver (D35). A hook can't straighten its arm: about 110° at the elbow, the elbow out to the side at fist height.
- **The uppercut.** The elbow points down and is bent under 90°. The body turns as for a hook, and the knees dip and then drive up (FightCamp: https://blog.joinfightcamp.com/training/how-to-throw-boxing-rear-lead-uppercut-punches/; Peloton: https://www.onepeloton.com/blog/uppercut-punch).
  - *Applied:*
    - a right angle at the elbow, the elbow under the fist;
    - the fist rises close in front of the body to about the opponent's chin, while the hitbox still climbs high for anti-air;
    - the wind-up drops to the ribs, not the thigh.

## Kicks

- **The roundhouse kick** (Gavagan and Sayers, *A biomechanical analysis of the roundhouse kicking technique of expert practitioners*, 2017: https://pmc.ncbi.nlm.nih.gov/articles/PMC5571909/).
  - The phases are preparation (about 6% of the kick), chamber (14%), extension (11%) and recoil (69%). The recoil is most of the kick.
  - The order of events:
    1. the centre of mass moves toward the target;
    2. the pelvis turns, pivoting on the ball of the support foot;
    3. the hip abducts and flexes;
    4. only then does the knee extend.
  - The kicking-side arm swings down and across to balance it.
  - The knee is still bent about 43° at impact in Muay Thai, and about 15° in karate and taekwondo.
  - *Checked:* kick.ts already chambers, pivots the support foot and swings the counterbalancing arm, and our kicks spend most of their time in recoil. Filmed for both fighters, they pass. No change.

## Hands for a fighter with no finger bones

- **Low-poly hands** are usually 150–250 triangles each, with 8-sided fingers so the knuckles read (https://www.tripo3d.ai/blog/explore/smart-mesh-topology-for-hands-fingers-low-poly). Test the fist pose, because that is the one that is seen.
- *Applied (D38):* Roy's game hands have no finger bones, so the voxel remesh fused his relaxed open fingers into a mitten, and that mitten was on the end of every punch. His hands are now modelled as loose fists:
  - the fingers turn down from the knuckles to make the flat front of the fist;
  - the thumb wraps outside them, across the front;
  - the remesh keeps the fist's shape, and the baked normal map keeps the knuckles and creases.

## Impact feel

- **What matters most.** Lin et al., *Investigating the Features of Impact* (https://faculty.washington.edu/zkwen/articles/lin22features.pdf), studied 19 features. Hit stop, sound coherence and camera control matter most. Also listed: trails, on-hit spot effects, a colour flash, slow motion on finishers, zoom on the biggest moves, ambient background motion, and a clear difference between light and heavy.
- **Hit stop.** Fighting games commonly hold lights for about 7 frames and heavies for 10 or more (fighting-game frame data, e.g. Guilty Gear Xrd).
  - Ours is 5–8 for lights and 10–12 for heavies, plus 2 for a counter and 6 for a KO. That is in range, and changing it would change the sim's timing, so it is unchanged.
- **Shake with a direction.** Shake should go the way the blow does: horizontal for a sideways hit, vertical for a knockdown (Wayline, *Making combat feel impactful*: https://www.wayline.io/blog/making-combat-feel-impactful).
  - *Applied (D35):* the camera now jolts along the blow, as a fast, underdamped spring:
    - sideways for straights and hooks;
    - down for overheads and knockdowns;
    - up for uppercuts and launchers.
  - This is on top of the existing random-noise shake.

## A mirror lake

- **What makes a still shallow lake read as a mirror:** a planar reflection, distorted by a ripple normal; Fresnel to blend the reflection with what lies under the water; rings from drops and footsteps; and the water fading into horizon haze so the plane has no edge. Open-source three.js water (e.g. https://github.com/jbouny/ocean) shows the planar-reflection-plus-normal-map approach. We reuse the planar reflection the rooftop already has (stage.ts) and keep the rest analytic in one shader (D37).
- The design is our own: a sunken stone terrace that marks the ring, corner posts with glass lamps, and dawn over ink-wash ridges. It is not modelled on any existing game's stage.
