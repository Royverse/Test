# Research brief: a fight worth coming back to

Roy played the M1 build and called it rudimentary: basic movement, basic actions, unrefined. He asked for research into what makes fighting satisfying to perform and to watch, how combos should be built and executed, what makes a player come back, and for all of it to be engineered properly rather than bolted on. This is what we read, what we concluded, and what we built. The decisions are D39 to D44 in DECISIONS.md.

## 1. What the game already did well, and where it was thin

An honest audit before adding anything:

| Already strong | Thin |
|---|---|
| Deterministic 60 Hz sim; frame data computed, never typed | Defence was **one** thing: hold guard. No timing skill, no reward for reading |
| Hitstop, directional camera jolt, layered synthesized impact sound | Every hit on an attacking opponent was the same "counter hit"; whiff punishing had no name and no extra reward |
| Strings by tapping on; cancels; launch and juggle; super cancels | Combos existed but the game never **showed** you one: no trials, no routes, no grade |
| Clear tells (colour and shape) | No reason to play a tenth match: no goals, no unlocks, no records, no ladder |
| Per-fighter motion styles, mocap strikes | Results screen: five numbers and REMATCH |

The pattern: the moment-to-moment *verbs* were there; the game didn't **reward skill visibly**, didn't **teach** the depth it had, and didn't give a **reason to return**. So most of the work is in those three places, not in more moves.

## 2. Feel: what makes a hit satisfying

- **Hit stop, sound coherence and camera control matter most.** Lin, Duan, Wen and Cai ranked action games by players' comments on impact and compared 19 feedback features between the best and worst: those three separated them most; games without hit stop felt "soft and powerless" (*What Features Influence Impact Feel?*, IEEE GEM 2022: https://arxiv.org/abs/2208.06155).
  - *We have all three* (D35). Our hit stop is 4–12 frames and scales with weight. What was missing was **contrast**: the very biggest moments (a perfect guard, a crumple, a combo's last hit) looked like every other hit.
- **Hit stop is a stop, a shake and a scale.** Sakurai's *Eight hit stop techniques* (2022) and his Famitsu column (vol. 490, 2015: https://sourcegaming.info/2015/11/11/thoughts-on-hitstop-sakurais-famitsu-column-vol-490-1/) separate hit stop (a visual freeze that sells weight) from hitstun (time the defender can't act), and tune many small things together: freeze length by power, shake on the one hit, and longer stops for the moves that should feel decisive.
  - *Applied:* a perfect guard gets a 12-frame stop, as long as the heaviest strike's, with its own gold-white ring and a bell tone, so the best defensive moment reads as loudly as the best offensive one. A crumple adds a slow-motion breath in the renderer only (the sim keeps its 60 Hz). A combo's final hit is graded on screen.
- **Hit reactions must say where the blow landed.** Directional, location-aware reactions (head snaps for highs, folding for body blows, buckling knees for lows) are the standard layered approach (procedural additive reactions over the base pose: https://www.gamedeveloper.com/programming/the-role-of-animations-in-hit-effects). Overgrowth's GDC 2014 talk shows how far a few key poses and springs go (David Rosen, *An Indie Approach to Procedural Animation*: https://gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach).
  - *Checked:* the animator already reacts by height (head, body, legs) on springs. *Added:* a crumple (a stagger, then the knees go and the body folds forward to the floor) and a parry deflect (the guard snaps outward on a perfect guard).

## 3. Defence: give the defender a skill, not just a button

- **Parries are the most satisfying defensive verb, and the most abused.** SF6's perfect parry window is two frames and its reward (an immediate punish) is scaled down; it was still weakened in the first balance patch because good players hit it too consistently (Red Bull, *SF6 and the Drive system*: https://www.redbull.com/ca-en/drive-system-street-fighter-6; Prima: https://primagames.com/tips/street-fighter-6-season-3-perfect-parry-guide). A design essay warns that many games make parries generous, cheap to fail and hugely rewarding all at once (*Defensive mechanics*: https://gamesense15.substack.com/p/defensive-mechanics).
- **Our answer: a Perfect Guard that costs you something to attempt.** Guard is "rest your thumb" (D5). A Perfect Guard is *starting* the guard — putting the thumb down, pressing back, or switching to the right height — within 5 frames (83 ms) of the hit. Holding guard all the time never earns one. Lifting the thumb to try for one leaves you open. That is the risk that keeps the reward honest (it's the shape of Garou's Just Defend, not SF6's parry stance).
  - **Reward:** no chip, no guard drain, a little guard shield back, a sliver of Light (a quarter cell), and the attacker's blockstun advantage cut by 8 frames, so a "safe" string becomes your turn and an unsafe heavy becomes a big punish.
  - **Why 5 frames:** touch has more latency and jitter than a stick (a frame of input sampling plus display lag), and the game is phone-first. Five is generous next to SF6's 2 but tight enough that mashing guard doesn't find it; the e2e and bot tests pin it.
  - Bots from level 3 up try for it on purpose (12%, 25% and 40% of the time at levels 3, 4 and 5); levels 1–2 only find one by accident. The balance runner counts them.

## 4. Offence: name the reads and pay them

- **Counter hits and punishes are different reads.** Hitting a strike's startup is a *counter* (you out-timed them). Hitting its recovery is a *punish* (they whiffed or were blocked, and you made them pay). SF6 calls the second a **Punish Counter** and gives it extra hitstun and damage. A fighting-game glossary for both: https://en.wiktionary.org/wiki/Appendix:Glossary_of_fighting_games.
  - *Applied:* a hit on a fighter in a strike's recovery is a **PUNISH**: 1.2× damage, 8 extra frames of hitstun (a counter keeps 6), and its own callout. Every whiff and every blocked heavy now has a name the player learns from.
- **Crumples are the genre's big read reward.** A heavy that lands as a counter or a punish **crumples** them: they stagger where they stand, sink to their knees and fold to the floor over 60 frames, hittable the whole way: a free combo for a correct read. They barely move back (a fifth of the hit's push), so the follow-up is in reach. One per combo (they can't be crumpled again until they're free), so it can't loop. Tekken's screws and SF6's Drive Impact crumples are the model; the cap is the "decay" any combo system needs so a single read doesn't decide a match (*The design of combos and chains*: https://gamedeveloper.com/design/the-design-of-combos-and-chains).

## 5. Combos: depth you can see and perform

- **Cancels vs links.** A cancel skips recovery into the next move; a link waits for recovery to end and must be timed (Killer Instinct's combo primer: https://ki.infil.net/combo5.html). We have both: strings and heavy cancels are cancels; launch-and-juggle is a link.
- **Combo skill is its own skill.** Knowing a route and landing it under pressure are different from reading an opponent; juggles in particular are prescriptive (a route either works or it doesn't), and grounded strings are easier to learn. So the game needs to **teach routes**, not just allow them.
- **Accessibility without an easy mode.** SF6's Modern controls give a one-button assist combo; Capcom insists it isn't an easy mode, and players with accessibility needs report it let them compete "without compromising on mechanical depth" (PC Gamer: https://pcgamer.com/street-fighter-6s-modern-controls-are-the-accessibility-breakthrough-that-finally-let-me-compete-in-fighting-games; NME: https://www.nme.com/news/gaming-news/street-fighter-6-director-says-modern-control-type-isnt-an-easy-mode-3260653). Our tap-on strings already are an assist combo. What we lacked was the path from there to the rest.
  - *Applied:* **Combo Trials** in Training: six routes per fighter, from the tap string to launch-and-juggle, a PUNISH that crumples them into a string, a Flashstep to the back of a dummy that has just missed, and a string cashed into the super. Where a trial needs the dummy to make a mistake (a heavy that misses), it makes it on a script, every attempt the same, and the trial resets itself between attempts. Each step ticks as it lands. **SHOW ME** plays the route on the dummy, frame-exact, from the same deterministic sim, so a demo can never drift from the game. Every trial is solved by a test, so none can ship impossible.
  - **Combo grades.** A finished combo of three or more hits is graded on screen (NICE, SHARP, SURGE, OVERLOAD, STRIKELIGHT) by damage, length, variety and how it started (counter, punish, crumple). The grade is presentation only; the score behind it is a pure function with tests.
- **Input buffer.** Buffers make execution consistent; too long and inputs come out late and unwanted (Wayline on buffering: https://www.wayline.io/blog/input-buffering-responsive-game-feel; Tekken 8's buffer: https://hotspawn.com/fgc/guide/tekken-8-taking-advantage-of-the-input-buffer). Ours is 8 frames (133 ms), mid-range. *Unchanged.*

## 6. Coming back: motivation, not compulsion

- **Competence and autonomy drive enjoyment and the wish to play again.** Ryan, Rigby and Przybylski, across four studies: satisfying the needs for competence, autonomy and relatedness independently predicts enjoyment and future play (*The Motivational Pull of Video Games*, 2006: https://link.springer.com/content/pdf/10.1007%2Fs11031-006-9051-8.pdf). A later review warns against shallow use of the theory (Tyack and Mekler: https://arxiv.org/html/2405.12639v1), so here is the concrete mapping:
  - **Competence:** visible mastery (combo grades, PUNISH, PERFECT GUARD callouts, frame advantage shown in Training, trials ticked off, records broken).
  - **Autonomy:** choice of fighter, colourway, title, stage, mode and difficulty; challenges you can do in any mode.
  - **Relatedness:** for now, Roy's own face on the roster and a rival (ECHO, your own shadow, at the top of the Climb). Real players come with netcode, which the deterministic sim is ready for.
- **Single-player structure that teaches.** Tekken 8's Arcade Quest ties each new arcade to a rival and a lesson and rewards cosmetics, and reviewers called it the best first stop for newcomers (Destructoid: https://www.destructoid.com/tekken-8-makes-it-easier-than-ever-to-get-way-into-tekken/; TechRadar: https://techradar.com/gaming/tekken-8-is-the-best-game-in-the-series-for-newcomers-thanks-to-a-host-of-new-game-modes).
  - *Applied:* **The Climb**: five bouts in a row, bot level 1 to 5, alternating stages, ending at **ECHO** (your own fighter, at full strength, in a cold pale violet that is neither fighter's colour nor any tell's). A run score (wins, health kept, style, perfect rounds, time) and a best run per fighter. One loss ends the run. Short enough for a phone session; long enough to be a goal.
- **What we refuse to build.** Variable-ratio rewards (loot boxes, random drops) work like slot machines; they reliably produce repeated behaviour and are linked with problem-gambling spend (Springer, *Journal of Gambling Studies*: https://link.springer.com/article/10.1007/s10899-019-09913-5; the 2025 DiGRA analysis of top-grossing mobile games: https://dl.digra.org/index.php/dl/article/download/2764/2748/2808). Shadow Fight 3's players complain most about its steep, paid progression (reviews collected at https://www.talkandroid.com/39694-shadow-fight-3-gameplay-guide/).
  - **Our rules:** every reward is **fixed and shown in advance** (the next unlock and the XP to it are always on screen: the goal-gradient effect, without the gamble); nothing is random; nothing is bought; **nothing affects the fight** (unlocks are colourways and titles only, so a new player and a veteran fight on equal terms); daily challenges carry no streak to lose and expire quietly; there are no timers, energy or nags.
- **The loop, in one line:** fight → see exactly what you did well (grades, callouts, stats) → bank XP toward a visible unlock → a challenge or the Climb gives the next fight a purpose → fight.

## 7. Built

| Area | What | Where |
|---|---|---|
| Sim | Perfect Guard, Punish (counter), Crumple; training refills Light | `src/sim/match.ts` (D39–D40) |
| Bots | time Perfect Guards and go for crumple punishes by level | `src/ai/bot.ts` |
| Meta | profile, XP and levels, fighter mastery, colourways, titles, records | `src/meta/profile.ts` (D42) |
| Meta | three daily challenges a day, from the date | `src/meta/challenges.ts` (D42) |
| Modes | The Climb: five bouts to ECHO, run score, best runs | `src/meta/climb.ts`, `src/main.ts` (D43) |
| Teaching | Combo Trials with a frame-exact SHOW ME; frame advantage readout in Training | `src/meta/trials.ts` (D41) |
| Feel | combo grades, new callouts, parry deflect, crumple pose, finisher slow-motion, new sounds | `src/meta/style.ts`, `src/ui`, `src/render`, `src/audio` (D44) |
| Results | XP bar, level-ups, mastery, challenges ticked, unlocks revealed, records | `src/ui/menu.ts` |
