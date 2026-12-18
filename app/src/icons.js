// TSN Fleet icon set: thin rounded line icons on a 24 x 24 grid, drawn for this app (no emoji, no paid assets).
// Same stroke style as the tab bar icons in components/common.js, so every screen looks like one family.
// Shape grammar: a path string is an SVG path; 'C cx cy r' is an outline circle; 'F cx cy r' is a filled dot.
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { C } from './lib';

const MIC = ['M9 6a3 3 0 0 1 6 0v5.5a3 3 0 0 1-6 0z', 'M5.5 11a6.5 6.5 0 0 0 13 0', 'M12 17.5V21', 'M9 21h6'];
const VIDEO = ['M3.5 7h11a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 2 15.5v-7A1.5 1.5 0 0 1 3.5 7z', 'M16 10.5l5-3v9l-5-3'];
const CAMERA = ['M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z', 'C12 13.5 3.5'];

export const ICONS = {
  // Account and settings
  lock: ['M7.5 10.5h9a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18v-5a2.5 2.5 0 0 1 2.5-2.5z', 'M8 10.5V8a4 4 0 0 1 8 0v2.5', 'M12 14.5v2'],
  key: ['C7 12 4', 'M11 12h10', 'M18.5 12v3.5', 'M15 12v2.5'],
  bell: ['M6 16.5v-5.2a6 6 0 0 1 12 0v5.2l1.8 1.8H4.2z', 'M10 20.5a2.2 2.2 0 0 0 4 0'],
  rates: ['M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', 'M10 15V9h2.4a1.8 1.8 0 0 1 0 3.6H10', 'M12.2 12.6 14 15', 'F6.5 12 .9', 'F17.5 12 .9'],
  palette: ['M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7h2.1a4.4 4.4 0 0 0 4.4-4.4C21 6.5 17 3 12 3z', 'F7.5 11.5 1.2', 'F10 7.5 1.2', 'F14.5 7.5 1.2'],
  shield: ['M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z', 'M8.8 12.2l2.2 2.2 4.2-4.4'],
  // Loads and trucks
  truck: ['M2.5 6.5h11v9.5h-11z', 'M13.5 10h4.2l3.3 3.4v2.6h-7.5z', 'C7 17.5 2', 'C17 17.5 2'],
  clock: ['C12 12 9', 'M12 7.5V12l3 2'],
  invoices: ['M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z', 'M9 8h6M9 11.5h6M9 15h3'],
  calculator: ['M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8.5 6.5h7v3h-7z', 'F9 13.5 .9', 'F12 13.5 .9', 'F15 13.5 .9', 'F9 17 .9', 'F12 17 .9', 'F15 17 .9'],
  // Messages and calls
  camera: CAMERA,
  photo: ['M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2z', 'C9 9.5 1.8', 'M21 15l-5-5-9.5 9.5'],
  mic: MIC,
  micOff: [...MIC, 'M4 4l16 16'],
  phone: ['M5 4.5h3.2l1.6 4-2 1.3a10.5 10.5 0 0 0 6.4 6.4l1.3-2 4 1.6V19a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 3.5 6 1.5 1.5 0 0 1 5 4.5z'],
  hangUp: ['M3.2 13.6c4.9-4.3 12.7-4.3 17.6 0l-1.9 2.6-3.3-1.3v-2.5a10.4 10.4 0 0 0-7.2 0v2.5l-3.3 1.3z'],
  video: VIDEO,
  videoOff: [...VIDEO, 'M3 4l17 17'],
  flip: ['M19.5 12a7.5 7.5 0 0 1-13.4 4.6', 'M4.5 12a7.5 7.5 0 0 1 13.4-4.6', 'M18.5 3.5v4h-4', 'M5.5 20.5v-4h4'],
  callOut: ['M7 17 17 7', 'M9.5 7H17v7.5'],
  callIn: ['M17 7 7 17', 'M14.5 17H7V9.5'],
  // General
  close: ['M6.5 6.5l11 11M17.5 6.5l-11 11'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  circle: ['C12 12 6.5'],
  share: ['M12 3.5v11', 'M8.5 7 12 3.5 15.5 7', 'M8.5 10H7a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 17 10h-1.5'],
  menu: ['M4 7h16M4 12h16M4 17h16'],
  more: ['F12 5.5 1.6', 'F12 12 1.6', 'F12 18.5 1.6']
};

export const isIcon = (name) => typeof name === 'string' && Object.prototype.hasOwnProperty.call(ICONS, name);

// One icon. color defaults to the brand ink so it follows the company's own colour.
export function Icon({ name, size = 22, color = C.redInk, weight = 1.8, style }) {
  const parts = ICONS[name];
  if (!parts) return null;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"
      style={style} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      {parts.map((d, i) => {
        if (d[0] === 'C' || d[0] === 'F') {
          const [cx, cy, r] = d.slice(1).trim().split(/\s+/).map(Number);
          return d[0] === 'F' ? <Circle key={i} cx={cx} cy={cy} r={r} fill={color} stroke="none" /> : <Circle key={i} cx={cx} cy={cy} r={r} />;
        }
        return <Path key={i} d={d} />;
      })}
    </Svg>
  );
}

// Icon on a soft brand-tinted glass tile, used at the start of drop-down sections and list rows.
export function IconTile({ name, size = 36, tone = 'brand' }) {
  const [bg, fg] = { brand: [C.redSoft, C.redInk], ok: [C.okb, C.ok], warn: [C.warnb, C.warn], bad: [C.badb, C.bad] }[tone] ?? [C.redSoft, C.redInk];
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: bg, alignItems: 'center', justifyContent: 'center',
      borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.7)' }}>
      <Icon name={name} size={size * 0.58} color={fg} weight={1.9} />
    </View>
  );
}
