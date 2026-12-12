# SKYBREAK flight and camera: research and what it changed

Agent: sky. Area: src/sky, tests/sky.test.ts, tools/sky_feel.ts (new), docs/SKYBREAK.md.
Brief: after Roy's live playtest, make flight weighty and smooth, the lock-on camera readable without whipping, leave
room to circle and pick moments, make dashes and rushes read, and stop bodies clipping, with the bots still even.

## Sources (only pages actually read)

1. **John Nesky, "50 Game Camera Mistakes" (GDC 2014)**, as summarised in Matellion's notes on the talk:
   https://matellion.blogspot.com/2016/08/50-common-game-camera-mistakes-and-how.html (the talk: https://gdcvault.com/play/1020460/50-Camera)
   - Says: a third-person camera should never pivot in place; it is an orbit around the avatar. Distance and field of
     view should move together "like gears" rather than catch up with each other. Keep a gap between the avatar and
     the near plane.
   - Changed: `SkyCam.update` fight mode is now an orbit with its own heading (`az`) instead of a point that chases the
     line to the opponent; back distance and the speed-driven FOV are derived from the same state in one place.

2. **Mark Haigh-Hutchinson, "Fundamentals of Real-Time Camera Design" (GDC 2005; author of *Real-Time Cameras*)**:
   https://www.sambuz.com/doc/fundamentals-of-real-time-camera-design-pdf-document-728929
   - Says: limit the velocity of reorientation; always turn the short way round; an instant reorientation is only
     acceptable with an obvious cut, held long enough to read; look ahead of a moving character, not at it; keep roll
     small in normal play (many players react badly to it).
   - Changed: the heading turns on a critically damped spring with a turn-rate cap (`SkyCam.update`, `azV`); a vanish
     that puts a fighter on the far side is a clean cut (`cut`), not a half-orbit through the other body; camera roll
     into a strafe is capped at about 2.6 degrees.

3. **"Third-person camera design with free-move zone"**, Game Developer:
   https://gamedeveloper.com/design/third-person-camera-design-with-free-move-zone
   - Says: let the character move inside a zone with no camera reaction, correct only when it leaves; one smoothing
     knob for designers.
   - Changed: a ~6 degree dead zone on the heading's error, so small sways don't turn the world.

4. **John Giors, "The Full Spectrum Warrior Camera System"**, Game Developer:
   https://gamedeveloper.com/design/the-i-full-spectrum-warrior-i-camera-system
   - Says: a plain proportional follow has abrupt velocity changes when targets switch; limit acceleration and add the
     target's velocity to cut lag.
   - Changed: the second-order (spring) heading has continuous velocity, so a turn ramps in; at high speed the follow
     tightens (`tight`) so the lag is a sensation of speed, not you leaving the frame.

5. **Celia Wagar, "Lock-On Styles in Action Games"**, CritPoints:
   https://critpoints.net/2015/05/24/what-is-your-ideal-form-of-lock-on-in-action-games/
   - Says: hard lock makes directional input relative to the target and supports strafing, but flattens combat to the
     line between the two fighters; games counter it by slowing rotation.
   - Changed: the sim's strafe now works in the lock's own frame (`fly`): across is round them, and the orbit's turn
     rate is capped (`SKY.orbitMax`, ~82 deg/s), so close circling is an arc you and the camera can follow and the
     space round the line is usable.

6. **Steve Swink, "Game Feel: The Secret Ingredient"** (Game Developer, from *Game Feel*):
   https://www.gamedeveloper.com/design/principles-of-virtual-sensation
   - Says: weight is perceived, not simulated ("you're faking it"); fluid feel comes from ramping to full speed rather
     than switching; momentum comes from states that take a moment to resolve, so motion carries into the next one.
   - Changed: flight accelerates quickly from a hover, lets go slowly (a glide), and reversing costs more
     (`SKY.accelUp/accelDown/accelTurn` in `fly`); a dash eases out into flight speed (`dashCurve`) instead of
     stopping dead; the body leans with acceleration, not just speed (`SkyBody.update`, `accF`/`accS`).

7. **Mark Venturelli, "Game Feel Tips III: More on Smooth Movement"**, Game Developer:
   https://gamedeveloper.com/design/game-feel-tips-iii-more-on-smooth-movement
   - Says: acceleration and friction tune responsiveness against precision; slow starts with sudden stops suit tight
     spaces, high accel plus high friction suits small adjustments; the absolute numbers matter.
   - Changed: separate start / release / reversal rates rather than one lerp; tuned with the jerk metric below.

8. **Josh Sutphin, "Doing Thumbstick Dead Zones Right"**, Game Developer:
   https://www.gamedeveloper.com/disciplines/doing-thumbstick-dead-zones-right
   - Says: an axial dead zone snaps sweeps to the axes; a radial one has a step at its edge; a scaled radial zone is
     the right default.
   - Changed: the sky's touch stick and pad now use a scaled radial zone with a gentle power curve (`stickCurve` in
     input.ts); the old per-axis zone zeroed a diagonal's small axis.

9. **Insomniac's Spider-Man (Game Developer: "Making Insomniac's Spider-Man do what a spider can" and "Marvel's
   Spider-Man design analysis")**:
   https://gamedeveloper.com/design/making-insomniac-s-i-spider-man-i-do-what-a-spider-can ,
   https://gamedeveloper.com/design/marvel-s-spider-man-design-analysis
   - Says: traversal runs on custom hero states that "cheat physics a lot" for flow; speed reads through the scene
     (near things zip, far things crawl, motion blur in a dive); going against your direction costs momentum.
   - Changed: reversal rate (`accelTurn`) lower than the start rate; camera FOV opens and the camera trails a little
     further back with your speed. Physics is cheated where it helps: a strafe's momentum turns with the bearing.

10. **BioWare, "Rocket Man: Creating Flight for Anthem" (GDC 2019), as reported by GamesRadar**:
    https://gamesradar.com/anthem-devs-explain-why-they-dont-let-you-fly-as-high-as-you-want
    - Says: flight that floats above the world disengages players; slowing a fall felt "like flying through syrup".
    - Not built from directly: SKYBREAK already keeps the fight near the spires and water; it argued against slowing
      flight further and for weight (acceleration shape) over a lower top speed.

11. **Siliconera, "Ace Combat: Assault Horizon's over-the-wing camera"**:
    https://siliconera.com/ace-combat-assault-horizons-over-the-wing-camera-zooms-in-on-destruction
    - Says: the close-range camera goes over the shoulder / over the wing so the player sees the target and the damage.
    - Kept: SKYBREAK's over-the-shoulder lock and its wider, higher frame up close; added a slower turn up close.

12. **Descenders mobile touch controls**, Game Developer:
    https://www.gamedeveloper.com/game-platforms/deep-dive-creating-the-touch-controls-for-descenders-on-mobile
    - Says: as few on-screen elements as possible; two sticks; flick input was the hardest part.
    - Not changed: SKYBREAK already uses a floating left stick and flicks; this supports keeping it.

Tried but not usable: GDC's Anthem news page (no content on the talk), Unreal's "Six ingredients for a dynamic third
person camera" (fetch failed), Game Informer's Spider-Man swinging article (video only), Inverse on Sparking Zero (about
story mode, not the camera), Unreal's Ace Combat 7 interview (fetch failed), Journey articles (nothing on flight feel).

## What changed, by file

- `src/sky/sim.ts` `fly()`: the stick in the lock's frame; strafe momentum turns with the bearing (`+vt^2/r`); orbit turn
  capped; personal space (chests under 2.6 m drift apart out of a blow); start / release / reversal rates.
  `dashCurve()`: launch (0.55 to 1 in two frames), hold, ease-out into flight speed. Rush fly-in ramps over four frames
  and brakes into the blow; blows home to 80% of their reach, never inside 1.65 m; the throw holds at 1.72 m (was 1.3 m,
  inside the body); the comet and Burst Rush stop at 1.7 m (were 1.4, 1.5).
- `src/sky/moves.ts`: `accelUp 0.12, accelDown 0.05, accelTurn 0.075, dashF 18, orbitMax 0.024, space 2.6, spaceV
  0.035, strikeAt 0.8`; rush1 flies in at 0.8 m/frame for up to 20 frames (still ~12 m).
- `src/sky/camera.ts`: fight mode as an orbit with a sprung, capped, dead-zoned heading; slower and wider up close;
  look point leans to them as the heading lags; cut on a far-side vanish; tighter follow at speed; FOV +up to 7 deg
  and a ~2.6 deg roll with your speed; `baseDir()` and `cut` for measurement.
- `src/sky/body.ts`: lean and bank on under-damped springs (weight with a small give), driven by acceleration as well
  as velocity; a dash leans away for two frames then throws itself in; smashes, the Rush Breaker and Burst Rush coil
  (wind away through the startup, unwind through the blow).
- `src/sky/input.ts`: `stickCurve()`, scaled radial dead zone + power 1.4, for touch and pad.
- `src/sky/bot.ts`: bots hold a middle distance (close in from beyond 11 m now and then; back off when up close with
  nothing to do), so a bot fight has room in it.
- `tools/sky_feel.ts` (new): the numbers below. `npx tsx tools/sky_feel.ts [matches] [levels]`, `DETAIL=1` for
  breakdowns.

## Numbers (tools/sky_feel.ts, Vela vs Roy, both sides, 30 matches a level; balance also at 120)

| | before L3 | after L3 | before L5 | after L5 |
|---|---|---|---|---|
| Vela win rate, 30 matches | 47% | 57% | 53% | 40% |
| Vela win rate, 120 matches | 47% | 53% | 54% | 54% |
| match length (sim s) | 71.3 | 73.5 | 73.0 | 73.0 |
| hits a match | 85.6 | 83.2 | 85.6 | 80.3 |
| fight time within 3 m | 56% | 52% | 58% | 56% |
| neutral time within 3 m | 25% | 20% | 22% | 21% |
| neutral distance median | 5.46 m | 7.25 m | 5.35 m | 5.41 m |
| nearest chests | 1.08 m | 1.59 m | 1.10 m | 1.59 m |
| frames under 1.55 m | 330 | 0 | 685 | 0 |
| jerk in flight, mean / p95 (m/s^3) | 610 / 3941 | 301 / 1414 | 771 / 5292 | 385 / 1814 |
| camera turn mean / p95 / max (deg/s) | 111 / 381 / 3225 | 33 / 111 / 450 | 119 / 402 / 3262 | 34 / 118 / 501 |
| camera turn over 120 deg/s | 22.5% | 4.2% | 24.9% | 4.8% |
| camera turn accel p95 (deg/s^2) | 6.1k | 0.9k | 7.0k | 1.0k |
| both fighters in frame | 86.1% | 91.9% | 87.3% | 93.5% |
| camera cuts a match | 0 | 18 | 0 | 26 |

The win rate at 30 matches swings about ±9 points by seed; at 120 matches it is 53% and 54%.
The camera numbers are in view time (the Pace setting slows sim and view together). The old camera had no cuts but
snapped through 3000+ deg/s on every vanish; those snaps are now cuts.
