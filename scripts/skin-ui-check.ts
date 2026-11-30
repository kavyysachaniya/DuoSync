/**
 * Drives the care-product screens in a real browser and checks layout at phone, tablet and desktop widths.
 * Requires `npm run dev:local` (fresh) and `DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100`.
 *   npm run audit:skin
 * Screenshots go to audit-screenshots/skin/ (git-ignored). Exits non-zero on any failed check.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import puppeteer, { Page } from 'puppeteer-core';
import { solidPng } from '../tests/png.js';

const API = 'http://localhost:3101';
const APP = 'http://localhost:3100';
const OUTBOX = 'http://localhost:3102';
const BROWSER = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter((p): p is string => Boolean(p) && fs.existsSync(p as string));
const OUT = path.resolve('audit-screenshots/skin');
const PASSWORD = 'correct horse battery staple';
const WIDTHS = [320, 360, 375, 390, 430, 768, 1024, 1440];
fs.mkdirSync(OUT, { recursive: true });
const PHOTO = path.join(OUT, 'sample.png');
fs.writeFileSync(PHOTO, solidPng(300, 400, [180, 83, 9]));

const problems: string[] = [];
let passed = 0;
const check = (ok: boolean, what: string) => (ok ? passed++ : problems.push(what));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', 'X-DuoSync-Client': 'web', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} ${res.status} ${JSON.stringify(json)}`);
  return json;
}
async function account(email: string, name: string, gender: 'male' | 'female') {
  await fetch(`${OUTBOX}/reset-limits`);
  await call('POST', '/api/auth/register', { email, password: PASSWORD, displayName: name });
  const box = (await (await fetch(`${OUTBOX}/outbox`)).json()) as { to: string; text: string }[];
  const mail = [...box].reverse().find((m) => m.to === email);
  if (mail) await call('POST', '/api/auth/verify-email', { token: decodeURIComponent(/verify=([^\s&]+)/.exec(mail.text)![1]) });
  const token = (await call('POST', '/api/auth/login', { email, password: PASSWORD })).accessToken as string;
  await call('PUT', '/api/workspace/profile', { displayName: name, gender }, token);
  return token;
}

/** Clicks the topmost visible element matching the selector (and text, if given). */
async function click(page: Page, selector: string, text?: string) {
  const handle = await page.evaluateHandle(
    (sel, t) => {
      const all = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      return all.reverse().find((e) => !t || (e.textContent || '').trim().includes(t as string)) ?? null;
    },
    selector,
    text ?? null
  );
  const el = handle.asElement() as any;
  if (!el) throw new Error(`not found: ${selector} ${text ?? ''}`);
  await el.evaluate((n: HTMLElement) => n.scrollIntoView({ block: 'center' }));
  await wait(120);
  await el.evaluate((n: HTMLElement) => n.click());
  await wait(450);
}

const dialogText = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[role=dialog]')).map((d) => d.innerText).join('\n'));

async function layout(page: Page, width: number, screen: string) {
  await wait(350);
  await page.screenshot({ path: path.join(OUT, `${width}-${screen}.png`) });
  const found = await page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('page scrolls sideways');
    const dialog = Array.from(document.querySelectorAll<HTMLElement>('[role=dialog]')).pop();
    if (!dialog) return out;
    const box = dialog.getBoundingClientRect();
    for (const el of Array.from(dialog.querySelectorAll<HTMLElement>('*'))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('.overflow-x-auto')) continue;
      if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`spills out of the sheet: ${el.tagName} "${(el.textContent || el.getAttribute('aria-label') || '').slice(0, 30)}"`);
      if (el.matches('button, [role=switch], input:not([type=file]):not([type=checkbox]), textarea') && !el.closest('.hit-44') && (r.height < 43.5 || r.width < 43.5))
        out.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}"`);
      if (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) out.push(`clipped: "${(el.textContent || '').trim().slice(0, 30)}"`);
    }
    return [...new Set(out)].slice(0, 8);
  });
  found.forEach((f) => problems.push(`${width}px ${screen}: ${f}`));
}

async function signIn(page: Page, email: string) {
  await page.goto(APP, { waitUntil: 'load', timeout: 60000 });
  await wait(900);
  await page.evaluate(async (e, p) => { await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: e, password: p }) }); }, email, PASSWORD);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('main', { timeout: 20000 });
  await wait(1200);
  await click(page, 'button', 'Skin');
}

async function main() {
  const kavy = await account('skin.kavy@example.com', 'Kavy', 'male');
  const sneha = await account('skin.sneha@example.com', 'Sneha', 'female');
  await call('POST', '/api/workspace/create', {}, kavy);
  const inv = await call('POST', '/api/workspace/invitations', {}, kavy);
  await call('POST', '/api/workspace/join', { code: inv.code }, sneha);
  await call('POST', '/api/workspace/onboarding/complete', {}, kavy);
  const mine = async () => (await call('GET', '/api/sync/all', undefined, kavy)).careProducts as any[];

  // A throwaway profile avoids clashing with a browser that is already open; fall back to the next install.
  let browser;
  for (const executablePath of BROWSER) {
    try {
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duosync-audit-'));
      browser = await puppeteer.launch({ executablePath, userDataDir, headless: true, args: ['--no-sandbox', '--no-first-run'] });
      break;
    } catch (err) {
      console.warn('Could not launch', executablePath, (err as Error).message.split('\n')[0]);
    }
  }
  if (!browser) throw new Error('No browser could be launched. Set BROWSER_PATH.');
  try {
    // ── Full flow at 390px ────────────────────────────────────────────────
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`runtime: ${String(e).slice(0, 160)}`));
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await signIn(page, 'skin.kavy@example.com');
    await click(page, 'button[aria-label="Add Skincare Product"]');
    await layout(page, 390, '1-form-empty');

    const file = (await page.$('[role=dialog] input[type=file]'))!;
    await (file as any).uploadFile(PHOTO);
    await page.waitForFunction(() => Boolean(document.querySelector('[role=dialog] button[aria-label="Change product photo"] img')), { timeout: 15000 });
    await wait(900);
    check(true, 'photo preview');
    await page.type('[role=dialog] input[placeholder="Vitamin C Serum"]', 'Vitamin C Serum');
    await page.type('[role=dialog] input[placeholder="Minimalist"]', 'Minimalist');

    await click(page, '[role=dialog] button[aria-label="Add a new category"]');
    await page.type('input[aria-label="New category name"]', 'serum');
    await click(page, 'button[aria-label="Save category"]');
    check((await dialogText(page)).includes('already exists'), 'duplicate category is rejected');
    await click(page, 'button[aria-label="Cancel new category"]');
    await click(page, '[role=dialog] button[aria-label="Add a new category"]');
    await page.type('input[aria-label="New category name"]', 'Ampoule');
    await page.keyboard.press('Enter');
    await wait(900);
    const selected = await page.evaluate(() => document.querySelector('[role=radiogroup][aria-label=Category] [aria-checked=true]')?.textContent);
    check(selected === 'Ampoule', `new category is selected (got ${selected})`);
    check(Boolean(await page.$('[role=dialog]')), 'Esc/Enter keep the form open');

    const size = () => page.evaluate(() => (document.querySelector('[role=dialog] input[aria-label^="Size in"]') as HTMLInputElement).value);
    check((await size()) === '', 'size starts unset');
    for (let i = 0; i < 6; i++) await click(page, 'button[aria-label="Increase size"]');
    check((await size()) === '30', `six presses = 30 (got ${await size()})`);
    await click(page, 'button[aria-label="Decrease size"]');
    check((await size()) === '25', 'minus removes exactly 5');
    await click(page, 'button[aria-label="Increase size"]');
    await click(page, '[role=radiogroup][aria-label="Size unit"] button', 'g');
    check((await size()) === '30', 'switching unit keeps the number');
    await click(page, '[role=radiogroup][aria-label="Size unit"] button', 'ml');

    await click(page, 'button[aria-label="Increase bottles"]');
    await click(page, 'button[aria-label="Increase bottles"]');
    check((await dialogText(page)).includes('1 in use · 2 sealed backups'), 'bottle summary');
    await layout(page, 390, '2-form-filled');
    await click(page, '[role=dialog] button', 'Purchase details');
    await wait(400);
    await layout(page, 390, '3-form-purchase');
    // Typing must survive a background sync (partner activity changes the data version).
    await page.type('[role=dialog] input[placeholder="e.g. Nykaa"]', 'Nyk');
    await call('PUT', '/api/data/health-log', { date: '2026-11-01', weight: 60 }, sneha);
    await wait(5500);
    await page.keyboard.type('aa');
    const store = await page.evaluate(() => (document.querySelector('[role=dialog] input[placeholder="e.g. Nykaa"]') as HTMLInputElement).value);
    check(store === 'Nykaa', `focus and text survive a sync (got "${store}")`);

    await click(page, '[role=dialog] button', 'Add to my shelf');
    await wait(1500);
    let product = (await mine()).find((p) => p.name === 'Vitamin C Serum');
    check(Boolean(product), 'product saved');
    check(product?.size === '30 ml', `size saved (${product?.size})`);
    check(product?.subCategory === 'Ampoule', 'category saved');
    check(product?.units.length === 3 && product.units.filter((u: any) => u.status === 'in_use').length === 1, '1 open + 2 sealed');
    check(Boolean(product?.imageMediaId), 'photo saved');

    await page.reload({ waitUntil: 'load' });
    await wait(1800);
    await click(page, 'h4', 'Vitamin C Serum');
    check((await dialogText(page)).includes('30 ml'), 'size shown after reload');
    await layout(page, 390, '4-detail');

    await click(page, '[role=dialog] button', 'Mark finished');
    await wait(900);
    check((await dialogText(page)).includes('Open the next one?'), 'offers the next bottle');
    await layout(page, 390, '5-detail-finished');
    await click(page, '[role=dialog] button', 'Open next bottle');
    await wait(900);
    await click(page, '[role=dialog] button', 'Mark finished');
    await wait(900);
    await click(page, '[role=dialog] button', 'Open next bottle');
    await wait(900);
    await click(page, '[role=dialog] button', 'Mark finished');
    await wait(900);
    check((await dialogText(page)).includes('Add new bottle'), 'offers a new bottle at zero stock');
    await click(page, '[role=dialog] button', 'Add new bottle');
    await layout(page, 390, '6-add-bottle');
    await click(page, '[role=dialog] button', 'Add 1 bottle');
    await wait(1200);
    product = (await mine()).find((p) => p.name === 'Vitamin C Serum');
    check(product.units.map((u: any) => u.status).join() === 'finished,finished,finished,in_use', `history kept, new bottle open (${product.units.map((u: any) => u.status)})`);
    check((await mine()).filter((p) => p.name === 'Vitamin C Serum').length === 1, 'still one product');
    const text = await dialogText(page);
    check(['Bottle 1', 'Bottle 4', 'Currently in use', 'Date unknown'].every((t) => text.includes(t)), 'history lists every bottle');
    await page.evaluate(() => Array.from(document.querySelectorAll('[aria-label="Product history"]')).pop()?.scrollIntoView());
    await layout(page, 390, '7-history');

    // Edit keeps bottles; Esc closes only the top sheet.
    await click(page, '[role=dialog] button[aria-label="Edit bottle 4"]');
    await layout(page, 390, '8-edit-bottle');
    await page.keyboard.press('Escape');
    await wait(500);
    const afterEsc = (await dialogText(page)).toLowerCase();
    check(afterEsc.includes('product history') && !afterEsc.includes('save changes'), 'Esc closes only the top sheet');
    await click(page, '[role=dialog] button', 'Edit product');
    await layout(page, 390, '9-edit-product');
    await click(page, '[role=dialog] button', 'Save changes');
    await wait(900);
    const after = (await mine()).find((p) => p.name === 'Vitamin C Serum');
    check(JSON.stringify(after.units.map((u: any) => [u.id, u.status])) === JSON.stringify(product.units.map((u: any) => [u.id, u.status])), 'editing the product leaves bottles alone');
    await ctx.close();

    // ── Layout at every width, plus the partner's read-only view ─────────
    for (const width of WIDTHS) {
      const c = await browser.createBrowserContext();
      const p = await c.newPage();
      p.on('pageerror', (e) => problems.push(`runtime ${width}: ${String(e).slice(0, 160)}`));
      await p.setViewport({ width, height: width < 700 ? 800 : 900, isMobile: width < 700, hasTouch: width < 700 });
      if (width === 320) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await fetch(`${OUTBOX}/reset-limits`);
      await signIn(p, 'skin.kavy@example.com');
      await click(p, 'button[aria-label="Add Skincare Product"]');
      await layout(p, width, 'form');
      await click(p, '[role=dialog] button', 'Certain days');
      await click(p, '[role=dialog] button', 'Purchase details');
      await wait(400);
      await layout(p, width, 'form-expanded');
      await p.evaluate(() => { const s = Array.from(document.querySelectorAll('[role=dialog] .overflow-y-auto')).pop(); if (s) s.scrollTop = 99999; });
      await wait(300);
      const covered = await p.evaluate(() => {
        const d = Array.from(document.querySelectorAll('[role=dialog]')).pop()!;
        const area = d.querySelector('textarea')!.getBoundingClientRect();
        const footer = d.querySelector('footer')!.getBoundingClientRect();
        return area.bottom > footer.top + 1;
      });
      check(!covered, `${width}px: footer button does not cover the last field`);
      await layout(p, width, 'form-bottom');
      await p.keyboard.press('Escape');
      await wait(500);
      await click(p, 'h4', 'Vitamin C Serum');
      await layout(p, width, 'detail');
      await c.close();
      console.log(`${width}px done`);
    }

    const c = await browser.createBrowserContext();
    const p = await c.newPage();
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await fetch(`${OUTBOX}/reset-limits`);
    await signIn(p, 'skin.sneha@example.com');
    await click(p, 'button', 'Kavy');
    check(!(await p.$('button[aria-label="Add Skincare Product"]')), 'partner view has no add button');
    await click(p, 'h4', 'Vitamin C Serum');
    const buttons = await p.evaluate(() => Array.from(document.querySelectorAll('[role=dialog] button')).map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()));
    check(buttons.join() === 'Close', `partner sheet is read-only (buttons: ${buttons.join(' | ')})`);
    await layout(p, 390, 'partner-detail');
    await c.close();
  } finally {
    await browser.close();
  }
  console.log(`\n${passed} checks passed, ${problems.length} problems`);
  problems.forEach((x) => console.log('  - ' + x));
  process.exit(problems.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  console.log(`${passed} checks passed before the failure`);
  problems.forEach((x) => console.log('  - ' + x));
  process.exit(1);
});
