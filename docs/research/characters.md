# Characters: how the two fighters look (research and changes)

Area: the cel materials, outline, face shading, rim and skinning of Vela and Roy (src/render/cel.ts, dqs.ts, baked.ts,
the material/outline lines of fighter.ts). Checked on the CPU with `npm run poses cel` and `npm run poses skin`
(tools/celrender.ts: the real albedo and masks decoded from the KTX2s, per-pixel ports of the shaders, the hull drawn
as the GPU draws it). Before this pass nobody had seen the painted-cel look drawn: the repo's screenshots are from
the classic look.

## Sources

1. **Junya Motomura, "GuiltyGearXrd's Art Style: The X Factor Between 2D and 3D", GDC 2015** (slides)
   https://www.ggxrd.com/Motomura_Junya_GuiltyGearXrd.pdf
   One light vector per character, a step on N·L whose threshold is offset per vertex; the shaded colour is the base
   times a flat tint texture, lighter and tinted for less solid materials (skin goes reddish); normals hand-edited on
   every major feature, faces above all; inverted-hull outlines expanded in the vertex shader with per-vertex width.
   Changed: `CEL_BAKED` skin shade is now the stage's shade × a warm multiplier + a lift (`CEL_TUNE.skinShade`,
   `skinLift`), so skin no longer goes to a blotchy near-black in shadow; per-vertex line width (`prepOutline`).
2. **Arc System Works Academy, "Guilty Gear Toon Line Control Techniques [ENG ver.]"**
   https://www.docswell.com/s/ASW_Academy/5LVY67-GG-Toonline-Eng
   Line width in a vertex channel (0 none, 0.5 standard, 1 double); thin on hair and detail, thick on mass; width
   scaled by distance × tan(FOV/2) (from the projection matrix); a second set of normals only for the outline, so hard
   edges and edited normals don't break the hull; a per-vertex depth offset to hide inner lines.
   Changed: `prepOutline` (cel.ts) writes attribute `slOutline` = a normal welded across every split vertex + a width
   (hands ×0.6, front of the face ×0.45, torso/thighs/upper arms ×1.15); `addOutline` extrudes along it. The existing
   width already used `projectionMatrix[1][1]` (the FOV term) and a depth push; kept.
3. **Jason Mitchell, Moby Francke, Dhabih Eng, "Illustrative Rendering in Team Fortress 2", NPAR 2007**
   https://www.cs.princeton.edu/courses/archive/fall07/cos597B/papers/mitchell-team-fortress.pdf
   Shadows go to cool, not black, with a small reddish band at the terminator; a rim term masked by Fresnel and
   multiplied by N·up so upward faces catch it; rim highlights, not dark outlines, separate silhouettes; readability
   from distinct silhouette, value and hue.
   Changed: the rim in `CEL_BAKED`/`CEL_GLASS` is weighted `0.55 + 0.45·(N·up)` and given a floor (`rimFloor`) so
   Roy's dark skin and Vela's black glass catch it; the terminator band and cool cloth shade kept.
4. **Riot Games, "VALORANT Shaders and Gameplay Clarity"**
   https://technology.riotgames.com/node/110
   Characters must always stand out from the environment; a fresnel in a team colour, favouring up-facing grazing
   angles (light from straight above); skin shadows with a red-tinted falloff; one directional light with a gradient
   falloff artists control; specular is the first thing to drop, readability never.
   Changed: part of each rim is the fighter's own hue (`rimHue`), so the edge says who it is; on the night rooftop the
   ink line lifts toward the fighter's hue (`CEL_LIGHT.roof[3]`, `uInkLift`), so Vela's black body has an edge on a
   black sky. Specular kept small.
5. **BNPR, "Toon shading: Abnormal normal sphering"**
   https://bnpr.gitbook.io/bnpr/shaders/toon-shading-nbpr-abnormal-normal-sphering
   Sphereize a head's normals toward a sphere's centre for smooth, gradient-like toon face shading; the sphere's
   placement decides where the nose's normals point.
   Changed: `CEL_SPHERE` (vertex, before skinning) bends the head's normals 70% toward a sphere from the rig's head and
   headTop (`headSphere`, centred a little back of the skull's middle), and `CEL_BAKED` keeps the atlas's normal map
   off the face (`nonPerturbedNormal`) and at 45% on the body. With clean normals the face's old terminator bias
   (-0.32) came down to -0.12. Roy's face geometry, atlas and rig are untouched (only the light changes).
6. **Ladislav Kavan, Steven Collins, Jiří Žára, Carol O'Sullivan, "Skinning with Dual Quaternions", I3D 2007**
   https://users.cs.utah.edu/~ladislav/kavan07skinning/kavan07skinning.pdf (and the project page
   https://users.cs.utah.edu/~ladislav/kavan07skinning/kavan07skinning.html)
   Linear blending of bone matrices gives a non-rigid matrix: candy-wrapper and collapse at joints. Blend unit dual
   quaternions (signs into one hemisphere), normalise, apply; rigid, so normals need no inverse transpose; rigid
   only (scale is a limitation); GPU cost about 40% over LBS in their test.
   Changed: src/render/dqs.ts. Per frame (onBeforeRender, both body and hull) each bone's transform in bind space is
   split into a uniform scale and a dual quaternion (21 bones × 3 vec4); the vertex shader blends them. Pure DQS
   bulged Roy's lats into wings with his arms overhead, the known DQS bulge, so the shader mixes 60% DQS with 40%
   LBS (`DQS_MIX`).

## Measurements

`npm run poses skin`: edges with a blended end (no bone over 90%), posed against rest; "shrunk" = edges shorter by
over 15% (collapse), LBS → pure DQS → the shipped 0.6 mix:

| pose | Vela shrunk | Roy shrunk |
|---|---|---|
| arms up | 959 → 546 → 797 | 417 → 212 → 253 |
| arms forward | 809 → 367 → 462 | 330 → 196 → 231 |
| elbows 150° | 339 → 265 → 288 | 320 → 214 → 248 |
| knee up | 637 → 473 → 508 | 281 → 216 → 234 |
| squat | 1129 → 894 → 945 | 792 → 629 → 644 |
| twist + lean | 282 → 208 → 221 | 265 → 241 → 256 |

Mean edge length change for Vela arms up: -3.7% (LBS), -0.8% (DQS), -1.9% (mix); Roy arms up +0.6 / +2.7 / +1.8%
(the bulge the mix tempers). Rest pose unchanged (≤0.02%).

## Not done, and why

- Inner lines (Motomura's UV-aligned lines): need the atlas re-authored in Blender, not available here.
- Per-vertex shading-threshold offsets painted by hand: no Blender; the face sphere and per-material shade stand in.
- Distinct hues: Vela violet (0.5, 0.3, 1.0) and Roy arc blue (0.3, 0.55, 1.0) are close, and both are boxed in by
  the four tell colours. The bodies already split by value (Roy light cloth and skin, Vela black glass), and the rim
  now carries each hue. A hue change is a data change in src/fighters (not this area): flagged to the coordinator.
