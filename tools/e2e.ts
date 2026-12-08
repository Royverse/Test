// npm run e2e: the production build in a real browser at phone-landscape size.
//   1. it loads to the title with no errors
//   2. the browser and Node agree on the sim, hash for hash (determinism across engines)
//   3. thumbs work: a swipe fires a straight mid-swipe, an upward swipe a rising strike, a tap a jab, a flick a jump
//   4. pause and resume
//   5. a full match plays out to the results screen
import { ROSTER } from '../src/fighters';
import { selfPlay } from '../src/ai/selfplay';
import { hashMatch } from '../src/sim/hash';
import { serve, openGame, frames, sl, PHONE } from './harness';

let failed = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!cond) failed++;
};
type Ev = { t: string; p?: number; move?: number; f: number };

const server = await serve(4180);
const { browser, page, errors } = await openGame(server.url);
try {
  ok('loads to the title', (await sl<string>(page, 'sl.mode')) === 'title', `tier ${await sl<string>(page, 'sl.tier')}`);

  // ------------------------------------------------------------ determinism, browser vs Node
  for (const seed of [3, 1234, 99991]) {
    const node = hashMatch(selfPlay(seed, [3, 4], { maxFrames: 2400 }).m);
    const web = await sl<number>(page, `sl.selfPlayHash(${seed}, 3, 4, 2400)`);
    ok(`same sim in the browser and Node (seed ${seed})`, node === web, `${node.toString(16)} / ${web.toString(16)}`);
  }

  // ------------------------------------------------------------ thumbs
  await page.click('.title .btn.primary');
  await sl(page, 'sl.bots(0, 0)'); // a still opponent, so nothing interrupts us
  await sl(page, "sl.until('fight', 400)");
  ok('FIGHT starts a match', (await sl<string>(page, 'sl.mode')) === 'fight');
  const lastStart = async (since: number) => {
    const evs = await sl<Ev[]>(page, 'sl.events');
    const e = evs.filter((x) => x.t === 'start' && x.p === 0 && x.f > since).pop();
    return e ? ROSTER[await sl<number>(page, 'sl.match.f[0].char')].moves[e.move!] : null;
  };
  const frameNow = () => sl<number>(page, 'sl.match.frame');
  // a gesture as one burst of touch pointer events, the way a phone delivers a fast stroke within a frame
  // (Playwright's mouse steps would each wait a whole software-rendered frame and read as a held press)
  const swipe = async (x0: number, y0: number, dx: number, dy: number) => {
    await page.evaluate(`(() => {
      const el = document.querySelector('canvas.touch-layer');
      const ev = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      ev('pointerdown', ${x0}, ${y0});
      for (let i = 1; i <= 10; i++) ev('pointermove', ${x0} + ${dx} * i / 10, ${y0} + ${dy} * i / 10);
      ev('pointerup', ${x0 + dx}, ${y0 + dy});
    })()`);
    await frames(page, 3);
  };
  const W = PHONE.width, H = PHONE.height;
  let f = await frameNow();
  await swipe(W * 0.62, H * 0.5, 70, 0);
  let mv = await lastStart(f);
  ok('a swipe toward, mid third: a straight', mv?.kind === 'straight' && mv.level === 1, mv ? `${mv.id}` : 'no strike');
  await frames(page, 50);
  f = await frameNow();
  await swipe(W * 0.75, H * 0.75, 0, -60);
  mv = await lastStart(f);
  ok('a swipe up: a rising strike', mv?.kind === 'rising', mv ? `${mv.id}` : 'no strike');
  await frames(page, 60);
  f = await frameNow();
  await swipe(W * 0.8, H * 0.5, 0, 0);
  mv = await lastStart(f);
  ok('a tap: a jab', mv?.kind === 'jab', mv ? `${mv.id}` : 'no strike');
  await frames(page, 40);
  f = await frameNow();
  await swipe(W * 0.2, H * 0.7, 0, -70);
  await frames(page, 8);
  const jumped = (await sl<Ev[]>(page, 'sl.events')).some((e) => e.t === 'jump' && e.p === 0 && e.f > f);
  ok('a flick up on the left: a jump', jumped);

  // ------------------------------------------------------------ pause
  await page.keyboard.press('Escape');
  ok('Escape pauses', (await sl<string>(page, 'sl.mode')) === 'paused');
  await page.keyboard.press('Escape');
  ok('Escape resumes', (await sl<string>(page, 'sl.mode')) === 'fight');

  // ------------------------------------------------------------ a whole match
  await sl(page, 'sl.bots(4, 4)');
  const ended = await sl<number>(page, "sl.until('matchEnd', 60 * 60 * 10)");
  ok('a match plays to the end', ended > 0, `${ended} frames`);
  await sl(page, 'sl.setTime(1e5)');
  await frames(page, 3);
  ok('the results screen shows', (await sl<string>(page, 'sl.mode')) === 'results' && await page.isVisible('.results.on'));
  ok('no errors in the console', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  server.stop();
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
