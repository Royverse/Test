// A browser harness for the gates: serves the production build (dist/) with `vite preview`, opens it in Chromium at
// phone-landscape size, and gives the scripts a handle on the page's debug hook (window.__sl).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PHONE = { width: 844, height: 390 }; // iPhone 12-15 in landscape, CSS px

export async function serve(port = 4173): Promise<{ url: string; stop: () => void }> {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) throw new Error('no dist/: run `npm run build` first');
  // vite itself, in its own process group, so stop() takes the whole server down (killing an npx wrapper leaves it running)
  const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
  const p: ChildProcess = spawn(process.execPath, [vite, 'preview', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true });
  const stop = () => { try { process.kill(-p.pid!, 'SIGTERM'); } catch { /* already gone */ } };
  const url = `http://localhost:${port}/`;
  for (let i = 0; i < 300; i++) {
    try { const r = await fetch(url); if (r.ok) return { url, stop }; } catch { /* not yet */ }
    if (p.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  stop();
  throw new Error(`vite preview did not come up on port ${port}`);
}

export interface Session { browser: Browser; page: Page; errors: string[] }

/** open the game; `software` uses SwiftShader so it runs anywhere (CI, this container) */
export async function openGame(url: string, opts: { query?: string; dpr?: number } = {}): Promise<Session> {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: PHONE, deviceScaleFactor: opts.dpr ?? 1, hasTouch: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url + '?' + (opts.query ?? 'fixed'));
  await page.waitForFunction("window.__sl && window.__sl.mode === 'title'", null, { timeout: 120000 });
  return { browser, page, errors };
}

/** wait for n animation frames (with ?fixed, each is exactly 1/60 s of game time) */
export function frames(page: Page, n: number): Promise<void> {
  // a string, not a function: tsx would wrap a function in helpers the page doesn't have
  return page.evaluate(`new Promise((r) => { let k = 0; const f = () => (++k >= ${n} ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); })`) as Promise<void>;
}

/** evaluate against the debug hook */
export function sl<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(`(() => { const sl = window.__sl; return (${fn}); })()`) as Promise<T>;
}
