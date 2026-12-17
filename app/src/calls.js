// Phone app build (Expo): calls need react-native-webrtc and a custom build, which come with the
// App Store version. Until then calls work on the website and the home-screen app. Messages work everywhere.
import { notify } from './lib';

export const callsSupported = false;
export function useCall() { return { phase: 'idle' }; }
export function CallLayer() { return null; }
export async function startCall() {
  notify('Calls on the website for now', 'Voice and video calls work on fleet.tsnkunye.co.za and the home-screen app. Messages work here.');
}
