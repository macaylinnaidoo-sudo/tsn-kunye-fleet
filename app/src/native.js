// Phone-app feel helpers. This file is the phone-app (iOS/Android) version: the native app already
// has real transitions, back gestures and pull to refresh, so these do nothing. See native.web.js.
export const STANDALONE = true;
export function haptic() {}
export function go(update) { update(); }
export function useBack() {}
export function setScroller() {}
export function usePullRefresh() {}
export function pullRefresh() { return null; }
export function installState() { return null; }
export function promptInstall() { return Promise.resolve(false); }
