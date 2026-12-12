// npx tsx tools/live_smoke.ts [url]: the deployed game, not a local build: loads it, plays a bot fight and SKYBREAK
// for a few seconds each, and fails on any page error or a sim that doesn't move. Screenshots go to $OUT (or shots/).
import { openGame, sl } from './harness';

const url = process.argv[2] ?? 'https://roymootsana.art/strikelight/';
const out = process.env.OUT ?? 'shots';
let bad = 0;
const ok = (name: string, cond: boolean, detail = '') => { if (!cond) bad++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const { browser, page, errors } = await openGame(url);
try {
  ok('loads to the title', (await sl<string>(page, 'sl.mode')) === 'title', `tier ${await sl<string>(page, 'sl.tier')}`);
  await page.click('.title .btn.primary');
  await sl(page, "sl.until('fight', 400)");
  await sl(page, 'sl.bots(5, 5)');
  const f0 = await sl<number>(page, 'sl.match.frame');
  await page.waitForTimeout(6000);
  const f1 = await sl<number>(page, 'sl.match.frame');
  ok('a bot fight runs', (await sl<string>(page, 'sl.mode')) === 'fight' && f1 > f0 + 10, `${f1 - f0} frames in 6 s (a software renderer draws ~1 frame a second)`);
  await page.screenshot({ path: `${out}/live_fight.png` });
  await page.keyboard.press('Escape');
  await page.click('.pause [data-a="quit"]');
  await page.waitForTimeout(500);
  await page.click('[data-a="sky"]');
  await page.waitForTimeout(6000);
  ok('SKYBREAK runs', (await sl<string>(page, 'sl.mode')) === 'sky');
  await page.screenshot({ path: `${out}/live_sky.png` });
  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
}
process.exit(bad ? 1 : 0);
