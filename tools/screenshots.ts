// npm run shots: phone-landscape screenshots of the moments that matter (title, a fight, a hit, a knockout, the
// results, the trials) into docs/shots/, at a phone's pixel density. Uses the production build (npm run build first).
import fs from 'node:fs';
import path from 'node:path';
import { serve, openGame, frames, sl, ROOT } from './harness';

const OUT = path.join(ROOT, 'docs/shots');
fs.mkdirSync(OUT, { recursive: true });
const q = process.argv.includes('--lite') ? 'fixed&q=lite' : 'fixed&q=high';

const server = await serve(4181);
const { browser, page, errors } = await openGame(server.url, { query: q + '&seed=11', dpr: 2 });
const shot = async (name: string) => {
  const file = path.join(OUT, name + '.jpg');
  await page.screenshot({ path: file, type: 'jpeg', quality: 86 });
  console.log('  ', path.relative(ROOT, file));
};
try {
  await frames(page, 120);
  await shot('1-title');
  await sl(page, 'sl.start(false)');
  await sl(page, 'sl.bots(4, 4)');
  await frames(page, 40);
  await shot('2-intro');
  await sl(page, "sl.until('fight', 400)");
  await sl(page, 'sl.fastForward(150)');
  await frames(page, 40);
  await shot('3-fight');
  // a tell: the moment a strike's startup is under way
  await sl(page, "sl.until('start', 3000)");
  await sl(page, 'sl.fastForward(7)');
  await sl(page, 'sl.hold(true)');
  await frames(page, 4);
  await shot('4-tell');
  await sl(page, 'sl.hold(false)');
  await sl(page, "(() => { for (let i = 0; i < 40; i++) { if (sl.until('hit', 3000) < 0) break; if (sl.events[sl.events.length - 1].power > 0.6) break; } })()");
  await sl(page, 'sl.hold(true)');
  await frames(page, 3);
  await shot('5-hit');
  await sl(page, 'sl.hold(false)');
  await sl(page, "sl.until('ko', 60 * 60 * 8)");
  await sl(page, 'sl.hold(true)');
  await frames(page, 6);
  await shot('6-ko');
  await sl(page, 'sl.hold(false)');
  await frames(page, 90);
  await shot('7-ko-orbit');
  // the results: XP counted up line by line (the reveal runs on real time, so wait for it)
  await sl(page, "sl.until('matchEnd', 60 * 60 * 10)");
  await sl(page, 'sl.setTime(1e5)');
  await frames(page, 3);
  await page.waitForTimeout(4000);
  await frames(page, 10);
  await shot('8-results');
  // the trials sheet, then a trial's SHOW ME mid-route (Vela's PUNISH into a crumple)
  await page.click('.results [data-a="quit"]');
  await frames(page, 5);
  await page.click('[data-a="trials"]');
  await frames(page, 10);
  await shot('9-trials');
  await page.click('.trial-card >> nth=3');
  await sl(page, "sl.until('fight', 400)");
  await sl(page, 'sl.showMe()');
  for (let i = 0; i < 80; i++) {
    await sl(page, 'sl.fastForward(2)');
    if (((await sl<{ done: number } | null>(page, 'sl.trial'))?.done ?? 0) >= 2) break;
  }
  await frames(page, 12);
  await shot('10-trial');
  if (errors.length) console.log('console errors:', errors.slice(0, 5));
} finally {
  await browser.close();
  server.stop();
}
