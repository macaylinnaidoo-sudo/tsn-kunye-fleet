// Company branding (white label): upload a logo, take the colour from it or pick one, preview, save.
import { useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, TSN_RED, alpha, contrast, inkFor, onColor, logoUrl, applyBrand, SHADOW } from '../lib';
import { Btn, Card, ErrorText, Field, L, Notice } from '../ui';

const PRESETS = ['#fe0000', '#0a84ff', '#1f9d45', '#ff9500', '#5e5ce6', '#00a6a6', '#1c1c1e'];
const isHex = (h) => /^#[0-9a-f]{6}$/i.test(h || '');

// Reads an image file, shrinks it to at most 600 px wide as PNG, and finds its strongest colours.
async function readLogo(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new window.Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const scale = Math.min(1, 600 / img.width, 300 / img.height);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.width * scale)); cv.height = Math.max(1, Math.round(img.height * scale));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));

    // Colour picking: count pixels in 16-step buckets, skip see-through, near white, near black and grey.
    const s = document.createElement('canvas'); s.width = 64; s.height = 64;
    const sx = s.getContext('2d'); sx.drawImage(img, 0, 0, 64, 64);
    const px = sx.getImageData(0, 0, 64, 64).data;
    const counts = new Map();
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
      if (a < 128) continue;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max > 235 && min > 225) continue;
      if (max < 30) continue;
      if (max - min < 40) continue;
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const e = counts.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b; counts.set(k, e);
    }
    const picks = [];
    for (const e of [...counts.values()].sort((x, y) => y.n - x.n)) {
      const c = [e.r / e.n, e.g / e.n, e.b / e.n];
      if (picks.every((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > 70)) picks.push(c);
      if (picks.length === 3) break;
    }
    const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    return { blob, preview: cv.toDataURL('image/png'), colours: picks.map(hex) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function pickFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

function Swatch({ hex, on, onPress, label }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label ?? `Colour ${hex}`} accessibilityState={{ selected: on }} onPress={onPress}
      style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: hex, borderWidth: on ? 3 : 1, borderColor: on ? C.ink : C.rim, ...SHADOW }} />
  );
}

// company: { id, name, kind, brand_color, brand_logo }. own: true when it is the signed-in user's company.
export default function BrandEditor({ company, own, onSaved, bare }) {
  // bare: no card or title, for use inside an Account drop-down.
  const Box = bare ? View : Card;
  const [color, setColor] = useState(company.brand_color || TSN_RED);
  const [hexText, setHexText] = useState(company.brand_color || TSN_RED);
  const [logo, setLogo] = useState(null);          // { blob, preview, colours }
  const [removeLogo, setRemoveLogo] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  if (Platform.OS !== 'web') {
    return <Box>{bare ? null : <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Company branding</Text>}<L>Set your logo and colour on the website, fleet.tsnkunye.co.za.</L></Box>;
  }

  const currentLogo = removeLogo ? null : logo?.preview || logoUrl(company.brand_logo);
  const safe = isHex(color) ? color : TSN_RED;

  async function choose() {
    setErr(''); setOk('');
    const file = await pickFile();
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setErr('Use a PNG, JPG or WebP image.');
    if (file.size > 8 * 1024 * 1024) return setErr('That image is bigger than 8 MB. Use a smaller one.');
    try {
      const l = await readLogo(file);
      if (l.blob.size > 1024 * 1024) return setErr('That logo is still too big after shrinking. Try a simpler image.');
      setLogo(l); setRemoveLogo(false);
      if (l.colours[0]) { setColor(l.colours[0]); setHexText(l.colours[0]); }
    } catch {
      setErr('We could not read that image. Try another file.');
    }
  }

  async function save() {
    setErr(''); setOk('');
    if (!isHex(color)) return setErr('Colour must look like #FE0000.');
    setBusy(true);
    try {
      let brand_logo = removeLogo ? null : company.brand_logo ?? null;
      if (logo) {
        const path = `${company.id}/logo-${Date.now()}.png`;
        const { error } = await supabase.storage.from('brand').upload(path, logo.blob, { contentType: 'image/png', upsert: false });
        if (error) throw error;
        brand_logo = path;
      }
      const brand_color = color.toLowerCase() === TSN_RED ? null : color.toLowerCase();
      const { data, error } = await supabase.from('companies').update({ brand_color, brand_logo }).eq('id', company.id)
        .select('id, name, kind, brand_color, brand_logo').single();
      if (error) throw error;
      setOk('Saved.');
      onSaved?.(data);
      if (own && applyBrand(data)) window.location.reload();
    } catch (e) {
      setErr(e?.message?.includes('row-level') || e?.message?.includes('admin') ? 'Only your company can change its branding.' : 'Could not save. Check your signal and try again.');
    } finally {
      setBusy(false);
    }
  }

  function reset() { setColor(TSN_RED); setHexText(TSN_RED); setLogo(null); setRemoveLogo(true); }

  const swatches = [...new Set([...(logo?.colours ?? []), ...PRESETS])];
  return (
    <Box style={{ gap: 14 }}>
      {bare ? null : <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Company branding</Text>}
      <L>{`Your logo and colour are shown to everyone who signs in for ${company.name}. Other companies keep their own look.`}</L>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <View style={{ width: 180, height: 72, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center', padding: 8 }}>
          {currentLogo ? <Image source={{ uri: currentLogo }} style={{ width: 160, height: 56 }} resizeMode="contain" accessibilityLabel="Logo preview" />
            : <Text style={{ color: C.mut, fontFamily: FONT }}>No logo yet</Text>}
        </View>
        <View style={{ flex: 1, minWidth: 160, gap: 8 }}>
          <Btn title={currentLogo ? 'Change logo' : 'Upload logo'} kind="secondary" onPress={choose} />
          <Text style={{ color: C.mut, fontSize: 13, fontFamily: FONT }}>PNG with a see-through background looks best. Wide logos work better than square ones.</Text>
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <Text style={{ color: C.mut, fontSize: 15, fontFamily: FONT }}>{logo?.colours?.length ? 'Colour (the first ones come from your logo)' : 'Colour'}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {swatches.map((h) => <Swatch key={h} hex={h} on={h.toLowerCase() === color.toLowerCase()} onPress={() => { setColor(h); setHexText(h); }} />)}
        </View>
        <Field label="Or type a colour code" value={hexText} autoCapitalize="none" maxLength={7}
          onChangeText={(t) => { const v = t.startsWith('#') ? t : `#${t}`; setHexText(v); if (isHex(v)) setColor(v); }} />
      </View>

      <View style={{ gap: 10, padding: 14, borderRadius: 18, backgroundColor: alpha(safe, 0.06), borderWidth: 1, borderColor: alpha(safe, 0.2) }}>
        <Text style={{ color: C.mut, fontSize: 13, fontFamily: FONT }}>Preview</Text>
        <View style={{ minHeight: 48, borderRadius: 999, backgroundColor: safe, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: onColor(safe), fontWeight: '700', fontSize: 16, fontFamily: FONT }}>Book a truck</Text>
        </View>
        <Text style={{ color: inkFor(safe), fontWeight: '600', fontSize: 15, fontFamily: FONT }}>Links and highlights look like this</Text>
        {contrast(safe, '#ffffff') < 3 ? <Text style={{ color: C.mut, fontSize: 13, fontFamily: FONT }}>This is a light colour, so links use a darker shade of it to stay readable.</Text> : null}
      </View>

      <ErrorText text={err} />
      <Notice text={ok} />
      <Btn title="Save branding" onPress={save} busy={busy} />
      <Btn title="Back to the TSN Kunye look" kind="ghost" onPress={reset} />
    </Box>
  );
}
