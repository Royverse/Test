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
