# Roy: likeness reference

The source of truth for ROY's model is his portrait (a stylised 3D render of him). His photos back it up: the build, the
smile, the glasses, the watch, and the navy polo and jeans that are his second colourway.

The breakdown below is Roy's own. Measurements are taken off the portrait, which is 1024 px square. Chin to the top of
the hair is 390 px, and that is 0.25 m on the model (0.641 mm per px). The face's centre line is at x = 512.5 px. In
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
- **Cheeks and dimples:**
  - The cheeks are full, rounded buccal pads.
  - There are two deep dimples, shaped like vertical crescents, just outboard of the mouth corners. They sit at
    x ≈ ±0.058 and run from about 12 mm above the lip line to 8 mm below it. The one on his left (the viewer's right)
    is the clearer of the two.
- **Jaw and chin:**
  - The jaw is soft and round, with no angle at its corner.
  - The chin is rounded and slightly prominent. There is a gentle horizontal crease just under the lower lip, at
    z ≈ 1.527.
- **Neck:** thick and cylindrical, flowing into broad trapezius muscles.

## 3. Features

| Feature | Measured | Notes |
| --- | --- | --- |
| Eyes | centres at x = ±0.0395, z = 1.611 (portrait y 276); openings 0.036 wide × 0.0147 tall; inner corners 0.046 apart | Large, stylised eyes (about 1.25× real), a rounded almond. They look straight out, irises centred. The upper lid arcs; the lower lid is fuller, pushed up a little by the smile. A distinct upper-lid crease, and a clean dark lash line without separate lashes. |
| Irises | about 0.018–0.02 across (about 55–60% of the opening's width) | Warm amber-brown (#8B4A1A), with a lit crescent below (#B56B2A), a dark limbal ring (#2B1508) and a large black pupil. Catchlights: a big round one up and to the viewer's right of the pupil, and a tiny one opposite it. |
| Brows | x 0.022 → 0.064, centred at z ≈ 1.637, about 5.8 mm thick | Medium thickness and neat, tapering softly at the outer ends, with a gentle low arch. They sit just above the glasses' top wire. Colour #1E1512. |
| Nose | wings 0.056 across (±0.028); tip ball about 0.029 across, centred at z ≈ 1.582; base at z ≈ 1.568 | A broad, soft, rounded button nose: wider at the nostrils than the inner corners of the eyes. The bridge is low and wide, with no ridge. A gentle concave slope runs into a full, bulbous tip. The wings flare softly, and the nostrils show front-on as recessed dark ovals. |
| Mouth | corners at x = ±0.0405 (z 1.5505, slightly up); lip line z 1.5476; top of the upper lip z 1.5554; bottom of the lower lip z 1.5317 | Full, pillowy lips in a closed, warm smile. The upper lip is about 7.8 mm tall, with a wide, soft Cupid's bow, muted plum-brown (#6A3B2E). The lower lip is about 16 mm tall, fuller and rounder, a lighter warm rose-brown (#9E6354) with a satin highlight. |
| Ears | from z 1.614 (the eye line) down to z 1.557 (the base of the nose); out to x = ±0.0995 | Small to medium, tucked fairly close to the head. A rounded helix, soft lobes, and warm translucency at the rims. |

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

- **Frame:** a thin-wire navigator/aviator hybrid with a double bridge. The wire is about 2 mm thick, in dark gunmetal
  or satin charcoal (#2B2D30, metallic 0.85, roughness 0.30).
- **Lenses:**
  - Large, soft squircles, with a slight downward teardrop at the outer bottom corner.
  - Each spans x 0.011 → 0.0745 and z 1.583 → 1.631, so it covers from just under the brows to the upper cheek and the
    middle of the nose.
  - Clear glass: transmission 1.0, IOR 1.5, roughness 0.02, a subtle fresnel reflection and no tint.
- **Bridges:**
  - A straight upper brow bar at z 1.6335, running across x ±0.036.
  - A gently arched lower bridge at z ≈ 1.622, resting on the upper nose.
  - Small clear nose pads.
- **Temples:** endpieces leave the outer rims at z 1.619 (about 12 mm below the lens tops). They go out to x = ±0.0815,
  then a hinge, then the arms run back over the ears.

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
- **Second colourway** (mirror matches), from his photos: a navy polo with a red-and-white tipped collar and sleeve
  bands, blue jeans, and silver glasses.
