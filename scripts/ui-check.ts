/**
 * Visual + layout verification across viewport sizes using a real browser.
 * Requires: scripts/dev-local.ts (API :3101) and `DUOSYNC_API_PROXY=http://localhost:3101 vite --port 3100`.
 *   npx tsx scripts/ui-check.ts
 * Writes screenshots to audit-screenshots/ (git-ignored) and prints layout problems.
 */
import fs from 'fs';
import path from 'path';
import puppeteer, { Page } from 'puppeteer-core';
import { pngDataUrl } from '../tests/png.js';

const API = 'http://localhost:3101';
const OUTBOX = 'http://localhost:3102';
const APP = 'http://localhost:3100';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = path.resolve('audit-screenshots');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [320, 360, 375, 390, 430, 768, 1024, 1280, 1440];
const PASSWORD = 'correct horse battery staple';

async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(API + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-DuoSync-Client': 'web', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(json)}`);
  return json as any;
}

async function signUp(email: string, name: string, gender: 'male' | 'female') {
  await fetch(`${OUTBOX}/reset-limits`);
  await call('POST', '/api/auth/register', { email, password: PASSWORD, displayName: name });
  const outbox = (await (await fetch(`${OUTBOX}/outbox`)).json()) as { to: string; text: string }[];
  const mail = [...outbox].reverse().find((m) => m.to === email)!;
  const token = decodeURIComponent(/verify=([^\s&]+)/.exec(mail.text)![1]);
  await call('POST', '/api/auth/verify-email', { token });
  const login = await call('POST', '/api/auth/login', { email, password: PASSWORD });
  await call('PUT', '/api/workspace/profile', {
    displayName: name, gender, startWeight: gender === 'male' ? 78 : 62, targetWeight: gender === 'male' ? 72 : 58,
  }, login.accessToken);
  return login.accessToken as string;
}

const hexRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
async function photo(token: string, kind: string, hex: string) {
  return (await call('POST', '/api/media', { kind, data: pngDataUrl(hexRgb(hex), 60, 80) }, token)).media.id as string;
}

const iso = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function seed() {
  // Re-runs against the same local database reuse the seeded accounts.
  const existing = await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'kavy@example.com', password: PASSWORD }) });
  if (existing.ok) return { fit: '' };
  const kavy = await signUp('kavy@example.com', 'Kavy', 'male');
  const sneha = await signUp('sneha@example.com', 'Sneha', 'female');
  await call('POST', '/api/workspace/create', {}, kavy);
  const inv = await call('POST', '/api/workspace/invitations', {}, kavy);
  await call('POST', '/api/workspace/join', { code: inv.code }, sneha);
  await call('POST', '/api/workspace/onboarding/complete', {}, kavy);

  for (let i = 0; i < 7; i++) {
    await call('PUT', '/api/data/health-log', { date: iso(-i), weight: 77 - i * 0.2, steps: 6000 + i * 600, sleepMinutes: 400 + i * 10, waterMl: 1800 + i * 100 }, kavy);
    await call('PUT', '/api/data/health-log', { date: iso(-i), weight: 61 - i * 0.1, steps: 7000 + i * 300, sleepMinutes: 450, waterMl: 2000 }, sneha);
  }
  await call('POST', '/api/data/care-products', {
    segment: 'skincare', subCategory: 'Serum', name: 'Vitamin C Brightening Serum 15%', brand: 'Minimalist', size: '30 ml', imageMediaId: await photo(kavy, 'skincare', '#b45309'),
    routineTime: 'am', units: [
      { status: 'in_use', quantity: 3, orderedOn: iso(-60), deliveredOn: iso(-57), openedOn: iso(-40), price: 599, store: 'Nykaa', expiryOn: iso(200) },
    ],
  }, kavy);
  const fin = await call('POST', '/api/data/care-products', {
    segment: 'skincare', subCategory: 'Sunscreen', name: 'Invisible Fluid SPF 50', brand: 'La Roche-Posay', imageMediaId: await photo(kavy, 'skincare', '#0369a1'),
    routineTime: 'both', units: [{ status: 'in_use', quantity: 1, openedOn: iso(-90), expiryOn: iso(12) }],
  }, kavy);
  await call('POST', '/api/data/care-units/' + fin.product.units[0].id + '/finish', { date: iso(-1) }, kavy);
  await call('POST', '/api/data/care-products', { segment: 'skincare', subCategory: 'Cleanser', name: 'Gentle Hydrating Cleanser', brand: 'CeraVe', imageMediaId: await photo(kavy, 'skincare', '#4d7c0f'), routineTime: 'pm', units: [{ quantity: 2 }] }, kavy);
  await call('POST', '/api/data/care-products', { segment: 'skincare', subCategory: 'Moisturizer', name: 'Ceramide Barrier Repair Moisturising Cream for Dry Skin', brand: 'Neutrogena', imageMediaId: await photo(sneha, 'skincare', '#7c3aed'), routineTime: 'both', units: [{ status: 'in_use', quantity: 1, openedOn: iso(-20), expiryOn: iso(-3) }] }, sneha);

  const items: string[] = [];
  const spec: [string, string, string][] = [['Oxford Shirt', 'Shirts', '#1e3a8a'], ['Slim Chinos', 'Chinos', '#78350f'], ['White Sneakers', 'Sneakers', '#64748b'], ['Linen Blazer', 'Blazers & Suits', '#14532d']];
  for (const [name, category, hex] of spec) {
    const r = await call('POST', '/api/data/wardrobe-items', { name, category, brand: 'Westside', color: 'Navy', imageMediaId: await photo(kavy, 'wardrobe', hex) }, kavy);
    items.push(r.item.id);
  }
  const fit = await call('POST', '/api/data/outfits', { name: 'Dinner date', occasion: 'Date Night', itemIds: items }, kavy);
  const hers = await call('POST', '/api/data/wardrobe-items', { name: 'Floral Wrap Dress', category: 'Skirts', imageMediaId: await photo(sneha, 'wardrobe', '#be185d') }, sneha);
  const herFit = await call('POST', '/api/data/outfits', { name: 'Brunch look', occasion: 'Casual', itemIds: [hers.item.id] }, sneha);
  await call('POST', '/api/notifications/outfit-suggestions', { outfitId: herFit.outfit.id, occasion: 'Coffee Date' }, sneha);
  await call('POST', '/api/notifications/outfit-suggestions', { outfitId: fit.outfit.id, occasion: 'Dinner', message: 'Wear this tonight 🤍' }, kavy);
  return { fit: fit.outfit.id };
}

interface Issue { viewport: number; screen: string; problem: string }
const issues: Issue[] = [];

async function layoutAudit(page: Page, viewport: number, screen: string) {
  const res = await page.evaluate(() => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) out.push(`horizontal overflow: scrollWidth ${doc.scrollWidth} > ${window.innerWidth}`);
    const all = Array.from(document.querySelectorAll<HTMLElement>('body *'));
    for (const el of all) {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Only look at elements that are visible on screen; ignore intentionally scrollable strips.
      if (r.right > window.innerWidth + 2 && !el.closest('.no-scrollbar, [data-allow-overflow], nav, [class*="overflow-x-auto"]') && r.left < window.innerWidth) {
        out.push(`element extends past viewport: <${el.tagName.toLowerCase()} class="${(el.className || '').toString().slice(0, 60)}"> right=${Math.round(r.right)}`);
      }
      // Interactive targets smaller than 44px (ignore text links inside paragraphs).
      if ((el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') && r.top < window.innerHeight && r.bottom > 0) {
        if ((r.height < 43 || r.width < 43) && !el.closest('[data-small-ok], .hit-44')) out.push(`touch target ${Math.round(r.width)}x${Math.round(r.height)}: "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`);
      }
      // Clipped single-line text (ellipsis) on short labels
      if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && el.textContent && el.textContent.trim().length > 0) {
        out.push(`truncated text: "${el.textContent.trim().slice(0, 40)}"`);
      }
      // Words broken mid-word.
      if (cs.wordBreak === 'break-all') out.push(`word-break: break-all on <${el.tagName.toLowerCase()}>`);
    }
    return Array.from(new Set(out)).slice(0, 12);
  });
  for (const problem of res) issues.push({ viewport, screen, problem });
}

async function shot(page: Page, viewport: number, name: string) {
  await new Promise((r) => setTimeout(r, 450));
  await page.screenshot({ path: path.join(OUT, `${viewport}-${name}.png`) });
  await layoutAudit(page, viewport, name);
}

async function clickText(page: Page, selector: string, text: string) {
  const handle = await page.evaluateHandle(
    (sel, t) => Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).find((e) => (e.textContent || '').toLowerCase().includes((t as string).toLowerCase()) || (e.getAttribute('aria-label') || '').toLowerCase().includes((t as string).toLowerCase())),
    selector,
    text
  );
  const el = handle.asElement();
  if (!el) throw new Error(`No ${selector} containing "${text}"`);
  await (el as any).click();
}

async function main() {
  const { fit } = await seed();
  void fit;
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] });
  try {
    for (const width of VIEWPORTS) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport({ width, height: width < 700 ? 800 : 900, deviceScaleFactor: 1, isMobile: width < 700, hasTouch: width < 700 });
      page.on('pageerror', (e) => issues.push({ viewport: width, screen: 'runtime', problem: String(e).slice(0, 200) }));

      await page.goto(APP, { waitUntil: 'load', timeout: 60000 });
      await new Promise((r) => setTimeout(r, 1500));
      await shot(page, width, '01-landing');

      // Sign in through the real UI.
      await fetch(`${OUTBOX}/reset-limits`);
      await clickText(page, 'button', 'Sign in').catch(() => clickText(page, 'button', 'Get started'));
      await new Promise((r) => setTimeout(r, 500));
      await shot(page, width, '02-auth-sheet');
      await page.type('input[type=email]', 'kavy@example.com');
      await page.type('input[type=password]', PASSWORD);
      await page.keyboard.press('Enter');
      await page.waitForSelector('nav[aria-label="Primary"]', { timeout: 15000 });
      await new Promise((r) => setTimeout(r, 1200));
      await shot(page, width, '03-health-self');

      await clickText(page, '[role=tab]', 'Her Dashboard');
      await new Promise((r) => setTimeout(r, 600));
      await shot(page, width, '04-health-partner-readonly');
      await clickText(page, '[role=tab]', 'His Dashboard');

      await clickText(page, 'nav[aria-label=Primary] button, nav button', 'Skin');
      await new Promise((r) => setTimeout(r, 700));
      await shot(page, width, '05-skin-shelf');
      await clickText(page, 'h4, [class*=cursor-pointer]', 'Vitamin C');
      await new Promise((r) => setTimeout(r, 700));
      await shot(page, width, '06-product-detail');
      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 500));

      await clickText(page, 'nav button', 'Fits');
      await new Promise((r) => setTimeout(r, 700));
      await shot(page, width, '07-fits-closet');
      await clickText(page, 'button', 'Fits').catch(() => undefined);

      await clickText(page, 'button', 'Notifications');
      await new Promise((r) => setTimeout(r, 800));
      await shot(page, width, '08-inbox');
      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 400));

      await clickText(page, 'button', 'Account and partner');
      await new Promise((r) => setTimeout(r, 600));
      await shot(page, width, '09-account');

      await ctx.close();
      console.log(`viewport ${width}: done`);
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(issues, null, 2));
  const grouped = new Map<string, number>();
  for (const i of issues) grouped.set(`${i.screen} :: ${i.problem}`, (grouped.get(`${i.screen} :: ${i.problem}`) ?? 0) + 1);
  console.log(`\n${issues.length} layout findings`);
  for (const [k, n] of [...grouped].slice(0, 60)) console.log(`  x${n}  ${k}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
