// Makes the iPhone start-up pictures in public/splash (logo on the app background, one per screen size).
// Run again only when the logo or background changes. Needs Playwright with Chromium.
// Usage: node scripts/splash.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SIZES = [[430, 932, 3], [393, 852, 3], [428, 926, 3], [390, 844, 3], [414, 896, 3], [414, 896, 2], [375, 812, 3], [414, 736, 3], [375, 667, 2], [320, 568, 2], [440, 956, 3], [402, 874, 3]];
const logo = `data:image/png;base64,${readFileSync(new URL('../public/splash-logo.png', import.meta.url)).toString('base64')}`;
mkdirSync(new URL('../public/splash/', import.meta.url), { recursive: true });
const browser = await chromium.launch();
for (const [w, h, r] of SIZES) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: r });
  await page.setContent(`<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#f2f2f7">
    <img src="${logo}" style="width:200px;height:36px;object-fit:contain"></body>`);
  await page.screenshot({ path: new URL(`../public/splash/${w * r}x${h * r}.png`, import.meta.url).pathname });
  await page.close();
}
await browser.close();
console.log('Start-up pictures written to public/splash');
