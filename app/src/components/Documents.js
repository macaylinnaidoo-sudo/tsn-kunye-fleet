// Driver and truck documents: upload a photo, the AI checks it is the right document, readable, in date
// and for this driver or truck. Rejected documents say why. Accepted ones fill in the driver's or truck's file.
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { decode } from 'base64-arraybuffer';
import { supabase, C, FONT } from '../lib';
import { Btn, ErrorText, Pill } from '../ui';
import { takePhoto } from '../screens/Check';
import { shrinkPhoto } from '../photo';
import { withTimeout } from '../permissions';

export const DOC_TYPES = {
  id_document: 'ID book or smart ID card',
  passport: 'Passport (foreign drivers only)',
  drivers_licence: 'Driving licence card',
  prdp: 'PrDP (Professional Driving Permit)',
  licence_disc: 'Licence disc',
  registration_certificate: 'Registration certificate (RC1)',
  roadworthy: 'Roadworthy certificate',
  operator_card: 'Operator card',
  insurance: 'Insurance certificate'
};
export const DRIVER_DOCS = ['drivers_licence', 'prdp', 'id_document', 'passport'];
export const TRUCK_DOCS = ['licence_disc', 'registration_certificate', 'roadworthy', 'operator_card', 'insurance'];
const OPTIONAL = new Set(['insurance', 'roadworthy']);

export function daysUntil(date) {
  if (!date) return null;
  return Math.ceil((new Date(date + 'T23:59:59') - Date.now()) / 864e5);
}

// Overall status of one document type: the latest upload wins.
export function docState(latest) {
  if (!latest) return { text: 'Not uploaded', tone: 'mut' };
  if (latest.status === 'checking') return { text: 'Checking…', tone: 'mut' };
  if (latest.status === 'error') return { text: 'Check did not run', tone: 'warn' };
  if (latest.status === 'rejected') return { text: 'Rejected', tone: 'bad' };
  const d = daysUntil(latest.expires_on);
  if (d != null && d < 0) return { text: 'Expired', tone: 'bad' };
  if (d != null && d <= 30) return { text: `Expires in ${d} day${d === 1 ? '' : 's'}`, tone: 'warn' };
  return { text: latest.override_note ? 'Accepted by TSN' : 'Verified', tone: 'ok' };
}

async function pickFile() {
  const r = await ImagePicker.launchImageLibraryAsync({ quality: 0.7, base64: true, mediaTypes: ['images'] });
  return r.canceled ? null : shrinkPhoto(r.assets[0]);
}

function DocPreview({ path }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let on = true;
    supabase.storage.from('documents').createSignedUrl(path, 600).then(({ data }) => on && setUrl(data?.signedUrl ?? null));
    return () => { on = false; };
  }, [path]);
  if (!url) return null;
  return <Image source={{ uri: url }} style={{ width: 120, height: 80, borderRadius: 10, backgroundColor: C.fill }} resizeMode="cover" accessibilityLabel="Document photo" />;
}

function DocRow({ type, latest, owner, companyId, onChanged, isAdmin }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const st = docState(latest);

  async function upload(how) {
    setErr('');
    const asset = how === 'camera' ? await takePhoto() : await pickFile();
    if (!asset?.base64) return;
    setBusy(true);
    try {
      const mime = asset.mimeType ?? 'image/jpeg';
      const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
      const path = `${companyId}/${owner.driver_id ?? owner.truck_id}/${type}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('documents').upload(path, decode(asset.base64), { contentType: mime, upsert: false });
      if (upErr) throw upErr;
      const { data: doc, error } = await supabase.from('documents').insert({ company_id: companyId, ...owner, doc_type: type, path }).select().single();
      if (error) throw error;
      onChanged();
      const { error: fnErr } = await withTimeout(supabase.functions.invoke('doc-check', { body: { document_id: doc.id } }), 60000, { error: 'timeout' });
      if (fnErr) setErr('The photo is saved, but the automatic check did not finish. Tap Check again in a minute.');
      setOpen(true);
    } catch (e) {
      setErr('Could not upload. ' + (e.message ?? e));
    } finally {
      setBusy(false); onChanged();
    }
  }

  async function recheck() {
    setBusy(true); setErr('');
    const { error } = await withTimeout(supabase.functions.invoke('doc-check', { body: { document_id: latest.id } }), 60000, { error: 'timeout' });
    if (error) setErr('The automatic check did not run. Try again in a minute.');
    setBusy(false); onChanged();
  }

  function acceptByHand() {
    const note = typeof window !== 'undefined' && window.prompt ? window.prompt('Why are you accepting this document by hand?') : null;
    if (!note?.trim()) return;
    supabase.from('documents').update({ status: 'verified', override_note: note.trim() }).eq('id', latest.id).then(({ error }) => { if (error) setErr(error.message); onChanged(); });
  }

  return (
    <View style={{ gap: 8, paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line }}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ flex: 1, minWidth: 160, fontSize: 16, fontWeight: '600', color: C.ink, fontFamily: FONT }}>
          {DOC_TYPES[type]}{OPTIONAL.has(type) ? ' (if any)' : ''}
        </Text>
        <Pill text={st.text} tone={st.tone} />
      </Pressable>
      {latest?.status === 'rejected' && (
        <View style={{ gap: 2 }}>
          {(latest.reasons ?? []).map((x, i) => <Text key={i} style={{ fontSize: 14, color: C.bad }}>• {x}</Text>)}
        </View>
      )}
      {latest?.status === 'error' && (latest.reasons ?? []).map((x, i) => <Text key={i} style={{ fontSize: 14, color: C.warn }}>{x}</Text>)}
      {open && latest && (
        <View style={{ gap: 6 }}>
          <DocPreview path={latest.path} />
          {latest.ai_check?.summary ? <Text style={{ fontSize: 14, color: C.mut }}>{latest.ai_check.summary}</Text> : null}
          <Text style={{ fontSize: 14, color: C.mut }}>
            {[latest.doc_number ? `No. ${latest.doc_number}` : null, latest.expires_on ? `Expires ${latest.expires_on}` : null,
              latest.override_note ? `Accepted by hand: ${latest.override_note}` : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
      )}
      <ErrorText text={err} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Btn title={busy ? 'Checking…' : latest ? 'Upload a new one' : 'Take photo'} kind="secondary" busy={busy} onPress={() => upload('camera')} />
        {!busy && <Btn title="Choose a photo" kind="ghost" onPress={() => upload('file')} />}
        {!busy && latest?.status === 'error' && <Btn title="Check again" kind="ghost" onPress={recheck} />}
        {!busy && isAdmin && latest?.status === 'rejected' && <Btn title="Accept by hand" kind="ghost" onPress={acceptByHand} />}
      </View>
    </View>
  );
}

// owner: { driver_id } or { truck_id }
export default function Documents({ companyId, owner, types, isAdmin, onFilled }) {
  const [docs, setDocs] = useState([]);
  const key = owner.driver_id ? 'driver_id' : 'truck_id';
  const id = owner.driver_id ?? owner.truck_id;
  const load = useCallback(async () => {
    const { data } = await supabase.from('documents').select('*').eq(key, id).order('created_at', { ascending: false });
    setDocs(data ?? []);
    onFilled?.();
  }, [key, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
    const ch = supabase.channel(`docs-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'documents', filter: `${key}=eq.${id}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load, key, id]);

  return (
    <View>
      {types.map((t) => (
        <DocRow key={t} type={t} latest={docs.find((d) => d.doc_type === t)} owner={owner} companyId={companyId} onChanged={load} isAdmin={isAdmin} />
      ))}
    </View>
  );
}
