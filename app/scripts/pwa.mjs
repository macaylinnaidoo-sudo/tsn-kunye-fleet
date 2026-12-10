// After `expo export -p web`, makes the site installable as an iPhone home-screen app:
// full screen, app icon, name, and content under the notch handled by safe areas.
// Usage: node scripts/pwa.mjs dist-web
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] || 'dist-web';
const file = join(dir, 'index.html');
let html = readFileSync(file, 'utf8');
if (!html.includes('apple-mobile-web-app-capable')) {
  html = html
    .replace('initial-scale=1, shrink-to-fit=no', 'initial-scale=1, viewport-fit=cover')
    .replace('</head>', [
      '<link rel="manifest" href="/manifest.webmanifest"/>',
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>',
      '<meta name="apple-mobile-web-app-capable" content="yes"/>',
      '<meta name="mobile-web-app-capable" content="yes"/>',
      '<meta name="apple-mobile-web-app-title" content="TSN Fleet"/>',
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/>',
      '<style>html, body { background: #f2f2f7; overflow: hidden; }</style>',
      '</head>'
    ].join('\n'));
  writeFileSync(file, html);
}
console.log('Home-screen app tags added to', file);
