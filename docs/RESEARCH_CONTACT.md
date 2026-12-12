# Research brief: motion, contact, power and sound

Roy played the M2 build. The structure was right but the fighting itself wasn't: a low sweep made his own fighter's arms vanish, punches and strings didn't flow, the powers were too rare and too plain, the sound was "teeny", and the models needed smoothing with fine edges. This brief records what we read, what we concluded, and what we built. The decisions are D45 to D50 in DECISIONS.md.

## 1. The sweep: why the arms vanished, and what a sweep is

**The bug.** Renders of Roy's Floor Sweep, frame by frame from three cameras, showed three faults at once.
- Roy stood up and chambered his knee like a roundhouse instead of dropping.
- His hand targets had been written for Vela's slim body. On his broad torso (about 0.5 m across against her 0.28 m) they sat inside his chest and belly, so his arms disappeared into him.
- The lean was applied in model space. As the body turned through the spin, the forward lean became a backward one.

A second form showed up in his low roundhouse. The kicking side's hand swung back to the hip and sank into his torso.

**What a sweep is.**
- The Wushu back sweep (hou sao) drops the body low and turns a full 360°. Both hands may go to the floor while the sweeping leg stays straight and skims the ground. The upper body stays upright, and the head turns first, ahead of the body, the way spinning kicks spot the target (flashmavi: https://www.flashmavi.com/learn/wushu-back-sweep, https://www.flashmavi.com/wushu_kicks_back_sweep; foot sweeps in general: https://en.wikipedia.com/wiki/Foot_sweep).
- In fighting games a sweep starts up slower than a poke and pays a hard knockdown (canmom, *Mechanisms of action games*: https://canmom.github.io/crit/mechanisms-of-action-games).

**What a trip looks like.**
- A trip takes the feet. The body rotates backward over them and falls feet-first, a short low drop, not a launch.
- In most falls the hands and the pelvis reach the floor within about 50 ms of each other (AAFS 2004 forensic study of falls: https://www.aafs.org/sites/default/files/media/documents/AAFS-2004-C11.pdf).

**Built** (D45):
- **A sweep solver** (`src/render/kick.ts`, `sweep()`):
  - The hips drop to a fixed height whatever the body.
  - The leg is solved straight, with the ankle on the floor along an arc.
  - The body turns a whole number of turns, with the turn eased in and out. The lean is applied in the body's own frame.
  - Both hands plant on the floor beside the body, placed in the torso's frame.
- **Spins unwind the short way.** The hips' yaw and the head take the short way round (`Sp.toAngle`), so a 360° move no longer snaps backward at its end. Past a neck's reach, the head whips to the other shoulder ahead of the body.
- **A trip, not a launch.** A low knockdown pops the body only about 12 frames off the floor with little travel (`TUNE.sweptVy/sweptVu` in the sim). The animator plays a trip on it: the feet go out from under, the body rotates back, and both hands reach down to break the fall (`tripT` in `anim.ts`).
- **Hands stay out of bodies** (`src/render/rig.ts`, `measureTorso`, `clearTorso`):
  - Each body's torso is measured off its own mesh when it loads, in eight bands from the pelvis to the neck. Each band records its half width and its front and back.
  - Before the arm is solved, a hand target inside that volume is pushed out to its surface, plus 5 cm.
  - This is general: every move, on any body, keeps its hands on the outside, and the fix doesn't depend on per-move patches.

## 2. Punches and strings that flow

- **Anticipation, follow-through and overlap** are what make motion read as weight. A follow-through that runs long feels unresponsive, so fighting games keep it short and cancellable (*The 12 principles of animation in video games*: https://www.gamedeveloper.com/production/the-12-principles-of-animation-in-video-games; Prolific Studio on exaggeration: https://prolificstudio.co/blog/exaggerated-animation/).
- **Cancelling is how strings chain**, so the hand-over from one strike to the next is where motion breaks or flows (*The design of combos and chains*: https://gamedeveloper.com/design/the-design-of-combos-and-chains).
- **Inertialization** (David Bollo, *Inertialization: High-Performance Animation Transitions in Gears of War*, GDC 2018) is the standard way to make those hand-overs seamless.
  - Instead of cross-fading two animations, the new one plays at once from its first frame.
  - The difference from the old pose is taken once, with the old pose's velocity, and decays to zero on a quintic curve.
  - The motion keeps its timing, so the strike still lands where and when it should, and the eye sees one movement.

**Built** (D46): `Inertia` in `src/render/anim.ts`.
- **What it covers:** both wrists, the hips' position and the three torso bends.
- **When it fires:** whenever what drives the pose switches (a strike starts, a strike is cancelled into another, a string reuses the same fist).
- **How long it lasts:** the decay ends before the new strike's first active frame, so contact is untouched. Renders of a jab string confirm the hits land on the same frames as before.

## 3. More Light, more powers

- **SF6's Drive gauge** regenerates on its own, is earned faster by walking forward, landing hits and parrying, and is spent on many things. It drives decisions every exchange, not once a round (Red Bull: https://www.redbull.com/ca-en/drive-system-street-fighter-6; Liquipedia: https://liquipedia.net/fighters/Street_Fighter_6/Game_Information).
- A **burst** (a defensive spend that breaks a combo) gives the defender a powerful choice. It also makes meter worth holding (Guilty Gear's Psych Burst, Killer Instinct's Combo Breaker).

**Built** (D47, D48):
- **Light gain is about doubled.** Dealing and taking damage, blocking and being blocked all fill it faster. It also trickles in on its own (a cell in about 25 seconds), faster when walking in, and every round opens with a cell lit.
- **BURST** costs two cells and is triggered by tapping a power while in hitstun, blockstun, a juggle or a crumple. You are untouchable throughout. A shockwave on frame 7 throws anyone within 1.75 m off and out of what they were doing. Both fighters are free at about the same moment, so it resets the fight to neutral rather than winning it outright.
  - The HUD turns both power buttons into a pulsing **BURST** when it is available.
  - The bots use it about once per combo, more often at higher levels.
- **Richer powers:**
  - **The Spark:** a swirling plasma inside, folded filaments, a rippling rim, rays at three speeds and a flicker. Lightning arcs crackle off it, and two ribbons spiral around its tail.
  - **Roy's Arc Bolt:** forks branches as it flies.
  - **Burst:** its own gather, its double ring and its flare.

## 4. Sound with depth

Roy said the sound was teeny and that he likes depth. The research agrees on how depth is built.
- **Layer every impact:** a transient (the click of contact), a body (the thwack in the mids), a sub (the weight) and a tail (the space). A sharp transient without body sounds thin and toy-like (Violet Recording, *How to make impact sounds*: https://violetrecording.com/how-to-make-impact-sounds/; eXputer, *What makes combat hits feel heavy*: https://exputer.com/features/what-makes-combat-hits-feel-heavy-action-games/; Native Instruments on trailer impacts: https://blog.native-instruments.com/5-quick-tips-for-epic-movie-trailer-impacts/).
- **Saturate the sub.** A phone speaker can't play 50 Hz, but it can play the overtones that saturation adds, and the ear rebuilds the fundamental from them. Reverb belongs on the tail, and bus compression glues the layers.
- **Web Audio recipes:** a kick is a sine falling fast from about 150 Hz. Noise must come from a filled buffer (Opera, *Drum sounds in Web Audio*: https://dev.opera.com/articles/drum-sounds-webaudio; *Synthesizing a kick drum*: https://dev.to/kabisasoftware/browser-beats-i-synthesizing-a-kick-drum-1gej; ez-web-audio's drum kit: https://sethbrasile.github.io/ez-web-audio/examples/synth-drum-kit.html).

**Built** (D49), in `src/audio/audio.ts`:
- **Each hit** has four layers:
  - a 20 ms transient;
  - a body: band-passed noise falling through the mids, plus a pitched triangle knock that drops fast and lower for low hits;
  - a sine sub falling from about 95 Hz through a tanh saturator;
  - a low-noise tail for heavies.
  - It sends to a new short dense room reverb as well as a longer, darker hall with a pre-delay.
- **The high "glass" partials are gone.** A counter now rings as dark struck metal around 196 Hz.
- **Blocks, landings, grabs, the guard break, the KO, the Spark, the storm and the super** were all rebuilt the same way.
- **The master** goes through a warm low shelf, a softened top, a slow glue compressor that lets transients through, and a limiter.

## 5. Smooth models, fine edges

- **Silhouettes:** smooth shading hides facets on a surface but not on the outline. **Phong tessellation** (Boubekeur and Alexa, SIGGRAPH Asia 2008) curves each triangle toward its vertices' normals, and it keeps the original vertices where they were.
- **Edges:** multisampling is close to free on a phone's tiled GPU, so even the low tier can afford it.

**Built** (D50):
- **Subdivision at load** (`src/render/subdivide.ts`): one level of Phong-tessellated subdivision of each fighter's skinned body, on medium and high devices (each body goes from about 14k to 55k triangles).
  - A UV seam or hard crease is worked from a normal welded across the split, so it can't crack.
  - Skin weights are merged, keeping the four strongest.
  - Roy's face keeps every vertex of its likeness. Only the lines between them bend.
- **Multisampling** (4×) is now on for the lite tier too, at a higher pixel ratio cap (1.5). Only software renderers go without.
