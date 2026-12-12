// Makes the website feel like a phone app: haptic taps, sliding screen changes, the phone's back
// button, pull to refresh and no browser-style tap flashes or zooming. Phone app version: native.js.
import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

const W = typeof window !== 'undefined';
const IOS = W && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
export const STANDALONE = W && (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true);
const REDUCED = W && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ---------- Look and touch behaviour for the whole page ----------
const CSS = `
html { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; }
html, body { overscroll-behavior: none; }
* { touch-action: manipulation; }
[role="button"], [role="tab"], [role="link"], [role="radio"], img { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
/* iPhone zooms into any box with text smaller than 16px; keep every box at 16px or more. */
input, textarea, select { font-size: max(16px, 1em) !important; }
@media (pointer: coarse) { ::-webkit-scrollbar { display: none; } * { scrollbar-width: none; } }
#tsn-tabbar { view-transition-name: tsn-tabbar; }
#tsn-header { view-transition-name: tsn-header; }
#tsn-help { view-transition-name: tsn-help; }
::view-transition-group(*) { animation-duration: 260ms; animation-timing-function: cubic-bezier(.2, .8, .2, 1); }
::view-transition-old(root), ::view-transition-new(root) { animation-duration: 200ms; animation-timing-function: cubic-bezier(.2, .8, .2, 1); }
html[data-nav="forward"]::view-transition-old(root) { animation: 280ms cubic-bezier(.2, .8, .2, 1) both tsn-out-left; }
html[data-nav="forward"]::view-transition-new(root) { animation: 280ms cubic-bezier(.2, .8, .2, 1) both tsn-in-right; }
html[data-nav="back"]::view-transition-old(root) { animation: 280ms cubic-bezier(.2, .8, .2, 1) both tsn-out-right; }
html[data-nav="back"]::view-transition-new(root) { animation: 280ms cubic-bezier(.2, .8, .2, 1) both tsn-in-left; }
@keyframes tsn-in-right { from { transform: translateX(28%); opacity: 0; } }
@keyframes tsn-out-left { to { transform: translateX(-10%); opacity: 0; } }
@keyframes tsn-in-left { from { transform: translateX(-10%); opacity: 0; } }
@keyframes tsn-out-right { to { transform: translateX(28%); opacity: 0; } }
@keyframes tsn-shimmer { from { background-position: -320px 0; } to { background-position: 320px 0; } }
@keyframes tsn-spin { to { transform: rotate(360deg); } }
#tsn-pull[data-spin="1"] > div { animation: tsn-spin 0.8s linear infinite; }
@keyframes tsn-rise { from { transform: translateY(24px); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; } }
`;
if (W && !document.getElementById('tsn-native-css')) {
  const s = document.createElement('style');
  s.id = 'tsn-native-css';
  s.textContent = CSS;
  document.head.appendChild(s);
  // The splash in index.html stays until the app has drawn its first screen.
  requestAnimationFrame(() => document.getElementById('tsn-boot')?.remove());
}

// ---------- Haptic tap ----------
// Android: a short vibration. iPhone (iOS 18 and later): Safari gives a light tick when a switch is
// toggled, so a hidden switch is toggled. Only works inside a tap, which is where it is called.
let iosSwitch = null;
export function haptic(kind = 'light') {
  if (!W) return;
  try {
    if (IOS) {
      if (!iosSwitch) {
        iosSwitch = document.createElement('label');
        iosSwitch.setAttribute('aria-hidden', 'true');
        iosSwitch.style.display = 'none';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('switch', '');
        input.tabIndex = -1;
        iosSwitch.appendChild(input);
        document.body.appendChild(iosSwitch);
      }
      iosSwitch.click();
      if (kind === 'success') setTimeout(() => iosSwitch?.click(), 90);
    } else if (navigator.vibrate) {
      navigator.vibrate(kind === 'success' ? [8, 60, 8] : kind === 'heavy' ? 18 : 8);
    }
  } catch { /* not supported */ }
}

// ---------- Screen changes ----------
// The page's main scroll area, so screen changes can start at the top and Back can return to the same place.
let scroller = null;
const saved = [];
export function setScroller(node) { scroller = node; }

// Runs a screen change with an app-style animation. dir: 'forward' (open something), 'back', or 'tab'.
export function go(update, dir = 'tab') {
  const before = scroller?.scrollTop ?? 0;
  const after = () => {
    if (!scroller) return;
    if (dir === 'forward') { saved.push(before); scroller.scrollTop = 0; }
    else if (dir === 'back') { const y = saved.pop() ?? 0; requestAnimationFrame(() => { if (scroller) scroller.scrollTop = y; }); }
    else scroller.scrollTop = 0;
  };
  const run = () => { flushSync(update); after(); };
  if (!W || REDUCED || !document.startViewTransition || document.visibilityState !== 'visible') { update(); setTimeout(after, 0); return; }
  const root = document.documentElement;
  root.dataset.nav = dir;
  try {
    const t = document.startViewTransition(run);
    t.finished.finally(() => { if (root.dataset.nav === dir) delete root.dataset.nav; });
  } catch { delete root.dataset.nav; update(); setTimeout(after, 0); }
}

// While `active`, the phone's Back button (Android) or the browser's back closes the open screen
// instead of leaving the app.
export function useBack(active, onBack) {
  const cb = useRef(onBack);
  cb.current = onBack;
  useEffect(() => {
    if (!W || !active) return undefined;
    let popped = false;
    window.history.pushState({ tsnBack: true }, '');
    const onPop = () => { popped = true; go(() => cb.current?.(), 'back'); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!popped && window.history.state?.tsnBack) window.history.back();
    };
  }, [active]);
}

// ---------- Pull to refresh ----------
// The screen on show registers how to reload its data; the page shell does the pulling.
const refreshers = []; // newest screen last
export function usePullRefresh(fn) {
  const cb = useRef(fn);
  cb.current = fn;
  useEffect(() => {
    const me = () => cb.current?.();
    refreshers.push(me);
    return () => { const i = refreshers.indexOf(me); if (i >= 0) refreshers.splice(i, 1); };
  }, []);
}
export function pullRefresh() { return refreshers[refreshers.length - 1] ?? null; }

// ---------- Install as an app ----------
let deferred = null;
if (W) {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', () => { deferred = null; });
}
// 'android' (can show the install dialog), 'ios' (show Share, Add to Home Screen), or null.
export function installState() {
  if (!W || STANDALONE) return null;
  const phone = window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 820;
  if (!phone) return null;
  if (deferred) return 'android';
  if (IOS) return 'ios';
  const ua = navigator.userAgent;
  // Opened from a link in WhatsApp, Facebook or Instagram: their built-in browser can't install the app
  // or show alerts, so tell the person to open the page in their normal browser.
  if (/Android/.test(ua) && (/; wv\)|FBAN|FBAV|Instagram|WhatsApp/.test(ua))) return 'inapp';
  // Android browsers that don't offer the install dialog (yet): Samsung Internet, Firefox, or Chrome
  // before it decides the site is installable. Show the menu steps instead.
  if (/Android/.test(ua)) return /SamsungBrowser/.test(ua) ? 'samsung' : 'android-menu';
  return null;
}
export async function promptInstall() {
  if (!deferred) return false;
  deferred.prompt();
  const { outcome } = await deferred.userChoice.catch(() => ({ outcome: 'dismissed' }));
  deferred = null;
  return outcome === 'accepted';
}
