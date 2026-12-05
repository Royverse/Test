# STRIKELIGHT: game bible

*Your thumb draws the strike.*

A phone-first 3D fighting game for the browser, played in landscape with two thumbs. Rated Teen / PEGI 12: fighters are made of obsidian and light, hits throw sparks and shards, never blood, and a knockout is the light leaving the body as motes.

## The one idea

Most phone fighters put buttons under your thumbs. STRIKELIGHT gives the right thumb a stroke instead. The strike starts the instant the stroke's direction is clear (about 16 px in), and the rest of the stroke shapes it while it winds up, the way a fighter cancels a normal into a special. You never wait for your finger to lift.

## Controls

**Left 40% of the screen: the body.** It works like a trackpad, not a joystick.

| Thumb | Does |
|---|---|
| rest | guard (standing) |
| slide | walk, 1:1 with the thumb's own speed; stops when the thumb stops |
| slide below where you touched | crouch, and crouch guard |
| flick up / up-forward / up-back | jump that way |
| flick forward / back | dash / backdash |
| flick down | slip out of the line, into depth |
| lift | no guard |

**Right 60%: strikes.** Which third of the screen the stroke crosses picks the height.

| Stroke | Strike |
|---|---|
| tap, or press and hold still | jab |
| swipe toward or away | straight: high, mid or low by screen third |
| swipe up | rising strike (mid) |
| swipe down | overhead |
| swipe back toward yourself, up close | grab |
| keep the stroke going past ~74 px | heavy version |
| bend the stroke past ~48° | hook: homing, catches slips |
| hold still at the end | charge (chargeable heavies) |
| reverse the stroke | feint |

Keyboard and gamepad map onto the same gestures; bots send the same gestures too. Every controller pours into one funnel (`src/input/frame.ts`), which hands the sim exactly one input per frame.

## Reading a fight: tells

Every strike lights its limb during startup and shows its height above it, in colour **and** shape, for at least 10 frames (16 for heavies). The four colours mean nothing else anywhere in the game: fighters' own colours (violet, crimson) stay out of this palette.

| Height | Colour | Shape | Answer |
|---|---|---|---|
| High | cyan | triangle | crouch under it, or guard |
| Mid | magenta | dot | stand and guard |
| Low | amber | chevron | crouch guard |
| Overhead | white | diamond | stand and guard |
| Grab | green | open claw | break it (strike back in time) or step away |

## Rules of the fight

- 60 frames a second, deterministic. Best of three rounds, 60 seconds each.
- Hitstop of 4–12 frames freezes both fighters on impact; it never changes frame advantage.
- Guard is a shield that drains on block and regenerates after a pause. Break it and the fighter reels.
- Combos scale down and juggle gravity gets heavier with every hit, so every combo ends.
- Counter hits (hitting a strike's startup) do 1.2× damage and more stun.
- The last hit of a round plays in slow motion; the camera circles the fallen fighter.
- Frame data lives in `src/fighters/*.ts`. Advantage is computed, never typed: see [MOVES.md](MOVES.md).

## Fighters

**Vela, the Lantern Dancer.** The all-rounder who teaches the game: fast hands, long legs, a ribbon of light from her mask. Her body is black glass veined with light; damage shows as cracks that glow. Colourways: violet (P1) and ember crimson (mirror match).

## Arenas

**Upper Ward rooftop.** A wet concrete roof at night above a city of towers. A neon sign (a broken ring struck through by a bolt) floods the far end magenta, cyan strips run along the parapets, amber light comes up through two skylights, and rain falls through all of it. The duel circle is a broken ring with a start line for each fighter. Lighting is baked in Blender (Cycles); the fighters are lit live by lights placed where the neon is, so they sit in the same light.

## Feel

- A hit is: hitstop, a spray of sparks in the tell's colour, a ring, a flash of light on the floor and walls, the camera punching in, a short shake, a sound with a body thump, a crack and a glass ring, and on a phone a vibration.
- Heavy hits and counters add a white ring, shards of obsidian and a brief zoom blur.
- A block is a hard bright clack and blue sparks that die fast; nothing reaches the body.
- The music leans in as the fight gets close and falls away for a knockout.

## Rating

Teen / PEGI 12: fantasy combat between non-human figures, no blood, no gore, no injury detail, no crude language.
