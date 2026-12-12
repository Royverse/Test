# Roy: likeness reference

The source of truth for ROY's model is now his own character sheets: a head sheet (left, front and right views, with
the cut, the glasses, the nose and the dimple called out) and a full-body turnaround, both stylised 3D renders of him.
They are his likeness, so they are not in the repository; the numbers below are measured off them. His portrait (a
1024 px stylised render) and his photos came first and still back them up: the build, the smile, the watch, and the
navy polo and jeans that are his second colourway.

The head is modelled in the portrait's frame. Chin to the top of the hair is 0.25 m there (the portrait's 390 px, 0.641
mm per px). The game scales it by 1.41 onto the body (roy_body.HEAD_M), which is the head sheet's own scale: 0.4 mm per
px, z = 1.75 at sheet row 268, front view centred on column 1216. So a head-frame z is game z / 1.41 + 0.4989. In
Blender, z is up, he faces −Y, and +X is his left, which is the viewer's right.

## 1. Style, proportions, lighting

- **Style:** modern stylised 3D, Pixar-adjacent. Every form is soft, organic and generously rounded. Nothing on the
  anatomy is sharp or hard-surfaced. Smooth wins over detailed.
- **Build:** broad and stocky. The shoulders are 2.8 to 3.0 times the width of the head.
- **Look-dev lighting** (used for every likeness check):
  - an off-white backdrop (#F4F4F6);
  - a soft key from front-top-right (the viewer's right: it lights his left cheek and puts the catchlights up and to
    the right of the pupils);
  - a gentle cool-neutral fill from the left;
  - a subtle rim that separates the hair and shoulders.

## 2. Head and face

- **Shape:** a full, rounded oval-to-pear. The forehead is broad, and the lower cheeks and jaw are soft and wide.
  Without the hair, the head is about 1.15 : 1 (height : width).
- **Silhouette, half-widths measured front-on:**

| portrait y (px) | z (m) | what | half-width (m) |
| --- | --- | --- | --- |
| 100 | 1.724 | hair dome | 0.054 |
| 120 | 1.711 | hair dome | 0.069 |
| 140 | 1.698 | hair dome | 0.078 |
| 160 | 1.686 | hair dome | 0.084 |
| 180–270 | 1.673–1.615 | temples (hair, fade) | 0.087 |
| 280–360 | 1.609–1.557 | ears | 0.0995 |
| 370 | 1.551 | cheeks below the ears | 0.084 |
| 390 | 1.538 | lower cheek | 0.081 |
| 410 | 1.525 | jaw | 0.076 |
| 465 | 1.490 | chin | (centre) |

  The face is nearly straight-sided from the temples to the cheeks. Below the mouth it rounds in to a soft jaw.
- **Forehead:** about 30% of the face's height. It is broad, curves gently across, and is flat in profile.
- **Cheeks and dimple:**
  - The cheeks are full, rounded buccal pads, and the face turns round them: no flat front with square corners.
  - His dimple is on his left cheek (the viewer's right), well out from the mouth corner, not at it: the head sheet
    calls out a short upright crescent there, game x 0.097, z 1.492 down to x 0.0895, z 1.4805 (here x 0.0688, z 1.557
    down to 0.0635, 1.5489). A fainter one shows on his right. roy_base.dimple cuts both as soft grooves into the
    finished surface (about 2.3 mm deep in the game's frame, a broad, shallow crescent that catches the light; his right one half that), its line laid 3 mm further out
    than the sheet's because the cut moves the cheek in toward the face's middle. Deeper or narrower reads as a pock
    mark at normal viewing size.
    The head sheet shows it from both sides, so it fixes the cheek in depth: x 0.0653, y −0.0833, z 1.5549. Each row of
    the cheeks and jaw is a superellipse about its widest point through that surface (an exponent of about 1.9 there,
    easing to the forehead's 2.6 over the brows): roy_base.round_face.
- **Jaw and chin:**
  - The jaw is soft and round, with no angle at its corner.
  - The chin is rounded and slightly prominent. There is a gentle horizontal crease just under the lower lip, at
    z ≈ 1.527.
- **Neck:** thick and cylindrical, flowing into broad trapezius muscles.

## 3. Features

| Feature | Measured | Notes |
| --- | --- | --- |
| Eyes | centres at x = ±0.0395, z = 1.611 (portrait y 276); openings 0.036 wide × 0.0147 tall; inner corners 0.046 apart | Large, stylised eyes (about 1.25× real), a rounded almond. They look straight out, irises centred. The upper lid is one round arc, highest a little inboard of the iris's middle and just over its top (not tented to a point, not standing clear of the iris); the lower lid is fuller, pushed up a little by the smile. A distinct upper-lid crease, and a clean dark lash line without separate lashes. |
| Irises | about 0.018–0.02 across (about 55–60% of the opening's width) | A warm chestnut brown, natural and never glowing, as in his portrait: #6A3F27 on average there, #8B573A where the light catches the lower iris (the build's brightest stop). The head sheet's is the same hue, more orange; the saturated amber the build once drew from it (#A0530F) read as lit from within. Soft warm streaks (#A47250), a dark limbal ring (#1C100A) and a large black pupil. The game's eye shader (src/render/roy_eye.ts) and the look-dev material (build_roy.py eye_material) draw the same. Catchlights: a big round one up and to the viewer's right of the pupil, and a tiny one opposite it. |
| Brows | x 0.022 → 0.064, centred at z ≈ 1.637, about 5.8 mm thick | Medium thickness and neat, tapering softly at the outer ends, with a gentle low arch. They sit just above the glasses' top wire. Colour #1E1512. |
| Nose | wings about ±0.027 here; tip at about z 1.584 here (game 1.530), its base (subnasale) at game about 1.51 | A broad, soft, rounded button nose, turned up: wider at the nostrils than the inner corners of the eyes. The bridge is low and wide, with no ridge, and runs smoothly down into a full, bulbous tip. The wings flare softly, and the nostrils show front-on as recessed dark ovals. The head sheet's front and left views disagree by a few millimetres below the eyes (the front view seems shot from a little above): its profile puts the tip 53 mm above the lips' meeting point, its front view the nose's underside 35 mm above the lip line. The lift is set between them, so the tip-to-lips distance is the profile's and the front-on gap under the nose is within about 5 mm of the front view's (roy_base: NOSE_LIFT lifts the tip and columella, the wings a quarter as much, and carries the lift up the bridge so nothing bunches above the tip; NOSE_BALL broadens the tip ball, and the grooves beside it are filled, so tip and wings read as one bulb). |
| Mouth | corners at x = ±0.0405 (z 1.5505, slightly up); lip line z 1.5446 here (game 1.4745), rising to 1.5471 at x 0.036; top of the upper lip z 1.5554; bottom of the lower lip z 1.5317 | Closed, in a warm smile: the lips meet in a soft line, not a dark parted gap (roy_base.close_lips pinches shut the base's 1.2–1.8 mm gap). The upper lip is thin, about 7.8 mm tall, with a wide, soft Cupid's bow, a muted rose-brown a touch redder than the skin round it (#7C4034 in the build). The lower lip is about 16 mm tall, fuller and rounder, rolled out at its top so it stands in front of the upper lip in profile, as on the head sheet; a lighter warm rose-brown (#A05646 in the build), satin (roughness 0.4), never glinting. |
| Ears | from z 1.6195 (the eye line) down to z 1.5625 (the base of the nose); out to x ≈ ±0.097 (the head sheet: lobes standing out a little more than the tops) | Small to medium, tucked fairly close to the head. A rounded helix, soft lobes, and warm translucency at the rims. |

## 4. Hair and fade

- **Style:** a short, clean afro top with a mid-to-high skin taper fade on the sides.
- **Top:** a rounded dome that adds 20–25% to the head's height. The top of the hair is at z 1.74.
  - It is one dense, spongy mass of tight 4C coils: macro bumps about 5–10 mm across, with fine detail on top. No strand
    cards.
  - The outline is bumpy, not smooth.
  - Colour: matte charcoal-black (#181515), roughness about 0.85.
- **Lineup:** a crisp, straight, horizontal edge-up across the forehead at z 1.691, between x = ±0.064. It has sharp
  90° corners at the temples, and the temple edge drops straight down to z ≈ 1.658.
- **Fade:**
  - Dense hair stops at about z 1.66 on the sides.
  - Below that it thins into fine dark stubble, then into bare skin at about z 1.625, just above the ears.
  - At the back it tapers down to the nape at about z 1.555.

## 5. Glasses

Measured off the head sheet's front view, the rim wire found by colour (grey metal against warm skin) row by row.

- **Frame:** a thin-wire navigator with a double bridge. The wire is fine (0.75 mm radius here, 2 mm across in the
  game), in gunmetal (#5A5C61, metallic 0.85, roughness 0.32).
- **Lenses:**
  - A straight top at z 1.6301 with small rounded corners (radius 0.0071); upright sides at x 0.0092 and 0.0716,
    down to z 1.6088; then the bottom is one broad U, a half superellipse (exponent 2.3) down to z 1.584 at x 0.0404.
  - So each covers from just under the brows to the upper cheek and the middle of the nose.
  - Clear glass: transmission 1.0, IOR 1.5, roughness 0.02, a subtle fresnel reflection and no tint.
- **Bridges:**
  - A straight brow bar at the lenses' top (z 1.6307), running into them.
  - A low arched bridge over the nose: z 1.6213 at the middle, 1.6189 where it meets the rims.
  - Small clear nose pads.
- **Temples:** endpieces leave the top of the outer rims at z 1.6225 and go out to x ±0.083, then a hinge, then the
  arms run back over the ears.

## 6. Skin

- **Colour:** warm, rich, medium-deep brown.
  - Rendered midtones are #7B4B36 to #8C563D.
  - Lit highlights (forehead, nose tip, cheeks) are #A86E52.
  - Shadows (under the chin, neck creases) are #4A2A1D.
- **Shader:**
  - Roughness 0.38–0.45: a soft satin sheen, glossier on the nose tip and the lower lip.
  - Subtle warm reddish-orange subsurface, strongest at the ear rims, nose tip and fingers.
  - A very faint noise bump, just enough that it doesn't look like plastic.

## 7. Clothes, watch, body

- **Shirt:** a relaxed-fit, crisp white button-down. The base is #F0F0F3 with cool lavender-grey shadows (#C5C4CF), in
  matte cotton (roughness 0.75–0.85).
  - A pointed collar, with the top button undone showing a small V of neck.
  - A centre placket with small pearlescent white four-hole buttons.
  - A patch pocket on his left chest.
  - Sleeves rolled neatly to mid-forearm, with thick soft cuffs. Chunky stylised folds radiate from the elbows and
    shoulders.
- **Watch:** on his **left** wrist. (In the portrait, the forearm on top comes out of the cuff on the viewer's right,
  which is his left sleeve, and his left hand tucks under his right arm.)
  - A retro digital watch with an octagonal-rectangular silver case (#C8CCD0, metallic 0.9, roughness 0.2).
  - A dark navy face around a small grey-blue LCD with digital numerals.
  - A flat, segmented steel link bracelet.
- **Jeans:** mid-blue denim (#1F355C to #36517F) with a soft lighter wash (#6A88B5) down the thighs and knees.
  - Gold-tan stitching (#A08458): curved front pockets, a J-stitched fly, the side seams, patch back pockets.
  - Seven belt loops, and cuffs turned up once above the shoes.
- **Belt:** brown leather with a silver buckle, sitting proud of the waist; the shirt is tucked in under it and blouses
  a little over it.
- **Shoes:** white runners. A white mudguard with a wavy top line, a grey band sweeping up from the toe to the heel, a
  grey heel panel, a navy collar and tongue, white laces, and a thick white midsole on a grey outsole.
- **Body:** his legs are about two thirds as long as Vela's, his torso longer and his shoulders broader (D33). The
  shirt tucks in at the waist, so the hips and seat read in the jeans rather than under a straight hem.
- **How he moves** (`art.motion` in `src/fighters/roy.ts`, D34): upright and narrow-footed, a slow rock of the
  shoulders, a slow deep breath; a heavy walk that bobs with his feet; he pushes his glasses up in the intro and
  crosses his arms when he wins.
- **Second colourway** (mirror matches), from his photos: a navy polo with a red-and-white tipped collar and sleeve
  bands, blue jeans, and silver glasses.
