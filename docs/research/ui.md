# The phone around the fight: research and what it changed (ui agent)

Scope: the touch overlay's look, layout, hit areas and feedback (`src/ui/touch.ts`), the HUD (`src/ui/hud.ts`), menus (`src/ui/menu.ts`), the first-steps drill (`src/ui/drill.ts`, new), `src/style.css`, `index.html`, `public/manifest.webmanifest`, and the fullscreen/orientation code in `src/main.ts`. Every source below was read for this pass.

## Sources

### Thumbs, reach and target size

**How Do Users Really Hold Mobile Devices?** Steven Hoober, UXmatters, 2013. https://www.uxmatters.com/mt/archives/2013/02/how-do-users-really-hold-mobile-devices.php
780 observed users: 49% one-handed, 36% cradled, 15% two-handed; people shift grip every few seconds; a thumb hides what's under it; don't put dangerous functions where people must stretch or shift grip to reach (an editor's note says his drawn reach maps were coarse).
Changed: the power buttons now fire as the thumb lifts and cancel if it slides away (`TouchControls.down/move/up/release`), so a stretch that lands on STRIKELIGHT by accident costs nothing; nothing was moved into the far corners. The demonstration thumb and the contact ring both draw a little away from the touch point so the thumb doesn't hide them entirely.

**The Thumb Zone: Designing For Mobile Users.** Smashing Magazine, 2016. https://smashingmagazine.com/2016/09/the-thumb-zone-designing-for-mobile-users
Natural, stretch and hard zones; frequent actions in the natural zone; swipe areas at least 45 px each way; rare actions may sit in hard-to-reach areas. No landscape guidance.
Changed: nothing moved (the strike side is the whole right 60%, far past 45 px); confirmed the power row near the seam, where the right thumb reaches in from its rest, rather than at the screen's outer corners where the swipe zone needs the room.

**Finger-Friendly Design: Ideal Mobile Touchscreen Target Sizes.** Smashing Magazine, 2012. https://www.smashingmagazine.com/2012/02/finger-friendly-design-ideal-mobile-touchscreen-target-sizes/
Apple's 44 px minimum, Microsoft's 34 px (26 min), Nokia's 1 cm; MIT Touch Lab: an index finger pad is 16-20 mm (45-57 px); small targets close together cause wrong presses.
Changed: `TouchControls.hitRadius` gives every power button a hit circle of its drawn radius + 10 px, never under 26 px (52 px across); the pause button's hit area grows to 56 x 48 (`.hud-pause::before`).

**Touch target size.** Android Accessibility Help (Google). https://support.google.com/accessibility/android/answer/7101858
At least 48 x 48 dp (about 9 mm), 8 dp apart; 7-10 mm recommended.
Changed: same as above; training's trial buttons and the settings switches get `min-height: 40px` (they were about 22-27 px tall on a 390 px-tall phone), the bot-level pips go from 26 to 30 px.

**Understanding SC 2.5.5 Target Size (Enhanced).** W3C WAI. https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced
44 x 44 CSS px for pointer targets; the target is the region that accepts the pointer, not the drawing; helps tremor, one-handed use, moving vehicles; overlapping regions don't count unless they do the same thing.
Changed: the hit region is decoupled from the drawing (above); where two power buttons' circles overlap by a few px, the nearer centre wins (`buttonAt`), so no point is ambiguous.

**Design principles.** Apple Human Interface Guidelines, 2026. https://developer.apple.com/design/human-interface-guidelines/design-principles.md
"Help people recover from mistakes"; "Provide clear feedback... show when controls are available"; "When a guided flow is necessary, make it easy to skip or escape."
Changed: power buttons sink and brighten the instant they're pressed (`.press`), fire on lift, cancel on a slide; FIRST STEPS has a SKIP from its first line and is only offered once.

### Touch games

**Reworking Punch-Out for mobile: Election Year Knockout.** Game Developer. https://gamedeveloper.com/business/reworking-punch-out-for-mobile-an-extremely-deep-dive-into-election-year-knockout
Big screen regions beat small virtual buttons; swipes and taps compete for the same touch, and a delay that separates them broke for players who rest before swiping; thresholds should be physical, not pixels; when the game's reaction doesn't match the player's expectation, it's the developer's fault; the hit has to pop on contact.
Changed: a touch that lands on a power button and then slides past 1.5x the strike commit distance is handed to the strike stroke from where it started (`TouchControls.move` → `begin`), so a swipe is never eaten by a button; every strike touch-down is answered the same frame with a contact ring (`contacts`). The gesture thresholds themselves are the movement agent's (`src/input`), untouched.

**Deep Dive: Creating the touch controls for Descenders on mobile.** Game Developer. https://www.gamedeveloper.com/game-platforms/deep-dive-creating-the-touch-controls-for-descenders-on-mobile
The fewest elements on screen (two sticks); flicks for the hardest-to-place actions; optional overlays showing zones.
Changed: no new on-screen controls; the zone hints stay the only overlay, and now carry shapes (below).

### Minimal and diegetic HUD

**User Interface Design in Video Games.** Game Developer (after Fagerholt and Lorentzon). https://gamedeveloper.com/design/user-interface-design-in-video-games
Diegetic, meta, spatial, non-diegetic; diegetic elements can be slow to read; non-diegetic is right when the others would break legibility.
Changed: kept D61's diegetic placement; the reads (COUNTER, PUNISH) stay screen-space text hung by the fighter (spatial), made bigger and given a mark each, because they must read in a glance.

**Beyond the HUD: User Interfaces for Increased Player Immersion in FPS Games.** Erik Fagerholt, Magnus Lorentzon, Chalmers, 2009. https://publications.lib.chalmers.se/records/fulltext/111921.pdf
Competitive games need clear rules and unambiguous information, where diegesis matters little; meta-perception (heartbeat audio, pulsing vibration) strengthens the player-avatar link by letting internal state be felt.
Changed: a single heartbeat in the hand when the player's own health crosses into its last quarter (`Hud.update` → `onCue('heart')`); each read the player lands has its own felt rhythm (`TouchControls.cue`).

**Video: Designing Dead Space's immersive user interface.** Game Developer (Dino Ignacio, GDC 2013). https://gamedeveloper.com/design/video-designing-i-dead-space-i-s-immersive-user-interface
The overview only: the UI moved into the world (the RIG) to remove the "wall of safety". No readability lessons on the page.
Changed: nothing new; it backs D61's direction.

### Teaching

**The Designer's Notebook: Eight Ways To Make A Bad Tutorial.** Ernest Adams, Game Developer, 2011. https://www.gamedeveloper.com/design/the-designer-s-notebook-eight-ways-to-make-a-bad-tutorial
Don't force it or repeat it; don't make players read; name controls clearly and highlight them; don't punish inexperience; let players leave once ready; but don't skip teaching the controls, and test with novices.
Changed: `src/ui/drill.ts`, FIRST STEPS: eight steps, one line each, against the training dummy (nothing hits back), each ticked off by what the fighter does; offered once, to a first-time player's first FIGHT, skippable throughout, and again from How to play (TRY THE BASICS).

**How developers build the tutorials you skip.** PC Gamer. https://www.pcgamer.com/how-developers-build-the-tutorials-you-skip
Most players don't read text; learn by experimenting; one mechanic at a time.
Changed: each step shows a ghost thumb playing the gesture on the glass (`TouchControls.drawDemo`) beside a short line; one gesture per step, in the order the body and then the strikes build on each other.

### Haptics

**Navigator: vibrate() method.** MDN. https://developer.mozilla.org/en-US/docs/Web/API/Navigator/vibrate
Patterns alternate on and off; a new call halts the running pattern; needs sticky user activation; limited availability (not iOS Safari).
Changed: `TouchControls.haptic` tracks the running pattern and drops a weaker call that would cut a stronger one short (a plain hit no longer erases a COUNTER's rhythm); the Vibration setting is hidden where `navigator.vibrate` doesn't exist (iPhone), instead of a switch that does nothing.

**Haptics design principles.** Android Developers. https://developer.android.com/develop/ui/views/haptics/haptics-principles
Less is more; clear, crisp pulses beat buzzy long ones (a keyclick is 10-20 ms; long one-shots ring); frequent events subtle, important ones stronger; consistent; in sync with visuals and sound.
Changed: `shapeHaptic` caps each pulse at 50 ms (30 ms and 70% with reduced motion), at most five beats (three), never ending on a pause. The K.O. pattern goes from 220 ms of buzz to 100; the heaviest combo-against-you from 180 to 100. A button press is an 8 ms tick.

### Screen, motion and contrast

**env().** MDN. https://developer.mozilla.org/en-US/docs/Web/CSS/env
`safe-area-inset-*` give the distance to keep content clear of notches and rounded corners; they change with the visible area; fallbacks apply when unsupported.
Changed: `readInsets()` measures them through a probe element at each resize; the touch hints sit above the home bar and inside the notch side (they were 22 px off the bottom, on top of an iPhone's 21 px home indicator); the coach mark and the iPhone tip respect them.

**ScreenOrientation: lock().** MDN. https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/lock
Locks only on mobile and only in fullscreen; limited availability; AbortError if another lock is in flight.
Changed: `lockLandscape()` in main.ts on every route into fullscreen (including a `fullscreenchange` from the browser's own UI) and in an installed app; refusals swallowed.

**Element: requestFullscreen().** MDN. https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen
Needs transient user activation; `navigationUI: 'hide'`; rejects in frames without permission.
Changed: one request at a time (`fsPending`), so a burst of taps doesn't stack refused requests; an installed app (display-mode fullscreen/standalone, or iOS `navigator.standalone`) doesn't ask for fullscreen at all, only the lock; after the screen turns, thumbs are released and the size is measured again 150 ms later.

**prefers-reduced-motion.** MDN. https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
Scaling, panning, spinning are vestibular triggers; replace them with fades; don't just remove feedback; consider stopping loops.
Changed: found a bug: with reduced motion on, combo counts, callouts (COUNTER, PUNISH...) and grades never showed at all (their animation was shortened to 0.01 s and ended on its last keyframe, opacity 0). They now fade in, hold and fade out (`rmShow`); the announcer fades; the pulsing and flickering loops (bolt pulse, Light crackle, low-health and low-clock blinks, guard-break flash, clash shake, the rotate-phone animation) hold still; the HUD's shake on a hit stops; the contact ring fades in place instead of opening.

**Understanding SC 1.4.3 Contrast (Minimum).** W3C WAI. https://www.w3.org/wai/wcag22/understanding/contrast-minimum.html
4.5:1 for text, 3:1 large; a halo that fills round the letters counts as their background.
Changed: callouts, combo counts, grades and the frame-advantage readout get a tight dark halo (`drop-shadow` of #03040a) under their coloured glow. Against a bright sky (#d8e4ff) white text measured 1.28:1 before; against its halo it's 20.5:1 (PERFECT GUARD's #ffe9a8: 1.06 → 17.0; GUARD BREAK's #9fc4ff: 1.39 → 11.5). The grade's damage line and the combo's damage go from #9aa3c0 to #c3c9e2 (8.2 → 12.5:1 on the halo).

Colour-blind tells: the HIGH/MID/LOW guides on the strike side now draw each band's shape beside its name (triangle, dot, chevron: the same shapes as the tells in How to play), and the reads carry a mark (◆ COUNTER, ▲ PUNISH, ◇ PERFECT GUARD), so nothing depends on hue alone.

## Numbers (phone held sideways, 844 x 390 CSS px; 667 x 375 in brackets)

| target | before | after |
|---|---|---|
| STRIKELIGHT button (hit, across) | 66 (64), only its drawing | 86 (84) |
| Spark / Storm buttons | 58.5 (56) | 78.5 (76) |
| pause | 40 x 32 | 56 x 48 |
| trial buttons, settings switches (height) | about 22-27 | 40 |
| bot-level pips | 26 | 30 |

| | before | after |
|---|---|---|
| callouts, combos, grades visible with reduced motion | never | 1.0-2.5 s each, fading |
| K.O. vibration (ms of buzz) | 220 | 100 (reduced motion: 60) |
| a plain hit cutting a COUNTER's buzz short | yes | no (`haptic` priority) |
| white callout text against a bright sky | 1.28:1 | 20.5:1 (its halo) |
| touch hint baseline above the bottom edge on iPhone (21 px home bar) | 22 px (on the bar) | 37 px |

Tested in `tests/ui.test.ts` (vibration shaping and its totals, hit circles, the drill's steps and that it counts sim frames).
