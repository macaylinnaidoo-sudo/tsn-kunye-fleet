// After `expo export -p web`, makes the site behave like an installed phone app:
// home-screen icon and name, full screen, a start-up splash while the app loads, and no zooming.
// Usage: node scripts/pwa.mjs dist-web
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] || 'dist-web';
const file = join(dir, 'index.html');
let html = readFileSync(file, 'utf8');

// iPhone start-up pictures (made by scripts/splash.mjs), one per screen size, shown while the home-screen app opens.
const SPLASH = [
  [430, 932, 3], [393, 852, 3], [428, 926, 3], [390, 844, 3], [414, 896, 3], [414, 896, 2], [375, 812, 3], [414, 736, 3], [375, 667, 2], [320, 568, 2], [440, 956, 3], [402, 874, 3]
];
const splashLinks = SPLASH.filter(([w, h, r]) => existsSync(join(dir, 'splash', `${w * r}x${h * r}.png`)))
  .map(([w, h, r]) => `<link rel="apple-touch-startup-image" media="screen and (device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)" href="/splash/${w * r}x${h * r}.png"/>`);

if (!html.includes('apple-mobile-web-app-capable')) {
  html = html
    .replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>')
    .replace('</head>', [
      '<link rel="manifest" href="/manifest.webmanifest"/>',
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>',
      '<meta name="apple-mobile-web-app-capable" content="yes"/>',
      '<meta name="mobile-web-app-capable" content="yes"/>',
      '<meta name="apple-mobile-web-app-title" content="TSN Fleet"/>',
      // Full-height page under the status bar. ("default" leaves an empty strip at the bottom of the home-screen app on iPhone.)
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/>',
      '<meta name="format-detection" content="telephone=no"/>',
      '<link rel="preload" as="image" href="/splash-logo.png"/>',
      ...splashLinks,
      '<style>html, body { background: #f2f2f7; overflow: hidden; } html, body, #root { min-height: 100%; min-height: 100lvh; }',
      '#tsn-boot { position: fixed; inset: 0; display: flex; flex-direction: column; gap: 22px; align-items: center; justify-content: center; background: #f2f2f7; }',
      '#tsn-boot::before { content: ""; position: fixed; top: 0; left: 0; right: 0; height: env(safe-area-inset-top); background: #df0000; }',
      '#tsn-boot img { width: 200px; height: 36px; object-fit: contain; }',
      '#tsn-boot i { width: 22px; height: 22px; border-radius: 50%; border: 2.5px solid rgba(60,60,67,.18); border-top-color: rgba(60,60,67,.64); animation: tsn-boot-spin .8s linear infinite; }',
      '@keyframes tsn-boot-spin { to { transform: rotate(360deg); } }</style>',
      '</head>'
    ].join('\n'))
    // Shown straight away while the app's code downloads; the app replaces it when it starts.
    .replace('<div id="root"></div>', '<div id="root"><div id="tsn-boot" role="progressbar" aria-label="Loading"><img src="/splash-logo.png" alt="TSN Kunye"/><i></i></div></div>');
  writeFileSync(file, html);
}
console.log('Home-screen app tags added to', file, `(${splashLinks.length} start-up pictures)`);
