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
| flick down-left / down-right | slip out of the line that way, on a circle round them; flick again from its 9th frame to keep circling (keys: hold Q / E) |
| lift | no guard |

**Right 60%: strikes.** Which third of the screen the stroke crosses picks the height.

| Stroke | Strike |
|---|---|
| tap, or press and hold still | jab; keep tapping for the Lantern String |
| swipe toward or away | straight: high, mid or low by screen third |
| swipe up | rising strike (mid) |
| swipe down | overhead |
| swipe back toward yourself, up close | grab |
| keep the stroke going past ~74 px | heavy version |
| bend the stroke past ~48° | hook: homing, catches slips |
| hold still at the end | charge (chargeable heavies) |
| reverse the stroke | feint |

**The Lantern String.** Tap again during a strike's cancel window and the next link comes out: jab, **Second Spark** (the rear straight), **Lantern Hook** (the lead hook, homing) and **Comet Spin** (she turns all the way round into a backfist that floors them). Each link combos into the next on hit. They also come out on block, and on a whiff once the active frames are over, so a whiffed string still ends wide open. The backfist is very unsafe on block.

Keyboard and gamepad map onto the same gestures; bots send the same gestures too. Every controller pours into one funnel (`src/input/frame.ts`), which hands the sim exactly one input per frame.

## Light: the storm she carries

Every fighter carries a captured lightning strike. Landing a hit, taking one or blocking one fills **Light**: a meter of three cells under the health bar. Light is spent on five powers:

| Power | Cost | Does | Touch | Keys | Pad |
|---|---|---|---|---|---|
| **FLASHSTEP** | 1 cell | She dissolves mid-dash and re-forms behind the opponent, turned to face their back. Untouchable while gone, and she can strike 3 frames after she appears. A strike to the back does 1.15×. | flick forward twice | <kbd>D</kbd><kbd>D</kbd><kbd>D</kbd> | <kbd>B</kbd>, then <kbd>B</kbd> mid-dash |
| **FADE** | 1 cell | The same vanish, backward: 2.6 m out of reach. With her back to the wall she appears in front of them instead. | flick back twice | <kbd>A</kbd><kbd>A</kbd><kbd>A</kbd> | stick back, <kbd>B</kbd>, then <kbd>B</kbd> mid-backdash |
| **LANTERN SPARK** | 1 cell | An orb of her light thrown down the line at chest height (70 damage). It lights the roof as it flies and bursts on a body or a guard. Two Sparks cancel each other out, and a jump clears one. One in flight at a time. | tap the spark button | <kbd>G</kbd> | <kbd>LT</kbd> |
| **STORMCALL** | 2 cells | A ring of runes lands where they stand; 28 frames later lightning comes down in it (110, overhead, launches). Walk out, dash out or guard. | tap the storm button | <kbd>R</kbd> | <kbd>RT</kbd> |
| **STRIKELIGHT** | all 3 | The super. Time stops (30 frames) while lightning comes down into her; then she becomes the bolt and goes straight through them: 250 damage and a knockdown, untouchable until it lands. It cancels out of any grounded strike, hit or miss. | draw a zigzag on the strike side, or tap the bolt button | <kbd>F</kbd> | <kbd>RB</kbd> |

How the powers are taught:
- The meter's cells crackle when full, and a bolt button appears on the strike side. The spark and storm buttons light up when there is enough Light for them.
- The first time each power is available, a coach mark names it in the device's own words (touch, keys or pad), once ever.
- The loading screen's tips and the How to Play sheet list them.

On the body, Light shows as the veins: dim at an empty meter, brighter with each cell, and storm-white and flickering at full, with arcs crawling over her. The eyes always burn.

## The world: the Kindled

The night the storm broke over the Upper Ward, lightning fell on the roofs and some of it was caught. The Kindled are the ones who caught it: bodies of night-glass, black and clear as a window with no light behind it, each holding one strike of lightning that never ended. It lives in them as a lantern at the heart and runs out along the veins; it shows in the eyes. They spend it to step through shadow, and once in a while they let all of it come back down.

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
- **PUNISH.** A hit on a fighter stuck in a strike's recovery (it missed, or it was blocked) is a punish: 1.2× damage and 8 extra frames of stun. A counter is out-timing them; a punish is making them pay.
- **Crumple.** A heavy that lands as a counter or a punish crumples them: they stagger where they stand, sink to their knees and fold to the floor over a second, and can be hit the whole way. Once per combo.
- **Perfect Guard.** Start the guard (put the thumb down, press back, or switch height) within 5 frames of a hit and it is perfect: no chip, no guard drain, a little shield back, a quarter cell of Light, and 8 frames taken off the attacker's advantage, so a "safe" string becomes your turn. Holding guard all the time never earns one; lifting the thumb to try for one leaves you open.
- The last hit of a round plays in slow motion; the camera circles the fallen fighter.
- Frame data lives in `src/fighters/*.ts`. Advantage is computed, never typed: see [MOVES.md](MOVES.md).

## Modes

On the title screen, under FIGHT:

- **FIGHT.** A best of three against a bot, levels 1 to 5, on either stage.
- **THE CLIMB.** Five bouts in a row against bots of level 1 to 5, alternating stages, ending at **ECHO**: your own fighter at full strength, in a cold pale violet that is neither fighter's colour nor any tell's. One loss ends the run. Each bout scores its level, the health you kept, perfect rounds, style and speed; a clear adds 2,500. The best run is kept per fighter.
- **TRIALS.** Six combo routes per fighter, from the tap string to launch-and-juggle, a PUNISH that crumples into a string, a Flashstep to the back of a dummy that has just missed, and a string cashed into the super. The steps tick as they land; a wrong strike or a dropped combo starts it again. **SHOW ME** plays the route on screen from the same sim, frame for frame. Where a trial needs the dummy to miss, it misses on a script, the same every attempt. A test solves every trial, so none ships impossible.
- **TRAINING.** The bot stands still; health and Light refill whenever the fight is quiet. After each of your hits or blocks, the frame advantage shows (+3 on hit, −6 on block), so you can see what is safe.

## Progression: nothing to buy, nothing random

Every match earns XP, line by line on the results screen: the match, the win (more against a stronger bot), rounds, perfect rounds, style (from the combo grades), Perfect Guards, Climb bouts and challenges. XP fills the player level and the fighter's **mastery** (to 10). The next unlock and the XP to it are always on screen.

- **Unlocks** are cosmetic only: four colourways per fighter (Vela: Violet, Crimson at mastery 2, Sapphire at 4, Indigo Night at 7; Roy: Arc Blue, Hot Crimson, Ultraviolet, Deep Red at the same steps) and fourteen titles (Contender, Untouchable for 25 Perfect Guards, Merciless for 25 PUNISHes, Living Lightning for a STRIKELIGHT grade, Stormborn for clearing the Climb, Student of the String for every trial of a fighter, and more). A new player and a veteran fight on equal terms.
- **Daily challenges.** Three a day, the same for everyone on that date (picked from the date, not at random), each with its XP shown. They count in any mode except Training and expire quietly at midnight: no streak to lose, no timer, no reminder.
- **Records.** Best combo, best grade, best Climb run, highest bot beaten, Perfect Guards and PUNISHes in all. A record broken is called out on the results screen.
- The profile lives on the device (`localStorage`), in one versioned record. It never leaves it.

## Fighters

**Vela, the Lantern Dancer.** The all-rounder who teaches the game: fast hands, long legs, a ribbon of light from her mask. Her body is black glass veined with light, cut into facets like knapped obsidian; damage shows as cracks that glow. A tall crest sweeps back from her brow, a cut crystal (her lantern) is set in her sternum, folded obsidian plates step down her lead shoulder, and matte cloth wraps her fists, shins and waist, where a sash is knotted on her lead hip with two tails. The design came from a concept turnaround (D31). Colourways: violet (P1) and ember crimson (mirror match).

She was a roof-runner in the Upper Ward, the night the storm broke. She caught a falling strike in her chest and would not let it go, and it burns there still: her lantern. She fights the way light moves, there and then not there, and her Flashstep is the first thing every Kindled learns from her. Her portrait on the loading screen is rendered from her own game mesh (`tools/blender/render_keyart.py`).

**Roy, the Technomancer.** A heavy hitter who wins at range, and the roster's first fighter built from a real person's likeness (see [ROY_LIKENESS.md](ROY_LIKENESS.md)). He is shorter and broader than Vela: a white button-down with the sleeves rolled and the hem tucked in, a pointed collar, a chest pocket and pearl buttons; mid-blue jeans with a soft wash, stitched pockets and turned-up cuffs; a brown belt with a silver buckle; white runners with grey and navy panels; glasses; a silver watch on his left wrist; and a coily sponge-curl top with a crisp lineup and a smooth fade. His eyes are his own warm brown; the Light shows in him as circuit traces running down both forearms to the backs of his hands, dark at an empty meter, filling as it fills, crackling white when it is full. Colourways: electric blue (P1) and red (mirror match).

He fights in a squarer stance than Vela, standing taller, his feet closer together, his guard tight but low enough to see over. He moves like himself, not like her: a slow rock of the shoulders and a deep breath in the idle where she bounces, a heavier walk that bobs with his feet and a shorter stride, more weight behind each strike, and a hit that moves him less and that he takes longer to shake off. He walks in pushing his glasses up his nose, and he wins with his arms crossed. His arms are as long as hers and his shoulders broader, so his punches reach about as far; his legs are two thirds of hers, so his sweeps and kicks are shorter and step in further. He hits a little harder and has a little more health (1040 to her 1000). His string by tapping on is the **Circuit**: Static Jab, Arc Cross, Coil Hook, Thunderclap (an overhead that floors them).

His Light does what hers does with a different shape, on the same buttons:

| Power | Cost | Does |
|---|---|---|
| **ARC BOLT** (his Spark) | 1 cell | A jagged bolt of lightning thrown flat down the line from his rear hand, about 60% faster than a Lantern Spark (65 damage). Less time to see it coming; still clears under a jump, and still cancels a Spark. |
| **GRID LOCK** (his Stormcall) | 2 cells | A disc of circuit grid lights on the roof under them; 22 frames later the current comes up out of the floor (100, a **low**: a crouching guard stops it, a standing one does not). Walk or dash out of the disc. |
| **STORMBOW** (his STRIKELIGHT) | all 3 | Time stops while he turns side-on and draws a recurve bow of lightning: the bow in his left hand, the string drawn to his jaw. Then the arrow: a shaft of light at head height that crosses the roof in a few frames (260 damage and a knockdown). It goes straight through a Spark coming the other way, and it is too fast and too low to jump on reaction, but a guard still stops it, for chip. He stays where he stood. |

His Flashstep and Fade are Vela's, unchanged. Pick him on the title screen (the fighter buttons above FIGHT); the bot takes the other fighter.

## Arenas

Picked on the title screen, next to the bot level.

**Shallows** (the default). An endless lake at dawn: a hand's depth of still water over a sunken terrace of pale stone. The terrace's edges, faint through the water, mark the ring; beyond them the lake goes deep and runs out to a hazy horizon. Ink-wash ridges stand far off, with open sky between them; high thin cloud is lit warm on the sun's side. The water mirrors the fighters and the sky. Where the camera looks down steeply, the stone shows through with caustics drifting over it. Every footfall, landing, dash and knockdown puts rings on the water, and single drops fall now and then. A stone post with a lamp of pale blue glass stands at each corner. Quiet: no rain, no city, only a hush. Original design (D37).

**Upper Ward rooftop.** A wet concrete roof at night above a city of towers. A neon sign (a broken ring struck through by a bolt) floods the far end magenta, cyan strips run along the parapets, amber light comes up through two skylights, and rain falls through all of it. Above it is a storm: a pale moon in drifting cloud and mist, and lightning that strikes at random, and on cue for every STRIKELIGHT. The city is rendered with a transparent sky and the storm is drawn live behind it, so the city stands black against the flashes. The duel circle is a broken ring with a start line for each fighter. Lighting is baked in Blender (Cycles); the fighters are lit live by lights placed where the neon is, so they sit in the same light.

## Feel

- A hit is: hitstop, a spray of sparks in the tell's colour, a ring, a flash of light on the floor and walls, the camera punching in and jolting the way the blow went (sideways for a straight or hook, down for an overhead or knockdown, up for an uppercut), a short shake, a sound with a body thump, a crack and a glass ring, and on a phone a vibration.
- Heavy hits and counters add a white ring, shards of obsidian and a brief zoom blur.
- A block is a hard bright clack and blue sparks that die fast; nothing reaches the body.
- The music leans in as the fight gets close and falls away for a knockout.
- A Flashstep is a dissolve from the feet up into a streak of light, a glint where she will appear, and a hiss and a crack as she re-forms.
- Strikes move like a fighter's: the jab, the cross, the lunging cross, the body blow and the kicks play motion capture of real boxing and martial-arts takes, fitted to the frame data (D27). Hooks keep the elbow bent and up at fist height, uppercuts keep it under the fist, and the free hand stays at the chin (D35).
- Every fast move leaves afterimages: rim-lit copies of her pose that fade behind her on dashes, slips, Flashsteps, the Comet Spin and STRIKELIGHT. Dashes load, lean and brake; backdashes hop; water sprays from her feet.
- A Lantern Spark lights the floor as it passes and bursts in a spray of embers; two Sparks meeting go off together. A Stormcall sends a bolt up from her hand; the runes close in round them, and the lightning lands with a flash, thunder and a ring across the roof.
- **Combo grades.** A finished combo of three hits or more (or 200 damage) is graded beside its fighter: **NICE, SHARP, SURGE, OVERLOAD, STRIKELIGHT**, by damage, length, variety and how it started (counter, punish, crumple, the back, the super). The tap string grades SHARP; a PUNISH into a crumple combo grades SURGE.
- A **PUNISH** has its own callout and a lower, harder crack. A **crumple** slows the screen for a breath (the renderer only; the sim keeps its 60 Hz) while they fold.
- A **Perfect Guard** stops time for 12 frames, as long as the heaviest strike's: a ring of gold-white light where it was met, the guard snapping outward, a bell, and a callout.
- A STRIKELIGHT is the whole storm at once: time stops, the screen drains of colour, a bolt comes down into her, thunder rolls; then a jagged streak of light through the opponent, a white flash and the biggest hit in the game.

## Rating

Teen / PEGI 12: fantasy combat between non-human figures, no blood, no gore, no injury detail, no crude language.
