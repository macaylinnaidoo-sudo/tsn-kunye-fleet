// Website: phone cameras give 4 to 20 MB photos, and the browser ignores the picker's quality setting.
// Big photos are slow to send on mobile data, can be over the 10 MB document limit, and are refused by the
// automatic checks (5 MB per image). Make every photo at most 2000 px on its longest side, as a JPEG.
const MAX = 2000;

function loadImage(src) {
  return new Promise((done, fail) => {
    const img = new window.Image();
    img.onload = () => done(img);
    img.onerror = () => fail(new Error('Could not read that photo. Try another one, or take it again.'));
    img.src = src;
  });
}

export async function shrinkPhoto(asset) {
  if (!asset || (asset.mimeType && !asset.mimeType.startsWith('image/'))) return asset;
  try {
    const src = asset.uri || (asset.base64 ? `data:${asset.mimeType ?? 'image/jpeg'};base64,${asset.base64}` : null);
    if (!src) return asset;
    const img = await loadImage(src);
    const w = img.naturalWidth, h = img.naturalHeight;
    const scale = Math.min(1, MAX / Math.max(w, h));
    // Small photos that are already JPEG stay as they are.
    if (scale === 1 && /jpe?g/.test(asset.mimeType ?? '') && (asset.base64?.length ?? 0) < 1.5e6) return asset;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); // transparent PNGs get a white page
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.82);
    const base64 = url.slice(url.indexOf(',') + 1);
    if (!base64) return asset;
    return { ...asset, uri: url, base64, mimeType: 'image/jpeg', width: canvas.width, height: canvas.height, fileSize: Math.round(base64.length * 0.75) };
  } catch {
    return asset;
  }
}
