# Performance, frame pacing and device scaling (perf agent)

Roy, on his phone: smooth motion, no stutter, running well across devices. This is what I read, what it says, and
what changed because of it. Numbers are from `npm run bench` (tools/frame_bench.ts, new): a ground fight between two
level-4 bots with the real models, views, powers, effects, both stages, camera and post chain, drawn through the
mocked WebGL context in Node. Node's milliseconds aren't a phone's; they rank the parts and catch regressions. The
allocation counts are exact (the heap is probed around each part, in 60-frame chunks after a full collection, and a
chunk the young-generation collector ran in isn't counted). `Math.random` is seeded so a before and an after see one
fight, and a fingerprint of every bone's final transform (`poseHash`) proves an allocation fix changed nothing.

## Sources

**Glenn Fiedler, "Fix Your Timestep!"** https://gafferongames.com/post/fix_your_timestep/
The renderer produces time, a fixed-step sim consumes it in `dt` steps, the remainder carries over; render the blend
of the last two states by `alpha = acc / dt` or the sim stutters on screen; clamp the frame time fed in, or a slow
frame causes more steps and a spiral. *The game already did this (main.ts draw()). Kept; what it was fed changed:
see the pacer below. Its 0.1 s clamp let a 100 ms hitch replay six sim frames in one drawn frame; a gap over 0.25 s
now resyncs (one frame on) and anything shorter is capped at four of the frames aimed for (FramePacer.frame).*

**Alen Ladavac (Croteam), "The Elusive Frame Timing"** https://medium.com/@alen.ladavac/the-elusive-frame-timing-168f899aec92
Games stutter at a steady frame rate because they advance animation by the measured gap between frame starts, which
jitters, while the display shows frames on a fixed beat: animation made for a varying rate shown at a fixed one is
the "heartbeat" stutter. The right time is when the frame is shown; APIs don't give it, so a fixed 60 removes it in
testing. *src/render/pacing.ts FramePacer: each frame advances by a whole number of display refreshes (estimated
from the callbacks themselves), not by the raw rAF gap.*

**Tyler Glaiel, "How to make your game run at 60fps"** https://medium.com/@tglaiel/how-to-make-your-game-run-at-60fps-24c61210fe75
Snap a frame's delta to 1/120, 1/60 or 1/30 when it is within a small tolerance; average deltas so one slow frame
doesn't cause a burst of updates; on 59.94 Hz panels the clock drifts (an extra update every 1000 frames); after a
load reset the accumulator and the delta; cap the accumulator (8/60). *FramePacer.frame snaps to k refreshes within
25% (the refresh is estimated, so any panel, not three fixed rates), keeps the snapped-off error as a debt and pays
it back at half a refresh, so game time tracks wall time (tested on 59.94 Hz over a minute: within one frame).
resync() after a pause, a hidden tab, a resize. Not taken: averaging deltas, which delays a real slowdown.*

**Android Developers, "Frame pacing library" (Swappy)** https://developer.android.com/games/sdk/frame-pacing
Short frames followed by long ones read as stutter; pick a swap interval the game can hold. A 60/90/120 Hz device can
run 120, 90, 60, 45, 40, 30; "a game that cannot produce 60 frames per second can drop to 45 FPS instead of 30 FPS to
remain smooth"; matching the display rate to the target saves power. *FramePacer.pickInterval: a phone caps at 60,
which on a 120 Hz panel is every second refresh (even), on 90 Hz stays 90 (45 is too few, and 60 on 90 would alternate
1 and 2 refreshes: judder). A display that keeps missing its rate goes to every other refresh (only while that stays
above 50 fps) and comes back after 20 s on time. `?fps=0` lifts the cap, `?fps=N` sets one.*

**WebKit bug 173434, "Support for 120Hz requestAnimationFrame"** https://bugs.webkit.org/show_bug.cgi?id=173434
Safari caps rAF at 60 on ProMotion devices by default ("Prefer Page Rendering Updates near 60fps"), home-screen web
apps keep the cap, Low Power Mode throttles rAF to 30. *Why the pacer estimates the refresh from the callbacks and
assumes nothing: on an iPhone it will find 60 (or 30 in Low Power Mode) and snap to that.*

**Android Developers, "Best practices for ADPF"** https://developer.android.com/games/optimize/adpf/best-practices-adpf
Sustained play heats a phone; scale the settings with the most thermal impact (resolution, effects), one at a time
and gradually, not by jumping presets; test 15+ minute sessions. *DynRes asks for a "step down" only after the scale
has sat on its floor and frames still miss for 4 s; main.ts stepQualityDown() takes one notch each time: the floor
reflection's resolution, then the bloom's widest level, then the scene's MSAA 4 to 2, each also letting the
resolution floor go 5% lower; at most three.*

**Epic Games, "Dynamic Resolution in Unreal Engine"** https://dev.epicgames.com/documentation/unreal-engine/dynamic-resolution-in-unreal-engine
A frame budget, a min/max screen percentage, a change threshold (no resize for a small change), a minimum period
between changes, a history size (too short is noisy, too long is late), an immediate drop after consecutive
over-budget frames, and a CPU-bound case. *DynRes mirrors each: smoothed frame time (about a 0.5 s history), drop
after 0.5 s over 112% of the target, a panic drop of two steps at 150%, at least 1.2 s between changes, no change
under 2%, floor 0.6 (0.7 on lite), and no drop when our own CPU work is over 85% of the frame (fewer pixels wouldn't
help).*

**Intel, "Dynamic Resolution Rendering"** https://www.intel.com/content/dam/develop/external/us/en/documents/dynamicresolutionrendering-183334.pdf
Render the scene into an offscreen target at a scale, upscale to the back buffer, draw the UI at native resolution;
drive the scale from frame time, ignoring CPU-side spikes. *main.ts sizeTargets(): only the offscreen targets (scene,
bloom, reflection) follow the scale; the canvas keeps its size, the composite pass stretches the scene over it with
linear filtering, and the HUD is DOM so it stays sharp. Not taken: rendering into a fixed target through a smaller
viewport (no reallocation on a change), because the bloom chain and composite sample the whole target; changes are
rare (cooldown, hysteresis) so the reallocation is paid seldom.*

**MDN, "WebGL best practices"** https://developer.mozilla.org/docs/Web/API/WebGL_API/WebGL_best_practices
Prefer KHR_parallel_shader_compile and don't block on compile status; upload textures before drawing starts; avoid
blocking calls (getError, readPixels); render a smaller back buffer and upscale to trade quality for speed.
*compileAsync is kept (three uses the parallel extension); textures go up before the fight (warm.ts
uploadTextures); the upscale is the dynamic resolution above. The game makes no blocking calls per frame.*

**three.js forum, "Reduce first render lag? renderer.compileAsync() is not doing anything"** https://discourse.threejs.org/t/reduce-first-render-lag-renderer-compileasync-is-not-doing-anything/86191
compileAsync only builds programs; geometry and textures upload on first draw, and culled or hidden objects upload
when they first appear; the fix is to render once with everything visible and culling off, and initTexture /
initRenderTarget. *src/render/warm.ts warmDraw() and uploadTextures(), called in load() for each stage.*

Also read in three.js r187's own source (node_modules/three/src/renderers/WebGLRenderer.js `compile`): it walks
every object for materials (hidden ones too) but takes lights only from visible objects, and a program's key comes
from the render target bound at the time. That gave the biggest finding below.

## What changed

1. **The shader warm-up was compiling the wrong programs** (main.ts load()). compileAsync ran with the screen bound,
   so every program carried the screen's sRGB output in its key; the scene is drawn into a linear half-float target,
   so each was built again on its first real draw. Fighters got rebuilt at the title (unseen), but what is hidden
   until it happens (a hit's sparks and shards, a power's ghosts, orb, rune and pillar, a KO's effects, the other
   stage's lights) was built mid-fight. Now: compile with the scene target bound, for each stage in turn (each has its
   own lights), then one frame with everything shown and unculled through the real path (reflection, scene, bloom,
   composite), then textures uploaded.
   - bench, first 240 fight frames: programs built **25 to 0**, geometries first drawn **53 to 0**; with only the
     render-target fix and no warm frame, 4 programs and 45 geometries are still left (`WARM=rt`).
2. **Frame pacing** (src/render/pacing.ts FramePacer; main.ts frame()): display-beat time, snap with a repaid debt,
   resync on long gaps and on returning to the tab (visibilitychange) or resuming, a 60 cap on phones that divides
   120 Hz evenly, and a longer interval for a display that can't hold its rate. tests/pacing.test.ts (12 tests).
3. **Dynamic resolution and thermal step-down** (pacing.ts DynRes; main.ts sizeTargets(), stepQualityDown();
   post.ts setBloomMips(), setMsaa()). `?nodrs` turns it off; `?perf` now shows Hz, interval, CPU ms, scale, load and
   notch; `__sl.pacing` exposes them.
4. **Per-frame garbage** (same fight, seeded, `poseHash` identical before and after; `npm run poses -- pops` output
   identical):
   - total **153 KB to 100 KB per frame**; the views' share **115 KB to 64 KB**; views' time 0.40 to 0.30 ms.
   - rig.ts Rig.apply: a pose solve allocated ~40 quaternions, vectors and matrices and ~60 template strings per
     call (twice a frame per fighter when a strike lands). Now persistent quaternions, scratch vectors and side keys
     made once; the bone pass walks a prebuilt list.
   - fighter.ts smoothEnds: three arrays, two closures and an array per channel (36) per frame. Now kept.
   - stage.ts PlanarReflection.render / renderReflection: ten vectors, a matrix, a plane and a closure per frame.
   - main.ts draw(): the camera's fighter list and the reflection's hide list per frame.
   - tools/mockgl.ts made its own garbage per call (a closure per property read, an object per GL call), which
     drowned the counts: fixed, and it reports a realistic 16 vertex attributes.
5. **Budget phones start on lite** (device.ts probeDevice): a handheld with ≤3 GB (deviceMemory) or ≤4 cores.

Draw calls (bench, roof): lite 49, medium 85, high 90 (budget 150). The floor reflection is the biggest share: 36 of
85 on the roof (26 of 61 on the lake), the bloom chain 10. Not changed (the stage's look); the thermal notch halves the
reflection's resolution, and dropping it entirely is the next lever if a device needs it.

## What still needs a phone

- Whether the 60 cap on 120 Hz Android feels better than 120 (it should run cooler; Roy may prefer 120 on a fast
  phone: `?fps=0`).
- The dynamic-resolution thresholds against a real GPU: Chrome on Android delays rAF when the GPU backs up, which is
  what DynRes reads; Safari's behaviour is less documented. Watch `?perf` for scale and load over a 15-minute session.
- The warm-up's cost at load (two compiles and two full frames, one per stage) on a low-end phone.
- Remaining garbage (~100 KB a frame at 60 fps, about 6 MB/s): mostly anim.ts, fighter.ts's trail and ribbon,
  clip.ts and camera.ts (the motion and camera code, owned elsewhere). The heap profile is one command:
  `PROF=1 npm run bench`.
